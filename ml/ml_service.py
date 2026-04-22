"""
ML Service — Pattern Clustering & Similarity
Provides optional ML endpoints for advanced pattern intelligence.
Run: python ml_service.py
Runs on port 5001
"""
from flask import Flask, request, jsonify
from flask_cors import CORS
import numpy as np
from sklearn.cluster import KMeans
from sklearn.preprocessing import StandardScaler
from sklearn.metrics.pairwise import cosine_similarity
from sklearn.decomposition import PCA
import json

app = Flask(__name__)
CORS(app)

# ─── In-memory pattern store ──────────────────────────────────────
_patterns = []
_scaler = StandardScaler()
_fitted = False


def get_matrix():
    if not _patterns:
        return None, None
    vectors = np.array([p["vector"] for p in _patterns])
    return vectors, _patterns


@app.route("/ml/health")
def health():
    return jsonify({"status": "ok", "patterns_loaded": len(_patterns)})


@app.route("/ml/patterns/load", methods=["POST"])
def load_patterns():
    """Accept pattern list from backend and cache for ML ops."""
    global _patterns, _scaler, _fitted
    data = request.json
    _patterns = data.get("patterns", [])
    if _patterns:
        vectors = np.array([p["vector"] for p in _patterns])
        _scaler.fit(vectors)
        _fitted = True
    return jsonify({"loaded": len(_patterns)})


@app.route("/ml/patterns/cluster", methods=["POST"])
def cluster_patterns():
    """K-means cluster patterns by feature vector."""
    vectors, patterns = get_matrix()
    if vectors is None or len(vectors) < 3:
        return jsonify({"error": "Not enough patterns (need >= 3)"}), 400

    k = min(request.json.get("k", 4), len(patterns))
    km = KMeans(n_clusters=k, random_state=42, n_init=10)
    labels = km.fit_predict(vectors)

    # PCA for 2D visualization
    pca = PCA(n_components=2)
    coords = pca.fit_transform(vectors)

    result = []
    for i, p in enumerate(patterns):
        result.append({
            "id": p["id"],
            "name": p["name"],
            "cluster": int(labels[i]),
            "x": float(coords[i, 0]),
            "y": float(coords[i, 1]),
            "edgeState": p.get("edgeState"),
            "regime": p.get("regime"),
            "winRate": p.get("winRate"),
        })

    return jsonify({"clusters": result, "k": k, "explained_variance": float(sum(pca.explained_variance_ratio_))})


@app.route("/ml/patterns/similar", methods=["POST"])
def find_similar():
    """Find top-k most similar patterns to a query vector."""
    vectors, patterns = get_matrix()
    if vectors is None:
        return jsonify({"similar": []})

    query = np.array(request.json.get("vector", [])).reshape(1, -1)
    if query.shape[1] != vectors.shape[1]:
        return jsonify({"error": "Vector dimension mismatch"}), 400

    sims = cosine_similarity(query, vectors)[0]
    top_k = int(request.json.get("k", 5))

    indices = np.argsort(sims)[::-1][:top_k + 1]  # +1 to skip self
    results = []
    for idx in indices:
        if sims[idx] < 0.99:  # skip perfect match (self)
            results.append({
                "patternId": patterns[idx]["id"],
                "similarity": float(sims[idx]),
                "pattern": patterns[idx]
            })

    return jsonify({"similar": results[:top_k]})


@app.route("/ml/patterns/rank", methods=["POST"])
def rank_patterns():
    """Rank patterns by composite score (edge state + regime fit + confidence)."""
    _, patterns = get_matrix()
    if not patterns:
        return jsonify({"ranked": []})

    current_regime = request.json.get("currentRegime", "")

    def score(p):
        edge_scores = {"validated": 1.0, "emerging": 0.6, "weakening": 0.2, "retired": 0.0}
        regime_match = 1.0 if p.get("regime") == current_regime else 0.3
        win_rate_norm = min(p.get("winRate", 0) / 100, 1.0)
        sharpe_norm = min(max(p.get("rollingSharpe", 0) / 3, 0), 1.0)
        edge = edge_scores.get(p.get("edgeState", ""), 0)
        return 0.35 * edge + 0.25 * regime_match + 0.25 * win_rate_norm + 0.15 * sharpe_norm

    ranked = sorted(patterns, key=score, reverse=True)
    return jsonify({"ranked": [{"id": p["id"], "name": p["name"], "score": round(score(p), 3)} for p in ranked]})


@app.route("/ml/regime/classify", methods=["POST"])
def classify_regime():
    """Simple feature-based regime classifier using pattern history."""
    features = request.json.get("features", {})
    vol = features.get("volatility", 0.15)
    trend = features.get("trend", 0)
    momentum = features.get("momentum", 0)
    mean_rev = features.get("meanReversion", 0)

    # Rule-based classification with confidence
    if vol > 0.30:
        label, conf = "high_volatility", min(0.95, vol / 0.30 * 0.8)
    elif abs(trend) > 0.002 and momentum > 0.02:
        label, conf = "trending_bull", min(0.90, abs(trend) / 0.002 * 0.7)
    elif abs(trend) > 0.002 and momentum < -0.02:
        label, conf = "trending_bear", min(0.88, abs(trend) / 0.002 * 0.7)
    elif mean_rev > 0.3:
        label, conf = "mean_reverting", min(0.85, mean_rev / 0.3 * 0.75)
    elif vol < 0.12:
        label, conf = "low_volatility", min(0.82, (0.12 - vol) / 0.12 * 1.5)
    else:
        label, conf = "consolidation", 0.65

    return jsonify({"regime": label, "confidence": round(conf, 3), "features": features})


if __name__ == "__main__":
    print("🤖 ML Service running on port 5001")
    app.run(host="0.0.0.0", port=5001, debug=False)

/**
 * db/repositories/patternRepository.ts
 * ─────────────────────────────────────────────────────────────────
 * Pattern storage and pgvector similarity search.
 * The vector column uses pgvector's cosine similarity operator <=>
 * ─────────────────────────────────────────────────────────────────
 */

import { query, queryOne } from '../client';
import { ExtractedPattern } from '../../types';

function rowToPattern(row: any): ExtractedPattern {
  // pgvector returns vector as a string "[0.1,0.2,...]" — parse it
  const vectorStr = row.vector ?? '[]';
  const vector = typeof vectorStr === 'string'
    ? vectorStr.replace(/[\[\]]/g, '').split(',').map(Number)
    : vectorStr;

  return {
    id:            row.id,
    name:          row.name,
    description:   row.description ?? '',
    features:      row.features    ?? {},
    vector,
    regime:        row.regime,
    asset:         row.asset,
    winRate:       parseFloat(row.win_rate),
    avgReturn:     parseFloat(row.avg_return),
    tradeCount:    row.trade_count,
    edgeState:     row.edge_state,
    rollingSharpe: parseFloat(row.rolling_sharpe),
    hitRateDecay:  parseFloat(row.hit_rate_decay),
    lastSeen:      row.last_seen,
    createdAt:     row.created_at,
  };
}

export async function getAllPatterns(filters?: {
  regime?: string;
  edgeState?: string;
  asset?: string;
}): Promise<ExtractedPattern[]> {
  const conditions: string[] = [];
  const params: any[] = [];
  let idx = 1;

  if (filters?.regime) {
    conditions.push(`regime = $${idx++}`);
    params.push(filters.regime);
  }
  if (filters?.edgeState) {
    conditions.push(`edge_state = $${idx++}`);
    params.push(filters.edgeState);
  }
  if (filters?.asset) {
    conditions.push(`asset = $${idx++}`);
    params.push(filters.asset);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await query(`
    SELECT * FROM patterns
    ${where}
    ORDER BY
      CASE edge_state
        WHEN 'validated' THEN 1
        WHEN 'emerging'  THEN 2
        WHEN 'weakening' THEN 3
        WHEN 'retired'   THEN 4
      END,
      win_rate DESC
  `, params);

  return rows.map(rowToPattern);
}

export async function getPatternById(id: string): Promise<ExtractedPattern | null> {
  const row = await queryOne(`
    SELECT * FROM patterns WHERE id = $1
  `, [id]);
  return row ? rowToPattern(row) : null;
}

export async function savePattern(p: ExtractedPattern): Promise<ExtractedPattern> {
  // Format vector for pgvector: [0.1, 0.2, ...]
  const vectorStr = `[${p.vector.join(',')}]`;

  await queryOne(`
    INSERT INTO patterns (
      id, name, description, features, vector,
      regime, asset, win_rate, avg_return, trade_count,
      edge_state, rolling_sharpe, hit_rate_decay, last_seen
    ) VALUES ($1,$2,$3,$4,$5::vector,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    ON CONFLICT (id) DO UPDATE SET
      name           = EXCLUDED.name,
      features       = EXCLUDED.features,
      vector         = EXCLUDED.vector,
      win_rate       = EXCLUDED.win_rate,
      avg_return     = EXCLUDED.avg_return,
      trade_count    = EXCLUDED.trade_count,
      edge_state     = EXCLUDED.edge_state,
      rolling_sharpe = EXCLUDED.rolling_sharpe,
      hit_rate_decay = EXCLUDED.hit_rate_decay,
      last_seen      = EXCLUDED.last_seen,
      updated_at     = NOW()
  `, [
    p.id,
    p.name,
    p.description,
    JSON.stringify(p.features),
    vectorStr,
    p.regime,
    p.asset,
    p.winRate,
    p.avgReturn,
    p.tradeCount,
    p.edgeState,
    p.rollingSharpe,
    p.hitRateDecay,
    p.lastSeen,
  ]);

  return p;
}

export async function saveManyPatterns(
  patterns: ExtractedPattern[]
): Promise<void> {
  // Save all patterns from a backtest run in parallel
  await Promise.all(patterns.map(savePattern));
}

/**
 * findSimilarPatterns
 * Uses pgvector cosine similarity to find the top-k most similar patterns.
 * The <=> operator is cosine distance (lower = more similar).
 * 1 - distance = cosine similarity.
 */
export async function findSimilarPatterns(
  queryVector: number[],
  excludeId: string,
  topK: number = 5
): Promise<{ patternId: string; similarity: number; pattern: ExtractedPattern }[]> {
  const vectorStr = `[${queryVector.join(',')}]`;

  const rows = await query(`
    SELECT
      *,
      1 - (vector <=> $1::vector) AS similarity
    FROM patterns
    WHERE id != $2
      AND vector IS NOT NULL
    ORDER BY vector <=> $1::vector
    LIMIT $3
  `, [vectorStr, excludeId, topK]);

  return rows.map(row => ({
    patternId:  row.id,
    similarity: parseFloat(parseFloat(row.similarity).toFixed(4)),
    pattern:    rowToPattern(row),
  }));
}

/**
 * getPatternsByEdgeState
 * Used by monitoring to find patterns that need alerts.
 */
export async function getPatternsByEdgeState(
  edgeState: string
): Promise<ExtractedPattern[]> {
  const rows = await query(`
    SELECT * FROM patterns
    WHERE edge_state = $1
    ORDER BY rolling_sharpe DESC
  `, [edgeState]);
  return rows.map(rowToPattern);
}

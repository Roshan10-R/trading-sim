import { v4 as uuidv4 } from 'uuid';
import { ExtractedPattern, MonitoringAlert, RegimeLabel } from '../../types';
import { computeSimilarity } from '../patterns/extractor';

export function generateAlerts(patterns: ExtractedPattern[], currentRegime: RegimeLabel): MonitoringAlert[] {
  const alerts: MonitoringAlert[] = [];

  patterns.forEach(pattern => {
    // Edge decay alert
    if (pattern.edgeState === 'weakening' || pattern.edgeState === 'retired') {
      alerts.push({
        id: uuidv4(),
        patternId: pattern.id,
        patternName: pattern.name,
        alertType: 'edge_decay',
        confidence: pattern.edgeState === 'retired' ? 0.95 : 0.70,
        message: `Pattern "${pattern.name}" is ${pattern.edgeState}. Rolling Sharpe: ${pattern.rollingSharpe}. Hit rate decay: ${pattern.hitRateDecay}%.`,
        regime: pattern.regime,
        timestamp: new Date().toISOString(),
        acknowledged: false
      });
    }

    // Regime mismatch alert
    if (pattern.edgeState === 'validated' && pattern.regime !== currentRegime) {
      alerts.push({
        id: uuidv4(),
        patternId: pattern.id,
        patternName: pattern.name,
        alertType: 'regime_change',
        confidence: 0.75,
        message: `Pattern "${pattern.name}" validated in ${pattern.regime} but current regime is ${currentRegime}. Reduce allocation.`,
        regime: currentRegime,
        timestamp: new Date().toISOString(),
        acknowledged: false
      });
    }

    // Pattern match alert (high-conviction active pattern)
    if (pattern.edgeState === 'validated' && pattern.regime === currentRegime && pattern.winRate > 60) {
      alerts.push({
        id: uuidv4(),
        patternId: pattern.id,
        patternName: pattern.name,
        alertType: 'pattern_match',
        confidence: Math.min(0.92, pattern.winRate / 100),
        message: `High-confidence pattern match: "${pattern.name}" in ${currentRegime} regime. Win rate: ${pattern.winRate}%.`,
        regime: currentRegime,
        timestamp: new Date().toISOString(),
        acknowledged: false
      });
    }
  });

  return alerts;
}

export function findSimilarPatterns(
  queryPattern: ExtractedPattern,
  allPatterns: ExtractedPattern[],
  topK: number = 5
): { patternId: string; similarity: number; pattern: ExtractedPattern }[] {
  return allPatterns
    .filter(p => p.id !== queryPattern.id)
    .map(p => ({
      patternId: p.id,
      similarity: computeSimilarity(queryPattern.vector, p.vector),
      pattern: p
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}

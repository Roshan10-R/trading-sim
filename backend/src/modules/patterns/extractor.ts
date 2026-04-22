import { v4 as uuidv4 } from 'uuid';
import { Trade, ExtractedPattern, RegimeSegment, PatternEdgeState } from '../../types';
import { OHLCV, computeRSI, computeATR, computeVolatility } from '../../utils/marketData';
import { getRegimeForDate } from '../regime/detector';

export function extractPatterns(
  trades: Trade[],
  data: OHLCV[],
  regimeSegments: RegimeSegment[],
  asset: string,
  strategyName: string
): ExtractedPattern[] {
  if (trades.length < 5) return [];

  // Group trades by regime
  const regimeGroups = new Map<string, Trade[]>();
  trades.forEach(t => {
    if (!regimeGroups.has(t.regime)) regimeGroups.set(t.regime, []);
    regimeGroups.get(t.regime)!.push(t);
  });

  const patterns: ExtractedPattern[] = [];

  regimeGroups.forEach((regimeTrades, regime) => {
    if (regimeTrades.length < 3) return;

    const winRate = regimeTrades.filter(t => t.pnl > 0).length / regimeTrades.length;
    const avgReturn = regimeTrades.reduce((a, t) => a + t.pnlPercent, 0) / regimeTrades.length;
    const returns = regimeTrades.map(t => t.pnlPercent / 100);
    const meanRet = returns.reduce((a, b) => a + b, 0) / returns.length;
    const std = Math.sqrt(returns.reduce((a, b) => a + Math.pow(b - meanRet, 2), 0) / returns.length);
    const rollingSharpe = std !== 0 ? (meanRet / std) * Math.sqrt(252) : 0;

    // Feature vector: encode pattern characteristics
    const avgDuration = regimeTrades.reduce((a, t) => a + t.duration, 0) / regimeTrades.length;
    const winners = regimeTrades.filter(t => t.pnl > 0);
    const losers = regimeTrades.filter(t => t.pnl <= 0);
    const avgWin = winners.length > 0 ? winners.reduce((a, t) => a + t.pnlPercent, 0) / winners.length : 0;
    const avgLoss = losers.length > 0 ? Math.abs(losers.reduce((a, t) => a + t.pnlPercent, 0) / losers.length) : 0;
    const riskReward = avgLoss !== 0 ? avgWin / avgLoss : 0;

    const features: Record<string, number> = {
      win_rate: parseFloat((winRate * 100).toFixed(1)),
      avg_return: parseFloat(avgReturn.toFixed(2)),
      avg_duration: parseFloat(avgDuration.toFixed(1)),
      trade_count: regimeTrades.length,
      risk_reward: parseFloat(riskReward.toFixed(2)),
      rolling_sharpe: parseFloat(rollingSharpe.toFixed(2)),
      avg_win: parseFloat(avgWin.toFixed(2)),
      avg_loss: parseFloat(avgLoss.toFixed(2)),
    };

    // Pattern vector for similarity search (normalized)
    const vector = [
      winRate,
      Math.min(Math.max(avgReturn / 5, -1), 1),
      Math.min(avgDuration / 30, 1),
      Math.min(riskReward / 5, 1),
      Math.min(rollingSharpe / 3, 1),
      Math.min(regimeTrades.length / 100, 1),
    ];

    // Edge state logic
    const edgeState = computeEdgeState(winRate, rollingSharpe, regimeTrades.length);

    // Hit rate decay: simulate based on how recent the trades are
    const recentTrades = regimeTrades.slice(-Math.ceil(regimeTrades.length * 0.3));
    const recentWinRate = recentTrades.filter(t => t.pnl > 0).length / recentTrades.length;
    const hitRateDecay = parseFloat(((winRate - recentWinRate) * 100).toFixed(1));

    patterns.push({
      id: uuidv4(),
      name: `${strategyName} — ${formatRegimeName(regime)}`,
      description: `${regimeTrades.length} trades in ${formatRegimeName(regime)} regime. Win rate: ${(winRate * 100).toFixed(1)}%. Avg return: ${avgReturn.toFixed(2)}%.`,
      features,
      regime: regime as any,
      asset,
      winRate: parseFloat((winRate * 100).toFixed(1)),
      avgReturn: parseFloat(avgReturn.toFixed(2)),
      tradeCount: regimeTrades.length,
      edgeState,
      rollingSharpe: parseFloat(rollingSharpe.toFixed(2)),
      hitRateDecay,
      lastSeen: regimeTrades[regimeTrades.length - 1].exitDate,
      createdAt: new Date().toISOString(),
      vector
    });
  });

  return patterns;
}

function computeEdgeState(winRate: number, sharpe: number, tradeCount: number): PatternEdgeState {
  if (tradeCount < 5) return 'emerging';
  if (winRate < 0.35 || sharpe < -0.5) return 'retired';
  if (winRate < 0.45 || sharpe < 0.3) return 'weakening';
  if (tradeCount >= 10 && winRate >= 0.55 && sharpe >= 0.8) return 'validated';
  return 'emerging';
}

export function computeSimilarity(vectorA: number[], vectorB: number[]): number {
  if (vectorA.length !== vectorB.length) return 0;
  const dot = vectorA.reduce((sum, a, i) => sum + a * vectorB[i], 0);
  const magA = Math.sqrt(vectorA.reduce((sum, a) => sum + a * a, 0));
  const magB = Math.sqrt(vectorB.reduce((sum, b) => sum + b * b, 0));
  return magA && magB ? parseFloat((dot / (magA * magB)).toFixed(4)) : 0;
}

function formatRegimeName(regime: string): string {
  return regime.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

import { v4 as uuidv4 } from 'uuid';
import { Strategy, StrategyRule, RiskConfig } from '../../types';

export function createStrategy(input: Omit<Strategy, 'id' | 'createdAt' | 'complexityScore'>): Strategy {
  const complexityScore = computeComplexityScore(input.entryRules, input.exitRules, input.riskConfig);
  return {
    ...input,
    id: uuidv4(),
    createdAt: new Date().toISOString(),
    complexityScore
  };
}

export function computeComplexityScore(
  entryRules: StrategyRule[],
  exitRules: StrategyRule[],
  riskConfig: RiskConfig
): number {
  let score = 0;
  score += entryRules.length * 10;
  score += exitRules.length * 10;
  score += riskConfig.stopLossPercent < 1 ? 5 : 0; // tight stops = more complexity
  score += riskConfig.maxDrawdownLimit < 10 ? 5 : 0;
  // Penalize over-complexity
  if (score > 60) score = 60 + (score - 60) * 0.5;
  return Math.min(Math.round(score), 100);
}

export function validateStrategy(strategy: Partial<Strategy>): string[] {
  const errors: string[] = [];
  if (!strategy.name || strategy.name.trim().length < 3) errors.push('Strategy name must be at least 3 characters');
  if (!strategy.entryRules || strategy.entryRules.length === 0) errors.push('At least one entry rule is required');
  if (!strategy.exitRules || strategy.exitRules.length === 0) errors.push('At least one exit rule is required');
  if (!strategy.riskConfig) errors.push('Risk configuration is required');
  if (strategy.riskConfig) {
    if (strategy.riskConfig.stopLossPercent <= 0) errors.push('Stop loss must be positive');
    if (strategy.riskConfig.takeProfitPercent <= 0) errors.push('Take profit must be positive');
    if (strategy.riskConfig.maxPositionSize <= 0 || strategy.riskConfig.maxPositionSize > 100) errors.push('Position size must be between 0 and 100');
  }
  if (!strategy.minTrades || strategy.minTrades < 10) errors.push('Minimum 10 trades required for statistical validity');
  return errors;
}

export const PRESET_STRATEGIES: Omit<Strategy, 'id' | 'createdAt'>[] = [
  {
    name: 'SMA Crossover Trend',
    description: 'Buy when 20-SMA crosses above 50-SMA, sell on cross below. Classic trend-following.',
    entryRules: [{ indicator: 'SMA20', condition: 'crossover', value: 'SMA50' }],
    exitRules: [{ indicator: 'SMA20', condition: 'crossunder', value: 'SMA50' }],
    riskConfig: { stopLossPercent: 2, takeProfitPercent: 6, maxPositionSize: 10, maxDrawdownLimit: 20 },
    hypothesis: 'Trend persists after moving average crossover in trending regimes',
    complexityScore: 20,
    minTrades: 20,
    status: 'active'
  },
  {
    name: 'RSI Mean Reversion',
    description: 'Buy on RSI < 30 (oversold), sell on RSI > 70 (overbought). Mean reversion play.',
    entryRules: [{ indicator: 'RSI14', condition: 'below', value: 30 }],
    exitRules: [{ indicator: 'RSI14', condition: 'above', value: 70 }],
    riskConfig: { stopLossPercent: 1.5, takeProfitPercent: 3, maxPositionSize: 8, maxDrawdownLimit: 15 },
    hypothesis: 'Price reverts to mean after extreme RSI readings in low-volatility regimes',
    complexityScore: 15,
    minTrades: 15,
    status: 'active'
  },
  {
    name: 'Bollinger Band Breakout',
    description: 'Enter long when price closes above upper Bollinger Band (breakout mode).',
    entryRules: [{ indicator: 'PRICE', condition: 'above', value: 'BB_UPPER' }],
    exitRules: [{ indicator: 'PRICE', condition: 'below', value: 'BB_MIDDLE' }],
    riskConfig: { stopLossPercent: 2.5, takeProfitPercent: 7, maxPositionSize: 12, maxDrawdownLimit: 25 },
    hypothesis: 'Breakouts from consolidation lead to sustained moves in trending regimes',
    complexityScore: 25,
    minTrades: 20,
    status: 'active'
  }
];

// ─── Strategy Types ───────────────────────────────────────────────
export interface StrategyRule {
  indicator: string;
  condition: 'crossover' | 'crossunder' | 'above' | 'below' | 'equals';
  value: number | string;
}

export interface RiskConfig {
  stopLossPercent: number;
  takeProfitPercent: number;
  maxPositionSize: number;
  maxDrawdownLimit: number;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  entryRules: StrategyRule[];
  exitRules: StrategyRule[];
  riskConfig: RiskConfig;
  hypothesis: string;
  complexityScore: number;
  minTrades: number;
  createdAt: string;
  status: 'draft' | 'active' | 'archived';
}

// ─── Backtest Types ───────────────────────────────────────────────
export interface BacktestConfig {
  strategyId: string;
  symbol: string;
  startDate: string;
  endDate: string;
  initialCapital: number;
  slippageBps: number;
  commissionBps: number;
  walkForwardWindows: number;
  monteCarloRuns: number;
  dataSource?: 'real' | 'synthetic'; // optional — defaults to auto (real → fallback synthetic)
}

export interface Trade {
  id: string;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  direction: 'long' | 'short';
  size: number;
  pnl: number;
  pnlPercent: number;
  regime: string;
  duration: number;
}

export interface BacktestResult {
  id: string;
  strategyId: string;
  config: BacktestConfig;
  trades: Trade[];
  equityCurve: { date: string; equity: number; drawdown: number }[];
  stats: StatisticsResult;
  regimeBreakdown: RegimePerformance[];
  patterns: ExtractedPattern[];
  runAt: string;
}

// ─── Statistics Types ─────────────────────────────────────────────
export interface StatisticsResult {
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  maxDrawdown: number;
  maxDrawdownDuration: number;
  winRate: number;
  expectancy: number;
  totalTrades: number;
  profitFactor: number;
  avgWin: number;
  avgLoss: number;
  deflatedSharpe: number;
  probabilityOfOverfitting: number;
  rollingSharpe: { date: string; value: number }[];
  confidenceInterval: { lower: number; upper: number; metric: string }[];
  monthlyReturns: { month: string; return: number }[];
}

// ─── Regime Types ─────────────────────────────────────────────────
export type RegimeLabel =
  | 'trending_bull' | 'trending_bear' | 'mean_reverting'
  | 'high_volatility' | 'low_volatility' | 'breakout' | 'consolidation';

export interface RegimeSegment {
  startDate: string;
  endDate: string;
  label: RegimeLabel;
  volatility: number;
  trend: number;
  confidence: number;
}

export interface RegimePerformance {
  regime: RegimeLabel;
  sharpe: number;
  winRate: number;
  avgReturn: number;
  tradeCount: number;
  totalPnl: number;
}

// ─── Pattern Types ────────────────────────────────────────────────
export type PatternEdgeState = 'emerging' | 'validated' | 'weakening' | 'retired';

export interface ExtractedPattern {
  id: string;
  name: string;
  description: string;
  features: Record<string, number>;
  regime: RegimeLabel;
  asset: string;
  winRate: number;
  avgReturn: number;
  tradeCount: number;
  edgeState: PatternEdgeState;
  rollingSharpe: number;
  hitRateDecay: number;
  lastSeen: string;
  createdAt: string;
  vector: number[];
}

export interface PatternSimilarity {
  patternId: string;
  similarity: number;
  pattern: ExtractedPattern;
}

// ─── Monitoring Types ─────────────────────────────────────────────
export interface MonitoringAlert {
  id: string;
  patternId: string;
  patternName: string;
  alertType: 'pattern_match' | 'regime_change' | 'edge_decay' | 'drawdown_breach';
  confidence: number;
  message: string;
  regime: RegimeLabel;
  timestamp: string;
  acknowledged: boolean;
}

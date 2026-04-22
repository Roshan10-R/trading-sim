/**
 * modules/portfolio/engine.ts
 * ─────────────────────────────────────────────────────────────────
 * Portfolio-Level Backtesting Engine
 *
 * Runs multiple strategies on multiple assets simultaneously
 * with a shared capital pool. Allocates capital per strategy
 * based on regime confidence — shifts weight to strategies
 * whose native regime matches the current detected regime.
 *
 * Drop into: backend/src/modules/portfolio/engine.ts
 * ─────────────────────────────────────────────────────────────────
 */

import { v4 as uuidv4 } from 'uuid';
import { Strategy } from '../../types';
import { runBacktestOnData } from '../backtesting/engine';
import { smartFetch } from '../../utils/marketDataRouter';
import { detectRegimes } from '../regime/detector';
import { OHLCV } from '../../utils/marketData';

export interface PortfolioAllocation {
  strategyId: string;
  symbol:     string;
  weight:     number;    // base weight 0–1, sum should = 1
  nativeRegime?: string; // if set, boost weight when this regime active
}

export interface PortfolioConfig {
  name:           string;
  description?:   string;
  initialCapital: number;
  startDate:      string;
  endDate:        string;
  allocations:    PortfolioAllocation[];
  slippageBps:    number;
  commissionBps:  number;
  rebalanceDays:  number;  // how often to rebalance weights (default 20)
}

export interface StrategyResult {
  strategyId:  string;
  symbol:      string;
  sharpe:      number;
  winRate:     number;
  maxDrawdown: number;
  totalReturn: number;
  tradeCount:  number;
  contribution: number;  // % of portfolio final P&L from this strategy
  equityCurve: { date: string; equity: number }[];
}

export interface PortfolioResult {
  id:              string;
  config:          PortfolioConfig;
  finalCapital:    number;
  totalReturn:     number;
  sharpe:          number;
  sortino:         number;
  maxDrawdown:     number;
  equityCurve:     { date: string; equity: number; drawdown: number }[];
  strategyResults: StrategyResult[];
  correlationMatrix: Record<string, Record<string, number>>;
  regimeAllocation:  Record<string, number[]>;  // regime → weight history
  runAt:           string;
}

// ─── Correlation matrix ───────────────────────────────────────────
function computeCorrelation(seriesA: number[], seriesB: number[]): number {
  const n    = Math.min(seriesA.length, seriesB.length);
  if (n < 2) return 0;
  const a    = seriesA.slice(0, n);
  const b    = seriesB.slice(0, n);
  const mA   = a.reduce((s,v) => s+v, 0) / n;
  const mB   = b.reduce((s,v) => s+v, 0) / n;
  const cov  = a.reduce((s,v,i) => s + (v-mA)*(b[i]-mB), 0) / n;
  const sdA  = Math.sqrt(a.reduce((s,v) => s+(v-mA)**2, 0) / n);
  const sdB  = Math.sqrt(b.reduce((s,v) => s+(v-mB)**2, 0) / n);
  return sdA && sdB ? parseFloat((cov / (sdA * sdB)).toFixed(4)) : 0;
}

// ─── Regime-aware weight adjustment ──────────────────────────────
function adjustWeightsForRegime(
  allocations: PortfolioAllocation[],
  currentRegime: string
): number[] {
  const boostFactor = 1.4;  // boost matched strategies by 40%
  const base   = allocations.map(a => a.weight);
  const boosted = allocations.map((a, i) => {
    if (a.nativeRegime && a.nativeRegime === currentRegime) {
      return base[i] * boostFactor;
    }
    return base[i];
  });
  const total = boosted.reduce((s,v) => s+v, 0);
  return boosted.map(w => w / total);
}

// ─── Main portfolio runner ────────────────────────────────────────
export async function runPortfolio(
  config:     PortfolioConfig,
  strategies: Map<string, Strategy>,
): Promise<PortfolioResult> {

  const { initialCapital, startDate, endDate, allocations } = config;

  // 1. Fetch all price data upfront
  console.log(`[Portfolio] Fetching data for ${allocations.length} assets...`);
  const dataMap = new Map<string, OHLCV[]>();
  const sourceMap = new Map<string, string>();

  for (const alloc of allocations) {
    if (!dataMap.has(alloc.symbol)) {
      const { data, source } = await smartFetch(alloc.symbol, startDate, endDate);
      dataMap.set(alloc.symbol, data);
      sourceMap.set(alloc.symbol, source);
    }
  }

  // 2. Run each strategy independently on its symbol
  console.log(`[Portfolio] Running ${allocations.length} strategy backtests...`);
  const strategyResultsRaw: {
    alloc: PortfolioAllocation;
    returns: number[];
    equityCurve: { date: string; equity: number }[];
    sharpe: number;
    winRate: number;
    maxDD: number;
    trades: number;
  }[] = [];

  for (const alloc of allocations) {
    const strategy = strategies.get(alloc.strategyId);
    if (!strategy) {
      console.warn(`[Portfolio] Strategy ${alloc.strategyId} not found — skipping`);
      continue;
    }
    const data = dataMap.get(alloc.symbol)!;
    const result = await runBacktestOnData(
      {
        strategyId: alloc.strategyId, symbol: alloc.symbol,
        startDate, endDate, initialCapital: initialCapital * alloc.weight,
        slippageBps: config.slippageBps, commissionBps: config.commissionBps,
        walkForwardWindows: 1, monteCarloRuns: 0,
      },
      strategy, data
    );

    const dailyReturns = result.equityCurve.map((e, i) =>
      i === 0 ? 0 : (e.equity - result.equityCurve[i-1].equity) / result.equityCurve[i-1].equity
    );

    strategyResultsRaw.push({
      alloc,
      returns:    dailyReturns,
      equityCurve: result.equityCurve.map(e => ({ date: e.date, equity: e.equity })),
      sharpe:      result.stats.sharpeRatio,
      winRate:     result.stats.winRate,
      maxDD:       result.stats.maxDrawdown,
      trades:      result.stats.totalTrades,
    });
  }

  // 3. Build combined portfolio equity curve with regime-aware rebalancing
  // Collect all unique dates
  const allDates = Array.from(new Set(
    strategyResultsRaw.flatMap(r => r.equityCurve.map(e => e.date))
  )).sort();

  // Get regime timeline from first symbol for rebalancing decisions
  const primaryData   = dataMap.values().next().value as OHLCV[];
  const regimeSegs    = detectRegimes(primaryData, 20);

  let   portfolioCapital = initialCapital;
  let   peakCapital      = initialCapital;
  const portfolioCurve: { date: string; equity: number; drawdown: number }[] = [];
  const regimeAllocation: Record<string, number[]> = {};

  for (let di = 0; di < allDates.length; di++) {
    const date = allDates[di];

    // Determine current regime
    const currentRegime = regimeSegs.find(s => date >= s.startDate && date <= s.endDate)?.label ?? 'consolidation';

    // Rebalance weights on schedule
    const weights = di % config.rebalanceDays === 0
      ? adjustWeightsForRegime(allocations, currentRegime)
      : allocations.map(a => a.weight);

    // Record allocation for this date
    if (!regimeAllocation[currentRegime]) regimeAllocation[currentRegime] = [];
    regimeAllocation[currentRegime].push(di);

    // Compute weighted portfolio return for this date
    let dailyReturn = 0;
    for (let si = 0; si < strategyResultsRaw.length; si++) {
      const sr     = strategyResultsRaw[si];
      const weight = weights[si] ?? sr.alloc.weight;
      const pt     = sr.equityCurve.find(e => e.date === date);
      const prev   = si < sr.equityCurve.length - 1
        ? sr.equityCurve.find(e => e.date === allDates[di-1])
        : null;
      if (pt && prev && prev.equity !== 0) {
        dailyReturn += weight * (pt.equity - prev.equity) / prev.equity;
      }
    }

    portfolioCapital *= (1 + dailyReturn);
    peakCapital       = Math.max(peakCapital, portfolioCapital);
    const drawdown    = (peakCapital - portfolioCapital) / peakCapital * 100;

    portfolioCurve.push({
      date,
      equity:   parseFloat(portfolioCapital.toFixed(2)),
      drawdown: parseFloat(drawdown.toFixed(2)),
    });
  }

  // 4. Portfolio-level statistics
  const portfolioReturns = portfolioCurve.map((e, i) =>
    i === 0 ? 0 : (e.equity - portfolioCurve[i-1].equity) / portfolioCurve[i-1].equity
  ).slice(1);

  const meanR  = portfolioReturns.reduce((a,b) => a+b, 0) / portfolioReturns.length;
  const sdR    = Math.sqrt(portfolioReturns.reduce((a,b) => a+(b-meanR)**2, 0) / portfolioReturns.length);
  const sharpe = sdR !== 0 ? parseFloat((meanR / sdR * Math.sqrt(252)).toFixed(3)) : 0;

  const negR   = portfolioReturns.filter(r => r < 0);
  const sdDown = negR.length > 0 ? Math.sqrt(negR.reduce((a,b) => a+b**2, 0) / negR.length) : 0.001;
  const sortino = parseFloat((meanR / sdDown * Math.sqrt(252)).toFixed(3));

  const maxDrawdown  = parseFloat(Math.max(...portfolioCurve.map(e => e.drawdown)).toFixed(2));
  const finalCapital = portfolioCurve[portfolioCurve.length-1]?.equity ?? initialCapital;
  const totalReturn  = parseFloat(((finalCapital - initialCapital) / initialCapital * 100).toFixed(2));

  // 5. Correlation matrix
  const correlationMatrix: Record<string, Record<string, number>> = {};
  for (const a of strategyResultsRaw) {
    const keyA = `${a.alloc.symbol}`;
    correlationMatrix[keyA] = {};
    for (const b of strategyResultsRaw) {
      const keyB = `${b.alloc.symbol}`;
      correlationMatrix[keyA][keyB] = computeCorrelation(a.returns, b.returns);
    }
  }

  // 6. Strategy contributions
  const totalPnl = finalCapital - initialCapital;
  const strategyResults: StrategyResult[] = strategyResultsRaw.map(sr => {
    const fe   = sr.equityCurve[sr.equityCurve.length-1]?.equity ?? (initialCapital * sr.alloc.weight);
    const init = initialCapital * sr.alloc.weight;
    const pnl  = fe - init;
    return {
      strategyId:   sr.alloc.strategyId,
      symbol:       sr.alloc.symbol,
      sharpe:       sr.sharpe,
      winRate:      sr.winRate,
      maxDrawdown:  sr.maxDD,
      totalReturn:  parseFloat(((fe - init) / init * 100).toFixed(2)),
      tradeCount:   sr.trades,
      contribution: totalPnl !== 0 ? parseFloat((pnl / totalPnl * 100).toFixed(1)) : 0,
      equityCurve:  sr.equityCurve,
    };
  });

  return {
    id:               uuidv4(),
    config,
    finalCapital:     parseFloat(finalCapital.toFixed(2)),
    totalReturn,
    sharpe,
    sortino,
    maxDrawdown,
    equityCurve:      portfolioCurve,
    strategyResults,
    correlationMatrix,
    regimeAllocation,
    runAt:            new Date().toISOString(),
  };
}

/**
 * modules/backtesting/engine.ts  — merged final
 *
 * Exports:
 *   runBacktestOnData(config, strategy, data) — accepts pre-fetched OHLCV[]
 *     Used by walk-forward engine to avoid re-fetching per window.
 *   runBacktest(config, strategy) — fetches data via smartFetch then delegates.
 */

import { v4 as uuidv4 } from 'uuid';
import { BacktestConfig, BacktestResult, Trade, Strategy } from '../../types';
import {
  generatePriceSeries,
  computeSMA, computeRSI, computeBollingerBands, OHLCV,
} from '../../utils/marketData';
import { smartFetch } from '../../utils/marketDataRouter';
import { detectRegimes, getRegimeForDate } from '../regime/detector';
import { computeStatistics } from '../statistics/calculator';
import { extractPatterns } from '../patterns/extractor';

// ─── Indicator lookup ─────────────────────────────────────────────
function getIndicatorValue(
  indicator: string,
  i: number,
  ctx: {
    sma20: (number | null)[]; sma50: (number | null)[]; rsi: (number | null)[];
    bb: { upper: (number | null)[]; middle: (number | null)[]; lower: (number | null)[] };
    closes: number[];
  }
): number | null {
  switch (indicator.toUpperCase()) {
    case 'SMA20':     return ctx.sma20[i];
    case 'SMA50':     return ctx.sma50[i];
    case 'RSI14':
    case 'RSI':       return ctx.rsi[i];
    case 'BB_UPPER':  return ctx.bb.upper[i];
    case 'BB_MIDDLE': return ctx.bb.middle[i];
    case 'BB_LOWER':  return ctx.bb.lower[i];
    case 'PRICE':     return ctx.closes[i];
    default:          return ctx.closes[i];
  }
}

function evaluateCondition(
  val: number, condition: string, target: number,
  i: number, ctx: any, indicator: string, targetStr: string,
): boolean {
  switch (condition) {
    case 'above':      return val > target;
    case 'below':      return val < target;
    case 'equals':     return Math.abs(val - target) < 0.01;
    case 'crossover': {
      if (i === 0) return false;
      const pv = getIndicatorValue(indicator,  i - 1, ctx);
      const pt = getIndicatorValue(targetStr,   i - 1, ctx);
      return pv !== null && pt !== null && pv <= pt && val > target;
    }
    case 'crossunder': {
      if (i === 0) return false;
      const pv = getIndicatorValue(indicator,  i - 1, ctx);
      const pt = getIndicatorValue(targetStr,   i - 1, ctx);
      return pv !== null && pt !== null && pv >= pt && val < target;
    }
    default: return false;
  }
}

function generateSignals(data: OHLCV[], strategy: Strategy): ('buy' | 'sell' | 'none')[] {
  const closes = data.map(d => d.close);
  const sma20  = computeSMA(closes, 20);
  const sma50  = computeSMA(closes, 50);
  const rsi    = computeRSI(closes, 14);
  const bb     = computeBollingerBands(closes, 20, 2);
  const ctx    = { sma20, sma50, rsi, bb, closes };

  return data.map((_, i) => {
    if (i < 50) return 'none';

    // Entry
    let entry = true;
    for (const rule of strategy.entryRules) {
      const val = getIndicatorValue(rule.indicator, i, ctx);
      const tgt = typeof rule.value === 'string'
        ? getIndicatorValue(rule.value, i, ctx)
        : rule.value;
      if (val === null || tgt === null ||
        !evaluateCondition(val, rule.condition, tgt as number, i, ctx, rule.indicator, rule.value as string)) {
        entry = false; break;
      }
    }
    if (entry) return 'buy';

    // Exit
    let exit = true;
    for (const rule of strategy.exitRules) {
      const val = getIndicatorValue(rule.indicator, i, ctx);
      const tgt = typeof rule.value === 'string'
        ? getIndicatorValue(rule.value, i, ctx)
        : rule.value;
      if (val === null || tgt === null ||
        !evaluateCondition(val, rule.condition, tgt as number, i, ctx, rule.indicator, rule.value as string)) {
        exit = false; break;
      }
    }
    return exit ? 'sell' : 'none';
  });
}

// ─── Core simulation (accepts pre-fetched data) ───────────────────
export async function runBacktestOnData(
  config:   BacktestConfig,
  strategy: Strategy,
  data:     OHLCV[],
): Promise<BacktestResult> {

  const regimeSegments = detectRegimes(data, 20);
  const signals        = generateSignals(data, strategy);

  const trades: Trade[] = [];
  let inPosition = false;
  let entryIndex = 0;
  let capital    = config.initialCapital;
  const equityCurve: { date: string; equity: number; drawdown: number }[] = [];
  let peak = capital;

  const slippage  = config.slippageBps  / 10000;
  const comm      = config.commissionBps / 10000;
  const posFrac   = strategy.riskConfig.maxPositionSize / 100;

  for (let i = 0; i < data.length; i++) {
    const bar = data[i];

    if (!inPosition && signals[i] === 'buy') {
      inPosition = true; entryIndex = i;
    } else if (inPosition && (signals[i] === 'sell' || i === data.length - 1)) {
      const eb     = data[entryIndex];
      const ep     = eb.close * (1 + slippage);
      const xp     = bar.close * (1 - slippage);
      const shares = Math.floor((capital * posFrac) / ep);
      if (shares < 1) { inPosition = false; continue; }

      const sl = ep * (1 - strategy.riskConfig.stopLossPercent   / 100);
      const tp = ep * (1 + strategy.riskConfig.takeProfitPercent / 100);
      let ax = xp;
      if (bar.low  < sl) ax = sl;
      if (bar.high > tp) ax = tp;

      const cost = shares * ep;
      const proc = shares * ax;
      const pnl  = proc - cost - (cost + proc) * comm;
      capital += pnl;

      trades.push({
        id:          uuidv4(),
        entryDate:   eb.date,
        exitDate:    bar.date,
        entryPrice:  parseFloat(ep.toFixed(4)),
        exitPrice:   parseFloat(ax.toFixed(4)),
        direction:   'long',
        size:        shares,
        pnl:         parseFloat(pnl.toFixed(2)),
        pnlPercent:  parseFloat((pnl / cost * 100).toFixed(2)),
        regime:      getRegimeForDate(eb.date, regimeSegments),
        duration:    i - entryIndex,
      });
      inPosition = false;
    }

    peak = Math.max(peak, capital);
    equityCurve.push({
      date:     bar.date,
      equity:   parseFloat(capital.toFixed(2)),
      drawdown: parseFloat(((peak - capital) / peak * 100).toFixed(2)),
    });
  }

  const stats    = computeStatistics(trades, equityCurve, config.initialCapital);
  const patterns = extractPatterns(trades, data, regimeSegments, config.symbol, strategy.name);

  const regimeMap = new Map<string, Trade[]>();
  trades.forEach(t => {
    if (!regimeMap.has(t.regime)) regimeMap.set(t.regime, []);
    regimeMap.get(t.regime)!.push(t);
  });
  const regimeBreakdown = Array.from(regimeMap.entries()).map(([regime, rt]) => {
    const rets = rt.map(t => t.pnlPercent / 100);
    const m    = rets.reduce((a, b) => a + b, 0) / rets.length;
    const s    = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / rets.length);
    return {
      regime:     regime as any,
      sharpe:     s !== 0 ? parseFloat((m / s * Math.sqrt(252)).toFixed(2)) : 0,
      winRate:    parseFloat((rt.filter(t => t.pnl > 0).length / rt.length * 100).toFixed(1)),
      avgReturn:  parseFloat((rt.reduce((a, t) => a + t.pnlPercent, 0) / rt.length).toFixed(2)),
      tradeCount: rt.length,
      totalPnl:   parseFloat(rt.reduce((a, t) => a + t.pnl, 0).toFixed(2)),
    };
  });

  return {
    id:              uuidv4(),
    strategyId:      config.strategyId,
    config,
    trades,
    equityCurve,
    stats,
    regimeBreakdown,
    patterns,
    runAt:           new Date().toISOString(),
  };
}

// ─── Public entry point ───────────────────────────────────────────
export async function runBacktest(
  config:   BacktestConfig,
  strategy: Strategy,
): Promise<BacktestResult & { dataSource: string }> {

  let data:       OHLCV[];
  let dataSource: string;

  if (config.dataSource === 'synthetic') {
    const seed = strategy.name.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
    data       = generatePriceSeries(config.symbol, config.startDate, config.endDate, seed);
    dataSource = 'synthetic';
  } else {
    const result = await smartFetch(config.symbol, config.startDate, config.endDate);
    data         = result.data;
    dataSource   = result.source;
  }

  const result = await runBacktestOnData(config, strategy, data);
  return { ...result, dataSource, config: { ...config, dataSource } as any };
}

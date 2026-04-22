/**
 * modules/walkforward/engine.ts
 * Walk-Forward Validation Engine
 *
 * Splits full date range into N windows.
 * Each window: train on preceding data, test on next period.
 * Reports only OUT-OF-SAMPLE stats — the honest performance measure.
 *
 * Drop into: backend/src/modules/walkforward/engine.ts
 */

import { v4 as uuidv4 } from 'uuid';
import { Strategy, BacktestConfig } from '../../types';
import { OHLCV } from '../../utils/marketData';

// Import runBacktest — accepts optional pre-sliced data
// We pass data directly so we don't re-fetch on every window
import { runBacktestOnData } from '../backtesting/engine';

export interface WalkForwardWindow {
  windowIndex:     number;
  trainStart:      string;
  trainEnd:        string;
  testStart:       string;
  testEnd:         string;
  inSampleSharpe:  number;
  inSampleWinRate: number;
  oosSharpe:       number;
  oosWinRate:      number;
  oosMaxDrawdown:  number;
  oosTotalReturn:  number;
  oosTrades:       number;
  overfitRatio:    number;
}

export interface WalkForwardResult {
  id:                string;
  strategyId:        string;
  symbol:            string;
  nWindows:          number;
  windowSizeDays:    number;
  avgOosSharpe:      number;
  avgOosWinRate:     number;
  avgOosMaxDrawdown: number;
  avgOosTotalReturn: number;
  avgInSampleSharpe: number;
  overfittingScore:  number;
  verdict:           'pass' | 'marginal' | 'fail';
  windows:           WalkForwardWindow[];
  dataSource:        string;
  createdAt:         string;
}

// ─── Helpers ──────────────────────────────────────────────────────
function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

function daysBetween(start: string, end: string): number {
  return Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86400000);
}

function avg(arr: number[]): number {
  return arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length;
}

function buildWindows(startDate: string, endDate: string, nWindows: number) {
  const total      = daysBetween(startDate, endDate);
  const windowSize = Math.floor(total / (nWindows + 1));
  return Array.from({ length: nWindows }, (_, i) => {
    const testStart = addDays(startDate, windowSize * (i + 1));
    const testEnd   = i < nWindows - 1
      ? addDays(startDate, windowSize * (i + 2) - 1)
      : endDate;
    return { trainStart: startDate, trainEnd: addDays(testStart, -1), testStart, testEnd };
  });
}

// ─── Main ─────────────────────────────────────────────────────────
export async function runWalkForward(
  strategy:       Strategy,
  symbol:         string,
  fullData:       OHLCV[],
  startDate:      string,
  endDate:        string,
  dataSource:     string,
  nWindows:       number = 4,
  initialCapital: number = 100000,
  slippageBps:    number = 5,
  commissionBps:  number = 10,
): Promise<WalkForwardResult> {

  if (fullData.length < 100) {
    throw new Error(`Need ≥ 100 bars for walk-forward. Got ${fullData.length}.`);
  }

  const windows   = buildWindows(startDate, endDate, nWindows);
  const wfWindows: WalkForwardWindow[] = [];

  for (let i = 0; i < windows.length; i++) {
    const w         = windows[i];
    const trainData = fullData.filter(b => b.date >= w.trainStart && b.date <= w.trainEnd);
    const testData  = fullData.filter(b => b.date >= w.testStart  && b.date <= w.testEnd);

    if (trainData.length < 60 || testData.length < 10) {
      console.warn(`[WF] Window ${i+1} skipped — insufficient bars`);
      continue;
    }

    const baseConfig: BacktestConfig = {
      strategyId: strategy.id, symbol, startDate: w.trainStart, endDate: w.trainEnd,
      initialCapital, slippageBps, commissionBps,
      walkForwardWindows: 1, monteCarloRuns: 0,
    };

    const isResult  = await runBacktestOnData(baseConfig, strategy, trainData);
    const oosResult = await runBacktestOnData(
      { ...baseConfig, startDate: w.testStart, endDate: w.testEnd },
      strategy, testData
    );

    const finalEquity  = oosResult.equityCurve[oosResult.equityCurve.length - 1]?.equity ?? initialCapital;
    const oosTotalRet  = parseFloat(((finalEquity - initialCapital) / initialCapital * 100).toFixed(2));
    const isSharpe     = isResult.stats.sharpeRatio;
    const oosSharpe    = oosResult.stats.sharpeRatio;

    wfWindows.push({
      windowIndex:     i + 1,
      trainStart:      w.trainStart,  trainEnd:      w.trainEnd,
      testStart:       w.testStart,   testEnd:       w.testEnd,
      inSampleSharpe:  isSharpe,      inSampleWinRate: isResult.stats.winRate,
      oosSharpe,                      oosWinRate:    oosResult.stats.winRate,
      oosMaxDrawdown:  oosResult.stats.maxDrawdown,
      oosTotalReturn:  oosTotalRet,   oosTrades:     oosResult.stats.totalTrades,
      overfitRatio:    isSharpe !== 0 ? parseFloat((oosSharpe / isSharpe).toFixed(3)) : 0,
    });
  }

  if (wfWindows.length === 0) throw new Error('Walk-forward: no valid windows produced');

  const avgOosSharpe      = parseFloat(avg(wfWindows.map(w => w.oosSharpe)).toFixed(3));
  const avgOosWinRate     = parseFloat(avg(wfWindows.map(w => w.oosWinRate)).toFixed(1));
  const avgOosMaxDrawdown = parseFloat(avg(wfWindows.map(w => w.oosMaxDrawdown)).toFixed(2));
  const avgOosTotalReturn = parseFloat(avg(wfWindows.map(w => w.oosTotalReturn)).toFixed(2));
  const avgInSampleSharpe = parseFloat(avg(wfWindows.map(w => w.inSampleSharpe)).toFixed(3));

  const degradation      = avgInSampleSharpe > 0
    ? Math.max(0, (avgInSampleSharpe - avgOosSharpe) / avgInSampleSharpe) : 0;
  const overfittingScore = parseFloat(Math.min(1, degradation).toFixed(3));

  const verdict: 'pass' | 'marginal' | 'fail' =
    avgOosSharpe > 0.5  && overfittingScore < 0.4 ? 'pass'     :
    avgOosSharpe > 0    && overfittingScore < 0.7 ? 'marginal' : 'fail';

  return {
    id: uuidv4(), strategyId: strategy.id, symbol,
    nWindows: wfWindows.length,
    windowSizeDays: Math.round(daysBetween(startDate, endDate) / (nWindows + 1)),
    avgOosSharpe, avgOosWinRate, avgOosMaxDrawdown, avgOosTotalReturn, avgInSampleSharpe,
    overfittingScore, verdict, windows: wfWindows, dataSource,
    createdAt: new Date().toISOString(),
  };
}

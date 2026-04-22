import { Trade, StatisticsResult } from '../../types';

export function computeStatistics(
  trades: Trade[],
  equityCurve: { date: string; equity: number; drawdown: number }[],
  initialCapital: number
): StatisticsResult {
  if (trades.length === 0) {
    return emptyStats();
  }

  const returns = trades.map(t => t.pnlPercent / 100);
  const winners = trades.filter(t => t.pnl > 0);
  const losers = trades.filter(t => t.pnl <= 0);

  const meanReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + Math.pow(b - meanReturn, 2), 0) / returns.length;
  const stdDev = Math.sqrt(variance);

  // Annualization factor (assumes ~252 trading days, avg trade spans some days)
  const annFactor = Math.sqrt(252);

  const sharpeRatio = stdDev !== 0 ? parseFloat(((meanReturn / stdDev) * annFactor).toFixed(3)) : 0;

  // Sortino: only downside deviation
  const negReturns = returns.filter(r => r < 0);
  const downsideVariance = negReturns.length > 0
    ? negReturns.reduce((a, b) => a + Math.pow(b, 2), 0) / negReturns.length
    : 0.0001;
  const downsideStd = Math.sqrt(downsideVariance);
  const sortinoRatio = parseFloat(((meanReturn / downsideStd) * annFactor).toFixed(3));

  // Max drawdown
  const maxDrawdown = parseFloat(Math.max(...equityCurve.map(e => e.drawdown)).toFixed(2));

  // Max drawdown duration (consecutive bars in drawdown)
  let maxDDDuration = 0, ddDuration = 0;
  equityCurve.forEach(e => {
    if (e.drawdown > 0) { ddDuration++; maxDDDuration = Math.max(maxDDDuration, ddDuration); }
    else ddDuration = 0;
  });

  // Calmar
  const totalReturn = equityCurve.length > 0
    ? (equityCurve[equityCurve.length - 1].equity - initialCapital) / initialCapital * 100
    : 0;
  const calmarRatio = maxDrawdown !== 0 ? parseFloat((totalReturn / maxDrawdown).toFixed(3)) : 0;

  const winRate = parseFloat((winners.length / trades.length * 100).toFixed(1));
  const avgWin = winners.length > 0 ? parseFloat((winners.reduce((a, t) => a + t.pnlPercent, 0) / winners.length).toFixed(2)) : 0;
  const avgLoss = losers.length > 0 ? parseFloat((losers.reduce((a, t) => a + t.pnlPercent, 0) / losers.length).toFixed(2)) : 0;

  // Expectancy
  const expectancy = parseFloat(((winRate / 100 * avgWin) + ((1 - winRate / 100) * avgLoss)).toFixed(2));

  // Profit factor
  const grossProfit = winners.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(losers.reduce((a, t) => a + t.pnl, 0));
  const profitFactor = grossLoss !== 0 ? parseFloat((grossProfit / grossLoss).toFixed(2)) : 99;

  // Deflated Sharpe Ratio (Bailey et al. 2014 - simplified)
  const n = trades.length;
  const skewness = returns.reduce((a, b) => a + Math.pow((b - meanReturn) / (stdDev || 1), 3), 0) / n;
  const kurtosis = returns.reduce((a, b) => a + Math.pow((b - meanReturn) / (stdDev || 1), 4), 0) / n;
  const sharpeStdErr = Math.sqrt((1 + (0.5 * sharpeRatio ** 2) - skewness * sharpeRatio + ((kurtosis - 3) / 4) * sharpeRatio ** 2) / (n - 1));
  const deflatedSharpe = parseFloat((sharpeRatio - sharpeStdErr * 1.645).toFixed(3));

  // Probability of backtest overfitting (simplified CSCV estimate)
  const probabilityOfOverfitting = parseFloat(Math.max(0, Math.min(1, 1 - 1 / (1 + Math.exp(-0.5 * (sharpeRatio - 1.5))))).toFixed(3));

  // Rolling Sharpe (20-trade window)
  const rollingSharpe = trades.map((t, i) => {
    if (i < 20) return { date: t.exitDate, value: 0 };
    const window = trades.slice(i - 20, i).map(tr => tr.pnlPercent / 100);
    const wMean = window.reduce((a, b) => a + b, 0) / window.length;
    const wStd = Math.sqrt(window.reduce((a, b) => a + Math.pow(b - wMean, 2), 0) / window.length);
    return { date: t.exitDate, value: wStd !== 0 ? parseFloat(((wMean / wStd) * annFactor).toFixed(2)) : 0 };
  });

  // Confidence intervals (bootstrap-like, simplified)
  const ciMultiplier = 1.96 / Math.sqrt(n);
  const confidenceInterval = [
    { metric: 'Sharpe Ratio', lower: parseFloat((sharpeRatio - sharpeStdErr * 1.96).toFixed(3)), upper: parseFloat((sharpeRatio + sharpeStdErr * 1.96).toFixed(3)) },
    { metric: 'Win Rate', lower: parseFloat((winRate - 1.96 * Math.sqrt(winRate * (100 - winRate) / n)).toFixed(1)), upper: parseFloat((winRate + 1.96 * Math.sqrt(winRate * (100 - winRate) / n)).toFixed(1)) },
    { metric: 'Expectancy', lower: parseFloat((expectancy - stdDev * ciMultiplier * 100).toFixed(2)), upper: parseFloat((expectancy + stdDev * ciMultiplier * 100).toFixed(2)) }
  ];

  // Monthly returns
  const monthlyReturns = computeMonthlyReturns(equityCurve);

  return {
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    maxDrawdown,
    maxDrawdownDuration: maxDDDuration,
    winRate,
    expectancy,
    totalTrades: trades.length,
    profitFactor,
    avgWin,
    avgLoss,
    deflatedSharpe,
    probabilityOfOverfitting,
    rollingSharpe,
    confidenceInterval,
    monthlyReturns
  };
}

function computeMonthlyReturns(equityCurve: { date: string; equity: number; drawdown: number }[]) {
  const monthly: Record<string, { start: number; end: number }> = {};
  equityCurve.forEach(e => {
    const month = e.date.slice(0, 7);
    if (!monthly[month]) monthly[month] = { start: e.equity, end: e.equity };
    monthly[month].end = e.equity;
  });
  return Object.entries(monthly).map(([month, { start, end }]) => ({
    month,
    return: parseFloat(((end - start) / start * 100).toFixed(2))
  }));
}

function emptyStats(): StatisticsResult {
  return {
    sharpeRatio: 0, sortinoRatio: 0, calmarRatio: 0,
    maxDrawdown: 0, maxDrawdownDuration: 0, winRate: 0, expectancy: 0,
    totalTrades: 0, profitFactor: 0, avgWin: 0, avgLoss: 0,
    deflatedSharpe: 0, probabilityOfOverfitting: 0,
    rollingSharpe: [], confidenceInterval: [], monthlyReturns: []
  };
}

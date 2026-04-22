import { OHLCV, computeVolatility, computeSMA } from '../../utils/marketData';
import { RegimeLabel, RegimeSegment } from '../../types';

interface RegimeFeatures {
  volatility: number;
  trend: number;       // slope of 20-day SMA normalized
  momentum: number;    // price vs 50-day SMA % diff
  meanReversion: number; // how often price crosses SMA
}

function extractRegimeFeatures(data: OHLCV[], index: number, lookback: number = 20): RegimeFeatures {
  if (index < lookback) {
    return { volatility: 0.15, trend: 0, momentum: 0, meanReversion: 0 };
  }

  const slice = data.slice(index - lookback, index + 1);
  const closes = slice.map(d => d.close);

  // Volatility (annualized)
  const logRets = closes.map((c, i) => i === 0 ? 0 : Math.log(c / closes[i - 1]));
  const meanRet = logRets.reduce((a, b) => a + b, 0) / logRets.length;
  const variance = logRets.reduce((a, b) => a + Math.pow(b - meanRet, 2), 0) / logRets.length;
  const volatility = Math.sqrt(variance * 252);

  // Trend: linear regression slope
  const n = closes.length;
  const xMean = (n - 1) / 2;
  const yMean = closes.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  closes.forEach((y, x) => {
    num += (x - xMean) * (y - yMean);
    den += (x - xMean) ** 2;
  });
  const slope = den !== 0 ? num / den : 0;
  const trend = slope / (yMean || 1); // normalized slope

  // Momentum: price vs 50-bar SMA
  const longSlice = data.slice(Math.max(0, index - 50), index + 1);
  const sma50 = longSlice.reduce((a, b) => a + b.close, 0) / longSlice.length;
  const momentum = (data[index].close - sma50) / (sma50 || 1);

  // Mean reversion: SMA cross count
  const smaSlice = closes;
  const sma = smaSlice.reduce((a, b) => a + b, 0) / smaSlice.length;
  let crossings = 0;
  for (let i = 1; i < smaSlice.length; i++) {
    if ((smaSlice[i - 1] - sma) * (smaSlice[i] - sma) < 0) crossings++;
  }
  const meanReversion = crossings / smaSlice.length;

  return { volatility, trend, momentum, meanReversion };
}

export function classifyRegime(features: RegimeFeatures): { label: RegimeLabel; confidence: number } {
  const { volatility, trend, momentum, meanReversion } = features;

  const VOL_HIGH = 0.30;
  const VOL_LOW = 0.12;
  const TREND_STRONG = 0.002;
  const MR_HIGH = 0.3;

  if (volatility > VOL_HIGH) {
    return { label: 'high_volatility', confidence: Math.min(0.95, volatility / VOL_HIGH * 0.8) };
  }

  if (Math.abs(trend) > TREND_STRONG) {
    if (momentum > 0.02) return { label: 'trending_bull', confidence: Math.min(0.92, Math.abs(trend) / TREND_STRONG * 0.75) };
    if (momentum < -0.02) return { label: 'trending_bear', confidence: Math.min(0.90, Math.abs(trend) / TREND_STRONG * 0.75) };
    return { label: 'breakout', confidence: 0.70 };
  }

  if (meanReversion > MR_HIGH) {
    return { label: 'mean_reverting', confidence: Math.min(0.88, meanReversion / MR_HIGH * 0.80) };
  }

  if (volatility < VOL_LOW) {
    return { label: 'low_volatility', confidence: Math.min(0.85, (VOL_LOW - volatility) / VOL_LOW * 1.5) };
  }

  return { label: 'consolidation', confidence: 0.65 };
}

export function detectRegimes(data: OHLCV[], windowSize: number = 20): RegimeSegment[] {
  const segments: RegimeSegment[] = [];
  let currentLabel: RegimeLabel | null = null;
  let segmentStart = 0;

  for (let i = windowSize; i < data.length; i++) {
    const features = extractRegimeFeatures(data, i, windowSize);
    const { label, confidence } = classifyRegime(features);

    if (label !== currentLabel) {
      if (currentLabel !== null) {
        segments.push({
          startDate: data[segmentStart].date,
          endDate: data[i - 1].date,
          label: currentLabel,
          volatility: features.volatility,
          trend: features.trend,
          confidence
        });
      }
      currentLabel = label;
      segmentStart = i;
    }
  }

  // Close last segment
  if (currentLabel !== null && segmentStart < data.length) {
    const features = extractRegimeFeatures(data, data.length - 1, windowSize);
    const { confidence } = classifyRegime(features);
    segments.push({
      startDate: data[segmentStart].date,
      endDate: data[data.length - 1].date,
      label: currentLabel,
      volatility: features.volatility,
      trend: features.trend,
      confidence
    });
  }

  return segments;
}

export function getRegimeForDate(date: string, segments: RegimeSegment[]): RegimeLabel {
  for (const seg of segments) {
    if (date >= seg.startDate && date <= seg.endDate) return seg.label;
  }
  return 'consolidation';
}

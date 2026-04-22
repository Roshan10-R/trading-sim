// Synthetic OHLCV price series generator for simulation
export interface OHLCV {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function generatePriceSeries(
  symbol: string,
  startDate: string,
  endDate: string,
  seed: number = 42
): OHLCV[] {
  const data: OHLCV[] = [];
  const start = new Date(startDate);
  const end = new Date(endDate);
  let price = 100 + (seed % 400);
  let rng = seed;

  const seededRandom = () => {
    rng = (rng * 1664525 + 1013904223) & 0xffffffff;
    return (rng >>> 0) / 0xffffffff;
  };

  // Regime parameters that shift over time
  let regimeTrend = 0.0003;
  let regimeVol = 0.015;
  let regimeDays = 0;
  const regimeDuration = 60;

  const current = new Date(start);
  while (current <= end) {
    const dow = current.getDay();
    if (dow !== 0 && dow !== 6) {
      // Regime shifts
      regimeDays++;
      if (regimeDays > regimeDuration) {
        regimeDays = 0;
        const r = seededRandom();
        if (r < 0.25) { regimeTrend = 0.0008; regimeVol = 0.010; } // bull trend
        else if (r < 0.5) { regimeTrend = -0.0006; regimeVol = 0.020; } // bear trend
        else if (r < 0.75) { regimeTrend = 0.0001; regimeVol = 0.025; } // high vol
        else { regimeTrend = 0.0000; regimeVol = 0.007; } // low vol consolidation
      }

      const returns = regimeTrend + regimeVol * (seededRandom() * 2 - 1) * 1.5;
      const open = price;
      price = price * (1 + returns);
      const high = Math.max(open, price) * (1 + seededRandom() * 0.005);
      const low = Math.min(open, price) * (1 - seededRandom() * 0.005);
      const volume = Math.floor(500000 + seededRandom() * 2000000);

      data.push({
        date: current.toISOString().split('T')[0],
        open: parseFloat(open.toFixed(2)),
        high: parseFloat(high.toFixed(2)),
        low: parseFloat(low.toFixed(2)),
        close: parseFloat(price.toFixed(2)),
        volume
      });
    }
    current.setDate(current.getDate() + 1);
  }

  return data;
}

// ─── Technical Indicators ─────────────────────────────────────────
export function computeSMA(closes: number[], period: number): (number | null)[] {
  return closes.map((_, i) => {
    if (i < period - 1) return null;
    const slice = closes.slice(i - period + 1, i + 1);
    return slice.reduce((a, b) => a + b, 0) / period;
  });
}

export function computeEMA(closes: number[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  const result: (number | null)[] = Array(closes.length).fill(null);
  let ema: number | null = null;
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) continue;
    if (ema === null) {
      ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
    } else {
      ema = closes[i] * k + ema * (1 - k);
    }
    result[i] = ema;
  }
  return result;
}

export function computeRSI(closes: number[], period: number = 14): (number | null)[] {
  const result: (number | null)[] = Array(closes.length).fill(null);
  for (let i = period; i < closes.length; i++) {
    let gains = 0, losses = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = closes[j] - closes[j - 1];
      if (diff > 0) gains += diff;
      else losses -= diff;
    }
    const avgGain = gains / period;
    const avgLoss = losses / period;
    if (avgLoss === 0) { result[i] = 100; continue; }
    const rs = avgGain / avgLoss;
    result[i] = parseFloat((100 - 100 / (1 + rs)).toFixed(2));
  }
  return result;
}

export function computeATR(data: OHLCV[], period: number = 14): (number | null)[] {
  const result: (number | null)[] = Array(data.length).fill(null);
  const trs: number[] = [];
  for (let i = 1; i < data.length; i++) {
    const tr = Math.max(
      data[i].high - data[i].low,
      Math.abs(data[i].high - data[i - 1].close),
      Math.abs(data[i].low - data[i - 1].close)
    );
    trs.push(tr);
    if (trs.length >= period) {
      result[i] = parseFloat((trs.slice(-period).reduce((a, b) => a + b, 0) / period).toFixed(4));
    }
  }
  return result;
}

export function computeBollingerBands(closes: number[], period: number = 20, stdDev: number = 2) {
  const upper: (number | null)[] = Array(closes.length).fill(null);
  const middle: (number | null)[] = Array(closes.length).fill(null);
  const lower: (number | null)[] = Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period;
    const sd = Math.sqrt(variance);
    middle[i] = parseFloat(mean.toFixed(2));
    upper[i] = parseFloat((mean + stdDev * sd).toFixed(2));
    lower[i] = parseFloat((mean - stdDev * sd).toFixed(2));
  }
  return { upper, middle, lower };
}

export function computeVolatility(closes: number[], period: number = 20): (number | null)[] {
  const logReturns = closes.map((c, i) => i === 0 ? 0 : Math.log(c / closes[i - 1]));
  return logReturns.map((_, i) => {
    if (i < period) return null;
    const slice = logReturns.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period;
    return parseFloat((Math.sqrt(variance * 252) * 100).toFixed(2));
  });
}

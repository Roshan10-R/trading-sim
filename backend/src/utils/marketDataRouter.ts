/**
 * utils/marketDataRouter.ts
 * Smart data router:
 *   Indian symbols  → TrueData API
 *   All others      → Massives / Polygon API
 *   Both fall back to synthetic on any failure
 */

import { OHLCV, generatePriceSeries } from './marketData';
import { fetchMarketData, normalizeSymbol } from './realMarketData';
import { fetchIndianMarketData, isIndianSymbol, normalizeIndianSymbol } from './trueDataMarket';

export interface FetchResult {
  data:   OHLCV[];
  source: 'truedata' | 'polygon' | 'synthetic';
  symbol: string;
}

export async function smartFetch(
  rawSymbol: string,
  startDate: string,
  endDate: string,
  forceRefresh: boolean = false,
): Promise<FetchResult> {

  if (isIndianSymbol(rawSymbol)) {
    try {
      const symbol = normalizeIndianSymbol(rawSymbol);
      const data   = await fetchIndianMarketData(symbol, startDate, endDate, forceRefresh);
      return { data, source: 'truedata', symbol };
    } catch (err: any) {
      console.warn(`[DataRouter] TrueData failed for ${rawSymbol}: ${err.message} — falling back to synthetic`);
      const symbol = normalizeIndianSymbol(rawSymbol);
      const seed   = symbol.split('').reduce((a: number, c: string) => a + c.charCodeAt(0), 0);
      return { data: generatePriceSeries(symbol, startDate, endDate, seed), source: 'synthetic', symbol };
    }
  }

  try {
    const symbol = normalizeSymbol(rawSymbol);
    const data   = await fetchMarketData(symbol, startDate, endDate, forceRefresh);
    return { data, source: 'polygon', symbol };
  } catch (err: any) {
    console.warn(`[DataRouter] Polygon failed for ${rawSymbol}: ${err.message} — falling back to synthetic`);
    const symbol = normalizeSymbol(rawSymbol);
    const seed   = symbol.split('').reduce((a: number, c: string) => a + c.charCodeAt(0), 0);
    return { data: generatePriceSeries(symbol, startDate, endDate, seed), source: 'synthetic', symbol };
  }
}

/**
 * utils/realMarketData.ts  (Massives / Polygon API)
 * ─────────────────────────────────────────────────────────────────
 * Fetches real OHLCV data from Massives.com (rebranded Polygon.io).
 * Stores results in Neon PostgreSQL for persistent caching.
 *
 * API docs: https://massives.com/docs  (same as polygon.io/docs)
 * Auth:     Authorization: Bearer YOUR_KEY  header
 *
 * Symbol formats:
 *   Stocks/ETFs : "AAPL", "SPY", "QQQ", "GLD"
 *   Crypto      : "X:BTCUSD", "X:ETHUSD"  (Massives prefix)
 *   Indices     : "I:SPX", "I:NDX"
 *   Forex       : "C:EURUSD"
 * ─────────────────────────────────────────────────────────────────
 */

import https from 'https';
import { OHLCV } from './marketData';
import {
  getCachedBarCount,
  getCachedPriceData,
  storePriceData,
  getPriceCacheStats,
  clearPriceCache,
} from '../db/repositories/priceRepository';

const API_KEY  = process.env.MASSIVES_API_KEY ?? '';
const BASE_URL = 'api.polygon.io'; // Massives uses Polygon endpoints

// ─── HTTPS helper ─────────────────────────────────────────────────
function httpsGet(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: BASE_URL,
      path,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve(data));
    });

    req.on('error', reject);
    req.setTimeout(15000, () => {
      req.destroy();
      reject(new Error('Massives API request timed out after 15s'));
    });
    req.end();
  });
}

// ─── Massives API fetcher ─────────────────────────────────────────

/**
 * Fetch daily OHLCV from Massives/Polygon v2 aggregates endpoint.
 * Handles pagination automatically — Polygon paginates at 50,000 results.
 */
async function fetchFromMassives(
  symbol: string,
  startDate: string,
  endDate: string
): Promise<OHLCV[]> {

  if (!API_KEY) {
    throw new Error(
      'MASSIVES_API_KEY not set. Add it to your .env file.'
    );
  }

  const allBars: OHLCV[] = [];
  // Polygon v2 aggregates: /v2/aggs/ticker/{ticker}/range/{mult}/{timespan}/{from}/{to}
  let url = `/v2/aggs/ticker/${symbol}/range/1/day/${startDate}/${endDate}` +
            `?adjusted=true&sort=asc&limit=50000`;

  // Follow pagination cursor until all bars fetched
  while (url) {
    const rawText = await httpsGet(url);
    let parsed: any;

    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error(`Invalid JSON from Massives API for ${symbol}`);
    }

    if (parsed.status === 'ERROR') {
      throw new Error(`Massives API error for ${symbol}: ${parsed.error}`);
    }

    if (parsed.status === 'OK' || parsed.resultsCount > 0) {
      const bars: OHLCV[] = (parsed.results ?? []).map((r: any) => ({
        date:   new Date(r.t).toISOString().split('T')[0],
        open:   r.o,
        high:   r.h,
        low:    r.l,
        close:  r.c,   // adjusted close (adjusted=true)
        volume: r.v,
      }));
      allBars.push(...bars);
    }

    // Polygon provides next_url when there are more pages
    url = parsed.next_url
      ? parsed.next_url.replace(`https://${BASE_URL}`, '')
      : null;
  }

  if (allBars.length === 0) {
    throw new Error(
      `Massives returned 0 bars for ${symbol} (${startDate} → ${endDate}). ` +
      `Check the symbol format: stocks=AAPL, crypto=X:BTCUSD, forex=C:EURUSD`
    );
  }

  return allBars;
}

// ─── Main exported function ───────────────────────────────────────

/**
 * fetchMarketData
 * ───────────────
 * 1. Check Neon DB cache — return immediately if data exists
 * 2. Fetch from Massives/Polygon API if not cached
 * 3. Store in Neon DB for future use
 * 4. Return OHLCV[]
 */
export async function fetchMarketData(
  symbol: string,
  startDate: string,
  endDate: string,
  forceRefresh: boolean = false
): Promise<OHLCV[]> {

  // ── Check DB cache ──────────────────────────────────────────────
  if (!forceRefresh) {
    const cachedCount = await getCachedBarCount(symbol, startDate, endDate);

    if (cachedCount > 0) {
      console.log(`[MarketData] DB cache hit: ${symbol} (${cachedCount} bars)`);
      return getCachedPriceData(symbol, startDate, endDate);
    }
  }

  // ── Fetch from Massives API ────────────────────────────────────
  console.log(`[MarketData] Fetching ${symbol} from Massives API (${startDate} → ${endDate})...`);

  const bars = await fetchFromMassives(symbol, startDate, endDate);

  console.log(`[MarketData] Fetched ${bars.length} bars for ${symbol}. Storing in Neon...`);

  // ── Store in Neon for future use ───────────────────────────────
  await storePriceData(symbol, bars, 'massives');

  return bars;
}

// ─── Symbol format helpers ────────────────────────────────────────

/**
 * normalizeSymbol
 * Converts user-friendly symbols to Massives/Polygon format.
 *
 * Examples:
 *   "BTC"     → "X:BTCUSD"
 *   "BTC-USD" → "X:BTCUSD"
 *   "ETH"     → "X:ETHUSD"
 *   "SPY"     → "SPY"        (stocks need no prefix)
 *   "EUR"     → "C:EURUSD"
 */
export function normalizeSymbol(input: string): string {
  const s = input.toUpperCase().trim();

  // Already correctly formatted
  if (s.startsWith('X:') || s.startsWith('C:') || s.startsWith('I:')) return s;

  // Common crypto shorthands
  const CRYPTO_MAP: Record<string, string> = {
    'BTC':      'X:BTCUSD',
    'BTC-USD':  'X:BTCUSD',
    'ETH':      'X:ETHUSD',
    'ETH-USD':  'X:ETHUSD',
    'SOL':      'X:SOLUSD',
    'SOL-USD':  'X:SOLUSD',
    'BNB':      'X:BNBUSD',
    'DOGE':     'X:DOGEUSD',
    'XRP':      'X:XRPUSD',
  };
  if (CRYPTO_MAP[s]) return CRYPTO_MAP[s];

  // Forex shorthands
  const FOREX_MAP: Record<string, string> = {
    'EUR':      'C:EURUSD',
    'EUR-USD':  'C:EURUSD',
    'GBP':      'C:GBPUSD',
    'GBP-USD':  'C:GBPUSD',
    'JPY':      'C:JPYUSD',
  };
  if (FOREX_MAP[s]) return FOREX_MAP[s];

  // Stocks/ETFs — pass through as-is
  return s;
}

// ─── Cache management (delegates to DB repo) ─────────────────────

export async function clearMarketDataCache(symbol?: string): Promise<void> {
  await clearPriceCache(symbol);
}

export async function getCacheStats() {
  return getPriceCacheStats();
}

// ─── Symbol guide ─────────────────────────────────────────────────
export const SYMBOL_GUIDE = {
  etfs:    ['SPY', 'QQQ', 'IWM', 'GLD', 'TLT', 'VXX'],
  stocks:  ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'TSLA', 'NVDA', 'META'],
  crypto:  ['X:BTCUSD', 'X:ETHUSD', 'X:SOLUSD'],
  forex:   ['C:EURUSD', 'C:GBPUSD'],
  indices: ['I:SPX', 'I:NDX'],
} as const;

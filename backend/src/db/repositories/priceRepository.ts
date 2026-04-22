/**
 * db/repositories/priceRepository.ts
 * ─────────────────────────────────────────────────────────────────
 * Persistent OHLCV price cache in Neon PostgreSQL.
 * Once fetched from Massives API, price data is stored here
 * permanently — no re-fetching on every backtest run.
 * ─────────────────────────────────────────────────────────────────
 */

import { query, queryOne } from '../client';
import { OHLCV } from '../../utils/marketData';

/**
 * Check how many bars we have cached for a symbol+range.
 * Returns 0 if nothing cached.
 */
export async function getCachedBarCount(
  symbol: string,
  startDate: string,
  endDate: string
): Promise<number> {
  const row = await queryOne<{ count: string }>(`
    SELECT COUNT(*) AS count
    FROM price_data
    WHERE symbol = $1
      AND date BETWEEN $2 AND $3
  `, [symbol, startDate, endDate]);
  return parseInt(row?.count ?? '0', 10);
}

/**
 * Fetch cached OHLCV bars from database.
 */
export async function getCachedPriceData(
  symbol: string,
  startDate: string,
  endDate: string
): Promise<OHLCV[]> {
  const rows = await query(`
    SELECT
      TO_CHAR(date, 'YYYY-MM-DD') AS date,
      open::float,
      high::float,
      low::float,
      COALESCE(adj_close, close)::float AS close,
      volume::bigint
    FROM price_data
    WHERE symbol = $1
      AND date BETWEEN $2 AND $3
    ORDER BY date ASC
  `, [symbol, startDate, endDate]);

  return rows.map(row => ({
    date:   row.date,
    open:   parseFloat(row.open),
    high:   parseFloat(row.high),
    low:    parseFloat(row.low),
    close:  parseFloat(row.close),
    volume: parseInt(row.volume),
  }));
}

/**
 * Store OHLCV bars in database.
 * Uses ON CONFLICT DO NOTHING — safe to call multiple times.
 */
export async function storePriceData(
  symbol: string,
  bars: OHLCV[],
  source: string = 'massives'
): Promise<void> {
  if (bars.length === 0) return;

  // Batch insert in chunks of 500 rows for efficiency
  const CHUNK = 500;
  for (let i = 0; i < bars.length; i += CHUNK) {
    const chunk = bars.slice(i, i + CHUNK);

    // Build multi-row INSERT
    const valuePlaceholders = chunk.map((_, j) => {
      const base = j * 7;
      return `($${base+1},$${base+2},$${base+3},$${base+4},$${base+5},$${base+6},$${base+7})`;
    }).join(',');

    const params: any[] = [];
    chunk.forEach(bar => {
      params.push(symbol, bar.date, bar.open, bar.high, bar.low, bar.close, bar.volume);
    });

    await query(`
      INSERT INTO price_data (symbol, date, open, high, low, close, volume, source)
      VALUES ${valuePlaceholders}
      ON CONFLICT (symbol, date) DO NOTHING
    `, params);
  }

  console.log(`[PriceDB] Stored ${bars.length} bars for ${symbol}`);
}

/**
 * Get list of all symbols and date ranges currently in the cache.
 * Useful for the /meta/cache endpoint.
 */
export async function getPriceCacheStats(): Promise<
  { symbol: string; bars: number; earliest: string; latest: string; source: string }[]
> {
  return query(`
    SELECT
      symbol,
      COUNT(*)                           AS bars,
      TO_CHAR(MIN(date), 'YYYY-MM-DD')   AS earliest,
      TO_CHAR(MAX(date), 'YYYY-MM-DD')   AS latest,
      MAX(source)                        AS source
    FROM price_data
    GROUP BY symbol
    ORDER BY symbol
  `);
}

/**
 * Delete cached price data for a symbol (force re-fetch).
 */
export async function clearPriceCache(symbol?: string): Promise<void> {
  if (symbol) {
    await query(`DELETE FROM price_data WHERE symbol = $1`, [symbol]);
    console.log(`[PriceDB] Cache cleared for ${symbol}`);
  } else {
    await query(`DELETE FROM price_data`);
    console.log(`[PriceDB] Full price cache cleared`);
  }
}

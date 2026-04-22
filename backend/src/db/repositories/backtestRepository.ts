/**
 * db/repositories/backtestRepository.ts
 * ─────────────────────────────────────────────────────────────────
 * All database operations for backtests.
 * Note: equity_curve and trades are stored as JSONB.
 * For very long backtests (5yr daily = ~1300 bars) this is fine.
 * ─────────────────────────────────────────────────────────────────
 */

import { query, queryOne } from '../client';
import { BacktestResult } from '../../types';

function rowToBacktest(row: any): BacktestResult {
  return {
    id:              row.id,
    strategyId:      row.strategy_id,
    config: {
      strategyId:          row.strategy_id,
      symbol:              row.symbol,
      startDate:           row.start_date,
      endDate:             row.end_date,
      initialCapital:      parseFloat(row.initial_capital),
      slippageBps:         row.slippage_bps,
      commissionBps:       row.commission_bps,
      dataSource:          row.data_source,
      walkForwardWindows:  row.config?.walkForwardWindows  ?? 4,
      monteCarloRuns:      row.config?.monteCarloRuns      ?? 100,
    },
    trades:          row.trades          ?? [],
    equityCurve:     row.equity_curve    ?? [],
    stats:           row.stats           ?? {},
    regimeBreakdown: row.regime_breakdown ?? [],
    patterns:        [],   // patterns stored separately
    runAt:           row.run_at,
  };
}

export async function getAllBacktests(): Promise<BacktestResult[]> {
  const rows = await query(`
    SELECT * FROM backtests ORDER BY run_at DESC LIMIT 100
  `);
  return rows.map(rowToBacktest);
}

export async function getBacktestById(id: string): Promise<BacktestResult | null> {
  const row = await queryOne(`
    SELECT * FROM backtests WHERE id = $1
  `, [id]);
  return row ? rowToBacktest(row) : null;
}

export async function getBacktestsByStrategy(
  strategyId: string
): Promise<BacktestResult[]> {
  const rows = await query(`
    SELECT * FROM backtests
    WHERE strategy_id = $1
    ORDER BY run_at DESC
  `, [strategyId]);
  return rows.map(rowToBacktest);
}

export async function saveBacktest(b: BacktestResult): Promise<BacktestResult> {
  await queryOne(`
    INSERT INTO backtests (
      id, strategy_id, symbol, start_date, end_date,
      initial_capital, slippage_bps, commission_bps,
      data_source, config, stats, regime_breakdown,
      equity_curve, trades, run_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
    ON CONFLICT (id) DO UPDATE SET
      stats            = EXCLUDED.stats,
      regime_breakdown = EXCLUDED.regime_breakdown,
      equity_curve     = EXCLUDED.equity_curve,
      trades           = EXCLUDED.trades
  `, [
    b.id,
    b.strategyId,
    b.config.symbol,
    b.config.startDate,
    b.config.endDate,
    b.config.initialCapital,
    b.config.slippageBps,
    b.config.commissionBps,
    b.config.dataSource ?? 'real',
    JSON.stringify(b.config),
    JSON.stringify(b.stats),
    JSON.stringify(b.regimeBreakdown),
    JSON.stringify(b.equityCurve),
    JSON.stringify(b.trades),
    b.runAt,
  ]);
  return b;
}

export async function getBacktestSummary(): Promise<any[]> {
  return query(`
    SELECT
      b.id,
      b.strategy_id,
      s.name              AS strategy_name,
      b.symbol,
      b.start_date,
      b.end_date,
      b.data_source,
      b.stats->>'sharpeRatio'    AS sharpe_ratio,
      b.stats->>'winRate'        AS win_rate,
      b.stats->>'maxDrawdown'    AS max_drawdown,
      b.stats->>'totalTrades'    AS total_trades,
      b.stats->>'deflatedSharpe' AS deflated_sharpe,
      b.run_at
    FROM backtests b
    LEFT JOIN strategies s ON s.id = b.strategy_id
    ORDER BY b.run_at DESC
    LIMIT 100
  `);
}

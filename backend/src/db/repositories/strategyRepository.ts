/**
 * db/repositories/strategyRepository.ts
 * ─────────────────────────────────────────────────────────────────
 * All database operations for strategies.
 * Replaces the Map-based store from db/store.ts
 * ─────────────────────────────────────────────────────────────────
 */

import { query, queryOne } from '../client';
import { Strategy } from '../../types';

// ─── Row → Strategy mapper ────────────────────────────────────────
function rowToStrategy(row: any): Strategy {
  return {
    id:              row.id,
    name:            row.name,
    description:     row.description ?? '',
    hypothesis:      row.hypothesis  ?? '',
    entryRules:      row.entry_rules,
    exitRules:       row.exit_rules,
    riskConfig:      row.risk_config,
    complexityScore: row.complexity_score,
    minTrades:       row.min_trades,
    status:          row.status,
    createdAt:       row.created_at,
  };
}

// ─── CRUD operations ──────────────────────────────────────────────

export async function getAllStrategies(): Promise<Strategy[]> {
  const rows = await query(`
    SELECT * FROM strategies
    ORDER BY created_at DESC
  `);
  return rows.map(rowToStrategy);
}

export async function getStrategyById(id: string): Promise<Strategy | null> {
  const row = await queryOne(`
    SELECT * FROM strategies WHERE id = $1
  `, [id]);
  return row ? rowToStrategy(row) : null;
}

export async function saveStrategy(strategy: Strategy): Promise<Strategy> {
  const row = await queryOne(`
    INSERT INTO strategies (
      id, name, description, hypothesis,
      entry_rules, exit_rules, risk_config,
      complexity_score, min_trades, status
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT (id) DO UPDATE SET
      name             = EXCLUDED.name,
      description      = EXCLUDED.description,
      hypothesis       = EXCLUDED.hypothesis,
      entry_rules      = EXCLUDED.entry_rules,
      exit_rules       = EXCLUDED.exit_rules,
      risk_config      = EXCLUDED.risk_config,
      complexity_score = EXCLUDED.complexity_score,
      min_trades       = EXCLUDED.min_trades,
      status           = EXCLUDED.status,
      updated_at       = NOW()
    RETURNING *
  `, [
    strategy.id,
    strategy.name,
    strategy.description,
    strategy.hypothesis,
    JSON.stringify(strategy.entryRules),
    JSON.stringify(strategy.exitRules),
    JSON.stringify(strategy.riskConfig),
    strategy.complexityScore,
    strategy.minTrades,
    strategy.status,
  ]);
  return rowToStrategy(row);
}

export async function updateStrategy(
  id: string,
  updates: Partial<Strategy>
): Promise<Strategy | null> {
  const existing = await getStrategyById(id);
  if (!existing) return null;
  const merged = { ...existing, ...updates, id };
  return saveStrategy(merged);
}

export async function deleteStrategy(id: string): Promise<boolean> {
  const rows = await query(`
    DELETE FROM strategies WHERE id = $1 RETURNING id
  `, [id]);
  return rows.length > 0;
}

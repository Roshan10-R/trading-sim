/**
 * db/client.ts
 * ─────────────────────────────────────────────────────────────────
 * Neon serverless PostgreSQL connection pool.
 * Uses the standard `pg` driver — Neon is 100% Postgres compatible.
 *
 * Drop into: backend/src/db/client.ts
 * ─────────────────────────────────────────────────────────────────
 */

import { Pool, PoolClient } from 'pg';

// ─── Connection Pool ──────────────────────────────────────────────
// Neon serverless works best with a small pool (1-3 connections)
// It auto-scales on their side — you don't need a large pool here
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }, // required for Neon
  max: 3,                              // small pool for serverless
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected pool error:', err.message);
});

// ─── Query helper ─────────────────────────────────────────────────
export async function query<T = any>(
  sql: string,
  params?: any[]
): Promise<T[]> {
  const client = await pool.connect();
  try {
    const result = await client.query(sql, params);
    return result.rows as T[];
  } finally {
    client.release();
  }
}

// ─── Single row helper ────────────────────────────────────────────
export async function queryOne<T = any>(
  sql: string,
  params?: any[]
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

// ─── Transaction helper ───────────────────────────────────────────
export async function transaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ─── Health check ─────────────────────────────────────────────────
export async function checkDbConnection(): Promise<boolean> {
  try {
    await query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export { pool };

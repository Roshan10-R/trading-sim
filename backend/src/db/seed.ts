/**
 * seed.ts — run once to insert the 3 preset strategies
 * Usage: npm run db:seed
 */
import 'dotenv/config';
import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const PRESETS = [
  {
    id: uuidv4(), name: 'SMA Crossover Trend', status: 'active',
    description: 'Buy when 20-SMA crosses above 50-SMA, sell on cross below.',
    hypothesis:  'Trend persists after moving average crossover in trending regimes',
    entry_rules: [{ indicator: 'SMA20', condition: 'crossover',  value: 'SMA50' }],
    exit_rules:  [{ indicator: 'SMA20', condition: 'crossunder', value: 'SMA50' }],
    risk_config: { stopLossPercent: 2, takeProfitPercent: 6, maxPositionSize: 10, maxDrawdownLimit: 20 },
    complexity_score: 20, min_trades: 20,
  },
  {
    id: uuidv4(), name: 'RSI Mean Reversion', status: 'active',
    description: 'Buy on RSI < 30 (oversold), sell on RSI > 70 (overbought).',
    hypothesis:  'Price reverts to mean after extreme RSI readings in low-volatility regimes',
    entry_rules: [{ indicator: 'RSI14', condition: 'below', value: 30 }],
    exit_rules:  [{ indicator: 'RSI14', condition: 'above', value: 70 }],
    risk_config: { stopLossPercent: 1.5, takeProfitPercent: 3, maxPositionSize: 8, maxDrawdownLimit: 15 },
    complexity_score: 15, min_trades: 15,
  },
  {
    id: uuidv4(), name: 'Bollinger Band Breakout', status: 'active',
    description: 'Enter long when price closes above upper Bollinger Band.',
    hypothesis:  'Breakouts from consolidation lead to sustained moves in trending regimes',
    entry_rules: [{ indicator: 'PRICE', condition: 'above', value: 'BB_UPPER'  }],
    exit_rules:  [{ indicator: 'PRICE', condition: 'below', value: 'BB_MIDDLE' }],
    risk_config: { stopLossPercent: 2.5, takeProfitPercent: 7, maxPositionSize: 12, maxDrawdownLimit: 25 },
    complexity_score: 25, min_trades: 20,
  },
];

async function seed() {
  const client = await pool.connect();
  try {
    console.log('🌱 Seeding preset strategies...\n');
    await client.query('SELECT 1'); // connectivity check
    console.log('✅ Neon connected\n');

    const { rows } = await client.query('SELECT COUNT(*) AS count FROM strategies');
    if (parseInt(rows[0].count) > 0) {
      console.log(`ℹ️  Table already has ${rows[0].count} strategies — running anyway (safe).\n`);
    }

    for (const p of PRESETS) {
      const r = await client.query(`
        INSERT INTO strategies (
          id, name, description, hypothesis,
          entry_rules, exit_rules, risk_config,
          complexity_score, min_trades, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (name) DO NOTHING
        RETURNING name
      `, [
        p.id, p.name, p.description, p.hypothesis,
        JSON.stringify(p.entry_rules), JSON.stringify(p.exit_rules),
        JSON.stringify(p.risk_config), p.complexity_score, p.min_trades, p.status,
      ]);
      console.log(r.rows.length ? `✅ Inserted: ${p.name}` : `⏭️  Skipped (exists): ${p.name}`);
    }

    const { rows: final } = await client.query('SELECT name, status FROM strategies ORDER BY created_at');
    console.log(`\n📋 Strategies in DB (${final.length}):`);
    final.forEach((r: any) => console.log(`   • [${r.status}] ${r.name}`));
    console.log('\n✅ Seed complete.\n');
  } catch (err: any) {
    console.error('❌ Seed failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { strategyRouter }    from './routes/strategy';
import { backtestRouter }    from './routes/backtest';
import { regimeRouter }      from './routes/regime';
import { patternRouter }     from './routes/pattern';
import { monitoringRouter }  from './routes/monitoring';
import { statisticsRouter }  from './routes/statistics';
import { walkforwardRouter } from './routes/walkforward';
import { portfolioRouter }   from './routes/portfolio';
import { brokerRouter }      from './routes/broker';
import { hmmRouter }         from './routes/hmm';
import { checkDbConnection } from './db/client';
import { checkConnectivity } from './modules/broker/alpaca';

const app  = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json({ limit: '20mb' }));

// ─── Core routes ──────────────────────────────────────────────────
app.use('/api/strategy',    strategyRouter);
app.use('/api/backtest',    backtestRouter);
app.use('/api/regime',      regimeRouter);
app.use('/api/pattern',     patternRouter);
app.use('/api/monitoring',  monitoringRouter);
app.use('/api/statistics',  statisticsRouter);

// ─── v2 routes ────────────────────────────────────────────────────
app.use('/api/walkforward', walkforwardRouter);
app.use('/api/portfolio',   portfolioRouter);
app.use('/api/broker',      brokerRouter);
app.use('/api/hmm',         hmmRouter);

// ─── Health check ─────────────────────────────────────────────────
app.get('/api/health', async (_req, res) => {
  const dbOk     = await checkDbConnection();
  const brokerOk = await checkConnectivity().then(r => r.ok).catch(() => false);
  res.json({
    status:    dbOk ? 'ok' : 'degraded',
    version:   '3.0.0',
    services: {
      database:  dbOk     ? 'connected'   : 'unreachable',
      broker:    brokerOk ? 'connected'   : 'not connected',
      massives:  !!process.env.MASSIVES_API_KEY    ? 'configured' : 'missing',
      truedata:  !!process.env.TRUEDATA_USERNAME   ? 'configured' : 'missing',
    },
    timestamp: new Date().toISOString(),
  });
});

// ─── Start ────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  console.log(`\n🚀 Regime Platform v3.0 — port ${PORT}`);
  console.log(`─────────────────────────────────────────`);
  const dbOk = await checkDbConnection();
  console.log(dbOk
    ? '✅ Neon PostgreSQL — connected'
    : '❌ Neon PostgreSQL — check DATABASE_URL in .env');
  console.log(process.env.MASSIVES_API_KEY
    ? '✅ Massives / Polygon API'
    : '⚠️  Massives API key missing — real data unavailable');
  console.log(process.env.TRUEDATA_USERNAME
    ? '✅ TrueData — Indian markets'
    : '⚠️  TrueData credentials missing');
  console.log(process.env.ALPACA_API_KEY
    ? '✅ Alpaca — paper trading'
    : '⚠️  Alpaca keys missing — broker disabled');
  console.log(`─────────────────────────────────────────\n`);
});

export default app;

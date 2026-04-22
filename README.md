# Regime Platform v3.0 — Unified Project

Regime-Aware Strategy Simulation & Pattern Intelligence Platform.
All three versions merged into a single working project.

---

## Quick Start (3 steps)

### Step 1 — Database

1. Open https://console.neon.tech → create project → copy connection string
2. In Neon SQL Editor, paste and run the contents of `sql/schema.sql`
3. Copy `backend/.env.example` to `backend/.env` and fill in credentials

### Step 2 — Backend

```bash
cd backend
npm install
npm run db:seed    # inserts 3 preset strategies
npm run dev        # starts on http://localhost:4000
```

### Step 3 — Frontend

```bash
cd frontend
npm install
npm run dev        # opens on http://localhost:3000
```

---

## Project Structure

```
regime-platform/
├── backend/
│   ├── src/
│   │   ├── db/
│   │   │   ├── client.ts                  Neon connection pool
│   │   │   ├── seed.ts                    Preset strategy seeder
│   │   │   └── repositories/
│   │   │       ├── strategyRepository.ts
│   │   │       ├── backtestRepository.ts
│   │   │       ├── patternRepository.ts   + pgvector similarity
│   │   │       ├── alertRepository.ts
│   │   │       └── priceRepository.ts     OHLCV cache
│   │   ├── modules/
│   │   │   ├── strategy/engine.ts         Validation + complexity scoring
│   │   │   ├── backtesting/engine.ts      Trade simulation + smartFetch
│   │   │   ├── regime/detector.ts         Rule-based regime classifier
│   │   │   ├── statistics/calculator.ts   Sharpe, DSR, PBO, CI
│   │   │   ├── patterns/extractor.ts      Feature vectors + edge states
│   │   │   ├── monitoring/alerts.ts       Alert generation
│   │   │   ├── walkforward/engine.ts      N-window OOS validation
│   │   │   ├── portfolio/engine.ts        Multi-strategy regime allocation
│   │   │   ├── broker/alpaca.ts           Alpaca paper trading
│   │   │   └── hmm/detector.ts            Baum-Welch HMM (pure TypeScript)
│   │   ├── routes/                        One file per module
│   │   ├── types/index.ts                 All shared interfaces
│   │   └── utils/
│   │       ├── marketData.ts              Synthetic data + indicators
│   │       ├── realMarketData.ts          Massives/Polygon API
│   │       ├── trueDataMarket.ts          TrueData Indian markets
│   │       └── marketDataRouter.ts        Smart routing by symbol
│   ├── .env.example                       Copy → .env, fill in keys
│   └── package.json
├── frontend/
│   └── src/
│       ├── pages/
│       │   ├── Dashboard.tsx
│       │   ├── StrategyPage.tsx
│       │   ├── BacktestPage.tsx
│       │   ├── WalkForwardPage.tsx        NEW
│       │   ├── RegimePage.tsx
│       │   ├── HMMPage.tsx                NEW
│       │   ├── PatternPage.tsx
│       │   ├── PortfolioPage.tsx          NEW
│       │   ├── MonitoringPage.tsx
│       │   └── BrokerPage.tsx             NEW
│       ├── api/client.ts                  All API methods
│       └── App.tsx                        10-page sidebar
├── sql/
│   └── schema.sql                         Run once in Neon
└── ml/
    ├── ml_service.py                      Optional Python ML service
    └── requirements.txt
```

---

## Environment Variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | ✅ | Neon PostgreSQL connection string |
| `MASSIVES_API_KEY` | ⚠️ | Global market data (falls back to synthetic) |
| `TRUEDATA_USERNAME` | ⚠️ | Indian market data (falls back to synthetic) |
| `TRUEDATA_PASSWORD` | ⚠️ | Indian market data |
| `ALPACA_API_KEY` | ⚠️ | Paper trading broker |
| `ALPACA_SECRET_KEY` | ⚠️ | Paper trading broker |
| `ALPACA_BASE_URL` | ⚠️ | `https://paper-api.alpaca.markets` |

All API keys are optional — missing keys fall back to synthetic data gracefully.

---

## Symbol Formats

| Market | Format | Examples |
|---|---|---|
| US stocks / ETFs | Plain ticker | `SPY`, `AAPL`, `QQQ`, `GLD` |
| Crypto | `X:` prefix | `X:BTCUSD`, `X:ETHUSD` |
| Forex | `C:` prefix | `C:EURUSD` |
| Indian NSE | Plain ticker | `RELIANCE`, `TCS`, `INFY` |
| Indian indices | Plain name | `NIFTY50`, `BANKNIFTY`, `SENSEX` |

Indian symbols are auto-detected and routed to TrueData. All others go to Polygon.

---

## API Endpoints

```
Core:
  GET  /api/strategy          GET  /api/pattern
  POST /api/strategy          GET  /api/pattern/:id/similar
  POST /api/backtest/run      GET  /api/monitoring/alerts
  GET  /api/regime/detect     POST /api/monitoring/generate
  GET  /api/statistics/summary

New modules:
  POST /api/walkforward/run
  POST /api/portfolio/run
  GET  /api/broker/status
  POST /api/broker/orders
  POST /api/broker/orders/from-pattern
  POST /api/hmm/fit
  GET  /api/hmm/models
```

---

## Optional: Python ML Service

```bash
cd ml
pip install -r requirements.txt
python ml_service.py   # runs on port 5001
```

Provides K-Means clustering, PCA visualization, and pattern ranking.
The platform works without it — TypeScript handles cosine similarity natively.

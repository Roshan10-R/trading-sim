-- ═══════════════════════════════════════════════════════════════════
-- Regime Platform v3.0 — Complete Database Schema
-- Run this ONCE in your Neon SQL Editor before starting the backend.
-- ═══════════════════════════════════════════════════════════════════

-- ─── Extensions ──────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "vector";

-- ─── Strategies ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS strategies (
  id               UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  name             VARCHAR(200) NOT NULL,
  description      TEXT,
  hypothesis       TEXT,
  entry_rules      JSONB        NOT NULL DEFAULT '[]',
  exit_rules       JSONB        NOT NULL DEFAULT '[]',
  risk_config      JSONB        NOT NULL DEFAULT '{}',
  complexity_score INTEGER      NOT NULL DEFAULT 0,
  min_trades       INTEGER      NOT NULL DEFAULT 10,
  status           VARCHAR(20)  NOT NULL DEFAULT 'draft'
                                CHECK (status IN ('draft','active','archived')),
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_strategies_status     ON strategies(status);
CREATE INDEX IF NOT EXISTS idx_strategies_created_at ON strategies(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_strategies_name ON strategies(name);

-- ─── Backtests ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS backtests (
  id               UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  strategy_id      UUID          NOT NULL REFERENCES strategies(id) ON DELETE CASCADE,
  symbol           VARCHAR(30)   NOT NULL,
  start_date       DATE          NOT NULL,
  end_date         DATE          NOT NULL,
  initial_capital  NUMERIC(15,2) NOT NULL DEFAULT 100000,
  slippage_bps     INTEGER       NOT NULL DEFAULT 5,
  commission_bps   INTEGER       NOT NULL DEFAULT 10,
  data_source      VARCHAR(20)   NOT NULL DEFAULT 'real',
  config           JSONB         NOT NULL DEFAULT '{}',
  stats            JSONB         NOT NULL DEFAULT '{}',
  regime_breakdown JSONB         NOT NULL DEFAULT '[]',
  equity_curve     JSONB         NOT NULL DEFAULT '[]',
  trades           JSONB         NOT NULL DEFAULT '[]',
  run_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_backtests_strategy_id ON backtests(strategy_id);
CREATE INDEX IF NOT EXISTS idx_backtests_symbol       ON backtests(symbol);
CREATE INDEX IF NOT EXISTS idx_backtests_run_at       ON backtests(run_at DESC);

-- ─── Patterns ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS patterns (
  id               UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  name             VARCHAR(300)  NOT NULL,
  description      TEXT,
  features         JSONB         NOT NULL DEFAULT '{}',
  vector           vector(6),
  regime           VARCHAR(50)   NOT NULL,
  asset            VARCHAR(30)   NOT NULL,
  win_rate         NUMERIC(5,2)  NOT NULL DEFAULT 0,
  avg_return       NUMERIC(8,4)  NOT NULL DEFAULT 0,
  trade_count      INTEGER       NOT NULL DEFAULT 0,
  edge_state       VARCHAR(20)   NOT NULL DEFAULT 'emerging'
                                 CHECK (edge_state IN ('emerging','validated','weakening','retired')),
  rolling_sharpe   NUMERIC(8,4)  NOT NULL DEFAULT 0,
  hit_rate_decay   NUMERIC(8,4)  NOT NULL DEFAULT 0,
  last_seen        DATE,
  backtest_id      UUID          REFERENCES backtests(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_patterns_regime     ON patterns(regime);
CREATE INDEX IF NOT EXISTS idx_patterns_edge_state ON patterns(edge_state);
CREATE INDEX IF NOT EXISTS idx_patterns_asset      ON patterns(asset);
CREATE INDEX IF NOT EXISTS idx_patterns_win_rate   ON patterns(win_rate DESC);
CREATE INDEX IF NOT EXISTS idx_patterns_vector
  ON patterns USING ivfflat (vector vector_cosine_ops)
  WITH (lists = 10);

-- ─── Alerts ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alerts (
  id               UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  pattern_id       UUID         REFERENCES patterns(id) ON DELETE CASCADE,
  pattern_name     VARCHAR(300) NOT NULL,
  alert_type       VARCHAR(30)  NOT NULL
                                CHECK (alert_type IN (
                                  'pattern_match','regime_change','edge_decay','drawdown_breach'
                                )),
  confidence       NUMERIC(5,4) NOT NULL DEFAULT 0,
  message          TEXT         NOT NULL,
  regime           VARCHAR(50)  NOT NULL,
  acknowledged     BOOLEAN      NOT NULL DEFAULT FALSE,
  acknowledged_at  TIMESTAMPTZ,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_alerts_acknowledged ON alerts(acknowledged);
CREATE INDEX IF NOT EXISTS idx_alerts_created_at   ON alerts(created_at DESC);

-- ─── Price data cache ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS price_data (
  symbol     VARCHAR(30)    NOT NULL,
  date       DATE           NOT NULL,
  open       NUMERIC(15,6)  NOT NULL,
  high       NUMERIC(15,6)  NOT NULL,
  low        NUMERIC(15,6)  NOT NULL,
  close      NUMERIC(15,6)  NOT NULL,
  volume     BIGINT         NOT NULL DEFAULT 0,
  adj_close  NUMERIC(15,6),
  source     VARCHAR(20)    NOT NULL DEFAULT 'massives',
  fetched_at TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  PRIMARY KEY (symbol, date)
);
CREATE INDEX IF NOT EXISTS idx_price_data_symbol_date ON price_data(symbol, date DESC);

-- ─── Walk-forward results ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS walkforward_results (
  id                UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  strategy_id       UUID          REFERENCES strategies(id) ON DELETE CASCADE,
  symbol            VARCHAR(30)   NOT NULL,
  n_windows         INTEGER       NOT NULL,
  window_size_days  INTEGER       NOT NULL,
  oos_sharpe        NUMERIC(8,4),
  oos_win_rate      NUMERIC(5,2),
  oos_max_drawdown  NUMERIC(8,4),
  oos_total_return  NUMERIC(8,4),
  in_sample_sharpe  NUMERIC(8,4),
  overfitting_score NUMERIC(5,4),
  windows           JSONB         NOT NULL DEFAULT '[]',
  created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wf_strategy   ON walkforward_results(strategy_id);
CREATE INDEX IF NOT EXISTS idx_wf_created_at ON walkforward_results(created_at DESC);

-- ─── Portfolio runs ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS portfolio_runs (
  id                 UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  portfolio_id       UUID,
  start_date         DATE          NOT NULL,
  end_date           DATE          NOT NULL,
  initial_capital    NUMERIC(15,2) NOT NULL,
  final_capital      NUMERIC(15,2),
  total_return       NUMERIC(8,4),
  sharpe             NUMERIC(8,4),
  max_drawdown       NUMERIC(8,4),
  equity_curve       JSONB         NOT NULL DEFAULT '[]',
  strategy_results   JSONB         NOT NULL DEFAULT '[]',
  correlation_matrix JSONB         NOT NULL DEFAULT '{}',
  run_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_portfolio_runs_at ON portfolio_runs(run_at DESC);

-- ─── Broker orders ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS broker_orders (
  id              UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  pattern_id      UUID          REFERENCES patterns(id) ON DELETE SET NULL,
  strategy_id     UUID          REFERENCES strategies(id) ON DELETE SET NULL,
  broker_order_id VARCHAR(100),
  symbol          VARCHAR(30)   NOT NULL,
  side            VARCHAR(10)   NOT NULL CHECK (side IN ('buy','sell')),
  qty             NUMERIC(15,6) NOT NULL,
  order_type      VARCHAR(20)   NOT NULL DEFAULT 'market',
  status          VARCHAR(30)   NOT NULL DEFAULT 'pending',
  filled_price    NUMERIC(15,6),
  filled_qty      NUMERIC(15,6),
  regime          VARCHAR(50),
  confidence      NUMERIC(5,4),
  source          VARCHAR(20)   NOT NULL DEFAULT 'signal',
  broker          VARCHAR(20)   NOT NULL DEFAULT 'alpaca',
  error_msg       TEXT,
  submitted_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  filled_at       TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_orders_status    ON broker_orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_submitted ON broker_orders(submitted_at DESC);

-- ─── HMM models ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hmm_models (
  id                UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  symbol            VARCHAR(30)   NOT NULL,
  n_states          INTEGER       NOT NULL DEFAULT 4,
  lookback_days     INTEGER       NOT NULL DEFAULT 252,
  trained_on_end    DATE,
  transition_matrix JSONB         NOT NULL DEFAULT '{}',
  emission_params   JSONB         NOT NULL DEFAULT '{}',
  state_labels      JSONB         NOT NULL DEFAULT '[]',
  log_likelihood    NUMERIC(12,4),
  aic               NUMERIC(12,4),
  trained_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hmm_symbol ON hmm_models(symbol, n_states);

-- ─── Auto-update updated_at ───────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER strategies_updated_at
  BEFORE UPDATE ON strategies FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE OR REPLACE TRIGGER patterns_updated_at
  BEFORE UPDATE ON patterns   FOR EACH ROW EXECUTE FUNCTION update_updated_at();

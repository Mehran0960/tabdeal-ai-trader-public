-- Dedicated persistent virtual portfolio for native IRT markets.
-- Amounts and PnL in this ledger are Toman; never reuse USDT-labelled columns.
CREATE TABLE IF NOT EXISTS tabdeal_irt_paper_portfolio_state (
  portfolio_id TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  lease_token TEXT,
  lease_until_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tabdeal_irt_paper_portfolio_events (
  event_id TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  event_at_ms INTEGER NOT NULL,
  candle_open_ms INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  average_price REAL NOT NULL CHECK (average_price > 0),
  quote_notional_toman REAL NOT NULL CHECK (quote_notional_toman > 0),
  fee_paid_toman REAL NOT NULL CHECK (fee_paid_toman >= 0),
  realized_pnl_toman REAL,
  reason TEXT NOT NULL,
  metadata_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_irt_paper_portfolio_events_time
  ON tabdeal_irt_paper_portfolio_events (portfolio_id, event_at_ms DESC);

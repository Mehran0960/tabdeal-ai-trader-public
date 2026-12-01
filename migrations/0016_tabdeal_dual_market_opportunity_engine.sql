-- Independent persistent dual-market opportunity snapshots and forward markouts.
-- Quote units remain native: USDT and IRT/TOMAN are never mixed in one amount column.
CREATE TABLE IF NOT EXISTS tabdeal_dual_market_opportunity_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  generated_at_ms INTEGER NOT NULL,
  evaluated_market_count INTEGER NOT NULL,
  candidate_count INTEGER NOT NULL,
  paper_eligible_count INTEGER NOT NULL,
  report_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_dual_market_opportunity_snapshots_time
  ON tabdeal_dual_market_opportunity_snapshots (generated_at_ms DESC);

CREATE TABLE IF NOT EXISTS tabdeal_dual_market_opportunity_signals (
  signal_id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  base_asset TEXT NOT NULL,
  quote_asset TEXT NOT NULL CHECK (quote_asset IN ('USDT','IRT')),
  quote_unit TEXT NOT NULL CHECK (quote_unit IN ('USDT','TOMAN')),
  strategy_family TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  signal_at_ms INTEGER NOT NULL,
  entry_price REAL NOT NULL CHECK (entry_price > 0),
  observed_move_bps REAL NOT NULL,
  friction_bps REAL NOT NULL CHECK (friction_bps >= 0),
  rank_score REAL NOT NULL,
  paper_eligible INTEGER NOT NULL CHECK (paper_eligible IN (0,1)),
  blockers_json TEXT NOT NULL,
  markout_5m_close_price REAL,
  markout_5m_actual_elapsed_ms INTEGER,
  markout_5m_gross_bps REAL,
  markout_5m_net_bps REAL,
  markout_15m_close_price REAL,
  markout_15m_actual_elapsed_ms INTEGER,
  markout_15m_gross_bps REAL,
  markout_15m_net_bps REAL,
  markout_60m_close_price REAL,
  markout_60m_actual_elapsed_ms INTEGER,
  markout_60m_gross_bps REAL,
  markout_60m_net_bps REAL,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_dual_market_signals_recent
  ON tabdeal_dual_market_opportunity_signals (signal_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_tabdeal_dual_market_signals_family
  ON tabdeal_dual_market_opportunity_signals (quote_asset, strategy_family, signal_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_tabdeal_dual_market_signals_pending_5m
  ON tabdeal_dual_market_opportunity_signals (symbol, signal_at_ms)
  WHERE markout_5m_net_bps IS NULL;

CREATE INDEX IF NOT EXISTS idx_tabdeal_dual_market_signals_pending_60m
  ON tabdeal_dual_market_opportunity_signals (symbol, signal_at_ms)
  WHERE markout_60m_net_bps IS NULL;


-- Shared virtual cash across USDT and IRT/Toman with one global open position.
-- Seed balances are simulation-only and never read from or moved to the exchange.
CREATE TABLE IF NOT EXISTS tabdeal_dual_market_paper_state (
  portfolio_id TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  lease_token TEXT,
  lease_until_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tabdeal_dual_market_paper_events (
  event_id TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  quote_asset TEXT NOT NULL CHECK (quote_asset IN ('USDT','IRT')),
  side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
  event_at_ms INTEGER NOT NULL,
  candle_open_ms INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  average_price REAL NOT NULL CHECK (average_price > 0),
  quote_notional REAL NOT NULL CHECK (quote_notional > 0),
  fee_paid REAL NOT NULL CHECK (fee_paid >= 0),
  realized_pnl_quote REAL,
  reason TEXT NOT NULL,
  metadata_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_dual_market_paper_events_time
  ON tabdeal_dual_market_paper_events (portfolio_id, event_at_ms DESC);


-- Native local 1h and 1d trade-derived bars.
-- No foreign-source OHLCV and no guessed exchange kline endpoints.
CREATE TABLE IF NOT EXISTS tabdeal_spot_candles_1h (
  symbol TEXT NOT NULL,
  candle_open_ms INTEGER NOT NULL,
  candle_close_ms INTEGER NOT NULL,
  open_price TEXT NOT NULL,
  high_price TEXT NOT NULL,
  low_price TEXT NOT NULL,
  close_price TEXT NOT NULL,
  base_volume TEXT NOT NULL,
  quote_volume TEXT NOT NULL,
  trade_count INTEGER NOT NULL,
  minute_count INTEGER NOT NULL,
  trading_minute_count INTEGER NOT NULL,
  no_trade_minute_count INTEGER NOT NULL,
  continuity_epoch INTEGER NOT NULL,
  coverage_status TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY (symbol,candle_open_ms)
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_spot_candles_1h_symbol_time
  ON tabdeal_spot_candles_1h (symbol,candle_open_ms DESC);

CREATE TABLE IF NOT EXISTS tabdeal_spot_candles_1d (
  symbol TEXT NOT NULL,
  candle_open_ms INTEGER NOT NULL,
  candle_close_ms INTEGER NOT NULL,
  open_price TEXT NOT NULL,
  high_price TEXT NOT NULL,
  low_price TEXT NOT NULL,
  close_price TEXT NOT NULL,
  base_volume TEXT NOT NULL,
  quote_volume TEXT NOT NULL,
  trade_count INTEGER NOT NULL,
  minute_count INTEGER NOT NULL,
  trading_minute_count INTEGER NOT NULL,
  no_trade_minute_count INTEGER NOT NULL,
  continuity_epoch INTEGER NOT NULL,
  coverage_status TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY (symbol,candle_open_ms)
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_spot_candles_1d_symbol_time
  ON tabdeal_spot_candles_1d (symbol,candle_open_ms DESC);

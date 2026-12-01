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

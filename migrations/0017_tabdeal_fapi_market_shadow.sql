CREATE TABLE IF NOT EXISTS tabdeal_fapi_market_universe (
  symbol TEXT PRIMARY KEY,
  base_asset TEXT NOT NULL,
  quote_asset TEXT NOT NULL,
  market_status TEXT NOT NULL,
  price_precision INTEGER,
  quantity_precision INTEGER,
  quote_precision INTEGER
);

CREATE TABLE IF NOT EXISTS tabdeal_fapi_market_snapshots (
  symbol TEXT NOT NULL,
  captured_at_ms INTEGER NOT NULL,
  market_status TEXT NOT NULL,
  book_status TEXT NOT NULL,
  best_bid REAL,
  best_ask REAL,
  mid_price REAL,
  spread_bps REAL,
  bid_top5_quote REAL,
  ask_top5_quote REAL,
  bid_top20_quote REAL,
  ask_top20_quote REAL,
  depth_imbalance REAL,
  request_latency_ms INTEGER,
  exchange_update_id INTEGER,
  bid_levels_json TEXT NOT NULL,
  ask_levels_json TEXT NOT NULL,
  quote_walk_json TEXT NOT NULL,
  error_code TEXT,
  PRIMARY KEY (symbol, captured_at_ms)
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_fapi_snapshots_time
  ON tabdeal_fapi_market_snapshots(captured_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_tabdeal_fapi_snapshots_symbol_time
  ON tabdeal_fapi_market_snapshots(symbol, captured_at_ms DESC);

CREATE TABLE IF NOT EXISTS tabdeal_fapi_probe_runs (
  captured_at_ms INTEGER PRIMARY KEY,
  status TEXT NOT NULL,
  active_market_count INTEGER NOT NULL,
  selected_market_count INTEGER NOT NULL,
  valid_book_count INTEGER NOT NULL,
  failed_book_count INTEGER NOT NULL,
  rotation_slot INTEGER NOT NULL,
  rotation_group_count INTEGER NOT NULL,
  median_spread_bps REAL,
  quote_assets_json TEXT NOT NULL,
  error_code TEXT
);

CREATE TABLE IF NOT EXISTS tabdeal_fapi_probe_control (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id=1),
  last_started_at_ms INTEGER NOT NULL DEFAULT 0,
  last_finished_at_ms INTEGER,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error_code TEXT
);

INSERT OR IGNORE INTO tabdeal_fapi_probe_control (
  singleton_id, last_started_at_ms, last_status
) VALUES (1, 0, 'never');

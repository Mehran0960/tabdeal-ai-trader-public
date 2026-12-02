CREATE TABLE IF NOT EXISTS domestic_exchange_book_sampling_runs (
  captured_at_ms INTEGER PRIMARY KEY,
  universe_capture_ms INTEGER NOT NULL,
  selected_group_count INTEGER NOT NULL DEFAULT 0,
  venue_request_count INTEGER NOT NULL DEFAULT 0,
  valid_book_count INTEGER NOT NULL DEFAULT 0,
  failed_book_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT
);
CREATE INDEX IF NOT EXISTS idx_domestic_exchange_book_sampling_runs_time
  ON domestic_exchange_book_sampling_runs(captured_at_ms);
CREATE TABLE IF NOT EXISTS domestic_exchange_cross_venue_book_snapshots (
  venue TEXT NOT NULL,
  base_asset TEXT NOT NULL,
  symbol TEXT NOT NULL,
  quote_unit TEXT NOT NULL,
  raw_quote_asset TEXT NOT NULL,
  captured_at_ms INTEGER NOT NULL,
  universe_capture_ms INTEGER NOT NULL,
  source_timestamp_ms INTEGER,
  request_latency_ms INTEGER,
  http_status INTEGER,
  market_status TEXT NOT NULL,
  book_status TEXT NOT NULL,
  best_bid_raw REAL,
  best_ask_raw REAL,
  best_bid_comparable REAL,
  best_ask_comparable REAL,
  spread_bps REAL,
  bid_depth_5_quote_raw REAL,
  ask_depth_5_quote_raw REAL,
  bid_depth_5_quote_comparable REAL,
  ask_depth_5_quote_comparable REAL,
  quote_conversion_factor REAL NOT NULL,
  selection_reason TEXT NOT NULL,
  error_code TEXT,
  PRIMARY KEY (venue, symbol, captured_at_ms)
);
CREATE INDEX IF NOT EXISTS idx_domestic_exchange_cross_book_market_time
  ON domestic_exchange_cross_venue_book_snapshots(base_asset, quote_unit, captured_at_ms);
CREATE INDEX IF NOT EXISTS idx_domestic_exchange_cross_book_venue_time
  ON domestic_exchange_cross_venue_book_snapshots(venue, captured_at_ms);
CREATE TABLE IF NOT EXISTS domestic_exchange_book_sampling_control (
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  last_started_at_ms INTEGER NOT NULL,
  last_finished_at_ms INTEGER,
  last_status TEXT NOT NULL,
  last_error_code TEXT
);

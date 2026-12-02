CREATE TABLE IF NOT EXISTS domestic_exchange_book_snapshots (
  venue TEXT NOT NULL,
  symbol TEXT NOT NULL,
  base_asset TEXT NOT NULL,
  quote_asset TEXT NOT NULL,
  quote_unit TEXT NOT NULL,
  captured_at_ms INTEGER NOT NULL,
  source_timestamp_ms INTEGER,
  latency_ms INTEGER,
  http_status INTEGER,
  market_status TEXT NOT NULL,
  book_status TEXT NOT NULL,
  best_bid REAL,
  best_ask REAL,
  spread_bps REAL,
  bid_depth_5_quote REAL,
  ask_depth_5_quote REAL,
  recent_trade_count INTEGER,
  latest_trade_time_ms INTEGER,
  ticker_last TEXT,
  error_code TEXT,
  PRIMARY KEY (venue, symbol, captured_at_ms)
);

CREATE INDEX IF NOT EXISTS idx_domestic_exchange_snapshots_time
  ON domestic_exchange_book_snapshots(captured_at_ms);

CREATE INDEX IF NOT EXISTS idx_domestic_exchange_snapshots_symbol_time
  ON domestic_exchange_book_snapshots(symbol, captured_at_ms);

CREATE INDEX IF NOT EXISTS idx_domestic_exchange_snapshots_venue_symbol_time
  ON domestic_exchange_book_snapshots(venue, symbol, captured_at_ms);

CREATE TABLE IF NOT EXISTS domestic_exchange_shadow_control (
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  last_started_at_ms INTEGER NOT NULL,
  last_finished_at_ms INTEGER,
  last_status TEXT NOT NULL,
  last_error_code TEXT
);

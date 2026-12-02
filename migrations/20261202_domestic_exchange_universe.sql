CREATE TABLE IF NOT EXISTS domestic_exchange_universe_runs (
  captured_at_ms INTEGER NOT NULL,
  venue TEXT NOT NULL,
  http_status INTEGER,
  request_latency_ms INTEGER,
  market_count INTEGER NOT NULL DEFAULT 0,
  active_market_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  PRIMARY KEY (captured_at_ms, venue)
);
CREATE INDEX IF NOT EXISTS idx_domestic_exchange_universe_runs_time
  ON domestic_exchange_universe_runs(captured_at_ms);
CREATE TABLE IF NOT EXISTS domestic_exchange_universe_snapshots (
  venue TEXT NOT NULL,
  symbol TEXT NOT NULL,
  base_asset TEXT NOT NULL,
  quote_asset TEXT NOT NULL,
  quote_unit TEXT NOT NULL,
  captured_at_ms INTEGER NOT NULL,
  source_timestamp_ms INTEGER,
  market_status TEXT NOT NULL,
  last_price REAL,
  daily_change_raw REAL,
  base_volume_24h REAL,
  quote_volume_24h_raw REAL,
  quote_volume_unit TEXT,
  comparable_quote_volume_24h REAL,
  quote_conversion_factor REAL,
  spread_bps REAL,
  min_base_qty REAL,
  min_quote_notional REAL,
  base_step REAL,
  price_tick REAL,
  error_code TEXT,
  PRIMARY KEY (venue, symbol, captured_at_ms)
);
CREATE INDEX IF NOT EXISTS idx_domestic_exchange_universe_snapshots_time
  ON domestic_exchange_universe_snapshots(captured_at_ms);
CREATE INDEX IF NOT EXISTS idx_domestic_exchange_universe_snapshots_market_time
  ON domestic_exchange_universe_snapshots(base_asset, quote_unit, captured_at_ms);
CREATE INDEX IF NOT EXISTS idx_domestic_exchange_universe_snapshots_venue_time
  ON domestic_exchange_universe_snapshots(venue, captured_at_ms);
CREATE TABLE IF NOT EXISTS domestic_exchange_universe_control (
  singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
  last_started_at_ms INTEGER NOT NULL,
  last_finished_at_ms INTEGER,
  last_status TEXT NOT NULL,
  last_error_code TEXT
);

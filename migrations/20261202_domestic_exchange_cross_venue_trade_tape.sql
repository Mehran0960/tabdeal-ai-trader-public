ALTER TABLE domestic_exchange_cross_venue_book_snapshots
  ADD COLUMN trade_count INTEGER;
ALTER TABLE domestic_exchange_cross_venue_book_snapshots
  ADD COLUMN latest_trade_time_ms INTEGER;
ALTER TABLE domestic_exchange_cross_venue_book_snapshots
  ADD COLUMN trade_request_latency_ms INTEGER;
ALTER TABLE domestic_exchange_cross_venue_book_snapshots
  ADD COLUMN trade_http_status INTEGER;
ALTER TABLE domestic_exchange_cross_venue_book_snapshots
  ADD COLUMN trade_error_code TEXT;

ALTER TABLE domestic_exchange_book_sampling_runs
  ADD COLUMN trade_tape_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE domestic_exchange_book_sampling_runs
  ADD COLUMN fresh_trade_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE domestic_exchange_book_sampling_runs
  ADD COLUMN failed_trade_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_domestic_exchange_cross_book_trade_time
  ON domestic_exchange_cross_venue_book_snapshots(latest_trade_time_ms);

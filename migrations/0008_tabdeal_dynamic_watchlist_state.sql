CREATE TABLE IF NOT EXISTS tabdeal_dynamic_watchlist_state (
  singleton_id TEXT PRIMARY KEY CHECK (singleton_id = 'active'),
  watchlist_json TEXT NOT NULL,
  generated_at_ms INTEGER NOT NULL,
  valid_until_ms INTEGER NOT NULL,
  last_attempt_at_ms INTEGER NOT NULL,
  last_error_code TEXT
);

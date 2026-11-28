-- Keep the daily 30-day retention sweep bounded by candle time.
CREATE INDEX IF NOT EXISTS idx_tabdeal_local_paper_retention
  ON tabdeal_local_paper_signals (candle_open_ms);

-- Partial index for the bounded forward-Paper markout queue.
-- Keeps the active eligible set searchable without indexing completed/wait-only rows.
CREATE INDEX IF NOT EXISTS idx_tabdeal_local_paper_markout_pending
  ON tabdeal_local_paper_signals (symbol, candle_open_ms)
  WHERE paper_eligible = 1
    AND markout_60m_net_bps_fee10 IS NULL;

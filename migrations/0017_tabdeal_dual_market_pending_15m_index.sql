-- Add the missing partial index used by the forward-markout worker.
-- Without this index, the pending 5m/15m/60m OR predicate scans the recent
-- signal index on every pass. With all three partial indexes SQLite can use
-- MULTI-INDEX OR and visit only pending rows for the requested symbol.
CREATE INDEX IF NOT EXISTS idx_tabdeal_dual_market_signals_pending_15m
  ON tabdeal_dual_market_opportunity_signals (symbol, signal_at_ms)
  WHERE markout_15m_net_bps IS NULL;

-- EXPLAIN QUERY PLAN confirms the existing full index
-- idx_tabdeal_local_paper_pending (symbol, strategy_version, paper_eligible, candle_open_ms DESC)
-- already serves both unresolved Markout selection and the 60-minute active-observation gate.
-- The partial index from migration 0009 was not selected by either production query plan
-- and only added write amplification/storage overhead.
DROP INDEX IF EXISTS idx_tabdeal_local_paper_markout_pending;

-- The PRIMARY KEY (symbol, minute_open_ms) already supports both ascending
-- and descending range scans for a symbol. The original secondary index has
-- the same key columns in reverse order and only adds write amplification.
-- Production EXPLAIN QUERY PLAN verified that the primary-key index satisfies
-- both the latest-240-closed-candle scan and bounded minute-range lookup.
DROP INDEX IF EXISTS idx_tabdeal_spot_candles_1m_time;

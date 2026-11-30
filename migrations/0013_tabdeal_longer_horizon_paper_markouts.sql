-- Extend signal-level Paper markouts beyond one hour so low-turnover
-- strategies can be evaluated against the actual 40 bps-per-side account fee.
-- Only completed real-trade minute candles are eligible as markout observations.
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_close_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_modeled_exit_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_gross_bps REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_4h_net_bps_fee40 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_close_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_modeled_exit_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_gross_bps REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_12h_net_bps_fee40 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_close_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_modeled_exit_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_gross_bps REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_24h_net_bps_fee40 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_close_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_modeled_exit_price REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_gross_bps REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_local_paper_signals ADD COLUMN markout_72h_net_bps_fee40 REAL;

ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_close_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_modeled_exit_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_gross_bps REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_4h_net_bps_fee40 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_close_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_modeled_exit_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_gross_bps REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_12h_net_bps_fee40 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_close_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_modeled_exit_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_gross_bps REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_24h_net_bps_fee40 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_candle_open_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_actual_elapsed_ms INTEGER;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_close_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_modeled_exit_price REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_gross_bps REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_net_bps_fee10 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_net_bps_fee20 REAL;
ALTER TABLE tabdeal_irt_local_paper_signals ADD COLUMN markout_72h_net_bps_fee40 REAL;

CREATE INDEX IF NOT EXISTS idx_tabdeal_local_paper_markout_pending_72h
  ON tabdeal_local_paper_signals (symbol, strategy_version, candle_open_ms)
  WHERE paper_eligible = 1 AND markout_72h_close_price IS NULL;
CREATE INDEX IF NOT EXISTS idx_tabdeal_irt_local_paper_markout_pending_72h
  ON tabdeal_irt_local_paper_signals (symbol, strategy_version, candle_open_ms)
  WHERE paper_eligible = 1 AND markout_72h_close_price IS NULL;

-- Preserve the existing USDT short-horizon pending index from migration 0009.
-- Add its native-IRT counterpart so the original 5m/15m/60m queue remains bounded.
CREATE INDEX IF NOT EXISTS idx_tabdeal_irt_local_paper_markout_pending
  ON tabdeal_irt_local_paper_signals (symbol, strategy_version, candle_open_ms)
  WHERE paper_eligible = 1
    AND markout_60m_net_bps_fee10 IS NULL;

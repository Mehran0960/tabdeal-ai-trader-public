-- Tabdeal public chart-history 4h candles are stored separately from
-- trade-derived UTC-aligned candles. Preserve the chart's native timestamp phase.
-- Historical backfills never count as prospective forward-validation evidence.

CREATE TABLE IF NOT EXISTS tabdeal_public_chart_candles_4h (
  symbol TEXT NOT NULL,
  candle_open_ms INTEGER NOT NULL,
  candle_close_ms INTEGER NOT NULL,
  open_price TEXT NOT NULL,
  high_price TEXT NOT NULL,
  low_price TEXT NOT NULL,
  close_price TEXT NOT NULL,
  base_volume TEXT NOT NULL,
  alignment_offset_ms INTEGER NOT NULL CHECK (alignment_offset_ms >= 0 AND alignment_offset_ms < 14400000),
  source TEXT NOT NULL CHECK (source = 'TABDEAL_PUBLIC_CHART_API'),
  first_captured_at_ms INTEGER NOT NULL,
  last_verified_at_ms INTEGER NOT NULL,
  PRIMARY KEY (symbol, candle_open_ms),
  CHECK (candle_close_ms = candle_open_ms + 14400000),
  CHECK (last_verified_at_ms >= first_captured_at_ms)
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_public_chart_candles_4h_symbol_time
  ON tabdeal_public_chart_candles_4h (symbol, candle_open_ms DESC);

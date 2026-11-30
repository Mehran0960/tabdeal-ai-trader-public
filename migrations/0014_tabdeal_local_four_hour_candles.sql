-- Immutable, exchange-local 4h OHLCV bars built only from 240 verified
-- closed 1m Tabdeal trade-capture candles. No external venue candles are used.
-- This compact archive is intentionally not covered by the 30-day 1m retention sweep.

CREATE TABLE IF NOT EXISTS tabdeal_spot_candles_4h (
  symbol TEXT NOT NULL,
  candle_open_ms INTEGER NOT NULL,
  candle_close_ms INTEGER NOT NULL,
  open_price TEXT NOT NULL,
  high_price TEXT NOT NULL,
  low_price TEXT NOT NULL,
  close_price TEXT NOT NULL,
  base_volume TEXT NOT NULL,
  quote_volume TEXT NOT NULL,
  trade_count INTEGER NOT NULL CHECK (trade_count > 0),
  minute_count INTEGER NOT NULL CHECK (minute_count = 240),
  trading_minute_count INTEGER NOT NULL CHECK (trading_minute_count > 0),
  no_trade_minute_count INTEGER NOT NULL CHECK (no_trade_minute_count >= 0),
  continuity_epoch INTEGER NOT NULL CHECK (continuity_epoch >= 0),
  first_trade_time_ms INTEGER NOT NULL,
  last_trade_time_ms INTEGER NOT NULL,
  coverage_status TEXT NOT NULL CHECK (coverage_status = 'complete'),
  source_updated_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY (symbol, candle_open_ms)
);

CREATE INDEX IF NOT EXISTS idx_tabdeal_spot_candles_4h_symbol_time
  ON tabdeal_spot_candles_4h (symbol, candle_open_ms DESC);

# Longer-horizon forward Paper markouts

**Status:** implementation proposal for the deployed Tabdeal market-data/Paper Worker. These observations do not authorize or submit exchange orders.

## Why extend beyond 60 minutes?

The account's currently observed Maker and Taker fee is 40 basis points per side. A signal can move in the expected direction after one hour and still lose after the 80-basis-point round-trip fee alone. A one-hour-only measurement cannot distinguish a weak entry from a potentially valid lower-turnover idea that needs several hours or days to mature.

The signal ledger will retain the existing 5m, 15m and 60m observations and add **4h, 12h, 24h and 72h** horizons. Each horizon stores:
- selected closed one-minute candle timestamp and actual elapsed time from the virtual entry observation;
- observed close and modeled exit price;
- gross markout and net markouts under 10, 20 and 40 bps per-side fee scenarios.

## Evidence contract

- Only Tabdeal-local one-minute candles with `is_closed=1`, `coverage_status='complete'` and at least one real trade are accepted. Carry-forward/no-trade candles never become an exit price.
- A target markout uses the first qualifying real-trade minute closing at or after the horizon, with at most 15 minutes of observation delay. The actual elapsed time is stored; delayed observations must not be conflated with exact-horizon returns.
- The live indicator window remains bounded. For horizons older than the in-memory window, the Worker queries the indexed D1 candle table only around the target minute and the 15-minute delay window. It does not scan or load 72 hours of candles on every scheduled tick.
- USDT and native IRT reference notionals remain in separate tables and units. IRT values are Iranian Toman; they are not converted into USDT or Rial for these markouts.
- These are **signal-level forward markouts**, not proof of actual filled exchange trades, realized PnL, or guaranteed returns. The existing portfolio Paper ledger remains separate.
- Fees are based on the observed account rate; the markout model retains the existing spread treatment. Actual live slippage and fill quality still require independent measurement.

## Promotion use

Compare all horizons at the observed 40 bps per-side fee, and include the actual elapsed time, sample size, median/mean, positive proportion, drawdown and symbol breakdown. Do not select a strategy solely because one horizon or one symbol is positive. Keep a prospective holdout and use the longer marks to test a pre-registered low-turnover strategy before any Paper portfolio or live-order promotion.

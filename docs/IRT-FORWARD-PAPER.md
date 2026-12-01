# IRT / Toman forward-Paper canary

## Unit and settlement boundary

- Tabdeal Spot exchangeInfo publishes IRT pairs with quoteAsset=IRT; in this project, the venue's IRT quote prices, trade turnover, depth, notionals and markouts are treated as native Toman. Do not apply a Rial ×10 conversion to a Tabdeal IRT price or balance.
- The USDTIRT book is only a conversion bridge for translating a USDT-equivalent liquidity floor into IRT. It does not convert an IRT trade price, quantity, balance or PnL into USDT.
- Public market-data symbols remain compact (for example BTCIRT). The documented private Spot order interface uses tabdealSymbol with the underscore form (for example BTC_IRT); this translation is implemented at the signed API boundary.
- The Tabdeal SDK/Postman examples use base-asset quantity for IRT MARKET orders. Current tested IRT metadata reports quoteOrderQtyMarketAllowed=false, so no quote-order-quantity MARKET order is inferred or constructed.
- IRT signal and forward-markout observations are stored in tabdeal_irt_local_paper_signals, never in the USDT-labelled local Paper table or USDT portfolio ledger.

## Scope and active canaries

- The bounded IRT observation set is BTCIRT and ETHIRT. It is deliberately separate from the USDT watchlist and shares the one-minute trade-candle tables.
- A fresh Cloudflare inspection on 2026-11-29 confirmed that the Worker was polling both IRT symbols, preserving continuous capture epoch 0, with no recorded gap events at the inspected time.
- The reference virtual ticket is 75,000 IRT (Toman), with a 25% size tolerance (maximum 93,750 IRT). Quantity is rounded up to the exchange LOT_SIZE step, but the evaluator rejects the symbol if current minimum quantity/notional would force a ticket above 93,750 IRT. It no longer silently expands the simulated ticket into a much larger order.
- Two-sided book depth must be at least the greater of 25 USDT-equivalent per side or five times the accepted virtual ticket, measured inside 25 bps. The bridge spread must be no more than 5 bps and IRT spread no more than 30 bps. A symbol that cannot meet the target-size tolerance is blocked rather than simulated at an inflated size.
- Public exchangeInfo observed 2026-11-30: BTCIRT LOT_SIZE minQty=0.00000100 / stepSize=0.00000001; ETHIRT minQty=0.00001000 / stepSize=0.00000100; both report MIN_NOTIONAL=50,000 IRT. These values are dynamic and must be reread before any order. The returned MIN_NOTIONAL has applyToMarket=false; MARKET orders must separately satisfy MARKET_LOT_SIZE and the venue's current order semantics. quoteOrderQtyMarketAllowed=false, so the bot must not invent quoteOrderQty for IRT MARKET orders.
- This dynamic sizing is measurement-only. It does not allocate user capital, does not claim the account has sufficient free IRT, and does not create an order.

## Signal and measurement

- The IRT signal version is ema9-21-5m-rsi14-macd-recovery-irt-v2. It accepts either an EMA9/EMA21 continuation with bullish five-minute trend or a recovery above a rising EMA9 with improving MACD histogram; RSI is 45–72 and ATR percentage is 0.015%–1.0%.
- Data still requires 240 usable one-minute trade-derived candles, a fresh five-minute evaluation, no more than 75% no-trade share over the 60/240-minute windows, and valid exchange market rules.
- Markouts are measured 5, 15 and 60 minutes from the actual observation time, using the first complete real-trade candle at or after the horizon. No-trade carry-forward candles are excluded.
- Fee scenarios are 10, 20 and 40 bps per side. The confirmed account-level 40 bps/side is the relevant current baseline; 10/20 bps are sensitivity cases only. All markouts include modeled spread and latency. The read endpoint now also reports `performanceAtTargetSize`, excluding older virtual entries above the current 93,750-IRT ceiling so unlike ticket sizes are not silently mixed.
- This is not yet a full stop/target position simulator. It is not evidence that the IRT strategy has positive expectancy.

## Account and execution verification

- The signed account read previously confirmed accountType=SPOT, canTrade=true, and 40 bps Maker/Taker commissions; that check intentionally did not extract balances.
- A new daily read-only audit now checks whether balances[] contains the exact asset code IRT and whether its free amount is positive or zero. It never outputs or stores the amount. Until an actual positive IRT free balance is confirmed, IRT live entry sizing is not ready.
- The same audit does not prove signed POST /order permission. A negative-payload POST probe is diagnostic only and is not proof that a valid order would be accepted.
- The owner has granted standing BUY/SELL permission for Spot USDT and IRT markets without per-order confirmation. That permission is recorded in config/live-trading-mandate.json and docs/STANDING-LIVE-TRADING-MANDATE.md; it does not bypass the strategy, balance, market, risk, order-reconciliation or kill-switch gates.

## Status endpoints and rollout

- /market-data/irt-health — IRT trade-capture health.
- /market-data/irt-paper — latest signal and strict 60-minute net markout summary.
- The IRT D1 table is separate and already exists in the deployed tabdeal-mvp-shadow database. Do not apply a second copy of migration 0012_tabdeal_irt_local_paper_signals.sql.
- Do not expand beyond two IRT canaries until prospective after-cost results, account asset verification, execution reconciliation, stop/target lifecycle and independent risk caps justify it.
- Do not enable live orders from this canary. Live trading remains disabled until a strategy demonstrates positive net expectancy with controlled drawdown and the complete multi-asset executor passes its activation gates.


## Read-only account recheck — 2026-12-01

The scheduled account audit is being rerun after the latest strategy and execution review. It is restricted to signed GET requests for:
- `/account`: account type, trade flag, Maker/Taker commission fields, and only the presence/positive-or-zero status of the native IRT free-balance row.
- `/openOrders?symbol=PAXGUSDT`: open-order count only.
- `/order` with a fixed synthetic client order ID: verify the documented not-found response, without creating or changing an order.

No balance amount, order detail, or credential is persisted or logged. No POST, DELETE, transfer, withdrawal or deposit request is sent. A successful read audit is necessary evidence for account readiness, but does not prove that live order placement or strategy profitability is ready.

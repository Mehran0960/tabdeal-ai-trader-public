# Multi-venue Spot market universe discovery

**Status:** read-only public-data discovery. This is not a strategy signal or an execution router.

## Scope

The `domestic-exchange-market-shadow` Worker discovers Spot markets quoted in USDT or the Iranian Toman unit:
- Bitpin public market catalogue and all-market ticker feed.
- Nobitex global public market-stats feed.
- Tabdeal Spot `exchangeInfo`, restricted to Spot-enabled USDT and IRT markets.

Exir and Wallex are intentionally excluded from this Worker-side discovery because its current egress receives HTTP 403. Their public endpoints remain separately probed from GitHub Actions; a reviewed, authenticated ingestion bridge is required before those observations are written into the research database.

## Cadence and retention

- Discovery refresh has its own D1 cooldown of at least 25 minutes, even though the Worker cron runs every five minutes.
- Each discovery refresh makes four unauthenticated public GET requests (Bitpin markets, Bitpin tickers, Nobitex global stats, Tabdeal Spot exchangeInfo).
- Raw market observations and one run-status record per venue are retained for 30 days.
- Failed provider calls are recorded as failures; they never create synthetic active markets or fake volume.

## Quote units

- `USDT` is kept separate.
- Bitpin and Tabdeal `IRT` values are native Toman and are stored as `TOMAN`.
- Nobitex `RLS` values are stored with raw quote unit `RIAL`; quote-denominated turnover is divided by 10 only for the comparable Toman reference. Raw Rial values and the applied factor remain stored.
- No ranking or sum is produced across USDT and Toman groups.

## Interpreting turnover and cross-listings

The public Bitpin ticker response currently supplies price/change/time fields but no verified 24-hour turnover field in the normalized response. Tabdeal Spot `exchangeInfo` supplies listing status and trading filters, not a 24-hour all-market ticker. Nobitex public stats do provide `volumeSrc` and `volumeDst`; the comparison endpoint therefore labels Nobitex turnover as an *indicative reference*, not an exchange-neutral liquidity ranking.

The `crossListedForResearch` flag means at least two venues report an active listing for the same base asset and normalized quote unit. It does **not** mean the symbol is liquid enough to trade, fee-competitive, executable, legally available, or strategy-qualified.

## Execution boundary

This discovery layer does not collect every order book or historical candle. A discovered market must still pass:
1. recent trade activity and fresh closed-candle continuity;
2. valid two-sided order book, spread and depth checks at the intended size;
3. venue/account-specific fee and min-notional verification;
4. after-cost out-of-sample and prospective Paper strategy qualification;
5. portfolio risk, account balance, legal/custody and durable order-lifecycle gates.

No user balances are read. No private endpoints, API keys, orders, cancellations, transfers, or withdrawals are introduced.
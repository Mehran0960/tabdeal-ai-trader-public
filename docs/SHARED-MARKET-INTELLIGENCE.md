# Shared market intelligence contract

**Canonical source:** [`mofid-cross-asset-watch`](https://github.com/Mehran0960/mofid-ai-trader/tree/main/cloudflare/mofid-cross-asset-watch), maintained in the Mofid repository.  
**Consumer:** this repository's Tabdeal Spot and Professional/FAPI research runtimes.  
**Reviewed:** 10 December 2026.

## Shared domain, separate execution

Mofid and Tabdeal are not two unrelated market-analysis projects. They share one research domain and should consume one common macro/news/global-market context rather than maintain competing copies of the same feeds.

The central Worker supplies:
- global assets, FX, rates, commodities, volatility and crypto reference-market context;
- official macro releases and central-bank/economic calendars;
- international and Iranian economic/financial headlines with source and timestamp metadata;
- corroboration-aware descriptive event studies;
- optional AI-assisted event summaries and explicit source/freshness diagnostics.

Tabdeal retains its own venue-specific evidence and execution path: local Spot/FAPI prices, order books, trade tape, quote units, account permissions, fees/funding, available collateral, liquidation mechanics, exchange filters and order lifecycle.

Mofid retains its own Tehran-market catalogue, TSETMC/Mofid prices and breadth, local flow analysis, broker account/portfolio state, listed-instrument rules and broker order reconciliation.

## Existing connection

The canonical macro-context route for Tabdeal's decision research is a direct read-only service binding from `tabdeal-mvp-shadow` to `mofid-cross-asset-watch`. The FAPI Worker retains its own service binding for independent FAPI market-data research, but the MVP no longer depends on the FAPI last-run snapshot to obtain macro/news/calendar context. This prevents a stale FAPI cache from making otherwise fresh shared research appear degraded. Do not add a second Tabdeal macro-news collector or duplicate the primary feeds.

## Authority and quality rules

The shared context is a research annotation only. It must keep:
- `orderAuthorized = false`
- `liveTradingEnabled = false`
- no BUY/SELL instruction,
- no calibrated probability claim.

AI interpretation is optional and is not part of core data readiness. When AI fails, retain valid official headlines, quote context, calendar data and source health, mark `analysisAvailable = false`, expose `analysisStatus`, and return an empty interpreted-event list. Never infer event impacts from headlines without validated evidence.

The shared global regime may be displayed and used for hypothesis review, but it does not bypass local venue confirmation, after-cost strategy validation, risk checks or the current WAIT/no-trade gates.

## Operations

- Use the common Worker and its existing 15-minute bounded schedule; Tabdeal reads its latest snapshot through the direct service binding only when the dual-market Paper research scan runs.
- Keep the Tabdeal GitHub Actions automation pause intact; CI/manual checks remain separate from market collection and trading.
- Keep API credentials in Cloudflare/GitHub secret storage only.
- Do not persist private account information in the shared macro database.
- Do not deploy a strategy or enable live trading merely because the shared context becomes healthy.

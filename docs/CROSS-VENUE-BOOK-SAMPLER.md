# Bounded cross-venue Spot order-book research sampler

**Status:** read-only, top-five order-book research. It is not an execution router.

## Selection policy

Every sampler run is protected by a D1 cooldown of at least 25 minutes. To respect Cloudflare's per-invocation external subrequest and outgoing-connection limits, the sampler selects at most four cross-listed market groups per run:
- Up to one group with the largest Nobitex public quote-turnover reference for TOMAN and one for USDT (when available).
- Up to one group with the oldest or missing prior sample for TOMAN and one for USDT, rotating beyond the turnover shortlist.

Duplicate groups are sampled once. Each selected group is queried at every currently active venue from the latest public Spot universe snapshot. With three active venues, four groups produce at most 12 venue listings. Each listing causes one public order-book GET and one recent-trades GET, so the sampler makes at most 24 external requests per run. Fetch concurrency is capped at four.

The same Worker invocation also performs 15 existing base-market public requests and four universe-discovery requests. The combined worst case is therefore 43 external subrequests, leaving a seven-request margin below Cloudflare Free's documented 50 external subrequests per invocation. Exir and Wallex are excluded from this Worker-side collection because its egress returns HTTP 403; their public endpoints are tested separately from GitHub Actions rather than wasting Worker subrequests. The source of truth for the plan limit is Cloudflare's [Workers limits documentation](https://developers.cloudflare.com/workers/platform/limits/).

## Venue-specific public Spot order-book routes

- Bitpin: `/api/v1/mth/orderbook/{BASE}_{QUOTE}/?limit=50`.
- Nobitex: `/v3/orderbook/{BASE}USDT` or `/v3/orderbook/{BASE}IRT`. Its `RLS` market-stats quote is Rial; order-book symbols use the `IRT` API suffix and its raw quote depth is divided by 10 for Toman comparisons.
- Tabdeal: `/r/api/v1/depth?symbol={BASE}{QUOTE}&limit=5`.

Only public GET requests are made. Exir and Wallex remain outside this Worker collector because the Worker egress currently receives HTTP 403; their public data is still independently probed through GitHub Actions.

## Measurements

Each observation stores the venue and pair, capture/source timestamps, request latency/status, market/book status, best bid/ask, top-five quote depth on both sides, spread in basis points, raw quote unit and the applied comparison factor. The same sampling cycle also calls each venue's public recent-trades endpoint and stores response row count, latest trade timestamp, request latency/status and a separate error code. Failed, crossed or one-sided books are preserved as unavailable/invalid rather than repaired with another venue's values.

The freshness check uses the latest trade timestamp, normalizes Bitpin Unix-second timestamps (including fractional seconds) and Nobitex/Tabdeal millisecond timestamps to a common millisecond timeline, and marks data fresh only when the latest trade was within 180 seconds *before the book sample was captured* (allowing at most 30 seconds of future clock skew). This is a historical quality flag anchored to the sample time; the endpoint also reports the age of the sample and the latest trade at response time separately. Raw trade row counts are not used to compare activity across APIs with different response caps.

The `/books?hours=168` endpoint groups the latest observations by base asset and normalized quote unit and reports per-venue history coverage. It does not rank venues, estimate queue position, establish complete trade-tape coverage beyond the latest returned rows, compute a full book-walk at a configured order size, or include account-specific fees. A fresh public trade timestamp is a data-quality signal, not proof of fillability.

## Limits and safety

- At most 4 market groups per run (2 TOMAN, 2 USDT): at most 12 venue listings and 24 book/trade public GETs.
- Four concurrent venue request chains; a separate 25-minute D1 lock limits run frequency despite the Worker Cron running every five minutes.
- The combined worst-case external subrequest budget for base capture, universe discovery and sampling is 43 per invocation, below the Free-plan limit of 50.
- Book snapshots and run data are retained for 30 days.
- No private API, account balance, API key, order, cancellation, transfer, withdrawal or live-trading switch is used.
- `crossVenueBookReady` means at least two valid public books were sampled; it does not mean executable liquidity or profitable arbitrage.

## Research gates still required

Before any symbol is considered for Paper strategy tests, collect multiple days of comparable books and actual recent trades, verify market status and local candle continuity, verify per-account fees and market constraints, then model the complete order-book walk, slippage, latency and partial fills. Strategy promotion still requires untouched after-cost out-of-sample and prospective Paper validation.
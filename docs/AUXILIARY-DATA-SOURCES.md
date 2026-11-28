# Verified auxiliary data sources — Tabdeal Spot research

Status: **Tabdeal is authoritative for local market eligibility and executable prices; Binance and Kraken are optional external research/history sources; Alternative.me daily Bitcoin Fear & Greed is approved only as low-frequency context.** Bitycle is now the highest-priority candidate for licensed local OHLCV / Toman-market data, but no API access or data-use rights have been approved yet. No paid subscription or new API key is authorized by this document.

## Data roles — do not confuse context with execution

| Role | Source | Intended use | Status |
|---|---|---|---|
| Global Spot OHLCV/trades/depth | Binance Spot Market Data Only | Primary external research history and market structure | Already integrated and runner-tested |
| Independent Spot cross-check | Kraken Spot public REST/WebSocket | Cross-venue validation and independent historical check | Already integrated and runner-tested |
| Local executable market | Tabdeal Spot public API/book | Symbol availability, quote unit, spread, local depth and final local-price confirmation | Authoritative local venue; IRT meaning and depth sequence semantics remain unresolved |
| Local OHLCV / cross-exchange context | Bitycle Cap / Business API | Potential historical OHLCV, local Toman pairs, market metadata, bid/ask, volume, spread and depth | Candidate only; API key, pricing, coverage, retention and automated-research rights require written confirmation |
| Network/on-chain metrics | Coin Metrics Community API | Slow regime / network-flow context | Excluded from automation: Community data is non-commercial only |
| DeFi / stablecoin context | DefiLlama free API | Daily/weekly ecosystem TVL and stablecoin regime context | Excluded from automation pending written permission |
| Broad crypto sentiment | Alternative.me Fear & Greed API | Daily BTC-oriented sentiment context; never a stand-alone entry signal | PR #20 merged; initial push-triggered capture appended 3,217 daily observations across 106 monthly partitions; next scheduled event still needs verification |
| Independent asset metadata/market overview | CoinGecko Demo API | Asset identity, aggregate market-cap/volume sanity check; not local execution pricing | Optional; free Demo key required |
| Alternative asset metadata | CoinMarketCap Basic | Fallback metadata/market overview if CoinGecko coverage is inadequate | Redundant alternative; do not integrate both without a demonstrated need |
| Macro-economic series | FRED API | Slow macro regime context (rates/liquidity); not intraday entry timing | Later; free registration/API key required |
| Derivatives positioning | CoinGlass API | Optional futures OI/funding/liquidation context only; no derivatives trading | Deferred: paid API; lowest Hobbyist tier is limited to 4h interval and 30 requests/minute |

## One-off technical source probe — 2026-11-26

Run [45866076255](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45866076255) from GitHub Actions verified that Binance, Kraken, CoinGecko's public ping, Coin Metrics Community, DefiLlama and Alternative.me returned valid narrow response shapes. The one-off tests were diagnostic only. Because the current Coin Metrics Community and DefiLlama terms do not clear this intended automated trading use, those two sources are not in the scheduled probe list and are not used as strategy inputs. CoinGecko's full market-data API was not tested. Alternative.me is the only additional provider cleared for recurring context capture under its published commercial-attribution rule.

The daily collector was merged in [PR #20](https://github.com/Mehran0960/tabdeal-ai-trader-public/pull/20). Initial push-triggered capture [run 45867859878](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45867859878) succeeded on 2026-11-26: it returned 3,217 observations through 2026-11-26, appended all 3,217 into 106 monthly JSONL partitions, and preserved attribution. The daily cron (06:10 UTC) has not yet been independently observed; do not mark scheduled operation fully verified until an event=schedule run succeeds.

## Priority sources

### Already active — market data
- **Tabdeal Spot:** authoritative local source for eligible symbols, quote units, exchange filters, order books and final executable price checks. The public market endpoints currently support local metadata/depth/recent-trade capture; do not treat the capped recent-trades endpoint as a complete historical OHLCV feed.
- **Binance Spot Market Data Only:** official unauthenticated public endpoints include klines, trades/aggregate trades, depth, book ticker and exchange metadata. The public research pipeline already uses Spot USDT candles. See [official endpoint scope](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md).
- **Kraken Spot:** independent Spot market data for OHLC/trades/order-book cross-checking. Apply endpoint-specific rate limits and preserve Kraken's native symbols/units. See [official API reference](https://docs.kraken.com/api/).
- **Bitycle (priority investigation):** its public Cap Markets overview advertises historical OHLCV, exchange metadata, bid/ask, 24h volume, spread, liquidity/depth and Toman-based pairs across local and international exchanges. However, the currently exposed Markets endpoints we inspected document `/api/exchange/markets`, `/api/exchange/source_markets_frame` and `/api/exchange/market_sparklines`; the sparkline endpoint returns sampled price arrays for 24h/1w/1M/1y, not a documented full OHLC candle schema. The Business API requires an API key and directs developers to request access and plan details. Treat this as a potential data vendor only: first obtain written answers and a concrete endpoint/schema for full OHLCV (not just sampled sparklines), Tabdeal coverage, exact IRT/TMN/IRR units, history depth/granularity, timestamps, rate limits, uptime, retention/derived-use rights and price. Do not send credentials, subscribe or integrate before those terms are clear. Docs: https://docs.bitycle.com/ and https://docs.bitycle.com/cap/markets.

### Excluded pending data-use rights and approved low-frequency context
- **Coin Metrics Community (excluded pending rights):** a one-off endpoint/schema probe passed in run [45866076255](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45866076255). The Community tier is explicitly described as free for non-commercial use; this trading project must not use the data in scheduled collection or strategy features unless Coin Metrics confirms the intended use in writing. See [official API access terms](https://github.com/coinmetrics/product-docs/blob/master/docs/access-our-data/api/README.md) and [Community package limits](https://github.com/coinmetrics/product-docs/blob/master/docs/packages/coin-metrics-community-data.md). No recurring probe is enabled.
- **DefiLlama free API (excluded pending rights):** a one-off endpoint/schema probe passed and returned 3,285 daily rows in run [45866076255](https://github.com/Mehran0960/tabdeal-ai-trader-public/actions/runs/45866076255), but its current Terms grant personal, non-commercial access and restrict commercial copying/harvesting without prior written consent. Public API availability does not override those data-use terms. See [DefiLlama Terms of Use, clauses 7–8](https://defillama.com/terms). No recurring probe or strategy use is enabled.
- **Alternative.me Fear & Greed (approved for context capture):** public GET endpoint at https://api.alternative.me/fng/ returns daily 0–100 Bitcoin sentiment observations. The provider explicitly allows commercial use when the source is attributed next to any displayed data; it also prohibits presenting the index as its own service. Its methodology is a composite of volatility, momentum/volume, social activity, surveys, dominance and search trends, so it is correlated context, not independent confirmation or an entry signal. The page describes the current live index as Bitcoin-oriented. Respect the published 60 requests/minute limit and its daily update cadence. See [index methodology and attribution rule](https://alternative.me/crypto/fear-and-greed-index/) and [API documentation and terms](https://alternative.me/crypto/api/).

### Optional identity/market overview — no execution use
- **CoinGecko Demo:** free Demo access currently documents 100 calls/minute and 10,000 calls/month, but requires a registered Demo API key. Public unauthenticated access can have lower variable limits. Consider only if global symbol mapping, market-cap/volume or cross-source sanity checks offer material added value. Store any key only as a secret in the private operations repository; never in this public repository. See [official pricing and API FAQ](https://www.coingecko.com/en/api/pricing).
- **CoinMarketCap Basic:** official FAQ documents a free Basic tier with 15,000 monthly call credits and 65 endpoints. This is an alternative to CoinGecko, not a reason to pay for both. Use only if its coverage or ID mapping materially improves the current asset-universe screen. See [official API FAQ](https://coinmarketcap.com/api/faq/).

### Technically public, but excluded by data licence

- **Coinbase Exchange / Advanced Trade public market data:** the REST/WebSocket endpoints are technically public and some require no credentials, but Coinbase's current Market Data Terms of Use (last updated 2026-08-07) restrict use to personal/research purposes and prohibit using Market Data to develop, train, fine-tune, teach, validate, benchmark or otherwise improve AI/ML models, algorithms, agents or automated systems. They also prohibit redistributing Market Data/derived works externally without written consent. **Do not integrate Coinbase data into this bot's research or automated systems absent prior express written permission.** Official [Market Data Terms](https://www.coinbase.com/legal/market_data), especially clauses 2–3.5. This is a deliberate legal/terms exclusion, not a technical connectivity failure.

### Deferred / no paid spend yet
- **CoinGlass:** useful coverage includes open interest, funding, liquidations and Spot order-flow data, but access requires an API subscription; the official lowest Hobbyist plan is personal-use, 4h finest candle interval and 30 requests/minute. Derivatives metrics can be used to understand leverage/crowding risks, never as tradeable Spot prices or a direction command. Do not subscribe until a controlled ablation test shows incremental net benefit over free inputs. See [official API overview and plan table](https://docs.coinglass.com/reference/getting-started-with-your-api).
- Glassnode, CryptoQuant, Santiment and other paid providers remain **unapproved** until exact endpoints, data rights, cost, history depth, request limits and runner reachability are verified. Brand reputation alone is not a sufficient reason to pay.

## Social channels and Telegram — compliance gate

The following are **human-review leads only**, not verified or approved trading sources:
- Shayan Bakhtiari / Crypto Academy — [@ShayanFX_Crypto](https://t.me/ShayanFX_Crypto)
- Khaneh Mali Tosee — [main channel](https://t.me/khanemalii), [Crypto VIP channel](https://t.me/vipcryptokm)
- Cheragh — [@cheragh](https://t.me/cheragh), [signal product page](https://cheragh.com/crypto-signal)
- Bitycle — [@bityclecom](https://t.me/bityclecom); currently categorized as platform/content lead, not a verified signal stream
- Behrooz Ahmadi (owner-confirmed intended channel) — [@behroozahmadieco](https://t.me/behroozahmadieco); treat as macro/market commentary unless complete Spot-long calls are demonstrated

**Do not scrape, bulk collect, index, archive or aggregate Telegram public-channel messages for this AI/ML trading research.** Telegram's Bot Developer Terms prohibit using a bot to collect/aggregate public group or channel content to build datasets and AI/ML products. Telegram's API/content-licensing terms also restrict scraping/harvesting/indexing/aggregation and AI/ML use; the stated exception requires explicit, informed, affirmative and continuing consent from each relevant user for the specific content/context. A publicly visible channel is not itself a license to harvest its contents.

Permitted routes to evaluate, subject to terms and copyright review:
1. A provider-operated API or data export whose license explicitly permits automated collection, retention, analysis and this intended research use.
2. A direct signal feed from the provider under written permission and explicit data rights.
3. A user voluntarily submits an individual message to a bot after clear notice and explicit, active, revocable consent; this is not a workaround for bulk collection and does not itself establish the author's rights to redistribute the message.

Official terms: [Telegram Bot Developer Terms, section 4.3](https://telegram.org/tos/bot-developers); [Telegram Content Licensing and AI Scraping Terms](https://telegram.org/tos/content-licensing); [Telegram API Terms](https://core.telegram.org/api/terms). Re-check terms before implementation because they can change.

## Integration sequence

1. The Alternative.me daily FNG collector is implemented. Verify the first event=schedule run, then continue capturing the full daily history through its official public API; preserve attribution and append-only provenance, with historical features available only after a conservative 24-hour lag. It uses one unauthenticated GET and no API key.
2. For any metric used, document exact definition, asset coverage, units, frequency, historical depth, update latency, methodology changes, attribution and free-tier limitations.
3. Run an ablation study: baseline market-data strategy versus baseline plus exactly one context feature at a time. Use the existing fixed train/OOS/holdout split, global multiple-testing correction and realistic costs. Reject features that merely restate price/volume or fail to improve net outcome and drawdown.
4. Keep external data as research context. Confirm all eligible candidates on fresh Tabdeal Spot quotes and local order books; IRT remains disabled for execution until denomination/settlement are verified.
5. Do not add CoinGecko/CMC/FRED/CoinGlass secrets or paid subscriptions until a concrete evidence gap is identified and the owner opts into that specific additional dependency.

## Non-negotiable project boundary
- Spot only; long-only; no leverage, margin, futures, shorts, loans, withdrawals or transfers.
- Public repository stays credential-free; API keys, account data, private logs and Telegram account sessions never belong here.
- No data provider or channel is "trusted" merely because it is popular, paid, or well-known.
- No signal source creates an order. Paper and live promotion require the same independent evidence and risk gates as any other strategy.

## Failure isolation contract

- Provider adapters execute independently and report per-source health, freshness, completeness and schema validity. A failed provider cannot prevent another provider's collector from running.
- Binance history, Kraken cross-check/context, Alternative.me sentiment and any future licensed vendor feed are enrichment only. Tabdeal local market rules and a fresh local book remain the only venue-specific execution evidence.
- A missing source reduces only the analyses that require it. No fabricated candles, quote conversion, silent source substitution or hidden stale fallback is permitted.
- Bitycle remains optional until full OHLCV schema, exchange coverage, quote-unit semantics, history limits, rate limits, costs and data-use rights are confirmed in writing.

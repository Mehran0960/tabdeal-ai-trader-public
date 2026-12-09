# Owner mandate amendment — 2026-12-09

The owner explicitly confirmed that autonomous trading scope should cover all Tabdeal product families and active symbols genuinely supported by both the official API and the owner's account, not only Spot. This includes Spot, Special Margin / Professional Leverage, and other Tabdeal products if the exchange API and account actually support them.

This amendment:
- Authorizes autonomous BUY/SELL decision-making without routine per-order confirmation once the relevant product is separately activated.
- Requires dynamic discovery of the full supported market universe, with no arbitrary fixed symbol shortlist.
- Requires separate adapters, fee/funding models, account permission checks, collateral checks and deterministic risk gates per product.
- Does not authorize execution on other exchanges; their public data may be used for research only.
- Does not authorize wallet transfers, deposits, withdrawals or API permission changes.
- Does not authorize unsupported symbols, product directions or unverified trading mechanics.
- Preserves the existing risk limits: 0.25% planned loss per entry, 20% gross exposure, 2% daily-loss stop and 20% portfolio drawdown stop.
- Keeps `automaticLiveTradingEnabled=false`. Strategy qualification, account availability, product-specific execution, collateral, fees/funding, liquidation/stop semantics and complete order lifecycle must all pass before live activation.

The historical FAPI audit found zero available USDT collateral despite positive wallet/margin balances. This is an unresolved blocker, not permission to move funds or submit a test order.

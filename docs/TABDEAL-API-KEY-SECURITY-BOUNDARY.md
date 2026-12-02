# Tabdeal API key security boundary

**Last verified with support:** 2026-12-02  
**Scope:** credential handling and the boundary between read-only operation and future Spot execution.

## What support confirmed

Tabdeal support stated that:
- all active API keys have access to all API features;
- there is no IP restriction on the API keys.

This answer does not establish that every API function has identical legal or account-level consequences, nor does it clarify withdrawal permissions. Until Tabdeal gives a more precise permission matrix, the system must treat an API key as potentially full-capability. In particular, do not label it "read-only" merely because the currently deployed code only performs GET requests.

## Current repository and deployment boundary

- Cloudflare Worker secret bindings exist for the Tabdeal API key and API secret. Secret values were not read or printed during the audit.
- The deployed \`tabdeal-mvp-shadow\` Worker uses signed GET requests for account/balance diagnostics. The inspected Worker source does not import the standalone \`src/tabdeal-spot-execution.js\` adapter.
- The standalone execution adapter contains signed POST/DELETE builders, but its defaults are \`liveTradingEnabled: false\` and \`killSwitch: true\`. Its unit tests assert that default submission does not call the network.
- The production Worker remains Paper/Shadow only. This document does not enable any order route or change Cloudflare secret values.

## Mandatory handling rules

1. Keep the key and secret only in Cloudflare Worker Secrets. Do not put them in source files, \`.env\` files committed to Git, GitHub Actions secrets, artifacts, CI logs, screenshots, chat messages, or external data providers.
2. Do not rely on IP allowlisting as a security control; support says it is not available.
3. Do not treat key possession as proof of read-only permission. Assume a compromised key could invoke more API features than the deployed code currently uses.
4. Never log request signatures, authorization headers, raw credential values, or signed query strings.
5. Keep public market-data ingestion unauthenticated and separate from account credentials. Historical OHLCV, recent public trades, and public depth collection do not need the account key.
6. Keep the order execution adapter out of the deployed Worker until the strategy, market data, order-book recovery, balances, risk allocator, lifecycle, kill switch, and separate release review all pass.
7. If a key or secret is suspected to have been exposed, revoke it at Tabdeal, create a replacement, update only the Cloudflare Secret binding, and verify the replacement through a read-only diagnostic. Do not merely delete the local copy and assume the exchange-side credential is invalidated.

## Consequences for future live release

Because there is no IP restriction and per-key feature scoping has not been documented, the future release must not depend on network allowlisting or assume that a "read-only API key" can be created. Before any live order is considered:
- obtain written clarification from Tabdeal on whether account keys can be restricted to read-only and whether any withdrawal-related API scopes exist;
- review exactly which private endpoints the application can call and enforce a small, allowlisted set in code;
- keep live submission disabled by default, with a separate release decision, a tested kill switch, durable order reconciliation, and strict per-order/portfolio risk caps;
- consider a separate low-balance trading account/subaccount only if Tabdeal supports it and the account/legal constraints are independently checked. This is a future design option, not an instruction to move funds.

## Non-actions in this audit

No API key or secret value was read, copied, rotated, or disclosed. No account permission was changed. No order, cancellation, deposit, withdrawal, or transfer was made. Live trading remains disabled.

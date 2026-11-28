# Tabdeal Cloudflare read-only authentication diagnostic

This diagnostic verifies that the **Cloudflare Worker runtime** can use its own Tabdeal API secrets to perform exactly one signed `GET /account` request.

## Required Worker secrets

The Worker must have all three secrets configured in its Production environment:

- `TABDEAL_API_KEY`
- `TABDEAL_API_SECRET`
- `TABDEAL_DIAGNOSTIC_TOKEN`

The first two are the existing Tabdeal credentials. The third is a separate, high-entropy random bearer token used only to protect the diagnostic endpoint. Do not reuse the exchange API key or secret as this token. Never put any of these values in source control, URLs, query strings, screenshots, or logs.

## Invocation

After the code is reviewed, merged, and deliberately deployed, call:

`GET /internal/diagnostics/tabdeal-auth`

with header:

`Authorization: Bearer <TABDEAL_DIAGNOSTIC_TOKEN>`

The route rejects query strings and unauthenticated requests. It returns only whether the credentials are present, HTTP status, `accountType`, and `canTrade`. It does not return or log balances, individual assets, order details, API credentials, or the upstream response body.

## Safety boundary

- One signed `GET /account` only.
- No D1 reads or writes.
- No order placement, cancellation, transfer, or withdrawal.
- No automatic retry.
- A successful GET confirms read access only; it does **not** prove that `POST /order` is permitted.
- The diagnostic route must remain protected by the separate bearer token.
- This diagnostic does not enable or change live trading.

Do not deploy until the PR is reviewed and the current D1/quota and Worker deployment state are checked. After deployment, set the three Production secrets and invoke the endpoint manually from a trusted environment. Do not share the bearer token in chat.

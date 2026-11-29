# Tabdeal BTCUSDT Spot SELL runbook

## Purpose

This is a manually initiated, one-order liquidation path for BTC already available in the Tabdeal Spot account. It is separate from strategy automation and does not enable automatic trading.

The project-wide standing authorization for autonomous BUY and SELL decisions is recorded in [STANDING-LIVE-TRADING-MANDATE.md](STANDING-LIVE-TRADING-MANDATE.md). The manual confirmation steps below are retained only because this is a legacy one-shot full-balance liquidation utility; they are not a requirement for each order placed by the future autonomous engine. The standing mandate does not activate that engine while strategy and execution gates remain unmet.

## Preview first — no order is submitted

1. Open the repository's **Actions** tab.
2. Select **Tabdeal controlled BTCUSDT Spot SELL**.
3. Choose **Run workflow** on the `main` branch.
4. Keep **confirm_live_sell** unchecked and leave **confirmed_quantity** blank.
5. Open the run summary and record the exact `preflight.sellQuantity` value.

This preview performs authenticated read-only account and open-order reads plus public market-data reads. It does not submit, cancel, transfer or withdraw anything.

## Execute one explicitly confirmed SELL

Only after deciding to sell the entire currently free BTC balance:

1. Run the same workflow again on `main`.
2. Check **confirm_live_sell**.
3. Enter the exact `sellQuantity` returned by the immediately preceding preview in **confirmed_quantity**. Do not round it or type the approximate portfolio balance.
4. Start the workflow and inspect its run summary and Tabdeal order status.

The executor fetches the account and order book again immediately before the order. It sends a single BTCUSDT Spot **LIMIT SELL** only if the newly computed sell quantity exactly matches the manually confirmed value. If the balance changed, BTC is locked, an existing BTCUSDT order is open, market depth/spread/filter checks fail, or credentials are missing, execution halts without submitting an order.

## Exact safety boundaries

- Scope: BTCUSDT Spot SELL only; no shorting, margin, futures, leverage, withdrawals or transfers.
- Quantity: the entire **free** BTC balance rounded down to the exchange LOT_SIZE step. This workflow does not support partial-quantity sales.
- Price: marketable LIMIT price is bounded to at most 50 bps below the freshly observed best bid. It is not a guaranteed fill; the order may remain open or be partially filled.
- Open orders: any existing BTCUSDT open order blocks execution. The workflow never cancels an order to make room.
- Idempotency: each GitHub Actions run has a unique client order ID and permanent Git reference lock. A replay of the same run cannot submit a second SELL.
- Uncertain submission: no automatic retry is sent. Check the exchange order status before taking any further action.
- Secret handling: credentials are read from the repository's GitHub Actions Secrets and are not printed to logs.
- Trigger: manual `workflow_dispatch` or a short-lived one-time authorization marker committed to `main`. No cron, pull-request or automatic signal trigger can sell BTC. The one-time marker is deleted before the exchange executor runs.

## Important

A successful workflow run does not necessarily mean the order is fully filled. Read the `result`, exchange order ID, order status, executed BTC quantity and cumulative USDT proceeds. If status is `NEW` or `PARTIALLY_FILLED`, the remaining quantity is still exposed to market movement and must be reconciled in Tabdeal before another run.


## One-time owner authorization trigger

The workflow also accepts a short-lived, single-use authorization marker committed at `ops/tabdeal-btc-live-sell.authorize`. Its format is:

`SELL_ALL_FREE_BTC|<numeric_execution_id>|<expiry_unix_seconds>`

The runner validates the expiry (maximum 15 minutes), consumes/deletes the marker using its scoped Actions token **before** calling the exchange executor, and uses the execution ID as the stable idempotency key. The marker contains no portfolio quantity. Instead, the live executor reads the current free BTC balance, rounds down to the exchange LOT_SIZE, and sells that newly calculated amount only if all current account, open-order, book, spread and filter gates pass. A duplicated/replayed event cannot submit a second SELL under that execution ID.

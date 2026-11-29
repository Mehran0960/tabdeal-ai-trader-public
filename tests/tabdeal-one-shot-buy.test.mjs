import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {
  ONE_SHOT_SYMBOL,
  ONE_SHOT_QUOTE_AMOUNT,
  buildOneShotClientOrderId,
  buildOneShotLockRef,
  runTabdealOneShotBuy,
  claimOneShotExecutionLock,
  safeOneShotSummary
} from "../scripts/tabdeal-one-shot-buy.mjs";

const apiKey = "unit-test-api-key";
const apiSecret = "unit-test-api-secret";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {"content-type": "application/json"}
  });
}
function validExchangeInfo(overrides = {}) {
  return [{
    symbol: "BTCUSDT",
    tabdealSymbol: "BTC_USDT",
    status: "TRADING",
    baseAsset: "BTC",
    quoteAsset: "USDT",
    orderTypes: ["LIMIT", "MARKET"],
    isSpotTradingAllowed: true,
    isMarginTradingAllowed: false,
    quoteOrderQtyMarketAllowed: true,
    permissions: ["SPOT"],
    filters: [
      {filterType: "MIN_NOTIONAL", minNotional: "0.5", applyToMarket: true},
      {filterType: "MARKET_LOT_SIZE", minQty: "0.000001", maxQty: "100", stepSize: "0.000001"}
    ],
    ...overrides
  }];
}
function validLimitExchangeInfo({minNotional = "1.0", stepSize = "0.00000100"} = {}) {
  return validExchangeInfo({
    quoteOrderQtyMarketAllowed: false,
    filters: [
      {filterType: "MIN_NOTIONAL", minNotional, applyToMarket: false},
      {filterType: "LOT_SIZE", minQty: stepSize, maxQty: "100", stepSize},
      {filterType: "PRICE_FILTER", minPrice: "0.01", maxPrice: "10000000", tickSize: "0.01"}
    ]
  });
}

function validDepth(overrides = {}) {
  return {
    lastUpdateId: 123,
    bids: [["89999", "2"]],
    asks: [["90000", "2"]],
    ...overrides
  };
}
function validAccount(overrides = {}) {
  return {
    accountType: "SPOT",
    makerCommission: 40,
    takerCommission: 40,
    canTrade: true,
    permissions: ["SPOT"],
    balances: [{asset: "USDT", free: "1.60000000", freeze: "0"}],
    ...overrides
  };
}
function filledOrder(clientId = buildOneShotClientOrderId("12345"), quoteAmount = "1.50000000") {
  return {
    symbol: "BTCUSDT",
    orderId: 7001,
    clientOrderId: clientId,
    price: "0",
    origQty: "0.00001111",
    executedQty: "0.00001111",
    cummulativeQuoteQty: quoteAmount,
    status: "FILLED",
    type: "MARKET",
    side: "BUY",
    fills: [{
      price: "90000",
      qty: "0.00001111",
      commission: "0.00000001",
      commissionAsset: "BTC"
    }]
  };
}
function makeFetch({
  exchangeInfo = validExchangeInfo(),
  depth = validDepth(),
  account = validAccount(),
  openOrders = [],
  priorOrderStatus = 404,
  priorOrderBody = {code: 1204, msg: "Order not found"},
  postStatus = 200,
  postBody = filledOrder(),
  postThrows = false,
  recoveredOrder = null,
  recoverAfterPost = false
} = {}) {
  const calls = [];
  let postAttempted = false;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = String(init.method || "GET").toUpperCase();
    calls.push({url, method, init});
    if (method === "POST") {
      postAttempted = true;
      if (postThrows) throw new Error("simulated network uncertainty");
      return jsonResponse(postBody, postStatus);
    }
    if (url.pathname.endsWith("/exchangeInfo")) return jsonResponse(exchangeInfo);
    if (url.pathname.endsWith("/depth")) return jsonResponse(depth);
    if (url.pathname.endsWith("/account")) return jsonResponse(account);
    if (url.pathname.endsWith("/openOrders")) return jsonResponse(openOrders);
    if (url.pathname.endsWith("/order")) {
      if (recoveredOrder && (!recoverAfterPost || postAttempted)) return jsonResponse(recoveredOrder);
      return jsonResponse(priorOrderBody, priorOrderStatus);
    }
    throw new Error("unexpected_test_request " + method + " " + url.pathname);
  };
  return {fetchImpl, calls};
}
function signedBodyParams(call) {
  const body = new URLSearchParams(call.init.body);
  const signature = body.get("signature");
  body.delete("signature");
  const expected = createHmac("sha256", apiSecret).update(body.toString(), "utf8").digest("hex");
  assert.equal(signature, expected);
  return new URLSearchParams(call.init.body);
}

test("requires explicit manual workflow confirmation before any network call", async () => {
  const {fetchImpl, calls} = makeFetch();
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: false, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "explicit_workflow_confirmation_missing");
  assert.equal(report.orderSubmitted, false);
  assert.equal(calls.length, 0);
});

test("accepts requested quote budgets both above and below the 1.5 USDT reference", async () => {
  const cases = [
    {quoteAmount: "2.25000000", freeUsdt: "2.30000000"},
    {quoteAmount: "0.80000000", freeUsdt: "0.80400000"}
  ];
  for (const [index, item] of cases.entries()) {
    const {fetchImpl, calls} = makeFetch({
      account: validAccount({balances: [{asset: "USDT", free: item.freeUsdt, freeze: "0"}]}),
      postBody: filledOrder(undefined, item.quoteAmount)
    });
    const report = await runTabdealOneShotBuy({
      claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
      apiKey, apiSecret, confirm: true, runId: String(12350 + index),
      quoteAmount: item.quoteAmount, fetchImpl
    });
    assert.equal(report.result, "order_filled_reconciled");
    assert.equal(report.preflight.quoteOrderQty, item.quoteAmount);
    assert.equal(report.preflight.maxQuoteNotional, Number(item.quoteAmount));
    assert.ok(report.preflight.estimatedTotalDebitQuote <= report.preflight.maxTotalDebitQuote);
    const post = calls.find(call => call.method === "POST");
    assert.ok(post);
    const params = signedBodyParams(post);
    assert.equal(params.get("quoteOrderQty"), item.quoteAmount);
    assert.equal(calls.filter(call => call.method === "POST").length, 1);
  }
});

test("venue minimum above 1.5 USDT does not block an explicitly larger requested budget", async () => {
  const info = validExchangeInfo();
  info[0].filters[0].minNotional = "1.51";
  const {fetchImpl, calls} = makeFetch({
    exchangeInfo: info,
    account: validAccount({balances: [{asset: "USDT", free: "1.70000000", freeze: "0"}]}),
    postBody: filledOrder(undefined, "1.60000000")
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12360",
    quoteAmount: "1.60000000", fetchImpl
  });
  assert.equal(report.result, "order_filled_reconciled");
  assert.equal(report.preflight.quoteOrderQty, "1.60000000");
  assert.equal(report.preflight.minNotional, 1.51);
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
});

test("rejects malformed or non-positive quote budgets before any exchange call", async () => {
  for (const quoteAmount of ["0", "-1", "1e2", "abc", "1.000000001"]) {
    const {fetchImpl, calls} = makeFetch();
    const report = await runTabdealOneShotBuy({
      claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
      apiKey, apiSecret, confirm: true, runId: "12349", quoteAmount, fetchImpl
    });
    assert.equal(report.result, "quote_amount_invalid");
    assert.equal(report.orderSubmitted, false);
    assert.equal(calls.length, 0);
  }
});

test("sends one BTCUSDT quote-sized market buy using the default quote budget", async () => {
  const {fetchImpl, calls} = makeFetch();
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "order_filled_reconciled");
  assert.equal(report.orderSubmitted, true);
  assert.equal(report.order.symbol, ONE_SHOT_SYMBOL);
  assert.equal(report.order.status, "FILLED");
  assert.equal(report.order.cumulativeQuoteQuantity, report.preflight.quoteOrderQty);
  const exchangeInfoCall = calls.find(call => call.url.pathname.endsWith("/exchangeInfo"));
  assert.ok(exchangeInfoCall);
  assert.equal(exchangeInfoCall.url.search, "");
  const openOrdersCall = calls.find(call => call.url.pathname.endsWith("/openOrders"));
  assert.equal(openOrdersCall.url.searchParams.get("tabdealSymbol"), "BTC_USDT");
  const lookupCalls = calls.filter(call => call.url.pathname.endsWith("/order") && call.method === "GET");
  assert.ok(lookupCalls.length >= 1);
  assert.ok(lookupCalls.every(call => call.url.searchParams.get("tabdealSymbol") === "BTC_USDT"));
  const posts = calls.filter(call => call.method === "POST");
  assert.equal(posts.length, 1);
  const params = signedBodyParams(posts[0]);
  assert.equal(params.get("tabdealSymbol"), "BTC_USDT");
  assert.equal(params.has("symbol"), false);
  assert.equal(params.get("side"), "BUY");
  assert.equal(params.get("type"), "MARKET");
  assert.equal(params.get("quoteOrderQty"), report.preflight.quoteOrderQty);
  assert.equal(params.get("newClientOrderId"), buildOneShotClientOrderId("12345"));
  assert.equal(params.has("quantity"), false);
  assert.equal(report.automaticRetry, false);
  assert.equal(report.sellOrderSent, false);
  assert.equal(report.cancellationSent, false);
  assert.equal(report.withdrawalOrTransferSent, false);
});

test("uses the requested quote budget and rounds LIMIT quantity down to LOT_SIZE", async () => {
  const {fetchImpl, calls} = makeFetch({
    exchangeInfo: validLimitExchangeInfo(),
    depth: validDepth({
      bids: [["61400.00", "1"]],
      asks: [["61463.50", "2"]]
    }),
    postBody: {
      ...filledOrder(),
      price: "61494.23",
      origQty: "0.00002400",
      executedQty: "0.00002400",
      cummulativeQuoteQty: "1.47586152",
      type: "LIMIT"
    }
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "order_filled_reconciled");
  assert.equal(report.preflight.type, "LIMIT");
  assert.equal(report.preflight.requestedQuoteAmount, ONE_SHOT_QUOTE_AMOUNT);
  assert.equal(report.preflight.quantity, "0.00002400");
  assert.ok(report.preflight.estimatedQuoteNotional > 1);
  assert.ok(report.preflight.estimatedQuoteNotional <= 1.5);
  assert.equal(report.preflight.maxQuoteNotional, 1.5);
  assert.equal(report.preflight.maxTotalDebitQuote, 1.506);
  assert.ok(report.preflight.estimatedTotalDebitQuote <= report.preflight.maxTotalDebitQuote);
  assert.equal(report.preflight.commissionBps, 40);
  assert.equal(report.preflight.quantityRoundedDownToLotStep, true);
  const post = calls.find(call => call.method === "POST");
  assert.ok(post);
  const params = signedBodyParams(post);
  assert.equal(params.get("type"), "LIMIT");
  assert.equal(params.has("quoteOrderQty"), false);
  assert.equal(params.get("price"), report.preflight.price);
  assert.equal(params.get("quantity"), report.preflight.quantity);
  assert.ok(Number(params.get("price")) * Number(params.get("quantity")) <= 1.5);
  assert.ok(report.preflight.estimatedTotalDebitQuote <= report.preflight.maxTotalDebitQuote);
  assert.equal(params.get("timeInForce"), null);
});

test("blocks if free USDT cannot cover the requested quote budget plus commission", async () => {
  const {fetchImpl, calls} = makeFetch({
    exchangeInfo: validLimitExchangeInfo(),
    depth: validDepth({
      bids: [["61400.00", "1"]],
      asks: [["61463.50", "2"]]
    }),
    account: validAccount({balances: [{asset: "USDT", free: "1.50000000", freeze: "0"}]})
  });
  let lockAttempts = 0;
  const report = await runTabdealOneShotBuy({
    claimLock: async () => {
      lockAttempts += 1;
      return {claimed: true, result: "test_lock_claimed"};
    },
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "preflight_blocked");
  assert.equal(report.reason, "free_usdt_insufficient_for_quote_budget_and_fees");
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
  assert.equal(lockAttempts, 0);
});

test("blocks when rounding down would leave a LIMIT order below the exchange minimum", async () => {
  const {fetchImpl, calls} = makeFetch({
    exchangeInfo: validLimitExchangeInfo({minNotional: "1.50"}),
    depth: validDepth({bids: [["61400.00", "1"]], asks: [["61463.50", "2"]]})
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "preflight_blocked");
  assert.equal(report.reason, "rounded_limit_order_still_below_venue_minimum");
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});

test("rounds high-precision LIMIT quantity down within the requested quote budget", async () => {
  const highPrecisionInfo = validLimitExchangeInfo({minNotional: "1.0", stepSize: "0.0000000000000001"});
  highPrecisionInfo[0].filters = [
    {filterType: "MIN_NOTIONAL", minNotional: "1.00000000", applyToMarket: false},
    {filterType: "LOT_SIZE", minQty: "0.0000000000000001", maxQty: "100", stepSize: "0.0000000000000001"},
    {filterType: "PRICE_FILTER", minPrice: "0.0000000000000001", maxPrice: "10000000", tickSize: "0.0000000000000001"}
  ];
  const {fetchImpl, calls} = makeFetch({
    exchangeInfo: highPrecisionInfo,
    postBody: {
      ...filledOrder(),
      price: "90045.0000000000000000",
      origQty: "0.0000166583374979",
      executedQty: "0.0000166583374979",
      cummulativeQuoteQty: "1.50000000",
      type: "LIMIT"
    }
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "order_filled_reconciled");
  assert.equal(report.preflight.type, "LIMIT");
  assert.equal(report.preflight.quantity, "0.0000166583374979");
  assert.ok(report.preflight.estimatedQuoteNotional >= 1.49);
  assert.ok(report.preflight.estimatedQuoteNotional <= 1.5);
  assert.ok(report.preflight.estimatedTotalDebitQuote <= report.preflight.maxTotalDebitQuote);
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
});

test("handles high-precision venue tick and lot filters using exact decimal arithmetic", async () => {
  const highPrecisionInfo = validLimitExchangeInfo();
  highPrecisionInfo[0].filters = [
    {filterType: "MIN_NOTIONAL", minNotional: "0.5", applyToMarket: false},
    {filterType: "LOT_SIZE", minQty: "0.0000000000000001", maxQty: "100", stepSize: "0.0000000000000001"},
    {filterType: "PRICE_FILTER", minPrice: "0.0000000000000001", maxPrice: "10000000", tickSize: "0.0000000000000001"}
  ];
  const {fetchImpl, calls} = makeFetch({
    exchangeInfo: highPrecisionInfo,
    postBody: {
      ...filledOrder(),
      price: "90045.0000000000000000",
      origQty: "0.0000166583374979",
      executedQty: "0.0000166583374979",
      cummulativeQuoteQty: "1.50000000",
      type: "LIMIT"
    }
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "order_filled_reconciled");
  assert.equal(report.preflight.type, "LIMIT");
  assert.ok(report.preflight.estimatedQuoteNotional >= 1);
  assert.ok(report.preflight.estimatedQuoteNotional <= report.preflight.maxQuoteNotional);
  assert.ok(report.preflight.estimatedTotalDebitQuote <= report.preflight.maxTotalDebitQuote);
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
});

test("blocks when the account does not expose commission rates needed for an all-in balance cap", async () => {
  const {fetchImpl, calls} = makeFetch({
    account: validAccount({makerCommission: undefined, takerCommission: undefined})
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "preflight_blocked");
  assert.equal(report.reason, "account_spot_commission_rate_unavailable");
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});

test("aborts before POST when free USDT is below the requested quote budget", async () => {
  const {fetchImpl, calls} = makeFetch({
    account: validAccount({balances: [{asset: "USDT", free: "1.49999999", freeze: "0"}]})
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "preflight_blocked");
  assert.equal(report.reason, "free_usdt_below_quote_budget");
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});

test("aborts before POST when the venue minimum exceeds the requested quote budget", async () => {
  const info = validExchangeInfo();
  info[0].filters[0].minNotional = "1.51";
  const {fetchImpl, calls} = makeFetch({exchangeInfo: info});
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "preflight_blocked");
  assert.equal(report.reason, "min_notional_exceeds_quote_budget_or_missing");
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});

test("aborts before POST when existing BTCUSDT open orders are present", async () => {
  const {fetchImpl, calls} = makeFetch({openOrders: [{orderId: 77, symbol: "BTCUSDT"}]});
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "preflight_blocked");
  assert.equal(report.reason, "existing_btcusdt_open_orders_present");
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});

test("aborts before POST when spread exceeds the configured execution ceiling", async () => {
  const {fetchImpl, calls} = makeFetch({
    depth: validDepth({bids: [["89000", "2"]], asks: [["90000", "2"]]})
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "preflight_blocked");
  assert.equal(report.reason, "spread_above_limit");
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});

test("rejects a valid order once and never retries a 4xx response", async () => {
  const {fetchImpl, calls} = makeFetch({
    postStatus: 400,
    postBody: {code: -1013, msg: "Filter failure"}
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "order_rejected_no_retry");
  assert.equal(report.orderSubmitted, false);
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
});

test("reconciles an uncertain POST once and never repeats the order request", async () => {
  const {fetchImpl, calls} = makeFetch({
    postThrows: true,
    priorOrderStatus: 404,
    priorOrderBody: {code: 1204, msg: "Order not found"}
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "post_outcome_unknown_halt_no_retry");
  assert.equal(report.orderSubmitted, "unknown");
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
});

test("reuses the same client order ID on rerun and does not duplicate a prior order", async () => {
  const {fetchImpl, calls} = makeFetch({recoveredOrder: filledOrder()});
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "existing_order_reconciled_no_resubmit");
  assert.equal(report.orderSubmitted, false);
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});


test("halts when this specific workflow run has already claimed its execution lock", async () => {
  const {fetchImpl, calls} = makeFetch();
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: false, result: "one_shot_execution_already_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "one_shot_execution_already_claimed");
  assert.equal(report.orderSubmitted, false);
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
});

test("reconciles an HTTP 5xx by client ID without repeating POST", async () => {
  const {fetchImpl, calls} = makeFetch({
    postStatus: 500,
    postBody: {message: "server error"},
    recoveredOrder: filledOrder(),
    recoverAfterPost: true
  });
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  assert.equal(report.result, "reconciled_after_server_error");
  assert.equal(report.orderSubmitted, true);
  assert.equal(report.order.status, "FILLED");
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
});

test("claims one execution lock per workflow run, while blocking a rerun of the same run", async () => {
  const calls = [];
  const createdRefs = new Set();
  const fetchImpl = async (url, init = {}) => {
    const method = String(init.method || "GET").toUpperCase();
    const urlValue = String(url);
    calls.push({url: urlValue, method, init});
    if (method === "GET") {
      const tag = decodeURIComponent(urlValue.split("/git/ref/tags/")[1] || "");
      return createdRefs.has(tag) ? new Response("exists", {status: 200}) : new Response("not found", {status: 404});
    }
    if (method === "POST") {
      const payload = JSON.parse(init.body);
      const tag = payload.ref.split("/").at(-1);
      if (createdRefs.has(tag)) return jsonResponse({message: "already exists"}, 422);
      createdRefs.add(tag);
      return jsonResponse({ref: payload.ref}, 201);
    }
    throw new Error("unexpected method");
  };

  const first = await claimOneShotExecutionLock({
    token: "unit-test-token", repository: "owner/repo", commitSha: "a".repeat(40),
    runId: "12345", fetchImpl
  });
  const rerun = await claimOneShotExecutionLock({
    token: "unit-test-token", repository: "owner/repo", commitSha: "a".repeat(40),
    runId: "12345", fetchImpl
  });
  const nextRun = await claimOneShotExecutionLock({
    token: "unit-test-token", repository: "owner/repo", commitSha: "a".repeat(40),
    runId: "12346", fetchImpl
  });

  assert.equal(first.claimed, true);
  assert.equal(rerun.claimed, false);
  assert.equal(rerun.result, "one_shot_execution_already_claimed");
  assert.equal(nextRun.claimed, true);
  const created = calls.filter(call => call.method === "POST").map(call => JSON.parse(call.init.body).ref);
  assert.deepEqual(created, [
    buildOneShotLockRef("12345"),
    buildOneShotLockRef("12346")
  ]);
  assert.notEqual(created[0], created[1]);
});

test("builds distinct client IDs and execution lock refs for different workflow runs", () => {
  assert.notEqual(buildOneShotClientOrderId("12345"), buildOneShotClientOrderId("12346"));
  assert.notEqual(buildOneShotLockRef("12345"), buildOneShotLockRef("12346"));
  assert.equal(buildOneShotClientOrderId("12345"), "t1shot-btcusdt-12345");
  assert.throws(() => buildOneShotClientOrderId("bad-run-id"), /workflow_run_id_invalid/);
  assert.throws(() => buildOneShotLockRef(""), /workflow_run_id_invalid/);
});

test("safe summary never exposes API credentials", async () => {
  const {fetchImpl} = makeFetch();
  const report = await runTabdealOneShotBuy({
    claimLock: async () => ({claimed: true, result: "test_lock_claimed"}),
    apiKey, apiSecret, confirm: true, runId: "12345", fetchImpl
  });
  const summary = JSON.stringify(safeOneShotSummary(report));
  assert.equal(summary.includes(apiKey), false);
  assert.equal(summary.includes(apiSecret), false);
});

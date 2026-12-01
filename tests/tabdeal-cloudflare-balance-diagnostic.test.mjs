import test from "node:test";
import assert from "node:assert/strict";
import {
  runTabdealCloudflareReadOnlyBalanceDiagnostic,
  processTabdealBalanceDiagnosticOneShot
} from "../workers/tabdeal-mvp-shadow/index.js";

const env = {TABDEAL_API_KEY: "test-key-not-real", TABDEAL_API_SECRET: "test-secret-not-real"};
const nowMs = 1_798_000_000_000;

function response(payload, status = 200) {
  return new Response(JSON.stringify(payload), {status, headers: {"content-type": "application/json"}});
}

function mockFetch(accountPayload, {
  accountStatus = 200,
  funding = {
    USDT: {asset: "USDT", free: "0", freeze: "0"},
    IRT: {asset: "IRT", free: "0", freeze: "0"}
  },
  fundingStatus = 200
} = {}) {
  const calls = [];
  const fetchImpl = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    calls.push({url: url.toString(), options});
    if (url.pathname.endsWith("/account")) return response(accountPayload, accountStatus);
    if (url.pathname.endsWith("/asset/get-funding-asset")) {
      const asset = url.searchParams.get("asset");
      return response(funding[asset] ?? {asset, free: "0", freeze: "0"}, fundingStatus);
    }
    throw new Error("unexpected_test_endpoint");
  };
  return {fetchImpl, calls};
}

test("read-only diagnostic reports Spot and funding balances separately and their combined totals", async () => {
  const {fetchImpl, calls} = mockFetch({accountType: "SPOT", balances: [
    {asset: "BTC", free: "0.123", freeze: "0", locked: "0"},
    {asset: "USDT", free: "12.30000000", freeze: "0.70000000", locked: "0"},
    {asset: "IRT", free: "2500000", freeze: "35000", locked: "0"}
  ]}, {
    funding: {
      USDT: {asset: "USDT", free: "1.25", freeze: "0.25"},
      IRT: {asset: "IRT", free: "3000", freeze: "0"}
    }
  });
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.status, "signed_account_balances_confirmed");
  assert.deepEqual(result.assets.USDT, {
    status: "verified", asset: "USDT", quoteUnit: "USDT",
    free: "12.3", freeze: "0.7", locked: "0",
    total: "13", rowCount: 1, nonZeroRowCount: 1
  });
  assert.deepEqual(result.assets.IRT, {
    status: "verified", asset: "IRT", quoteUnit: "TOMAN",
    free: "2500000", freeze: "35000", locked: "0",
    total: "2535000", rowCount: 1, nonZeroRowCount: 1
  });
  assert.equal(result.fundingAssets.USDT.total, "1.5");
  assert.equal(result.fundingAssets.IRT.total, "3000");
  assert.equal(result.combined.USDT.status, "sources_differ_do_not_sum");
  assert.equal(result.combined.IRT.status, "sources_differ_do_not_sum");
  assert.equal(result.combined.USDT.total, null);
  assert.equal(result.combined.IRT.total, null);
  assert.deepEqual(Object.keys(result.assets).sort(), ["IRT", "USDT"]);
  assert.deepEqual(Object.keys(result.fundingAssets).sort(), ["IRT", "USDT"]);
  assert.equal(calls.length, 4);
  assert.equal(calls.filter(c => new URL(c.url).pathname.endsWith("/account")).length, 1);
  assert.equal(calls.filter(c => new URL(c.url).pathname.endsWith("/asset/get-funding-asset")).length, 2);
  assert.equal(calls.filter(c => new URL(c.url).pathname.endsWith("/exchangeInfo")).length, 1);
  for (const call of calls) {
    assert.equal(call.options.method, "GET");
    assert.equal(call.options.headers["X-MBX-APIKEY"], env.TABDEAL_API_KEY);
    assert.match(new URL(call.url).searchParams.get("signature"), /^[a-f0-9]{64}$/);
  }
  assert.equal(result.ordersSubmitted, false);
  assert.equal(result.cancelAttempted, false);
  assert.equal(result.fundsMoved, false);
  assert.equal(result.balancesLogged, false);
  assert.equal(result.rawBalancesReturned, false);
  assert.equal("balances" in result, false);
  assert.equal("BTC" in result.assets, false);
});

test("duplicate zero rows are summed safely, but multiple non-zero rows remain ambiguous", async () => {
  const {fetchImpl} = mockFetch({balances: [
    {asset: "USDT", free: "2", freeze: "0", locked: "0"},
    {asset: "USDT", free: "0", freeze: "0", locked: "0"},
    {asset: "IRT", free: "1000", freeze: "0", locked: "0"}
  ]});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.assets.USDT.status, "verified");
  assert.equal(result.assets.USDT.free, "2");
  assert.equal(result.assets.USDT.rowCount, 2);

  const second = mockFetch({balances: [
    {asset: "USDT", free: "2", freeze: "0", locked: "0"},
    {asset: "USDT", free: "3", freeze: "0", locked: "0"},
    {asset: "IRT", free: "1000", freeze: "0", locked: "0"}
  ]});
  const ambiguous = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, second.fetchImpl, nowMs);
  assert.equal(ambiguous.assets.USDT.status, "ambiguous_nonzero_rows");
  assert.equal(ambiguous.assets.USDT.free, null);
});

test("missing IRT rows are not silently reported as zero", async () => {
  const {fetchImpl} = mockFetch({balances: [
    {asset: "USDT", free: "4", freeze: "0", locked: "0"}
  ]});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.assets.IRT.status, "not_returned");
  assert.equal(result.assets.IRT.total, null);
  assert.equal(result.combined.IRT.status, "incomplete");
});

test("invalid or negative amounts fail closed without disclosing partial values", async () => {
  const {fetchImpl} = mockFetch({balances: [
    {asset: "USDT", free: "-1", freeze: "0", locked: "0"},
    {asset: "IRT", free: "1e3", freeze: "0", locked: "0"}
  ]});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.assets.USDT.status, "invalid_amount");
  assert.equal(result.assets.USDT.free, null);
  assert.equal(result.assets.IRT.status, "invalid_amount");
});

test("missing credentials never sends a request", async () => {
  let calls = 0;
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic({}, async () => { calls++; }, nowMs);
  assert.equal(result.status, "credentials_missing");
  assert.equal(calls, 0);
});

test("non-successful account reads disclose no balance values", async () => {
  const {fetchImpl} = mockFetch({code: -2015, msg: "invalid key"}, {accountStatus: 401});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.status, "signed_account_read_failed");
  assert.equal(result.accountRead.httpStatus, 401);
  assert.equal("assets" in result, false);
  assert.equal(result.fundsMoved, false);
});

test("scheduled one-shot stores only the two selected assets and consumes its request", async () => {
  const state = new Map([["balance-diagnostic-request", "0123456789abcdef0123456789abcdef"]]);
  const writes = [];
  const kv = {
    async get(key) { return state.get(key) ?? null; },
    async put(key, value, options) { state.set(key, value); writes.push({key, options}); },
    async delete(key) { state.delete(key); }
  };
  const fetchImpl = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.pathname.endsWith("/account")) return response({balances:[
      {asset:"USDT",free:"7.25",freeze:"0",locked:"0"},
      {asset:"IRT",free:"1250000",freeze:"0",locked:"0"},
      {asset:"BTC",free:"0.02",freeze:"0",locked:"0"}
    ]});
    if (url.pathname.endsWith("/asset/get-funding-asset")) {
      const asset = url.searchParams.get("asset");
      return response({asset,free:"0",freeze:"0"});
    }
    throw new Error("unexpected_test_endpoint");
  };
  const result = await processTabdealBalanceDiagnosticOneShot({
    ...env, BALANCE_ONESHOT_KV:kv
  }, fetchImpl, nowMs);
  assert.deepEqual(result, {status:"completed",resultStatus:"signed_account_balances_confirmed"});
  const stored = JSON.parse(state.get("balance-diagnostic-result"));
  assert.deepEqual(Object.keys(stored.assets).sort(), ["IRT","USDT"]);
  assert.deepEqual(Object.keys(stored.fundingAssets).sort(), ["IRT","USDT"]);
  assert.equal(stored.combined.USDT.status, "sources_differ_do_not_sum");
  assert.equal(stored.combined.IRT.status, "sources_differ_do_not_sum");
  assert.equal(stored.combined.USDT.total, null);
  assert.equal(stored.combined.IRT.total, null);
  assert.equal(state.has("balance-diagnostic-request"), false);
  assert.equal(stored.fundsMoved, false);
  assert.equal(stored.ordersSubmitted, false);
  assert.equal(writes.every(row=>row.options.expirationTtl===600), true);
  assert.equal((await processTabdealBalanceDiagnosticOneShot({
    ...env, BALANCE_ONESHOT_KV:kv
  }, fetchImpl, nowMs)).status, "no_pending_request");
});

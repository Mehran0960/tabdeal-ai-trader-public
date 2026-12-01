import test from "node:test";
import assert from "node:assert/strict";
import {runTabdealCloudflareReadOnlyBalanceDiagnostic, processTabdealBalanceDiagnosticOneShot} from "../workers/tabdeal-mvp-shadow/index.js";

const env = {TABDEAL_API_KEY: "test-key-not-real", TABDEAL_API_SECRET: "test-secret-not-real"};
const nowMs = 1_798_000_000_000;

function mockFetch(payload, status = 200) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({url: String(url), options});
    return new Response(JSON.stringify(payload), {status, headers: {"content-type": "application/json"}});
  };
  return {fetchImpl, calls};
}

test("read-only balance diagnostic returns exact USDT and IRT free, locked and total amounts only", async () => {
  const {fetchImpl, calls} = mockFetch({balances: [
    {asset: "BTC", free: "0.123", locked: "0.004"},
    {asset: "USDT", free: "12.30000000", locked: "0.70000000"},
    {asset: "IRT", free: "2500000", locked: "35000"}
  ], accountType: "SPOT"});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.status, "signed_account_balances_confirmed");
  assert.deepEqual(result.assets.USDT, {
    status: "verified", asset: "USDT", quoteUnit: "USDT",
    free: "12.30000000", locked: "0.70000000", total: "13"
  });
  assert.deepEqual(result.assets.IRT, {
    status: "verified", asset: "IRT", quoteUnit: "TOMAN",
    free: "2500000", locked: "35000", total: "2535000"
  });
  assert.deepEqual(Object.keys(result.assets).sort(), ["IRT", "USDT"]);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, "/r/api/v1/account");
  assert.equal(calls[0].options.method, "GET");
  assert.equal(calls[0].options.headers["X-MBX-APIKEY"], env.TABDEAL_API_KEY);
  assert.match(new URL(calls[0].url).searchParams.get("signature"), /^[a-f0-9]{64}$/);
  assert.equal(result.ordersSubmitted, false);
  assert.equal(result.cancelAttempted, false);
  assert.equal(result.fundsMoved, false);
  assert.equal(result.balancesLogged, false);
  assert.equal(result.rawBalancesReturned, false);
  assert.equal("balances" in result, false);
  assert.equal("BTC" in result.assets, false);
});

test("duplicate asset rows are reported as ambiguous and never added together", async () => {
  const {fetchImpl} = mockFetch({balances: [
    {asset: "USDT", free: "2", locked: "0"},
    {asset: "USDT", free: "3", locked: "0"},
    {asset: "IRT", free: "1000", locked: "0"}
  ]});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.status, "signed_account_balance_rows_incomplete");
  assert.equal(result.assets.USDT.status, "ambiguous_rows");
  assert.equal(result.assets.USDT.free, null);
  assert.equal(result.assets.IRT.total, "1000");
});

test("missing IRT rows are not silently reported as zero", async () => {
  const {fetchImpl} = mockFetch({balances: [{asset: "USDT", free: "4", locked: "1"}]});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.status, "signed_account_balance_rows_incomplete");
  assert.equal(result.assets.IRT.status, "not_returned");
  assert.equal(result.assets.IRT.total, null);
});

test("invalid or negative amounts fail closed without disclosing partial values", async () => {
  const {fetchImpl} = mockFetch({balances: [
    {asset: "USDT", free: "-1", locked: "0"},
    {asset: "IRT", free: "1e3", locked: "0"}
  ]});
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.status, "signed_account_balance_rows_incomplete");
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
  const {fetchImpl} = mockFetch({code: -2015, msg: "invalid key"}, 401);
  const result = await runTabdealCloudflareReadOnlyBalanceDiagnostic(env, fetchImpl, nowMs);
  assert.equal(result.status, "signed_account_read_failed");
  assert.equal(result.accountRead.httpStatus, 401);
  assert.equal("assets" in result, false);
  assert.equal(result.fundsMoved, false);
});

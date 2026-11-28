import test from "node:test";
import assert from "node:assert/strict";
import {runTabdealCloudflareReadOnlyAuthDiagnostic} from "../workers/tabdeal-mvp-shadow/index.js";

test("Cloudflare diagnostic signs one GET /account and exposes no balances", async () => {
  let requested;
  const result = await runTabdealCloudflareReadOnlyAuthDiagnostic({
    TABDEAL_API_KEY: "test-key", TABDEAL_API_SECRET: "test-secret"
  }, async (url, options) => {
    requested = {url: new URL(url), options};
    return new Response(JSON.stringify({
      accountType: "SPOT", canTrade: true,
      balances: [{asset: "BTC", free: "123.456", locked: "0"}]
    }), {status: 200, headers: {"content-type": "application/json"}});
  }, 1795860000000);

  assert.equal(requested.url.pathname, "/r/api/v1/account");
  assert.equal(requested.options.method, "GET");
  assert.equal(requested.options.redirect, "error");
  assert.equal(requested.options.headers["X-MBX-APIKEY"], "test-key");
  assert.ok(requested.url.searchParams.get("signature"));
  assert.equal(result.status, "signed_account_read_confirmed");
  assert.deepEqual(result.accountRead, {
    ok: true, httpStatus: 200, accountType: "SPOT", canTrade: true
  });
  assert.equal(JSON.stringify(result).includes("123.456"), false);
  assert.equal(result.ordersSubmitted, false);
  assert.equal(result.fundsMoved, false);
});

test("Cloudflare diagnostic does not call Tabdeal when credentials are missing", async () => {
  let calls = 0;
  const result = await runTabdealCloudflareReadOnlyAuthDiagnostic({}, async () => {
    calls++;
    throw new Error("must_not_call");
  }, 1795860000000);
  assert.equal(calls, 0);
  assert.equal(result.status, "credentials_missing");
  assert.equal(result.ordersSubmitted, false);
});

test("Cloudflare diagnostic reports HTTP failure without leaking response body", async () => {
  const result = await runTabdealCloudflareReadOnlyAuthDiagnostic({
    TABDEAL_API_KEY: "test-key", TABDEAL_API_SECRET: "test-secret"
  }, async () => new Response(JSON.stringify({msg: "sensitive diagnostic detail"}), {status: 401}),
  1795860000000);
  assert.equal(result.status, "signed_account_read_failed");
  assert.equal(result.accountRead.httpStatus, 401);
  assert.equal(JSON.stringify(result).includes("sensitive diagnostic detail"), false);
});

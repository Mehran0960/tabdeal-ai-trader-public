import test from "node:test";
import assert from "node:assert/strict";
import {calculateDualMarketForwardMarkout} from "../src/dual-market-opportunity-runtime.js";

test("forward markout elapsed time starts at the actual observation timestamp",()=>{
  const signalAtMs=Date.UTC(2026,11,1,8,0,30);
  const target=signalAtMs+5*60_000;
  const minuteBars=[
    {minute_open_ms:target-60_000,coverage_status:"no_trade",trade_count:0,close_price:"100"},
    {minute_open_ms:target,coverage_status:"complete",trade_count:3,close_price:"101"}
  ];
  const result=calculateDualMarketForwardMarkout({
    signalAtMs,horizonMinutes:5,entryPrice:100,frictionBps:90,minuteBars
  });
  assert.equal(result.status,"ready");
  assert.equal(result.targetCloseMs,target);
  assert.equal(result.actualElapsedMs,6*60_000);
  assert.ok(Math.abs(result.grossBps-100)<1e-8);
  assert.ok(Math.abs(result.netBps-10)<1e-8);
});

test("forward markout waits for a real trade candle and rejects invalid inputs",()=>{
  const signalAtMs=Date.UTC(2026,11,1,8,0,0);
  const pending=calculateDualMarketForwardMarkout({
    signalAtMs,horizonMinutes:5,entryPrice:100,frictionBps:80,
    minuteBars:[{minute_open_ms:signalAtMs+4*60_000,coverage_status:"no_trade",trade_count:0,close_price:"100"}]
  });
  assert.equal(pending.status,"pending");
  assert.equal(calculateDualMarketForwardMarkout({signalAtMs,horizonMinutes:0}).status,"blocked");
});

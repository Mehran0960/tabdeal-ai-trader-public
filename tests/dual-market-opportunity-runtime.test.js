import test from "node:test";
import assert from "node:assert/strict";
import {calculateDualMarketForwardMarkout,getJson} from "../src/dual-market-opportunity-runtime.js";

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

test("public market data fetch uses manual redirects and parses JSON",async()=>{
  let requestUrl=null,requestOptions=null;
  const payload=[{symbol:"BTCUSDT"}];
  const result=await getJson("https://api1.tabdeal.org/r/api/v1/exchangeInfo",
    async(url,options)=>{
      requestUrl=url;requestOptions=options;
      return {ok:true,status:200,json:async()=>payload};
    });
  assert.equal(requestUrl,"https://api1.tabdeal.org/r/api/v1/exchangeInfo");
  assert.equal(requestOptions.method,"GET");
  assert.equal(requestOptions.redirect,"manual");
  assert.deepEqual(result,payload);
});

test("public market data fetch rejects redirects rather than following them",async()=>{
  let jsonCalled=false;
  await assert.rejects(
    getJson("https://api1.tabdeal.org/r/api/v1/exchangeInfo",async(_url,options)=>{
      assert.equal(options.redirect,"manual");
      return {ok:false,status:302,json:async()=>{jsonCalled=true;return {};}};
    }),
    /dual_market_public_get_http_302/
  );
  assert.equal(jsonCalled,false);
});

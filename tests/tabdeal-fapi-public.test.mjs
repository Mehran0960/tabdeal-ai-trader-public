import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeTabdealFapiBook,
  runTabdealFapiPublicProbe,
  selectTabdealFapiMarkets
} from "../src/tabdeal-fapi-public.js";

test("FAPI book computes spread, depth and quote-notional execution estimates", () => {
  const result = analyzeTabdealFapiBook({
    lastUpdateId: 10,
    bids: [["99", "2"], ["98", "3"]],
    asks: [["101", "2"], ["102", "3"]]
  }, {symbol: "TEST_USDT", quoteNotionals: [10]});
  assert.equal(result.status, "valid");
  assert.ok(Math.abs(result.spreadBps - 200) < 1e-9);
  assert.equal(result.bidTop5Quote, 492);
  assert.equal(result.askTop5Quote, 508);
  assert.equal(result.quoteNotionalWalks["10"].buy.status,
    "visible_depth_covers_reference_notional");
  assert.ok(result.quoteNotionalWalks["10"].buy.slippageBps > 0);
  assert.equal(result.lastUpdateId, 10);
});

test("crossed and missing books fail closed", () => {
  const crossed = analyzeTabdealFapiBook({
    bids: [["101", "1"]], asks: [["100", "1"]]
  });
  assert.equal(crossed.status, "crossed_book");
  assert.equal(crossed.spreadBps, null);
  const missing = analyzeTabdealFapiBook(null);
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.quoteNotionalWalks["2"].buy.status, "unavailable");
});

test("rotating universe keeps core markets and covers all markets over complete cycles", () => {
  const markets = Array.from({length: 120}, (_, i) => ({
    symbol: "ALT" + String(i).padStart(3, "0") + "_USDT",
    status: "TRADING",
    baseAsset: "ALT" + i,
    quoteAsset: "USDT"
  }));
  markets.unshift(
    {symbol:"BTC_USDT",status:"TRADING"},
    {symbol:"ETH_USDT",status:"TRADING"},
    {symbol:"XRP_USDT",status:"TRADING"},
    {symbol:"SOL_USDT",status:"TRADING"},
    {symbol:"BNB_USDT",status:"TRADING"},
    {symbol:"DOGE_USDT",status:"TRADING"},
    {symbol:"ADA_USDT",status:"TRADING"},
    {symbol:"TRX_USDT",status:"TRADING"}
  );
  const first = selectTabdealFapiMarkets(markets,{maxDepthMarkets:44,rotationSlot:0});
  assert.equal(first.selected.length,44);
  assert.equal(first.activeMarketCount,128);
  assert.equal(first.rotationGroupCount,4);
  const union = new Set();
  for(let slot=0;slot<first.rotationGroupCount;slot++){
    const current=selectTabdealFapiMarkets(markets,{maxDepthMarkets:44,rotationSlot:slot});
    for(const market of current.selected) union.add(market.symbol);
    for(const core of ["BTC_USDT","ETH_USDT","XRP_USDT","SOL_USDT","BNB_USDT","DOGE_USDT","ADA_USDT","TRX_USDT"]){
      assert.ok(current.selected.some(row=>row.symbol===core));
    }
  }
  assert.equal(union.size,128);
});

test("public probe uses only unauthenticated GETs and never claims live readiness", async () => {
  const exchangeInfo = {
    symbols:[
      {symbol:"BTC_USDT",status:"TRADING",baseAsset:"BTC",quoteAsset:"USDT",
        pricePrecision:1,quantityPrecision:5,quotePrecision:3},
      {symbol:"ETH_USDT",status:"TRADING",baseAsset:"ETH",quoteAsset:"USDT",
        pricePrecision:2,quantityPrecision:3,quotePrecision:3},
      {symbol:"HALT_USDT",status:"BREAK",baseAsset:"HALT",quoteAsset:"USDT"}
    ]
  };
  const requests=[];
  const fetchImpl=async(url,init)=>{
    requests.push({url,init});
    assert.equal(init.method,"GET");
    assert.equal(Object.keys(init.headers??{}).some(key=>/authorization|api-key|signature/i.test(key)),false);
    if(url.endsWith("/ping")) return {ok:true,status:200,json:async()=>({})};
    if(url.endsWith("/exchangeInfo")) return {ok:true,status:200,json:async()=>exchangeInfo};
    if(url.includes("/depth?symbol=BTC_USDT")){
      return {ok:true,status:200,json:async()=>({
        lastUpdateId:1,bids:[["100","1"]],asks:[["100.1","1"]]
      })};
    }
    if(url.includes("/depth?symbol=ETH_USDT")){
      return {ok:true,status:200,json:async()=>({
        lastUpdateId:2,bids:[["50","2"]],asks:[["50.1","2"]]
      })};
    }
    assert.fail("unexpected URL "+url);
  };
  const report=await runTabdealFapiPublicProbe({
    fetchImpl,now:()=>new Date("2026-12-02T18:00:00Z"),
    maxDepthMarkets:120,rotationSlot:0,quoteNotionals:[2],concurrency:2
  });
  assert.equal(requests.length,4);
  assert.equal(report.marketUniverse.activeMarketCount,2);
  assert.equal(report.bookSummary.validBooks,2);
  assert.equal(report.minimumOrderAndCosts.minimumNotionalVerified,false);
  assert.equal(report.accountReadiness.userFapiPermissionVerified,false);
  assert.equal(report.execution.ordersSubmitted,false);
  assert.equal(report.execution.leverageChanged,false);
  assert.equal(report.safety.apiKeysUsed,false);
});

test("failed market discovery returns unavailable and no execution permissions", async () => {
  const report=await runTabdealFapiPublicProbe({
    fetchImpl:async()=>({ok:false,status:503,json:async()=>({})}),
    now:()=>new Date("2026-12-02T18:00:00Z")
  });
  assert.equal(report.status,"unavailable");
  assert.equal(report.marketUniverse.activeMarketCount,0);
  assert.equal(report.execution.liveTradingApproved,false);
  assert.equal(report.safety.privateEndpointsCalled,false);
});


test("public probe tolerates runtimes without AbortSignal.timeout", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "AbortSignal");
  const fetchImpl = async url => {
    if (url.endsWith("/ping")) return {ok:true,status:200,json:async()=>({})};
    if (url.endsWith("/exchangeInfo")) return {ok:true,status:200,json:async()=>({
      symbols:[{symbol:"BTC_USDT",status:"TRADING",baseAsset:"BTC",quoteAsset:"USDT",
        pricePrecision:1,quantityPrecision:5,quotePrecision:3}]
    })};
    if (url.includes("/depth?symbol=BTC_USDT")) {
      return {ok:true,status:200,json:async()=>({
        lastUpdateId:1,bids:[["100","1"]],asks:[["100.1","1"]]
      })};
    }
    assert.fail("unexpected URL "+url);
  };
  try {
    Object.defineProperty(globalThis,"AbortSignal",{value:undefined,configurable:true});
    const report=await runTabdealFapiPublicProbe({
      fetchImpl,now:()=>new Date("2026-12-02T18:00:00Z"),
      maxDepthMarkets:120,rotationSlot:0,quoteNotionals:[2],concurrency:1
    });
    assert.equal(report.status,"snapshot_complete_for_sampled_markets");
    assert.equal(report.bookSummary.validBooks,1);
    assert.equal(report.execution.ordersSubmitted,false);
  } finally {
    if(descriptor) Object.defineProperty(globalThis,"AbortSignal",descriptor);
    else delete globalThis.AbortSignal;
  }
});

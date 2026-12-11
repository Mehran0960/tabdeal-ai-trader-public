import test from "node:test";
import assert from "node:assert/strict";
import worker, {runTabdealFapiCollection} from "../workers/tabdeal-fapi-market-shadow/index.js";

function fakeBroadcastCapture(endedAt, direction = "BUY") {
  const symbols = ["BTC_USDT","ETH_USDT","XRP_USDT","BNB_USDT","SOL_USDT","DOGE_USDT"];
  return {endedAt,durationMs:15_000,requestedSymbols:symbols,
    candles:symbols.map(symbol=>({symbol,open:"100",close:direction==="BUY"?"100.1":"99.9",quoteVolume:"200",reportedBuyQuoteVolume:direction==="BUY"?"120":"80",reportedSellQuoteVolume:direction==="BUY"?"80":"120",tradeCount:24})),
    quality:{connectedSymbolCount:6,symbolsWithTrades:6,totalTradeCount:144}};
}
function fakeMacroContext(status = "RESEARCH_CONTEXT_READY") {
  return {schemaVersion:1,service:"mofid-cross-asset-watch",status,
    capturedAt:"2026-12-10T03:30:00.000Z",ageMs:60_000,
    globalRegime:status==="RESEARCH_CONTEXT_READY"?"RISK_ON":"UNCONFIRMED",
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false};
}
function makeKV() {
  const values = new Map();
  const calls = {puts: [], gets: [], lists: []};
  return {
    values, calls,
    async put(key, value, options) {
      calls.puts.push({key, value, options});
      values.set(key, value);
    },
    async get(key, type) {
      calls.gets.push({key, type});
      const value = values.get(key);
      if (value === undefined) return null;
      return type === "json" ? JSON.parse(value) : value;
    },
    async list({prefix = "", limit = 1000, cursor} = {}) {
      calls.lists.push({prefix, limit, cursor});
      const keys = [...values.keys()].filter(key => key.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const slice = keys.slice(start, start + limit);
      const next = start + slice.length;
      return {
        keys: slice.map(name => ({name})),
        list_complete: next >= keys.length,
        ...(next < keys.length ? {cursor: String(next)} : {})
      };
    }
  };
}

function fakeFetch() {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({url, init});
    assert.equal(init.method, "GET");
    assert.equal(Object.keys(init.headers ?? {}).some(key =>
      /authorization|api-key|signature/i.test(key)), false);
    if (url.endsWith("/ping")) {
      return {ok: true, status: 200, json: async () => ({})};
    }
    if (url.endsWith("/exchangeInfo")) {
      return {ok: true, status: 200, json: async () => ({
        symbols: [{
          symbol: "BTC_USDT", status: "TRADING", baseAsset: "BTC",
          quoteAsset: "USDT", pricePrecision: 1, quantityPrecision: 5, quotePrecision: 3
        }]
      })};
    }
    if (url.includes("/depth?symbol=BTC_USDT")) {
      return {ok: true, status: 200, json: async () => ({
        lastUpdateId: 99,
        bids: [["100", "3"], ["99", "2"]],
        asks: [["100.1", "3"], ["101", "2"]]
      })};
    }
    throw new Error("unexpected_url");
  };
  return {fetchImpl, requests};
}

test("production default covers the full active FAPI universe within three five-minute batches", async () => {
  const FAPI_DATA=makeKV();
  const core=["BTC_USDT","ETH_USDT","XRP_USDT","SOL_USDT","BNB_USDT","DOGE_USDT","ADA_USDT","TRX_USDT"];
  const nonCore=Array.from({length:115},(_,i)=>"ALT"+i+"_USDT");
  const symbols=[...core,...nonCore].map(symbol=>({
    symbol,status:"TRADING",baseAsset:symbol.split("_")[0],quoteAsset:"USDT",
    pricePrecision:2,quantityPrecision:3,quotePrecision:3
  }));
  const requests=[];
  const fetchImpl=async (url,init)=>{
    requests.push(url);
    assert.equal(init.method,"GET");
    if(url.endsWith("/ping")) return {ok:true,status:200,json:async()=>({})};
    if(url.endsWith("/exchangeInfo")) return {ok:true,status:200,json:async()=>({symbols})};
    if(url.includes("/depth?")) return {ok:true,status:200,json:async()=>({
      lastUpdateId:7,bids:[["100","3"],["99","2"]],asks:[["100.1","3"],["101","2"]]
    })};
    throw new Error("unexpected_url");
  };
  const baseTime=Date.parse("2026-12-10T04:00:00.000Z");
  const covered=new Set();
  let totalDepthRequests=0;
  let macroContextCalls=0;
  for(let batch=0;batch<3;batch++){
    const report=await runTabdealFapiCollection({FAPI_DATA},{
      nowMs:baseTime+batch*5*60_000,fetchImpl,
      macroContextProvider:async()=>{macroContextCalls++;return fakeMacroContext();}
    });
    const pointer=JSON.parse(FAPI_DATA.values.get("fapi/latest"));
    const snapshot=JSON.parse(FAPI_DATA.values.get(pointer.snapshotKey));
    const selected=snapshot.books.map(book=>book.symbol);
    selected.forEach(symbol=>covered.add(symbol));
    totalDepthRequests+=selected.length;
    assert.equal(report.selectedForDepth,selected.length);
    assert.ok(report.selectedForDepth<=47);
    assert.ok(report.selectedForDepth>=45);
    assert.equal(report.validBooks,report.selectedForDepth);
    assert.equal(report.macroContext.status,"RESEARCH_CONTEXT_READY");
    assert.equal(report.rotationGroupCount,3);
    assert.equal(report.fullUniverseCycleMinutes,15);
    assert.equal(requests.filter(url=>url.includes("/depth?")).length,
      totalDepthRequests);
    assert.equal(report.execution.ordersSubmitted,false);
    assert.equal(report.liveTradingEnabled,false);
  }
  assert.equal(covered.size,123);
  assert.equal(macroContextCalls,3);
  assert.equal(FAPI_DATA.calls.puts.length,6);
});

test("FAPI collector writes one durable snapshot and one latest pointer with 14-day TTL", async () => {
  const FAPI_DATA = makeKV();
  const {fetchImpl, requests} = fakeFetch();
  const report = await runTabdealFapiCollection({FAPI_DATA}, {
    nowMs: 1796234400000,
    fetchImpl,
    rotationIntervalMinutes: 5,
    maxDepthMarkets: 44,
    concurrency: 2
  });

  assert.equal(report.status, "snapshot_complete_for_sampled_markets");
  assert.equal(report.activeMarketCount, 1);
  assert.equal(report.selectedForDepth, 1);
  assert.equal(report.validBooks, 1);
  assert.equal(report.kvWrites, 2);
  assert.equal(report.liveTradingEnabled, false);
  assert.equal(FAPI_DATA.calls.puts.length, 2);
  assert.equal(requests.length, 3);

  const snapshotWrite = FAPI_DATA.calls.puts.find(x => x.key.startsWith("fapi-snapshots/"));
  const latestWrite = FAPI_DATA.calls.puts.find(x => x.key === "fapi/latest");
  assert.ok(snapshotWrite);
  assert.ok(latestWrite);
  assert.equal(snapshotWrite.options.expirationTtl, 14 * 24 * 60 * 60);
  const stored = JSON.parse(snapshotWrite.value);
  assert.equal(stored.books[0].symbol, "BTC_USDT");
  assert.equal(stored.books[0].bidLevels.length, 2);
  assert.equal(stored.books[0].askLevels.length, 2);
  assert.equal(JSON.parse(latestWrite.value).liveTradingEnabled, false);
});

test("collector records failed books and persists the run without enabling execution", async () => {
  const FAPI_DATA = makeKV();
  const {fetchImpl} = fakeFetch();
  const failingFetch = async (url, init) => {
    if (url.includes("/depth?")) return {ok: false, status: 503, json: async () => ({})};
    return fetchImpl(url, init);
  };
  const report = await runTabdealFapiCollection({FAPI_DATA}, {
    nowMs: 1796234400000,
    fetchImpl: failingFetch,
    maxDepthMarkets: 44
  });
  assert.equal(report.status, "no_valid_books");
  assert.equal(report.failedBooks, 1);
  assert.equal(FAPI_DATA.calls.puts.length, 2);
  assert.equal(JSON.parse(FAPI_DATA.values.get("fapi/latest")).ordersSubmitted, false);
});

test("manual run route is authenticated and read-only routes reject writes", async () => {
  const FAPI_DATA = makeKV();
  const env = {FAPI_DATA, FAPI_COLLECTOR_TOKEN:"a-secure-test-token-with-sufficient-length"};
  const unauth = await worker.fetch(new Request("https://fapi-shadow.test/internal/run", {method:"POST"}), env);
  assert.equal(unauth.status, 404);
  assert.equal(FAPI_DATA.calls.puts.length, 0);

  const denied = await worker.fetch(new Request("https://fapi-shadow.test/summary", {method:"POST"}), env);
  assert.equal(denied.status, 405);
  assert.equal(FAPI_DATA.calls.puts.length, 0);
});

test("health and markets return latest stored data", async () => {
  const FAPI_DATA = makeKV();
  const pointer = {
    capturedAt:"2026-12-02T00:00:00.000Z",
    snapshotKey:"fapi-snapshots/2026-12-02/1796234400000",
    status:"snapshot_complete_for_sampled_markets",
    liveTradingEnabled:false
  };
  FAPI_DATA.values.set("fapi/latest", JSON.stringify(pointer));
  FAPI_DATA.values.set(pointer.snapshotKey, JSON.stringify({
    capturedAt:pointer.capturedAt,
    marketUniverse:{symbols:[{symbol:"BTC_USDT"}],quoteAssets:["USDT"]},
    books:[]
  }));

  const health = await worker.fetch(new Request("https://fapi-shadow.test/health"), {FAPI_DATA});
  assert.equal((await health.json()).status, "snapshot_complete_for_sampled_markets");

  const markets = await worker.fetch(new Request("https://fapi-shadow.test/markets"), {FAPI_DATA});
  assert.equal((await markets.json()).markets[0].symbol, "BTC_USDT");
});

test("daily summary and market history read only that day's bounded KV key set", async () => {
  const FAPI_DATA = makeKV();
  const date = "2026-12-02";
  for (let i=0;i<2;i++) {
    const report = {
      capturedAt:new Date(Date.parse(date+"T00:00:00Z")+i*300000).toISOString(),
      marketUniverse:{activeMarketCount:1,rotationSlot:i},
      books:[{symbol:"BTC_USDT",status:"valid",spreadBps:2+i}]
    };
    FAPI_DATA.values.set("fapi-snapshots/"+date+"/"+String(i).padStart(4,"0"),JSON.stringify(report));
  }

  const summary = await worker.fetch(new Request("https://fapi-shadow.test/summary?date="+date), {FAPI_DATA});
  const summaryBody = await summary.json();
  assert.equal(summaryBody.snapshotRuns,2);
  assert.equal(summaryBody.symbols[0].samples,2);
  assert.equal(summaryBody.symbols[0].averageSpreadBps,2.5);

  const history = await worker.fetch(new Request(
    "https://fapi-shadow.test/snapshots?date="+date+"&symbol=BTC_USDT"
  ), {FAPI_DATA});
  const historyBody = await history.json();
  assert.equal(historyBody.snapshotCount,2);
  assert.equal(historyBody.snapshots[1].book.spreadBps,3);
  assert.equal(FAPI_DATA.calls.lists.length,2);
});

test("batch market history reads daily KV keys only once for all requested symbols", async () => {
  const FAPI_DATA = makeKV();
  const date = "2026-12-02";
  const quoteWalk = {
    buy: {status:"visible_depth_covers_reference_notional",vwap:100.1,slippageBps:0.1},
    sell: {status:"visible_depth_covers_reference_notional",vwap:99.9,slippageBps:0.1}
  };
  for (let i=0;i<3;i++) {
    const report = {
      capturedAt:new Date(Date.parse(date+"T00:00:00Z")+i*300000).toISOString(),
      marketUniverse:{activeMarketCount:2,rotationSlot:i},
      books:[
        {symbol:"BTC_USDT",status:"valid",bestBid:99,bestAsk:101,midPrice:100,
          spreadBps:200,depthImbalance:0.7,quoteNotionalWalks:{"2":quoteWalk}},
        ...(i%2===0?[{symbol:"ETH_USDT",status:"valid",bestBid:49,bestAsk:51,midPrice:50,
          spreadBps:400,depthImbalance:0.6,quoteNotionalWalks:{"2":quoteWalk}}]:[])
      ]
    };
    FAPI_DATA.values.set("fapi-snapshots/"+date+"/"+String(i).padStart(4,"0"),JSON.stringify(report));
  }

  const response = await worker.fetch(new Request(
    "https://fapi-shadow.test/snapshots-batch?date="+date+"&symbols=BTC_USDT,ETH_USDT"
  ), {FAPI_DATA});
  const body = await response.json();
  assert.equal(response.status,200);
  assert.equal(body.symbolCount,2);
  assert.equal(body.snapshotRuns,3);
  assert.equal(body.snapshotsBySymbol.BTC_USDT.length,3);
  assert.equal(body.snapshotsBySymbol.ETH_USDT.length,2);
  assert.equal(body.snapshotsBySymbol.BTC_USDT[0].book.quoteNotionalWalks["2"].buy.vwap,100.1);
  assert.equal(FAPI_DATA.calls.lists.length,1);
  assert.equal(FAPI_DATA.calls.gets.length,3);
  assert.equal(FAPI_DATA.calls.puts.length,0);
});

test("batch market history derives the symbol universe from that date's observed books", async () => {
  const FAPI_DATA = makeKV();
  const date = "2026-12-02";
  const quoteWalk = {
    buy: {status:"visible_depth_covers_reference_notional",vwap:100.1,slippageBps:0.1},
    sell: {status:"visible_depth_covers_reference_notional",vwap:99.9,slippageBps:0.1}
  };
  const reports = [
    {
      capturedAt:"2026-12-02T00:00:00.000Z",
      books:[
        {symbol:"XAUT_USDT",status:"valid",bestBid:99,bestAsk:101,midPrice:100,
          spreadBps:200,depthImbalance:0.7,quoteNotionalWalks:{"2":quoteWalk}}
      ]
    },
    {
      capturedAt:"2026-12-02T00:05:00.000Z",
      books:[
        {symbol:"BTC_USDT",status:"valid",bestBid:99,bestAsk:101,midPrice:100,
          spreadBps:200,depthImbalance:0.6,quoteNotionalWalks:{"2":quoteWalk}},
        {symbol:"XAUT_USDT",status:"valid",bestBid:99,bestAsk:101,midPrice:100,
          spreadBps:200,depthImbalance:0.7,quoteNotionalWalks:{"2":quoteWalk}}
      ]
    }
  ];
  reports.forEach((report,index) => {
    const key = "fapi-snapshots/"+date+"/"+String(Date.parse(report.capturedAt)).padStart(16,"0");
    FAPI_DATA.values.set(key,JSON.stringify(report));
  });

  const response = await worker.fetch(new Request(
    "https://fapi-shadow.test/snapshots-batch?date="+date
  ), {FAPI_DATA});
  const body = await response.json();
  assert.equal(response.status,200);
  assert.deepEqual(body.symbols,["BTC_USDT","XAUT_USDT"]);
  assert.equal(body.symbolCount,2);
  assert.equal(body.snapshotRuns,2);
  assert.equal(body.snapshotsBySymbol.XAUT_USDT.length,2);
  assert.equal(body.snapshotsBySymbol.BTC_USDT.length,1);
  assert.equal(FAPI_DATA.calls.lists.length,1);
  assert.equal(FAPI_DATA.calls.puts.length,0);
});

test("batch market history rejects malformed, duplicate, oversized and non-GET requests", async () => {
  const FAPI_DATA = makeKV();
  const invalid = await worker.fetch(new Request(
    "https://fapi-shadow.test/snapshots-batch?date=2026-12-02&symbols=BTC_USDT,BTC_USDT"
  ), {FAPI_DATA});
  assert.equal(invalid.status,400);
  const tooMany = Array.from({length:121},(_,i)=>"X"+i+"_USDT").join(",");
  const oversized = await worker.fetch(new Request(
    "https://fapi-shadow.test/snapshots-batch?date=2026-12-02&symbols="+tooMany
  ), {FAPI_DATA});
  assert.equal(oversized.status,400);
  const denied = await worker.fetch(new Request(
    "https://fapi-shadow.test/snapshots-batch?date=2026-12-02&symbols=BTC_USDT",
    {method:"POST"}
  ), {FAPI_DATA});
  assert.equal(denied.status,405);
  assert.equal(FAPI_DATA.calls.lists.length,0);
  assert.equal(FAPI_DATA.calls.puts.length,0);
});


test("scheduled event awaits collection and persists a first snapshot", async () => {
  const FAPI_DATA = makeKV();
  const {fetchImpl} = fakeFetch();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    await worker.scheduled({scheduledTime:1796234400000},{
      FAPI_DATA,
      FAPI_BROADCAST_COLLECTOR: async () => fakeBroadcastCapture("2026-12-02T00:00:15.000Z"),
      MACRO_INTELLIGENCE: {
        fetch: async request => {
          assert.equal(request.method,"GET");
          assert.equal(new URL(request.url).pathname,"/trading-context");
          return Response.json({
            schema_version:1,service:"mofid-cross-asset-watch",
            status:"RESEARCH_CONTEXT_READY",
            as_of_ms:1796234400000,
            as_of:new Date(1796234400000).toISOString(),
            freshness:{successful_source_count:3,fresh_primary_source_count:2,fresh_aggregated_source_count:1,
              quality_checks:{monitor:true,quotes:true,news:true,ai:true,calendar:true,primary_sources:true}},
            market_regime:{status:"RESEARCH_CONTEXT_ONLY",direction:"RISK_ON"},
            event_analysis:{summary_fa:"research only",events:[]},
            calendar:{last_event_count:0,upcoming_events:[]},
            decision_authority:{buy_sell_instruction:null,order_authorized:false,live_orders_enabled:false,probability:null}
          });
        }
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(FAPI_DATA.calls.puts.length,2);
  assert.ok(FAPI_DATA.values.has("fapi/latest"));
  const pointer=JSON.parse(FAPI_DATA.values.get("fapi/latest"));
  assert.equal(pointer.status,"snapshot_complete_for_sampled_markets");
  assert.equal(pointer.macroContext.status,"RESEARCH_CONTEXT_READY");
  assert.equal(pointer.macroContext.affectsTradeDirection,false);
  assert.equal(pointer.macroContext.orderAuthorized,false);
  assert.equal(pointer.macroContext.liveTradingEnabled,false);
});

test("FAPI service incorporates sampled public aggressor flow and confirms only on consecutive cross-market samples", async () => {
  const FAPI_DATA=makeKV(); const {fetchImpl}=fakeFetch();
  const firstAt=Date.parse("2026-12-02T00:00:00.000Z");
  const first=await runTabdealFapiCollection({FAPI_DATA},{nowMs:firstAt,fetchImpl,maxDepthMarkets:44,concurrency:2,
    broadcastCollector:async()=>fakeBroadcastCapture(new Date(firstAt+15_000).toISOString())});
  assert.equal(first.tradeFlow.status,"WATCH_BUY_PRESSURE");
  assert.equal(first.tradeFlow.confirmed,false);
  assert.equal(first.tradeFlow.direction,"BUY");
  assert.equal(first.tradeFlow.markets.length,6);
  assert.equal(first.kvWrites,2);
  assert.equal(FAPI_DATA.calls.puts.length,2);
  const secondAt=firstAt+5*60_000;
  const second=await runTabdealFapiCollection({FAPI_DATA},{nowMs:secondAt,fetchImpl,maxDepthMarkets:44,concurrency:2,
    broadcastCollector:async()=>fakeBroadcastCapture(new Date(secondAt+15_000).toISOString())});
  assert.equal(second.tradeFlow.status,"CONFIRMED_BUY_PRESSURE");
  assert.equal(second.tradeFlow.confirmed,true);
  assert.equal(second.tradeFlow.consecutiveSamples,2);
  assert.equal(JSON.parse(FAPI_DATA.values.get("fapi/latest")).tradeFlowHistory.length,2);
  const stored=JSON.parse(FAPI_DATA.values.get(second.snapshotKey));
  assert.equal(stored.tradeFlow.status,"CONFIRMED_BUY_PRESSURE");
  assert.equal(stored.tradeFlow.safety.liveTradingEnabled,false);
  assert.equal(stored.tradeFlow.safety.ordersSubmitted,false);
});

test("FAPI macro service binding is stored as research context but cannot alter aggressor flow or authorize orders", async () => {
  const FAPI_DATA=makeKV(); const {fetchImpl}=fakeFetch();
  const nowMs=Date.parse("2026-12-02T00:00:00.000Z");
  const macro=fakeMacroContext();
  const report=await runTabdealFapiCollection({FAPI_DATA},{nowMs,fetchImpl,maxDepthMarkets:44,concurrency:2,
    broadcastCollector:async()=>fakeBroadcastCapture(new Date(nowMs+15_000).toISOString()),
    macroContextProvider:async()=>macro});
  assert.equal(report.macroContext.status,"RESEARCH_CONTEXT_READY");
  assert.equal(report.macroContext.globalRegime,"RISK_ON");
  assert.equal(report.macroContext.affectsTradeDirection,false);
  assert.equal(report.macroContext.orderAuthorized,false);
  assert.equal(report.macroContext.liveTradingEnabled,false);
  assert.equal(report.tradeFlow.direction,"BUY");
  assert.equal(report.tradeFlow.confirmed,false);
  const pointer=JSON.parse(FAPI_DATA.values.get("fapi/latest"));
  const stored=JSON.parse(FAPI_DATA.values.get(report.snapshotKey));
  assert.equal(pointer.macroContext.status,"RESEARCH_CONTEXT_READY");
  assert.equal(stored.macroContext.affectsTradeDirection,false);
  assert.equal(stored.execution.ordersSubmitted,false);
  assert.equal(pointer.liveTradingEnabled,false);
});

test("degraded or rejected central context is attached as UNAVAILABLE without stopping market collection", async () => {
  const FAPI_DATA=makeKV(); const {fetchImpl}=fakeFetch();
  const nowMs=Date.parse("2026-12-02T00:00:00.000Z");
  const report=await runTabdealFapiCollection({FAPI_DATA},{nowMs,fetchImpl,maxDepthMarkets:44,concurrency:2,
    macroContextProvider:async()=>({schemaVersion:1,service:"mofid-cross-asset-watch",status:"RESEARCH_CONTEXT_READY",
      researchOnly:true,affectsTradeDirection:true,orderAuthorized:true,liveTradingEnabled:false})});
  assert.equal(report.status,"snapshot_complete_for_sampled_markets");
  assert.equal(report.macroContext.status,"UNAVAILABLE");
  assert.equal(report.macroContext.globalRegime,"UNCONFIRMED");
  assert.equal(report.macroContext.orderAuthorized,false);
  assert.equal(report.ordersSubmitted,false);
  assert.equal(FAPI_DATA.calls.puts.length,2);
});

test("macro provider outage does not break FAPI snapshot collection", async () => {
  const FAPI_DATA=makeKV(); const {fetchImpl}=fakeFetch();
  const nowMs=Date.parse("2026-12-02T00:00:00.000Z");
  const report=await runTabdealFapiCollection({FAPI_DATA},{nowMs,fetchImpl,maxDepthMarkets:44,concurrency:2,
    macroContextProvider:async()=>{throw new Error("hub_temporarily_unavailable");}});
  assert.equal(report.status,"snapshot_complete_for_sampled_markets");
  assert.equal(report.macroContext.status,"UNAVAILABLE");
  assert.equal(report.macroContext.liveTradingEnabled,false);
  assert.equal(report.ordersSubmitted,false);
});
test("FAPI broadcast failure is non-fatal and preserves flow history", async () => {
  const FAPI_DATA=makeKV(); const {fetchImpl}=fakeFetch();
  const firstAt=Date.parse("2026-12-02T00:00:00.000Z");
  await runTabdealFapiCollection({FAPI_DATA},{nowMs:firstAt,fetchImpl,maxDepthMarkets:44,concurrency:2,
    broadcastCollector:async()=>fakeBroadcastCapture(new Date(firstAt+15_000).toISOString())});
  const secondAt=firstAt+5*60_000;
  const second=await runTabdealFapiCollection({FAPI_DATA},{nowMs:secondAt,fetchImpl,maxDepthMarkets:44,concurrency:2,
    broadcastCollector:async()=>{throw new Error("upstream_socket_unavailable");}});
  assert.equal(second.tradeFlow.status,"UNAVAILABLE");
  assert.equal(second.tradeFlow.direction,"NEUTRAL");
  assert.equal(second.tradeFlow.previousHistoryPreserved,1);
  assert.equal(second.tradeFlowHistory.length,1);
  assert.equal(second.liveTradingEnabled,false);
  assert.equal(second.ordersSubmitted,false);
});
test("health exposes a recent scheduled failure when no snapshot has succeeded", async () => {
  const FAPI_DATA=makeKV();
  FAPI_DATA.values.set("fapi/last-error",JSON.stringify({
    at:"2026-12-02T18:00:00.000Z",
    code:"exchange_info_failed",
    message:"upstream unavailable"
  }));
  const response=await worker.fetch(new Request("https://fapi-shadow.test/health"),{FAPI_DATA});
  const result=await response.json();
  assert.equal(result.status,"last_run_failed");
  assert.equal(result.lastError.code,"exchange_info_failed");
});

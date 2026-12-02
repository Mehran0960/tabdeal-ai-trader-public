import test from "node:test";
import assert from "node:assert/strict";
import {
  collectTabdealFapiBookHistory,
  runCli
} from "../scripts/tabdeal-fapi-book-paper.mjs";

const symbols=["BTC_USDT","ETH_USDT","XRP_USDT","BNB_USDT","SOL_USDT","TRX_USDT","ADA_USDT","DOGE_USDT"];

function response(symbol,date,rows=[]){
  return {ok:true,status:200,json:async()=>({symbol,date,snapshotCount:rows.length,snapshots:rows})};
}

test("collects only public GET snapshots for the eight core FAPI markets",async()=>{
  const calls=[];
  const data=await collectTabdealFapiBookHistory({
    date:"2026-12-03",
    baseUrl:"https://example.test",
    fetchImpl:async(url,options)=>{
      calls.push({url:new URL(url),options});
      return response(new URL(url).searchParams.get("symbol"),"2026-12-03",[]);
    }
  });
  assert.equal(calls.length,8);
  assert.ok(calls.every(call=>call.options.method==="GET"));
  assert.ok(calls.every(call=>call.url.pathname==="/snapshots"));
  assert.ok(calls.every(call=>call.url.searchParams.get("date")==="2026-12-03"));
  assert.deepEqual(data.sources.map(x=>x.symbol),symbols);
  assert.ok(data.sources.every(x=>x.status==="read"&&x.rowCount===0));
});

test("fails closed for malformed dates and non-HTTPS collector endpoints",async()=>{
  await assert.rejects(collectTabdealFapiBookHistory({date:"2026-13-40",baseUrl:"https://example.test"}),/date_invalid/);
  await assert.rejects(collectTabdealFapiBookHistory({date:"2026-12-03",baseUrl:"http://example.test"}),/base_url_invalid/);
});

test("reports endpoint failures without throwing away other market snapshots",async()=>{
  const data=await collectTabdealFapiBookHistory({
    date:"2026-12-03",baseUrl:"https://example.test",
    fetchImpl:async url=>{
      const symbol=new URL(url).searchParams.get("symbol");
      if(symbol==="ETH_USDT")return {ok:false,status:503,json:async()=>({})};
      return response(symbol,"2026-12-03",[{capturedAt:"2026-12-03T00:00:00.000Z",book:{}}]);
    }
  });
  assert.equal(data.sources.find(x=>x.symbol==="ETH_USDT").status,"http_error");
  assert.equal(data.sources.filter(x=>x.status==="read").length,7);
  assert.equal(data.symbols.ETH_USDT.length,0);
});

test("runner writes a sanitized Research-only report and never permits live trading",async()=>{
  const now=Date.parse("2026-12-03T01:00:00.000Z");
  let written="";
  let outputPath="";
  const result=await runCli({
    args:["--date","2026-12-03","--base-url","https://example.test","--output","artifacts/paper/latest.json"],
    clock:()=>now,
    fetchImpl:async url=>response(new URL(url).searchParams.get("symbol"),"2026-12-03",[]),
    outputWriter:async(path,contents)=>{outputPath=path;written=contents;},
    directoryCreator:async()=>{},
    logger:{log(){}}
  });
  const report=JSON.parse(written);
  assert.equal(outputPath.endsWith("artifacts/paper/latest.json"),true);
  assert.equal(report.status,"WARMING_UP");
  assert.equal(report.dataset.totalSnapshots,0);
  assert.equal(report.collection.allSymbolsReadable,true);
  assert.equal(report.promotionGate.liveExecutionAllowed,false);
  assert.equal(report.safety.ordersSubmitted,false);
  assert.equal(report.safety.fundsMoved,false);
  assert.equal(result.summary.liveExecutionAllowed,false);
});

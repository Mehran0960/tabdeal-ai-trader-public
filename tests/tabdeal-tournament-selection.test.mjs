import test from "node:test";
import assert from "node:assert/strict";
import {
  selectTabdealTournamentUniverse,
  TABDEAL_TOURNAMENT_SELECTION_POLICY
} from "../src/tabdeal-tournament-selection.js";

const INTERVAL=14_400_000;
const NOW=Date.parse("2026-11-29T00:00:00.000Z");
const START=Date.parse("2025-12-01T00:00:00.000Z");

function candleRows(symbols,count=2_001){
  const rows=[];
  for(const symbol of symbols){
    const base=symbol.replace(/USDT$/,"");
    for(let i=0;i<count;i++){
      const openTimeMs=START+i*INTERVAL;
      const close=100+i*0.001;
      rows.push({
        recordType:"candle",provider:"binance_spot",symbol,baseAsset:base,
        quoteAsset:"USDT",quoteUnit:"USDT",interval:"4h",
        openTimeMs,closeTimeMs:openTimeMs+INTERVAL-1,
        open:close-0.1,high:close+0.2,low:close-0.2,close,
        baseVolume:100,tradeCount:100
      });
    }
  }
  return rows;
}

function market(symbol,{ready=true}={}){
  return {symbol,baseAsset:symbol.replace(/USDT$/,""),marketRulesReady:ready};
}

function book(symbol,time,{spread=10,bidDepth=10_000,askDepth=10_000,status="ok"}={}){
  return {
    recordType:"tabdeal_book",symbol,quoteUnit:"USDT",status,capturedAtMs:time,
    bestBid:100,bestAsk:100.1,spreadBps:spread,
    bidDepthTop5Quote:bidDepth,askDepthTop5Quote:askDepth
  };
}

function snapshots(symbol,options={}){
  return [
    book(symbol,NOW-5*60*60*1000,options),
    book(symbol,NOW-3*60*60*1000,options),
    book(symbol,NOW-60*60*1000,options)
  ];
}

test("ranks candidates using Tabdeal two-sided depth and spread, not Binance volume",()=>{
  const symbols=["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT"];
  const markets=symbols.map(symbol=>market(symbol));
  const rows=candleRows(symbols);
  const books=[
    ...snapshots("BTCUSDT",{spread:10,bidDepth:80_000,askDepth:70_000}),
    ...snapshots("ETHUSDT",{spread:8,bidDepth:20_000,askDepth:22_000}),
    ...snapshots("SOLUSDT",{spread:20,bidDepth:15_000,askDepth:16_000}),
    ...snapshots("XRPUSDT",{spread:12,bidDepth:10_000,askDepth:11_000})
  ];
  const result=selectTabdealTournamentUniverse({markets,candleRows:rows,bookSnapshots:books,nowMs:NOW});
  assert.equal(result.status,"ready");
  assert.deepEqual(result.selectedSymbols,["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT"]);
  assert.equal(result.selected[0].medianBottleneckDepthUsdt,70_000);
  assert.equal(result.tournamentReady,true);
  assert.equal(result.retrospectiveSelectionBias,true);
  assert.equal(result.paperReviewReady,false);
  assert.ok(result.excludedRankingInputs.includes("Binance quote volume"));
});

test("excludes symbols without order-ready metadata, sufficient bilateral depth, or narrow spread",()=>{
  const symbols=["AAAUSDT","BADUSDT","WIDEUSDT","THINUSDT"];
  const markets=[
    market("AAAUSDT"),
    market("BADUSDT",{ready:false}),
    market("WIDEUSDT"),
    market("THINUSDT")
  ];
  const rows=candleRows(symbols);
  const books=[
    ...snapshots("AAAUSDT"),
    ...snapshots("BADUSDT",{bidDepth:100_000,askDepth:100_000}),
    ...snapshots("WIDEUSDT",{spread:45}),
    ...snapshots("THINUSDT",{bidDepth:500,askDepth:700})
  ];
  const result=selectTabdealTournamentUniverse({markets,candleRows:rows,bookSnapshots:books,nowMs:NOW});
  assert.deepEqual(result.selectedSymbols,["AAAUSDT"]);
  assert.equal(result.excluded.orderRulesNotReady,1);
  assert.equal(result.excluded.spreadTooWide,1);
  assert.equal(result.excluded.depthTooThin,1);
});

test("requires enough recent local book samples spanning at least two hours",()=>{
  const symbols=["AAAUSDT","BBBUSTD","CCCUSDT"];
  const markets=symbols.map(symbol=>market(symbol));
  const rows=candleRows(symbols);
  const books=[
    book("AAAUSDT",NOW-60*60*1000),
    book("AAAUSDT",NOW-30*60*1000),
    ...snapshots("BBBUSTD").slice(0,2).map(row=>({...row,capturedAtMs:NOW-60*60*1000+(row.capturedAtMs-(NOW-5*60*60*1000))/8})),
    ...snapshots("CCCUSDT")
  ];
  const result=selectTabdealTournamentUniverse({markets,candleRows:rows,bookSnapshots:books,nowMs:NOW});
  assert.ok(!result.selectedSymbols.includes("AAAUSDT"));
  assert.ok(!result.selectedSymbols.includes("BBBUSTD"));
  assert.ok(result.selectedSymbols.includes("CCCUSDT"));
  assert.ok(result.excluded.insufficientFreshBookSnapshots>=2);
});

test("requires minimum closed historical bars and refuses an insufficient universe",()=>{
  const symbols=["AAAUSDT","BBBUSTD"];
  const result=selectTabdealTournamentUniverse({
    markets:symbols.map(symbol=>market(symbol)),
    candleRows:candleRows(symbols,1_000),
    bookSnapshots:[...snapshots("AAAUSDT"),...snapshots("BBBUSTD")],
    nowMs:NOW
  });
  assert.equal(result.status,"insufficient_qualified_local_markets");
  assert.equal(result.tournamentReady,false);
  assert.equal(result.selectedCount,0);
  assert.equal(result.excluded.historyBelowMinimum,2);
});

test("rejects malformed configuration and never accepts stale, future or wrong-quote books",()=>{
  assert.throws(()=>selectTabdealTournamentUniverse({markets:{},candleRows:[],bookSnapshots:[],nowMs:NOW}),/input_invalid/);
  const symbols=["AAAUSDT","BBBUSTD","CCCUSDT"];
  const books=[
    ...snapshots("AAAUSDT").map(row=>({...row,quoteUnit:"IRT"})),
    ...snapshots("BBBUSTD").map(row=>({...row,capturedAtMs:NOW+60_000})),
    ...snapshots("CCCUSDT").map(row=>({...row,capturedAtMs:NOW-13*60*60*1000}))
  ];
  const result=selectTabdealTournamentUniverse({
    markets:symbols.map(symbol=>market(symbol)),
    candleRows:candleRows(symbols),
    bookSnapshots:books,nowMs:NOW
  });
  assert.equal(result.selectedCount,0);
  assert.equal(result.tournamentReady,false);
});

test("keeps the selection policy independent of external-exchange volume",()=>{
  assert.equal(TABDEAL_TOURNAMENT_SELECTION_POLICY.maximumSymbols,20);
  assert.equal(TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumHistoryBars,2_000);
});

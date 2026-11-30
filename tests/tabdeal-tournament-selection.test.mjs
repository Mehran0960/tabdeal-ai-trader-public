import test from "node:test";
import assert from "node:assert/strict";
import {
  selectTabdealTournamentUniverse,
  TABDEAL_TOURNAMENT_SELECTION_POLICY
} from "../src/tabdeal-tournament-selection.js";

const INTERVAL=14_400_000;
const NOW=Date.parse("2026-11-29T00:00:00.000Z");
const START=Date.parse("2025-06-01T00:00:00.000Z");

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
    bestBid:100,bestAsk:100*(1+spread/10_000),spreadBps:spread,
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
  const symbols=["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT","ADAUSDT","DOTUSDT"];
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
  assert.deepEqual(result.selectedSymbols,["BTCUSDT","ETHUSDT","XRPUSDT","SOLUSDT"]);
  assert.equal(result.selected[0].medianBottleneckDepthUsdt,70_000);
  assert.equal(result.tournamentReady,true);
  assert.equal(result.retrospectiveSelectionBias,true);
  assert.equal(result.paperReviewReady,false);
  assert.equal(result.localLiquidityCandidateCount,4);
  assert.equal(result.historyCoverageCandidateCount,6);
  assert.equal(result.historyCoverageSelectedCount,6);
  assert.deepEqual(result.historyCoverageSelectedSymbols,["ADAUSDT","BTCUSDT","DOTUSDT","ETHUSDT","SOLUSDT","XRPUSDT"]);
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
  assert.deepEqual(result.selectedSymbols,["AAAUSDT","BADUSDT","THINUSDT","WIDEUSDT"]);
  assert.equal(result.status,"degraded_history_only");
  assert.equal(result.method,"history_coverage_fallback_no_local_liquidity");
  assert.equal(result.localLiquiditySelectionReady,false);
  assert.equal(result.fallbackUsed,true);
  assert.equal(result.tournamentReady,true);
  assert.equal(result.paperReviewReady,false);
  assert.equal(result.excluded.orderRulesNotReady,1);
  assert.equal(result.excluded.spreadTooWide,1);
  assert.equal(result.excluded.depthTooThin,1);
});

test("falls back to history-only research when fewer than three symbols have fresh local book samples",()=>{
  const symbols=["AAAUSDT","BBBUSDT","CCCUSDT"];
  const markets=symbols.map(symbol=>market(symbol));
  const rows=candleRows(symbols);
  const books=[
    book("AAAUSDT",NOW-60*60*1000),
    book("AAAUSDT",NOW-30*60*1000),
    book("BBBUSDT",NOW-60*60*1000),
    book("BBBUSDT",NOW-30*60*1000),
    ...snapshots("CCCUSDT")
  ];
  const result=selectTabdealTournamentUniverse({markets,candleRows:rows,bookSnapshots:books,nowMs:NOW});
  assert.deepEqual(result.selectedSymbols,["AAAUSDT","BBBUSDT","CCCUSDT"]);
  assert.equal(result.status,"degraded_history_only");
  assert.equal(result.method,"history_coverage_fallback_no_local_liquidity");
  assert.equal(result.localLiquiditySelectionReady,false);
  assert.equal(result.fallbackUsed,true);
  assert.equal(result.localBooksReady,false);
  assert.equal(result.tournamentReady,true);
  assert.equal(result.paperReviewReady,false);
  assert.ok(result.excluded.insufficientFreshBookSnapshots>=2);
});

test("requires at least three history-qualified symbols before running degraded research",()=>{
  const symbols=["AAAUSDT","BBBUSDT","CCCUSDT"];
  const rows=[
    ...candleRows(["AAAUSDT","BBBUSDT"],2_001),
    ...candleRows(["CCCUSDT"],1_000)
  ];
  const result=selectTabdealTournamentUniverse({
    markets:symbols.map(symbol=>market(symbol)),
    candleRows:rows,
    bookSnapshots:[],
    nowMs:NOW
  });
  assert.equal(result.status,"insufficient_history_symbols");
  assert.equal(result.method,"history_coverage_fallback_no_local_liquidity");
  assert.equal(result.tournamentReady,false);
  assert.equal(result.fallbackUsed,true);
  assert.equal(result.selectedCount,2);
  assert.deepEqual(result.selectedSymbols,["AAAUSDT","BBBUSDT"]);
  assert.equal(result.excluded.historyBelowMinimum,1);
});

test("rejects malformed configuration and never accepts stale, future or wrong-quote books",()=>{
  assert.throws(()=>selectTabdealTournamentUniverse({markets:{},candleRows:[],bookSnapshots:[],nowMs:NOW}),/input_invalid/);
  const symbols=["AAAUSDT","BBBUSDT","CCCUSDT"];
  const books=[
    ...snapshots("AAAUSDT").map(row=>({...row,quoteUnit:"IRT"})),
    ...snapshots("BBBUSDT").map(row=>({...row,capturedAtMs:NOW+60_000})),
    ...snapshots("CCCUSDT").map(row=>({...row,capturedAtMs:NOW-13*60*60*1000}))
  ];
  const result=selectTabdealTournamentUniverse({
    markets:symbols.map(symbol=>market(symbol)),
    candleRows:candleRows(symbols),
    bookSnapshots:books,nowMs:NOW
  });
  assert.equal(result.status,"degraded_history_only");
  assert.equal(result.method,"history_coverage_fallback_no_local_liquidity");
  assert.equal(result.selectedCount,3);
  assert.equal(result.tournamentReady,true);
  assert.equal(result.localLiquiditySelectionReady,false);
  assert.equal(result.paperReviewReady,false);
});


test("history-only fallback ranks by valid closed-history coverage and is never Paper-ready",()=>{
  const symbols=["AAAUSDT","BBBUSDT","CCCUSDT","DDDUSDT"];
  const rows=[
    ...candleRows(["AAAUSDT"],2_001),
    ...candleRows(["BBBUSDT"],2_200),
    ...candleRows(["CCCUSDT"],2_100),
    ...candleRows(["DDDUSDT"],2_300)
  ];
  const result=selectTabdealTournamentUniverse({
    markets:symbols.map(symbol=>market(symbol,{ready:false})),
    candleRows:rows,
    bookSnapshots:[],
    nowMs:NOW
  });
  assert.equal(result.status,"degraded_history_only");
  assert.deepEqual(result.selectedSymbols,["DDDUSDT","BBBUSDT","CCCUSDT","AAAUSDT"]);
  assert.equal(result.selected[0].historyBars,2_300);
  assert.equal(result.selected[0].marketRulesReady,false);
  assert.equal(result.localLiquiditySelectionReady,false);
  assert.equal(result.localBooksReady,false);
  assert.equal(result.fallbackUsed,true);
  assert.equal(result.tournamentReady,true);
  assert.equal(result.paperReviewReady,false);
  assert.equal(result.retrospectiveSelectionBias,true);
});

test("history selector excludes only symbols with malformed or conflicting candles",()=>{
  const symbols=["BADUSDT","CONFLICTUSDT","AAAUSDT","BBBUSDT","CCCUSDT"];
  const rows=candleRows(symbols);
  const malformed=rows.find(row=>row.symbol==="BADUSDT");
  malformed.high=-1;
  const duplicateSource=rows.find(row=>row.symbol==="CONFLICTUSDT");
  rows.push({...duplicateSource,close:duplicateSource.close*1.01,high:duplicateSource.high*1.01});
  const result=selectTabdealTournamentUniverse({
    markets:symbols.map(symbol=>market(symbol,{ready:false})),
    candleRows:rows,
    bookSnapshots:[],
    nowMs:NOW
  });
  assert.equal(result.status,"degraded_history_only");
  assert.deepEqual(result.selectedSymbols,["AAAUSDT","BBBUSDT","CCCUSDT"]);
  assert.equal(result.historyCoverageCandidateCount,3);
  assert.equal(result.tournamentReady,true);
  assert.equal(result.localBooksReady,false);
  assert.equal(result.paperReviewReady,false);
  assert.equal(result.excluded.historyBelowMinimum,2);
});
test("keeps the selection policy independent of external-exchange volume",()=>{
  assert.equal(TABDEAL_TOURNAMENT_SELECTION_POLICY.maximumSymbols,20);
  assert.equal(TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumHistoryBars,2_000);
});

test("retains an explicit evaluation row for every manifest market, including thin or missing history",()=>{
  const symbols=["READYUSDT","SHORTUSDT","MISSINGUSDT","WIDEUSDT","RULESUSDT"];
  const rows=[
    ...candleRows(["READYUSDT","WIDEUSDT","RULESUSDT"],2_001),
    ...candleRows(["SHORTUSDT"],1_000)
  ];
  const markets=[
    market("READYUSDT"),
    market("SHORTUSDT"),
    market("MISSINGUSDT"),
    market("WIDEUSDT"),
    market("RULESUSDT",{ready:false})
  ];
  const books=[
    ...snapshots("READYUSDT"),
    ...snapshots("WIDEUSDT",{spread:45}),
    ...snapshots("RULESUSDT")
  ];
  const result=selectTabdealTournamentUniverse({
    markets,candleRows:rows,bookSnapshots:books,nowMs:NOW
  });
  assert.equal(result.marketEvaluationCount,symbols.length);
  assert.equal(result.marketEvaluationCoverage.totalMarkets,symbols.length);
  assert.deepEqual(
    result.marketEvaluations.map(row=>row.symbol).sort(),
    [...symbols].sort()
  );
  const bySymbol=Object.fromEntries(result.marketEvaluations.map(row=>[row.symbol,row]));
  assert.equal(bySymbol.READYUSDT.evaluationStatus,"qualified_for_tournament_selection");
  assert.equal(bySymbol.SHORTUSDT.evaluationStatus,"awaiting_history");
  assert.equal(bySymbol.SHORTUSDT.historyStatus,"warming_up");
  assert.equal(bySymbol.MISSINGUSDT.evaluationStatus,"awaiting_history");
  assert.equal(bySymbol.MISSINGUSDT.historyStatus,"unavailable_or_invalid");
  assert.equal(bySymbol.WIDEUSDT.evaluationStatus,"blocked_wide_spread");
  assert.equal(bySymbol.RULESUSDT.evaluationStatus,"blocked_market_rules");
  assert.equal(bySymbol.MISSINGUSDT.evaluationIncluded,true);
  assert.ok(bySymbol.MISSINGUSDT.blockers.includes("historical_data_missing_or_invalid"));
});

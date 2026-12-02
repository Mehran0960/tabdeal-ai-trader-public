import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {
  chooseTabdealChartResearchTarget,
  normalizeTabdealOfficialOhlcvResearchHistory,
  runTabdealOfficialOhlcvStrategyResearch
} from "../src/tabdeal-official-ohlcv-research.js";

const HOUR=60*60*1000;
const INTERVAL=15*60*1000;
const START=Date.UTC(2026,0,1,0,10);
const NOW=START+900*INTERVAL+5_000;

function candle(symbol,quoteAsset,index,close,overrides={}){
  const openTimeMs=START+index*INTERVAL;
  const open=close*0.999;
  return {
    recordType:"candle",source:"TABDEAL_OFFICIAL_OHLCV",provider:"TABDEAL",
    venue:"TABDEAL",market:"SPOT",symbol,chartSymbol:symbol.slice(0,-quoteAsset.length)+"_"+quoteAsset,
    baseAsset:symbol.slice(0,-quoteAsset.length),quoteAsset,
    quoteUnit:quoteAsset==="IRT"?"TOMAN":"USDT",resolution:"15",interval:"15m",
    intervalMs:INTERVAL,openTimeMs,closeTimeMs:openTimeMs+INTERVAL-1,
    open:String(open),high:String(close*1.002),low:String(close*0.998),close:String(close),
    volume:"123.45",volumeUnit:"UNVERIFIED",capturedAtMs:openTimeMs+INTERVAL,
    historicalBackfill:true,prospectiveValidationEligible:false,...overrides
  };
}
function fingerprint(row){
  return createHash("sha256").update([
    row.open,row.high,row.low,row.close,row.volume
  ].join("|")).digest("hex");
}
function rowsFor(quoteAsset="USDT",count=900){
  const symbols=quoteAsset==="USDT"
    ?["BTCUSDT","ETHUSDT","SOLUSDT"]:["BTCIRT","ETHIRT","SOLIRT"];
  const rates=[0.000025,0.000031,0.000037];
  return symbols.flatMap((symbol,s)=>Array.from({length:count},(_,i)=>{
    const close=100*Math.exp(rates[s]*i+0.001*Math.sin(i/17));
    return candle(symbol,quoteAsset,i,close);
  }));
}

test("normalizes exact official Tabdeal source, quote units and the non-UTC timestamp phase",()=>{
  const rows=rowsFor("IRT",900);
  const result=normalizeTabdealOfficialOhlcvResearchHistory(rows,{nowMs:NOW});
  assert.equal(result.status,"history_normalized");
  const group=result.groups.find(row=>row.quoteAsset==="IRT"&&row.resolution==="15");
  assert.ok(group);
  assert.equal(group.available,true);
  assert.equal(group.quoteUnit,"TOMAN");
  assert.equal(group.alignmentOffsetMinutes,10);
  assert.equal(group.volumeUsedForSignals,false);
  assert.equal(group.historicalBackfillOnly,true);
  assert.equal(group.prospectiveValidationEligible,false);
});

test("deduplicates revisions by capture time without modifying original archive evidence",()=>{
  const original=candle("BTCUSDT","USDT",1,101);
  const revised=candle("BTCUSDT","USDT",1,102,{
    recordType:"candle_revision",revisionNumber:1,capturedAtMs:original.capturedAtMs+HOUR,
    supersedesFingerprint:fingerprint(original)
  });
  const result=normalizeTabdealOfficialOhlcvResearchHistory([
    original,revised,...rowsFor("USDT",900).filter(row=>row.symbol!=="BTCUSDT"||row.openTimeMs!==original.openTimeMs)
  ],{nowMs:NOW});
  const group=result.groups.find(row=>row.quoteAsset==="USDT"&&row.resolution==="15");
  const price=group.candlesBySymbol.BTCUSDT.find(row=>row.time===revised.openTimeMs);
  assert.equal(price.close,102);
  assert.equal(result.revisionRecordCount,1);
});

test("rejects orphaned or forged candle revisions instead of overwriting history",()=>{
  const original=candle("BTCUSDT","USDT",1,101);
  const forged=candle("BTCUSDT","USDT",1,150,{
    recordType:"candle_revision",revisionNumber:1,
    capturedAtMs:original.capturedAtMs+HOUR,
    supersedesFingerprint:"0".repeat(64)
  });
  const result=normalizeTabdealOfficialOhlcvResearchHistory([
    original,forged,...rowsFor("USDT",900).filter(row=>
      row.symbol!=="BTCUSDT"||row.openTimeMs!==original.openTimeMs)
  ],{nowMs:NOW});
  const group=result.groups.find(row=>row.quoteAsset==="USDT"&&row.resolution==="15");
  const price=group.candlesBySymbol.BTCUSDT.find(row=>row.time===original.openTimeMs);
  assert.equal(price.close,101);
  assert.equal(result.invalidRecordCount,1);
  assert.equal(result.revisionRecordCount,0);
});

test("excludes forming bars, rejects invalid OHLC and keeps IRT separate from USDT",()=>{
  const base=rowsFor("USDT",900);
  const forming=candle("BTCUSDT","USDT",900,130,{capturedAtMs:NOW});
  const bad=candle("ETHUSDT","USDT",899,100,{high:"99"});
  const result=normalizeTabdealOfficialOhlcvResearchHistory([...base,forming,bad,...rowsFor("IRT",900)],{nowMs:NOW});
  assert.equal(result.invalidRecordCount,1);
  assert.ok(result.ignoredRecordCount>=1);
  assert.equal(result.groups.some(row=>row.quoteAsset==="USDT"&&row.quoteUnit==="TOMAN"),false);
  assert.equal(result.groups.some(row=>row.quoteAsset==="IRT"&&row.quoteUnit==="TOMAN"),true);
});

test("never synthesizes bars and uses only the latest shared contiguous section",()=>{
  const rows=rowsFor("USDT",900);
  const filtered=rows.filter(row=>row.symbol!=="SOLUSDT"||row.openTimeMs!==START+10*INTERVAL);
  const result=normalizeTabdealOfficialOhlcvResearchHistory(filtered,{nowMs:NOW});
  const group=result.groups.find(row=>row.quoteAsset==="USDT");
  assert.equal(group.available,true);
  assert.equal(group.latestContiguousBars,889);
  assert.equal(group.candlesBySymbol.SOLUSDT.some(row=>row.time===START+10*INTERVAL),false);
});

test("rejects different per-symbol timestamp phases instead of force-aligning",()=>{
  const rows=rowsFor("USDT",900);
  const shifted=rows.filter(row=>row.symbol!=="SOLUSDT").concat(
    rows.filter(row=>row.symbol==="SOLUSDT").map(row=>({
      ...row,openTimeMs:row.openTimeMs+60_000,closeTimeMs:row.closeTimeMs+60_000,capturedAtMs:row.capturedAtMs+60_000
    }))
  );
  const result=normalizeTabdealOfficialOhlcvResearchHistory(shifted,{nowMs:NOW});
  const group=result.groups.find(row=>row.quoteAsset==="USDT");
  assert.equal(group.available,false);
  assert.equal(group.reason,"symbol_timestamp_phases_not_aligned");
});

test("chooses only long spot positions and respects market trend gates",()=>{
  const periods={minHoldBars:4,maxHoldBars:32};
  const riskOff={riskOn:false,assets:{BTCUSDT:{}}};
  assert.deepEqual(chooseTabdealChartResearchTarget("ema_momentum_rotation",riskOff,null,0,periods),
    {target:null,reason:"broad_trend_risk_off"});
  const row={riskOn:true,assets:{
    BTCUSDT:{trendConfirmed:true,return24:0.03,score:1.2},
    ETHUSDT:{trendConfirmed:true,return24:0.04,score:1.5}
  }};
  assert.deepEqual(chooseTabdealChartResearchTarget("ema_momentum_rotation",row,null,0,periods),
    {target:"ETHUSDT",reason:"ema_trend_momentum_entry"});
  assert.deepEqual(chooseTabdealChartResearchTarget("ema_momentum_rotation",row,"BTCUSDT",2,periods),
    {target:"BTCUSDT",reason:"hold_trend_position"});
});

test("the historical screen runs 3 strategies across 3 explicit friction scenarios and never enables trading",()=>{
  const strategyNowMs=START+1_300*INTERVAL+5_000;
  const result=runTabdealOfficialOhlcvStrategyResearch({
    rows:rowsFor("USDT",1_300),nowMs:strategyNowMs
  });
  assert.equal(result.reportType,"TABDEAL_OFFICIAL_OHLCV_STRATEGY_RESEARCH");
  assert.equal(result.available,true);
  assert.equal(result.summary.testedStrategyCostCases,9);
  assert.equal(result.groups.length,1);
  assert.equal(result.groups[0].results.length,9);
  for(const row of result.groups[0].results){
    assert.ok(Number.isFinite(row.totalReturnPct));
    assert.ok(Number.isFinite(row.maxDrawdownPct));
    assert.equal(row.volumeUsedForSignals,false);
    assert.equal(row.leverageUsed,false);
    assert.equal(row.shortSellingUsed,false);
    assert.equal(row.liveTradingEnabled,false);
  }
  assert.equal(result.safety.paperTradingEnabled,false);
  assert.equal(result.safety.exchangeOrdersPlaced,0);
  assert.equal(result.safety.fundsMoved,false);
});

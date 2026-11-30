import test from "node:test";
import assert from "node:assert/strict";
import {
  computeTrendPullbackFeatures,
  runTabdealMicrocapitalPullbackResearch,
  TABDEAL_MICROCAPITAL_PULLBACK_POLICY
} from "../src/tabdeal-microcapital-pullback-research.js";

const INTERVAL=TABDEAL_MICROCAPITAL_PULLBACK_POLICY.interval;
const INTERVAL_MS=14_400_000;
const START=Date.UTC(2025,0,1);
const SYMBOLS=TABDEAL_MICROCAPITAL_PULLBACK_POLICY.symbols;

function closeAt(index){
  const base=100+index*0.08;
  if([350,1_550,2_050].includes(index))return base-4;
  if([351,1_551,2_051].includes(index))return base-2;
  return base;
}

function makeRows({count=2_400,scale=1}={}){
  const rows=[];
  for(const symbol of SYMBOLS){
    let previousClose=closeAt(0)*scale;
    for(let i=0;i<count;i++){
      const close=closeAt(i)*scale;
      const open=i===0?close-0.05*scale:previousClose;
      rows.push({
        recordType:"candle",
        provider:"binance_spot",
        symbol,
        baseAsset:symbol.slice(0,-4),
        quoteAsset:"USDT",
        quoteUnit:"USDT",
        interval:INTERVAL,
        openTimeMs:START+i*INTERVAL_MS,
        closeTimeMs:START+(i+1)*INTERVAL_MS-1,
        open,
        high:Math.max(open,close)+0.4*scale,
        low:[1_553,2_053].includes(i)?open-20*scale:Math.min(open,close)-0.4*scale,
        close,
        baseVolume:100,
        quoteVolume:close*100,
        tradeCount:500
      });
      previousClose=close;
    }
  }
  return rows;
}

function latestNow(rows){
  const latest=Math.max(...rows.filter(row=>row.symbol==="BTCUSDT").map(row=>row.closeTimeMs));
  return latest+60_000;
}

test("pre-registers a low-turnover long-only profile with live mandate risk limits and real fee assumptions",()=>{
  assert.equal(TABDEAL_MICROCAPITAL_PULLBACK_POLICY.id,"trend-pullback-4h-v1");
  assert.equal(TABDEAL_MICROCAPITAL_PULLBACK_POLICY.initialCapitalUsdt,25);
  assert.equal(TABDEAL_MICROCAPITAL_PULLBACK_POLICY.riskFraction,0.0025);
  assert.equal(TABDEAL_MICROCAPITAL_PULLBACK_POLICY.maxExposureFraction,0.20);
  assert.equal(TABDEAL_MICROCAPITAL_PULLBACK_POLICY.costScenarios[0].feeBpsPerSide,40);
  assert.equal(TABDEAL_MICROCAPITAL_PULLBACK_POLICY.costScenarios[1].feeBpsPerSide,50);
  assert.equal(TABDEAL_MICROCAPITAL_PULLBACK_POLICY.costScenarios[2].feeBpsPerSide,75);
});

test("detects an EMA20 pullback reclaim only after the closed recovery candle",()=>{
  const candles=[];
  let previousClose=closeAt(0);
  for(let i=0;i<600;i++){
    const close=closeAt(i);
    const open=i===0?close-0.05:previousClose;
    candles.push({
      time:Math.floor(START/1000)+i*INTERVAL_MS/1000,
      open,high:Math.max(open,close)+0.4,
      low:Math.min(open,close)-0.4,close,volume:100
    });
    previousClose=close;
  }
  const features=computeTrendPullbackFeatures(candles);
  assert.equal(features.entrySignals.slice(0,230).some(Boolean),false);
  assert.equal(features.entrySignals[351],false);
  assert.equal(features.entrySignals[352],true);
});

test("does not use future candles to calculate an earlier pullback signal",()=>{
  const candles=[];
  let previousClose=closeAt(0);
  for(let i=0;i<600;i++){
    const close=closeAt(i);
    const open=i===0?close-0.05:previousClose;
    candles.push({
      time:Math.floor(START/1000)+i*INTERVAL_MS/1000,
      open,high:Math.max(open,close)+0.4,
      low:Math.min(open,close)-0.4,close,volume:100
    });
    previousClose=close;
  }
  const altered=candles.map(row=>({...row}));
  for(let i=400;i<altered.length;i++){
    altered[i].open*=1.7;altered[i].high*=1.7;altered[i].low*=1.7;altered[i].close*=1.7;
  }
  const first=computeTrendPullbackFeatures(candles);
  const second=computeTrendPullbackFeatures(altered);
  for(let i=0;i<400;i++){
    assert.equal(first.entrySignals[i],second.entrySignals[i]);
    assert.equal(first.trendExitSignals[i],second.trendExitSignals[i]);
  }
});

test("runs separate OOS and holdout simulations for the full five-symbol set and never promotes",()=>{
  const rows=makeRows();
  const report=runTabdealMicrocapitalPullbackResearch({rows,nowMs:latestNow(rows)});
  assert.equal(report.status,"research_complete");
  assert.equal(report.results.length,5);
  assert.equal(report.results.every(row=>row.available),true);
  assert.equal(report.results[0].scenarios.length,3);
  const btcRows=rows.filter(row=>row.symbol==="BTCUSDT").map(row=>({
    time:Math.floor(row.openTimeMs/1000),open:row.open,high:row.high,low:row.low,close:row.close
  }));
  assert.equal(computeTrendPullbackFeatures(btcRows).entrySignals[1_552],true);
  assert.equal(btcRows[1_553].low<btcRows[1_553].open-2.5*computeTrendPullbackFeatures(btcRows).atr[1_552],true);
  assert.ok(report.results[0].scenarios[0].oos.tradeCount>=1);
  assert.ok(report.results[0].scenarios[0].holdout.tradeCount>=1);
  assert.equal(report.results[0].scenarios[0].oos.trades[0].exitReason,
    "initial_atr_stop_same_bar");
  assert.equal(report.results[0].scenarios[0].oos.trades[0].holdDays,0);
  assert.equal(report.strategy.minimumExchangeNotionalApplied,false);
  assert.equal(report.promotion.paperAllowed,false);
  assert.equal(report.promotion.liveTradingAllowed,false);
  assert.equal(report.safety.exchangeOrdersPlaced,0);
  assert.equal(report.safety.liveTradingEnabled,false);
  assert.equal(report.safety.fundsMoved,false);
  assert.ok(report.warnings.some(value=>value.includes("not an independent fresh holdout")));
});

test("records every fee/slippage case and includes its costs in net trade PnL",()=>{
  const rows=makeRows();
  const report=runTabdealMicrocapitalPullbackResearch({rows,nowMs:latestNow(rows)});
  const scenarios=report.results.find(row=>row.symbol==="BTCUSDT").scenarios;
  assert.deepEqual(scenarios.map(row=>[
    row.costScenario,row.feeBpsPerSide,row.slippageBpsPerSide
  ]),[
    ["base",40,10],["moderate",50,25],["severe",75,50]
  ]);
  for(const scenario of scenarios){
    for(const period of ["oos","holdout"]){
      const result=scenario[period];
      assert.ok(Number.isFinite(result.totalReturnPct));
      assert.ok(result.totalFeesUsdt>=0);
      for(const trade of result.trades){
        assert.ok(trade.entryFee>=0);
        assert.ok(trade.exitFee>=0);
        assert.ok(Number.isFinite(trade.netPnlUsdt));
        const calculatedNetPnl=trade.exitPrice*trade.quantity-trade.exitFee-
          (trade.entryPrice*trade.quantity+trade.entryFee);
        assert.ok(Math.abs(trade.netPnlUsdt-calculatedNetPnl)<1e-8);
      }
    }
  }
});

test("blocks short, stale and gapped histories without promoting or creating orders",()=>{
  const short=makeRows({count:1_500});
  const shortReport=runTabdealMicrocapitalPullbackResearch({rows:short,nowMs:latestNow(short)});
  assert.equal(shortReport.status,"data_not_ready");
  assert.equal(shortReport.promotion.liveTradingAllowed,false);
  assert.equal(shortReport.safety.exchangeOrdersPlaced,0);

  const full=makeRows();
  const staleReport=runTabdealMicrocapitalPullbackResearch({
    rows:full,nowMs:latestNow(full)+13*60*60*1000
  });
  assert.equal(staleReport.status,"data_not_ready");

  const gapped=makeRows();
  const index=gapped.findIndex(row=>row.symbol==="BTCUSDT"&&row.openTimeMs===START+1_500*INTERVAL_MS);
  gapped.splice(index,1);
  const gapReport=runTabdealMicrocapitalPullbackResearch({rows:gapped,nowMs:latestNow(gapped)});
  assert.equal(gapReport.results.find(row=>row.symbol==="BTCUSDT").available,false);
  assert.equal(gapReport.safety.fundsMoved,false);
});

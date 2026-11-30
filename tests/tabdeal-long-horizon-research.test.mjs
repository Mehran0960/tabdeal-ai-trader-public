import test from "node:test";
import assert from "node:assert/strict";
import {
  runTabdealLongHorizonResearch,
  computePositionFeatures,
  TABDEAL_LONG_HORIZON_POLICY
} from "../src/tabdeal-long-horizon-research.js";

const INTERVAL=TABDEAL_LONG_HORIZON_POLICY.intervalMs;
const START=Date.UTC(2025,0,1);

function makeRows({count=2_700,closeAt=index=>100+index*0.1}={}){
  const rows=[];
  let previousClose=closeAt(0);
  for(let i=0;i<count;i++){
    const close=closeAt(i);
    const open=i===0?close-0.05:previousClose;
    rows.push({
      recordType:"candle",
      provider:"binance_spot",
      symbol:"BTCUSDT",
      baseAsset:"BTC",
      quoteAsset:"USDT",
      quoteUnit:"USDT",
      interval:"4h",
      openTimeMs:START+i*INTERVAL,
      closeTimeMs:START+(i+1)*INTERVAL-1,
      open,
      high:Math.max(open,close)+0.01,
      low:Math.min(open,close)-0.02,
      close,
      baseVolume:10,
      quoteVolume:close*10,
      tradeCount:100
    });
    previousClose=close;
  }
  return rows;
}
function nowAfter(rows){return rows.at(-1).closeTimeMs+60_000;}
function baseScenario(report){
  return report.results.find(row=>row.symbol==="BTCUSDT").scenarios
    .find(row=>row.costScenario==="base");
}

test("uses true 20-day UTC daily ATR and never reads an unfinished daily candle",()=>{
  const candles=[];
  const days=24;
  let previousClose=100;
  for(let day=0;day<days;day++){
    const dayStart=Date.UTC(2025,0,1)/1000+day*86_400;
    let open=previousClose;
    for(let bar=0;bar<6;bar++){
      const close=open+1;
      candles.push({
        time:dayStart+bar*INTERVAL/1000,
        open,
        high:close+0.1,
        low:open-0.1,
        close,
        volume:10
      });
      open=close;
    }
    previousClose=open;
  }
  const features=computePositionFeatures(candles);
  const lastBarOfDay20=20*6+5;
  assert.equal(features.atr20d[lastBarOfDay20-1],null);
  assert.ok(Math.abs(features.atr20d[lastBarOfDay20]-6.2)<1e-9);
  // The next UTC day's first 4h bar still sees yesterday's completed ATR.
  assert.ok(Math.abs(features.atr20d[21*6]-6.2)<1e-9);
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.atrLookbackDailyBars,20);
});

test("pre-registers a 55-day breakout, 200-day rising regime and no maximum holding time",()=>{
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.entryLookbackBars,330);
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.exitLookbackBars,120);
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.regimeSmaBars,1_200);
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.regimeSlopeBars,180);
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.trailingAtrMultiple,3);
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.riskFraction,0.0025);
  assert.equal(TABDEAL_LONG_HORIZON_POLICY.maxExposureFraction,0.20);
});

test("enters at the next 4h open and lets a valid trend position remain open for months",()=>{
  const rows=makeRows();
  const report=runTabdealLongHorizonResearch({rows,nowMs:nowAfter(rows)});
  const base=baseScenario(report);
  assert.equal(report.status,"data_not_ready"); // Only BTC is supplied; this is not full-universe readiness.
  assert.equal(report.strategy.holdingPeriod,"No fixed maximum holding time. Hold while the registered trend/exit rules remain valid.");
  assert.equal(base.oos.tradeCount,1);
  assert.equal(base.oos.trades[0].exitReason,"end_of_test_liquidation");
  assert.ok(base.oos.averageHoldDays>60);
  assert.equal(base.oos.trades[0].entryTime,rows[Math.floor(rows.length*0.60)+1].openTimeMs/1000);
  assert.equal(report.safety.exchangeOrdersPlaced,0);
  assert.equal(report.safety.liveTradingEnabled,false);
});

test("the 3x ATR trailing stop exits conservatively when the market reverses sharply",()=>{
  const rows=makeRows({
    closeAt:index=>{
      if(index<=1_800)return 100+index*0.1;
      if(index===1_801)return (100+1_800*0.1)*0.90;
      return (100+1_800*0.1)*0.90-(index-1_801)*0.15;
    }
  });
  const report=runTabdealLongHorizonResearch({rows,nowMs:nowAfter(rows)});
  const oos=baseScenario(report).oos;
  assert.ok(oos.tradeCount>=1);
  assert.ok(oos.trades.some(row=>row.exitReason==="trailing_atr_stop"));
});

test("models the observed 40 bps fee and increasingly adverse stress costs",()=>{
  const rows=makeRows();
  const report=runTabdealLongHorizonResearch({rows,nowMs:nowAfter(rows)});
  const scenarios=report.results.find(row=>row.symbol==="BTCUSDT").scenarios;
  assert.equal(scenarios[0].feeBpsPerSide,40);
  assert.equal(scenarios[0].slippageBpsPerSide,10);
  assert.equal(scenarios[1].feeBpsPerSide,50);
  assert.equal(scenarios[2].feeBpsPerSide,75);
  assert.ok(scenarios[0].oos.totalReturnPct>scenarios[1].oos.totalReturnPct);
  assert.ok(scenarios[1].oos.totalReturnPct>scenarios[2].oos.totalReturnPct);
});

test("refuses insufficient, stale and gapped local history without promoting a strategy",()=>{
  const tooShort=makeRows({count:1_500});
  const shortReport=runTabdealLongHorizonResearch({rows:tooShort,nowMs:nowAfter(tooShort)});
  assert.equal(shortReport.results.find(row=>row.symbol==="BTCUSDT").available,false);

  const full=makeRows();
  const staleReport=runTabdealLongHorizonResearch({
    rows:full,nowMs:nowAfter(full)+13*60*60*1000
  });
  assert.equal(staleReport.results.find(row=>row.symbol==="BTCUSDT").available,false);

  const gapped=makeRows();
  gapped.splice(1_500,1);
  const gapReport=runTabdealLongHorizonResearch({rows:gapped,nowMs:nowAfter(gapped)});
  assert.equal(gapReport.results.find(row=>row.symbol==="BTCUSDT").available,false);
  assert.equal(gapReport.promotion.paperAllowed,false);
  assert.equal(gapReport.promotion.liveTradingAllowed,false);
  assert.equal(gapReport.safety.fundsMoved,false);
});

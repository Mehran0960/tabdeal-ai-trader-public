import test from "node:test";
import assert from "node:assert/strict";
import {
  STRATEGY_FAMILIES, STRATEGY_TOURNAMENT_COSTS, STRATEGY_TOURNAMENT_POLICY,
  normalizeStrategyTournamentHistory, runStrategyFamilyTournament,
  strategyTournamentInternals
} from "../src/strategy-family-tournament.js";
const INTERVAL=STRATEGY_TOURNAMENT_POLICY.intervalMs;
const START=Date.parse("2020-01-01T00:00:00.000Z");
const SYMBOLS=["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT","DOGEUSDT"];
const BASES={BTCUSDT:30000,ETHUSDT:1000,SOLUSDT:40,XRPUSDT:0.3,DOGEUSDT:0.05};
function makeRows({count=900,omitSymbol=null,omitIndex=-1}={}){
  const rows=[];
  for(let s=0;s<SYMBOLS.length;s++){
    const symbol=SYMBOLS[s];
    for(let i=0;i<count;i++){
      if(symbol===omitSymbol&&i===omitIndex)continue;
      const trend=0.00012*i,wave=0.018*Math.sin(i/35+s*0.7),cycle=0.008*Math.sin(i/9+s*0.5);
      const close=BASES[symbol]*Math.exp(trend+wave+cycle);
      const previousClose=i===0?close/Math.exp(0.00012):
        BASES[symbol]*Math.exp(0.00012*(i-1)+0.018*Math.sin((i-1)/35+s*0.7)+
          0.008*Math.sin((i-1)/9+s*0.5));
      const open=previousClose,time=START+i*INTERVAL;
      rows.push({recordType:"candle",provider:"binance_spot",symbol,baseAsset:symbol.replace("USDT",""),
        quoteAsset:"USDT",quoteUnit:"USDT",interval:"4h",openTimeMs:time,
        closeTimeMs:time+INTERVAL-1,open,high:Math.max(open,close)*1.002,
        low:Math.min(open,close)*0.998,close,baseVolume:1000,tradeCount:1000});
    }
  }
  return rows;
}
const TEST_NOW=START+900*INTERVAL+1000;

test("pre-registers six Spot-only strategy families and three escalating cost cases",()=>{
  assert.deepEqual(STRATEGY_FAMILIES.map(row=>row.id),["relative_value","momentum","hybrid","donchian_breakout","mean_reversion_spot","dual_momentum_cash_filter"]);
  assert.deepEqual(STRATEGY_TOURNAMENT_COSTS.map(row=>row.id),["base","moderate","severe"]);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.maximumDrawdownPct,20);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.discoveryFraction,0.70);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.donchianEntryLookbackBars,55);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.donchianExitLookbackBars,20);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.donchianMinimumHoldBars,6);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.meanReversionTrendEmaBars,200);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.meanReversionEntryRsi,5);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.meanReversionMaximumHoldBars,6);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.dualMomentumSlowSmaBars,1_200);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.dualMomentumFastReturnBars,180);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.dualMomentumSlowReturnBars,540);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.dualMomentumMinimumHoldBars,180);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.dualMomentumMinimumReturn30d,0.02);
  assert.equal(STRATEGY_TOURNAMENT_POLICY.dualMomentumMinimumReturn90d,0.05);
});
test("normalizes synchronized closed Binance USDT candles and keeps one contiguous segment",()=>{
  const history=normalizeStrategyTournamentHistory(makeRows(),{nowMs:TEST_NOW});
  assert.equal(history.available,true);
  assert.equal(history.symbols.length,5);
  assert.equal(history.latestContiguousBars,900);
  assert.equal(history.candlesBySymbol.BTCUSDT.length,900);
});
test("does not forward-fill a gap in the latest common contiguous segment",()=>{
  const rows=makeRows({omitSymbol:"DOGEUSDT",omitIndex:800});
  const history=normalizeStrategyTournamentHistory(rows,{nowMs:TEST_NOW});
  assert.equal(history.available,false);
  assert.equal(history.reason,"tournament_aligned_contiguous_history_below_minimum");
});
test("malformed history outside the selected tournament symbols cannot block their evaluation",()=>{
  const rows=makeRows({count:2_001});
  const excluded={...rows.find(row=>row.symbol==="DOGEUSDT"),open:-1,high:-2,low:-3,close:-4};
  const selected=SYMBOLS.filter(symbol=>symbol!=="DOGEUSDT");
  const nowMs=START+2_001*INTERVAL+1_000;
  const history=normalizeStrategyTournamentHistory([...rows,excluded],{
    nowMs,symbols:selected
  });
  assert.equal(history.available,true);
  assert.deepEqual(history.symbols,selected);
  assert.equal(history.ignoredRecordCount>0,true);
});

test("quarantines one symbol with a conflicting duplicate while retaining clean symbol histories",()=>{
  const rows=makeRows();
  const original=rows.find(row=>row.symbol==="BTCUSDT"&&row.openTimeMs===START+100*INTERVAL);
  const duplicate={...original,close:original.close*1.01,high:original.high*1.02};
  const history=normalizeStrategyTournamentHistory([...rows,duplicate],{nowMs:TEST_NOW});
  assert.equal(history.available,true);
  assert.equal(history.excludedInvalidSymbolCount,1);
  assert.ok(history.excludedInvalidBySymbol.BTCUSDT.includes("conflicting_duplicate_candle"));
  assert.equal(history.symbols.includes("BTCUSDT"),false);
  assert.deepEqual(history.symbols,["DOGEUSDT","ETHUSDT","SOLUSDT","XRPUSDT"]);
});
test("skips malformed non-object records while retaining valid symbol histories",()=>{
  const rows=makeRows({count:900});
  rows.push(null);
  rows.push("not-a-candle-record");
  const history=normalizeStrategyTournamentHistory(rows,{nowMs:TEST_NOW});
  assert.equal(history.available,true);
  assert.equal(history.invalidRecordCount,2);
  assert.equal(history.excludedInvalidSymbolCount,0);
  assert.equal(history.symbols.length,5);
});

test("returns data-not-ready when symbol quarantine leaves fewer than three clean histories",()=>{
  const rows=makeRows({count:900});
  for(const row of rows){
    if(row.symbol==="BTCUSDT"||row.symbol==="ETHUSDT"||row.symbol==="SOLUSDT"){
      if(row.openTimeMs===START+100*INTERVAL)row.high=-1;
    }
  }
  const history=normalizeStrategyTournamentHistory(rows,{nowMs:TEST_NOW});
  assert.equal(history.available,false);
  assert.equal(history.reason,"tournament_too_few_eligible_symbols");
  assert.equal(history.excludedInvalidSymbolCount,3);
  assert.deepEqual(Object.keys(history.excludedInvalidBySymbol).sort(),["BTCUSDT","ETHUSDT","SOLUSDT"]);
});

test("excludes stablecoin and leveraged-token base assets",()=>{
  const rows=makeRows(),excluded=[
    {...rows[0],symbol:"USDCUSDT",baseAsset:"USDC"},
    {...rows[1],symbol:"BTCUPUSDT",baseAsset:"BTCUP"}
  ];
  const history=normalizeStrategyTournamentHistory([...rows,...excluded],{nowMs:TEST_NOW});
  assert.equal(history.available,true);
  assert.equal(history.symbols.includes("USDCUSDT"),false);
  assert.equal(history.symbols.includes("BTCUPUSDT"),false);
});
test("builds prior-bar 55/20 Donchian channels and ATR without reading the current bar into entry high",()=>{
  const symbols=["BTCUSDT","ETHUSDT","SOLUSDT"];
  const candlesBySymbol={};
  for(const symbol of symbols){
    candlesBySymbol[symbol]=Array.from({length:240},(_,i)=>({
      time:START+i*INTERVAL,open:100,high:101,low:99,close:100,volume:1000
    }));
  }
  candlesBySymbol.BTCUSDT[239]={time:START+239*INTERVAL,open:100,high:104,low:99,close:103,volume:1000};
  const {features,firstIndex}=strategyTournamentInternals.buildTournamentFeatures({
    symbols,candlesBySymbol,latestContiguousBars:240
  });
  const row=features[239];
  assert.ok(firstIndex<=239);
  assert.equal(row.assets.BTCUSDT.donchianEntryChannelHigh,101);
  assert.equal(row.assets.BTCUSDT.donchianExitChannelLow,99);
  assert.ok(row.assets.BTCUSDT.donchianAtr20>0);
  assert.ok(row.assets.BTCUSDT.breakoutStrengthAtr>=STRATEGY_TOURNAMENT_POLICY.donchianMinimumBreakoutAtr);
  assert.equal(row.assets.BTCUSDT.donchianBreakout,true);
  assert.equal(row.assets.BTCUSDT.donchianExit,false);
  assert.equal(row.assets.ETHUSDT.donchianBreakout,false);
});

test("Donchian breakout entry ranks fresh channel breaks without requiring the shared EMA trend flag",()=>{
  const row={assets:{
    BTCUSDT:{donchianBreakout:true,breakoutStrengthAtr:1.2,donchianExit:false,trendConfirmed:false},
    ETHUSDT:{donchianBreakout:true,breakoutStrengthAtr:1.8,donchianExit:false,trendConfirmed:false},
    SOLUSDT:{donchianBreakout:false,breakoutStrengthAtr:0.2,donchianExit:false,trendConfirmed:true}
  }};
  const result=strategyTournamentInternals.chooseTarget("donchian_breakout",row,null,0);
  assert.deepEqual(result,{target:"ETHUSDT",reason:"donchian_55_bar_breakout"});
});

test("Donchian exits on a 20-bar channel breakdown and rotates only after its minimum hold",()=>{
  const row={assets:{
    BTCUSDT:{donchianBreakout:false,breakoutStrengthAtr:-0.2,donchianExit:true},
    ETHUSDT:{donchianBreakout:true,breakoutStrengthAtr:1.4,donchianExit:false}
  }};
  const exit=strategyTournamentInternals.chooseTarget("donchian_breakout",row,"BTCUSDT",20);
  assert.deepEqual(exit,{target:"ETHUSDT",reason:"donchian_20_bar_channel_exit_rotate"});
  const holdRow={assets:{
    BTCUSDT:{donchianBreakout:false,breakoutStrengthAtr:0.3,donchianExit:false},
    ETHUSDT:{donchianBreakout:true,breakoutStrengthAtr:1.0,donchianExit:false}
  }};
  const tooEarly=strategyTournamentInternals.chooseTarget("donchian_breakout",holdRow,"BTCUSDT",5);
  assert.deepEqual(tooEarly,{target:"BTCUSDT",reason:"hold_donchian_position"});
  const rotate=strategyTournamentInternals.chooseTarget("donchian_breakout",holdRow,"BTCUSDT",6);
  assert.deepEqual(rotate,{target:"ETHUSDT",reason:"donchian_stronger_breakout_rotation"});
});

test("Donchian does not open a position without a fresh upper-channel breakout",()=>{
  const row={assets:{
    BTCUSDT:{donchianBreakout:false,breakoutStrengthAtr:-0.1,donchianExit:false},
    ETHUSDT:{donchianBreakout:false,breakoutStrengthAtr:-0.5,donchianExit:false}
  }};
  const result=strategyTournamentInternals.chooseTarget("donchian_breakout",row,null,0);
  assert.deepEqual(result,{target:null,reason:"no_qualified_breakout"});
});


test("computes causal RSI(2), rising EMA(200), rolling VWAP(20), and a discounted mean-reversion entry",()=>{
  const symbols=["BTCUSDT","ETHUSDT","SOLUSDT"];
  const candlesBySymbol={};
  for(const symbol of symbols){
    candlesBySymbol[symbol]=Array.from({length:240},(_,i)=>{
      const close=100+i*0.1;
      return {time:START+i*INTERVAL,open:close,high:close*1.001,low:close*0.999,
        close,volume:1000};
    });
  }
  candlesBySymbol.BTCUSDT[238]={
    time:START+238*INTERVAL,open:122.1,high:122.2,low:121.8,close:122.0,volume:1000
  };
  candlesBySymbol.BTCUSDT[239]={
    time:START+239*INTERVAL,open:122.0,high:122.1,low:120.7,close:120.8,volume:1000
  };
  const {features,firstIndex}=strategyTournamentInternals.buildTournamentFeatures({
    symbols,candlesBySymbol,latestContiguousBars:240
  });
  const asset=features[239].assets.BTCUSDT;
  assert.ok(firstIndex>=STRATEGY_TOURNAMENT_POLICY.meanReversionTrendEmaBars+
    STRATEGY_TOURNAMENT_POLICY.meanReversionTrendSlopeBars);
  assert.equal(asset.meanReversionTrendConfirmed,true);
  assert.equal(asset.meanReversionRsi2,0);
  assert.ok(asset.meanReversionVwap>asset.close);
  assert.ok(asset.meanReversionDiscountFraction>=
    STRATEGY_TOURNAMENT_POLICY.meanReversionVwapDiscountFraction);
  assert.equal(asset.meanReversionEntry,true);
  assert.ok(asset.meanReversionSmaExit>0);
});

test("mean-reversion entry only selects fresh oversold candidates in a rising long-term Spot regime",()=>{
  const row={assets:{
    BTCUSDT:{meanReversionEntry:true,meanReversionRsi2:2,meanReversionDiscountFraction:0.01},
    ETHUSDT:{meanReversionEntry:true,meanReversionRsi2:1,meanReversionDiscountFraction:0.006},
    SOLUSDT:{meanReversionEntry:false,meanReversionRsi2:0,meanReversionDiscountFraction:0.02}
  }};
  const result=strategyTournamentInternals.chooseTarget("mean_reversion_spot",row,null,0);
  assert.deepEqual(result,{target:"ETHUSDT",reason:"rsi2_vwap_bull_regime_entry"});
  const noEntry=strategyTournamentInternals.chooseTarget("mean_reversion_spot",{
    assets:{BTCUSDT:{meanReversionEntry:false},ETHUSDT:{meanReversionEntry:false}}
  },null,0);
  assert.deepEqual(noEntry,{target:null,reason:"no_qualified_mean_reversion_entry"});
});

test("mean-reversion exits on its close/SMA/RSI rule or maximum hold and never forces a rotation",()=>{
  const row={assets:{
    BTCUSDT:{meanReversionEntry:false,meanReversionExit:true},
    ETHUSDT:{meanReversionEntry:true,meanReversionRsi2:3,meanReversionDiscountFraction:0.01}
  }};
  const rotate=strategyTournamentInternals.chooseTarget("mean_reversion_spot",row,"BTCUSDT",2);
  assert.deepEqual(rotate,{target:"ETHUSDT",reason:"mean_reversion_exit_rotate"});
  const exit=strategyTournamentInternals.chooseTarget("mean_reversion_spot",{
    assets:{BTCUSDT:{meanReversionEntry:false,meanReversionExit:false}}
  },"BTCUSDT",STRATEGY_TOURNAMENT_POLICY.meanReversionMaximumHoldBars);
  assert.deepEqual(exit,{target:null,reason:"mean_reversion_exit"});
  const hold=strategyTournamentInternals.chooseTarget("mean_reversion_spot",{
    assets:{BTCUSDT:{meanReversionEntry:false,meanReversionExit:false}}
  },"BTCUSDT",2);
  assert.deepEqual(hold,{target:"BTCUSDT",reason:"hold_mean_reversion_position"});
});

test("computes causal 200-day SMA, 30/90-day returns and a BTC-led cash regime for dual momentum",()=>{
  const symbols=["BTCUSDT","ETHUSDT","SOLUSDT"];
  const candlesBySymbol={};
  const rates={BTCUSDT:0.00014,ETHUSDT:0.00018,SOLUSDT:0.00024};
  for(const symbol of symbols){
    candlesBySymbol[symbol]=Array.from({length:1_500},(_,i)=>{
      const close=100*Math.exp(rates[symbol]*i+0.001*Math.sin(i/17));
      const prior=i===0?close/Math.exp(rates[symbol]):100*Math.exp(
        rates[symbol]*(i-1)+0.001*Math.sin((i-1)/17)
      );
      return {time:START+i*INTERVAL,open:prior,high:Math.max(prior,close)*1.002,
        low:Math.min(prior,close)*0.998,close,volume:1_000};
    });
  }
  const {features}=strategyTournamentInternals.buildTournamentFeatures({
    symbols,candlesBySymbol,latestContiguousBars:1_500
  });
  const row=features[1_499];
  assert.equal(row.dualMomentumRiskOn,true);
  assert.ok(row.dualMomentumBreadth>=0.50);
  for(const symbol of symbols){
    const asset=row.assets[symbol];
    assert.equal(asset.dualMomentumTrendConfirmed,true);
    assert.ok(asset.dualMomentumReturn30d>=0.02);
    assert.ok(asset.dualMomentumReturn90d>=0.05);
    assert.ok(asset.dualMomentumScore>0);
    assert.equal(asset.dualMomentumEligible,true);
  }
  const selected=strategyTournamentInternals.chooseTarget(
    "dual_momentum_cash_filter",row,null,0
  );
  assert.equal(selected.target,"SOLUSDT");
  assert.equal(selected.reason,"dual_momentum_30d_90d_entry");
});

test("dual momentum stays in cash when BTC loses its 200-day regime and never forces a rotation",()=>{
  const riskOff={dualMomentumRiskOn:false,assets:{
    BTCUSDT:{dualMomentumEligible:true,dualMomentumScore:1},
    ETHUSDT:{dualMomentumEligible:true,dualMomentumScore:2}
  }};
  assert.deepEqual(strategyTournamentInternals.chooseTarget(
    "dual_momentum_cash_filter",riskOff,null,0
  ),{target:null,reason:"dual_momentum_btc_regime_risk_off"});

  const row={dualMomentumRiskOn:true,assets:{
    BTCUSDT:{dualMomentumEligible:true,dualMomentumScore:0.50},
    ETHUSDT:{dualMomentumEligible:true,dualMomentumScore:0.90}
  }};
  assert.deepEqual(strategyTournamentInternals.chooseTarget(
    "dual_momentum_cash_filter",row,"BTCUSDT",90
  ),{target:"BTCUSDT",reason:"hold_dual_momentum_position"});
  assert.deepEqual(strategyTournamentInternals.chooseTarget(
    "dual_momentum_cash_filter",row,"BTCUSDT",180
  ),{target:"ETHUSDT",reason:"dual_momentum_leader_rotation"});
  const lostTrend={dualMomentumRiskOn:true,assets:{
    BTCUSDT:{dualMomentumEligible:false,dualMomentumScore:0.40},
    ETHUSDT:{dualMomentumEligible:true,dualMomentumScore:0.80}
  }};
  assert.deepEqual(strategyTournamentInternals.chooseTarget(
    "dual_momentum_cash_filter",lostTrend,"BTCUSDT",30
  ),{target:"ETHUSDT",reason:"dual_momentum_trend_lost_rotate"});
});

test("compares all families on identical OOS dates and costs without activating trading",()=>{
  const report=runStrategyFamilyTournament({rows:makeRows(),nowMs:TEST_NOW});
  assert.equal(report.available,true);
  assert.equal(report.reportType,"TABDEAL_STRATEGY_FAMILY_TOURNAMENT");
  assert.equal(report.results.length,18);
  assert.equal(report.gates.length,6);
  assert.equal(report.frictionlessDiagnostics.length,6);
  assert.deepEqual(new Set(report.results.map(row=>row.strategyId)),new Set(STRATEGY_FAMILIES.map(row=>row.id)));
  for(const family of STRATEGY_FAMILIES){
    assert.equal(report.results.filter(row=>row.strategyId===family.id).length,3);
    assert.ok(report.frictionlessDiagnostics.some(row=>row.strategyId===family.id));
  }
  assert.equal(report.frictionlessDiagnosticPolicy.includedInFdr,false);
  assert.equal(report.frictionlessDiagnosticPolicy.includedInPromotionGates,false);
  for(const row of report.frictionlessDiagnostics){
    assert.equal(row.costScenario,"frictionless_diagnostic_only");
    assert.equal(row.fdrIncluded,false);
    assert.equal(row.promotionEligible,false);
    assert.ok(Number.isFinite(row.grossReturnPct));
    assert.ok(Number.isFinite(row.grossExcessVsEqualWeightPct));
  }
  assert.equal(report.history.symbolCount,5);
  assert.equal(report.history.oosBars,270);
  for(const row of report.results){
    assert.equal(row.initialCapitalUsdt,1000);
    assert.ok(Number.isFinite(row.totalReturnPct));
    assert.ok(Number.isFinite(row.maxDrawdownPct));
    assert.equal(row.liveTradingEnabled,false);
  }
  assert.equal(report.safety.exchangeOrdersPlaced,0);
  assert.equal(report.safety.leverageUsed,false);
  assert.equal(report.paperTradingEnabled,false);
});
test("a strategy failing any risk, return or statistical gate is not promoted",()=>{
  const report=runStrategyFamilyTournament({rows:makeRows(),nowMs:TEST_NOW});
  const failing=report.results.find(row=>row.maxDrawdownPct>20||row.fdrQValue>0.05||
    row.totalReturnPct<=0||row.switchCount<6);
  if(failing){
    const gate=report.gates.find(row=>row.strategyId===failing.strategyId);
    assert.equal(gate.passedAllCostScenarios,false);
  }
});
test("BH adjustment is monotonic and bounds q-values",()=>{
  const q=strategyTournamentInternals.benjaminiHochberg([
    {pValue:0.001},{pValue:0.02},{pValue:0.03},{pValue:0.5}
  ]);
  assert.equal(q.length,4);
  assert.ok(q.every(value=>value>=0&&value<=1));
  assert.ok(q[0]<=q[1]&&q[1]<=q[2]&&q[2]<=q[3]);
});
test("separately prices the sell and buy legs of a rotation",()=>{
  const soldBought=strategyTournamentInternals.executeOrder({
    cash:0,position:{symbol:"BTCUSDT",quantity:1},target:"ETHUSDT",
    sellPrice:100,buyPrice:10,feeRate:0.001,slippageRate:0.001
  });
  assert.equal(soldBought.orderCount,2);
  assert.equal(soldBought.position.symbol,"ETHUSDT");
  assert.ok(Math.abs(soldBought.position.quantity-9.96)<0.02);
});
test("uses a next-bar execution price and charges each order",()=>{
  const result=strategyTournamentInternals.executeOrder({
    cash:1000,position:null,target:"BTCUSDT",buyPrice:110,feeRate:0.004,slippageRate:0.001
  });
  assert.equal(result.position.symbol,"BTCUSDT");
  assert.ok(result.position.quantity<1000/110);
});


test("uses liquidity-priority order and requires 2,000 bars for dynamic-universe membership",()=>{
  const tooShort=normalizeStrategyTournamentHistory(makeRows({count:900}),{
    nowMs:TEST_NOW,symbols:["DOGEUSDT","XRPUSDT","SOLUSDT","ETHUSDT","BTCUSDT"]
  });
  assert.equal(tooShort.available,false);
  assert.equal(tooShort.reason,"tournament_too_few_eligible_symbols");
  const nowMs=START+2000*INTERVAL+INTERVAL+1000;
  const full=normalizeStrategyTournamentHistory(makeRows({count:2001}),{
    nowMs,symbols:["DOGEUSDT","XRPUSDT","SOLUSDT","ETHUSDT","BTCUSDT"]
  });
  assert.equal(full.available,true);
  assert.deepEqual(full.symbols,["DOGEUSDT","XRPUSDT","SOLUSDT","ETHUSDT","BTCUSDT"]);
  assert.equal(full.latestContiguousBars,2001);
});

test("blocks Paper review when the dynamic exchange universe is incomplete",()=>{
  const report=runStrategyFamilyTournament({
    rows:makeRows({count:900}),nowMs:TEST_NOW,
    dynamicUniverse:{
      source:"dynamic_tabdeal_binance_spot_usdt",
      status:"capacity_exceeded",coverageComplete:false,
      eligibleBeforeCap:235,selectedMarketCount:200,omittedBySafetyCap:35
    }
  });
  assert.equal(report.universeCoverage.coverageComplete,false);
  assert.equal(report.paperReviewBlockReason,"dynamic_universe_coverage_incomplete");
  assert.deepEqual(report.prospectivePaperCandidates,[]);
});

test("ignores an open current candle without invalidating the rest of the symbol history",()=>{
  const rows=makeRows({count:900});
  const currentOpen=Math.floor(TEST_NOW/INTERVAL)*INTERVAL;
  const template=rows.find(row=>row.symbol==="BTCUSDT");
  rows.push({
    ...template,openTimeMs:currentOpen,closeTimeMs:currentOpen+INTERVAL-1,
    open:template.close,high:template.close*1.01,low:template.close*0.99,close:template.close
  });
  const history=normalizeStrategyTournamentHistory(rows,{nowMs:TEST_NOW});
  assert.equal(history.available,true);
  assert.equal(history.excludedInvalidSymbolCount,0);
  assert.equal(history.symbols.includes("BTCUSDT"),true);
  assert.equal(history.candlesBySymbol.BTCUSDT.length,900);
  assert.ok(!history.candlesBySymbol.BTCUSDT.some(row=>row.time===currentOpen));
});

test("excludes early-closed candle intervals without filling or fabricating a replacement",()=>{
  const rows=makeRows({count:900});
  const sample=rows.find(row=>row.symbol==="BTCUSDT"&&row.openTimeMs===START+400*INTERVAL);
  sample.closeTimeMs-=60_000;
  const history=normalizeStrategyTournamentHistory(rows,{nowMs:TEST_NOW});
  assert.equal(history.available,true);
  assert.equal(history.excludedIncompleteCandleCount,1);
  assert.equal(history.excludedIncompleteBySymbol.BTCUSDT,1);
  assert.equal(history.candlesBySymbol.BTCUSDT.length,499);
  assert.ok(!history.candlesBySymbol.BTCUSDT.some(row=>row.time===sample.openTimeMs));
});

test("quarantines a symbol with an invalid candle close time without stopping others",()=>{
  const rows=makeRows();
  rows[0].closeTimeMs+=60_000;
  const history=normalizeStrategyTournamentHistory(rows,{nowMs:TEST_NOW});
  assert.equal(history.available,true);
  assert.equal(history.excludedInvalidSymbolCount,1);
  assert.ok(history.excludedInvalidBySymbol.BTCUSDT.includes("candle_fields_or_ohlc_invalid"));
  assert.equal(history.symbols.includes("BTCUSDT"),false);
  assert.equal(history.symbols.length,4);
});

test("blocks Paper review when historical testing used a retrospective current-liquidity shortlist",()=>{
  const report=runStrategyFamilyTournament({
    rows:makeRows({count:900}),nowMs:TEST_NOW,
    dynamicUniverse:{
      source:"dynamic_tabdeal_binance_spot_usdt",
      status:"complete",coverageComplete:true,
      eligibleBeforeCap:235,selectedMarketCount:235,omittedBySafetyCap:0,
      universeSelection:{
        method:"tabdeal_recent_local_orderbook_liquidity",
        tournamentReady:true,
        retrospectiveSelectionBias:true,
        paperReviewReady:false,
        selectedSymbols:["BTCUSDT","ETHUSDT","SOLUSDT"]
      }
    }
  });
  assert.equal(report.available,true);
  assert.equal(report.universeCoverage.coverageComplete,true);
  assert.equal(report.universeCoverage.tournamentUniverseReady,true);
  assert.equal(report.universeCoverage.retrospectiveSelectionBias,true);
  assert.equal(report.paperReviewBlockReason,"retrospective_local_liquidity_selection_bias");
  assert.deepEqual(report.prospectivePaperCandidates,[]);
  assert.equal(report.paperTradingEnabled,false);
  assert.equal(report.safety.exchangeOrdersPlaced,0);
});

test("legacy history without a current dynamic market manifest cannot qualify for Paper review",()=>{
  const report=runStrategyFamilyTournament({rows:makeRows({count:900}),nowMs:TEST_NOW});
  assert.equal(report.universeCoverage.coverageComplete,false);
  assert.equal(report.paperReviewBlockReason,"dynamic_universe_manifest_missing");
  assert.deepEqual(report.prospectivePaperCandidates,[]);
  assert.equal(report.paperTradingEnabled,false);
});

test("history-only degraded selection still runs historical research but remains Paper-blocked",()=>{
  const report=runStrategyFamilyTournament({
    rows:makeRows({count:900}),nowMs:TEST_NOW,
    dynamicUniverse:{
      source:"dynamic_tabdeal_usdt_spot",
      status:"complete",coverageComplete:true,
      eligibleBeforeCap:500,selectedMarketCount:500,omittedBySafetyCap:0,
      universeSelection:{
        method:"history_coverage_fallback_no_local_liquidity",
        status:"degraded_history_only",
        tournamentReady:true,
        localLiquiditySelectionReady:false,
        localLiquidityCandidateCount:1,
        fallbackUsed:true,
        localBooksReady:false,
        retrospectiveSelectionBias:true,
        paperReviewReady:false,
        selectedSymbols:SYMBOLS.slice(0,5)
      }
    }
  });
  assert.equal(report.available,true);
  assert.equal(report.history.symbolCount,5);
  assert.equal(report.universeCoverage.tournamentUniverseReady,true);
  assert.equal(report.universeCoverage.retrospectiveSelectionBias,true);
  assert.equal(report.universeCoverage.tournamentSelection.fallbackUsed,true);
  assert.equal(report.universeCoverage.tournamentSelection.localBooksReady,false);
  assert.equal(report.paperReviewBlockReason,"retrospective_local_liquidity_selection_bias");
  assert.deepEqual(report.prospectivePaperCandidates,[]);
  assert.equal(report.paperTradingEnabled,false);
  assert.equal(report.safety.exchangeOrdersPlaced,0);
});

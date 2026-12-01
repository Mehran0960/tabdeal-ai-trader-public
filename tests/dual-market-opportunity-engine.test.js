import test from "node:test";
import assert from "node:assert/strict";
import {
  DUAL_MARKET_OPPORTUNITY_POLICY as POLICY,
  normalizeDualMarketSpotMarket,
  normalizeDualMarketMinuteHistory,
  normalizeDualMarketHigherTimeframeBars,
  calculateAdx14,
  classifyDualMarketRegime,
  buildDualMarketOpportunityReport,
  buildDualMarketPaperRiskPlan
} from "../src/dual-market-opportunity-engine.js";

const NOW=Date.parse("2026-12-01T04:00:01.000Z");
const minuteStart=Math.floor(NOW/60_000)*60_000-240*60_000;

function market(symbol,base,quote="USDT",extra={}) {
  return {
    symbol,baseAsset:base,quoteAsset:quote,status:"TRADING",
    isSpotTradingAllowed:true,permissions:["SPOT"],
    filters:[
      {filterType:"LOT_SIZE",minQty:"0.001",maxQty:"1000000",stepSize:"0.001"},
      {filterType:"MARKET_LOT_SIZE",minQty:"0.001",stepSize:"0.001"},
      {filterType:"MIN_NOTIONAL",minNotional:"1"},
      {filterType:"PRICE_FILTER",tickSize:"0.01"}
    ],
    ...extra
  };
}

function minuteBars({count=240,start=100,changeBps=80,volume=1000,epoch=0,noTradeAt=[]}={}) {
  const rows=[];
  let prior=start;
  for(let i=0;i<count;i++) {
    const open=prior;
    const close=open*(1+changeBps/10_000);
    const quiet=noTradeAt.includes(i);
    rows.push({
      minute_open_ms:minuteStart+(240-count+i)*60_000,
      open_price:open.toFixed(8),
      high_price:(quiet?open:Math.max(open,close)*1.001).toFixed(8),
      low_price:(quiet?open:Math.min(open,close)*0.999).toFixed(8),
      close_price:(quiet?open:close).toFixed(8),
      base_volume:quiet?"0":"10",
      quote_volume:quiet?"0":String(volume),
      trade_count:quiet?0:10,
      continuity_epoch:epoch,
      coverage_status:quiet?"no_trade":"complete",
      is_closed:1
    });
    prior=quiet?open:close;
  }
  return rows;
}

function book({bid=99.95,ask=100.05,quantity=1000,scale=1}={}) {
  const bids=[],asks=[];
  for(let i=0;i<5;i++) {
    bids.push([(bid-i*0.01).toFixed(8),String(quantity*scale)]);
    asks.push([(ask+i*0.01).toFixed(8),String(quantity*scale)]);
  }
  return {bids,asks};
}

function reportFor({symbol="ABCUSDT",base="ABC",quote="USDT",changeBps=80,now=NOW,
  orderBook=book(),minuteRows=minuteBars({changeBps}),tradeAgeMs=5_000,usdtIrtBook=book({
    bid:299000,ask:299010,quantity:1000,scale:1000
  }),extraMarket={}}={}) {
  const marketRow=market(symbol,base,quote,extraMarket);
  const marketDataBySymbol={
    [symbol]:{
      minuteBars:minuteRows,
      tradeState:{last_trade_time_ms:now-tradeAgeMs,last_successful_poll_at_ms:now-5000},
      orderBook,
      bookReceivedAtMs:now-250
    }
  };
  return buildDualMarketOpportunityReport({
    markets:[marketRow],marketDataBySymbol,usdtIrtBook,nowMs:now
  });
}

test("calculates Wilder ADX only when enough closed bars exist and distinguishes directional from range regimes",()=>{
  const trending=Array.from({length:28},(_,index)=>{
    const close=100+index;
    return {open:close-0.8,high:close+0.2,low:close-1,close};
  });
  const ranging=Array.from({length:28},(_,index)=>{
    const close=100+(index%2?0.2:-0.2);
    return {open:100,high:101,low:99,close};
  });
  assert.equal(calculateAdx14(trending.slice(0,27)),null);
  assert.ok(calculateAdx14(trending)>95);
  assert.ok(calculateAdx14(ranging)<1);
});

test("classifies primary regime, volatility expansion and higher-timeframe conflict without fabricating missing data",()=>{
  const up=classifyDualMarketRegime({
    "15m":{status:"ready",barsAvailable:16,stats:{adx14:null}},
    "5m":{status:"ready",barsAvailable:48,stats:{
      adx14:32,close:106,ema20:104,ema50:null,return6Bps:45,
      atr14Bps:55,atrExpansionRatio:1.7,bollingerWidth20Bps:120,bollingerPosition20:0.9
    }},
    "1h":{status:"ready",barsAvailable:60,stats:{
      adx14:30,close:90,ema20:95,ema50:100,return6Bps:-70,
      atr14Bps:80,atrExpansionRatio:1.1
    }}
  });
  assert.equal(up.status,"ready");
  assert.equal(up.primaryTimeframe,"5m");
  assert.equal(up.trendState,"trending_up");
  assert.equal(up.volatilityState,"high");
  assert.equal(up.higherTimeframeAlignment,"conflicting");
  assert.equal(up.regimesByTimeframe["15m"].status,"insufficient_history");

  const oneHourOnly=classifyDualMarketRegime({
    "1h":{status:"ready",stats:{
      adx14:30,close:110,ema20:105,ema50:100,return6Bps:80,atrExpansionRatio:1
    }}
  });
  assert.equal(oneHourOnly.primaryTimeframe,"1h");
  assert.equal(oneHourOnly.higherTimeframeAlignment,"unavailable");

  const range=classifyDualMarketRegime({
    "5m":{status:"ready",stats:{
      adx14:10,close:100,ema20:100,ema50:100,atrExpansionRatio:0.6
    }}
  });
  assert.equal(range.trendState,"range");
  assert.equal(range.volatilityState,"low");

  const unavailable=classifyDualMarketRegime({
    "5m":{status:"ready",stats:{adx14:null}},
    "1m":{status:"history_insufficient",stats:{adx14:40}}
  });
  assert.equal(unavailable.status,"insufficient_history");
  assert.equal(unavailable.primaryTimeframe,null);
});

test("maps IRT to native Toman without a Rial x10 conversion",()=>{
  const normalized=normalizeDualMarketSpotMarket(market("BTCIRT","BTC","IRT"));
  assert.equal(normalized.valid,true);
  assert.equal(normalized.quoteAsset,"IRT");
  assert.equal(normalized.quoteUnit,"TOMAN");
  assert.equal(normalized.rules.minNotional,"1");
  assert.equal(normalizeDualMarketSpotMarket(market("BTCUSD","BTC","USD")).valid,false);
});

test("normalizes only contiguous closed native trade minutes and reports history gaps",()=>{
  const valid=normalizeDualMarketMinuteHistory(minuteBars(),{nowMs:NOW,limit:240});
  assert.equal(valid.status,"ready");
  assert.equal(valid.consecutiveBars,240);
  const rows=minuteBars();
  rows.splice(230,1);
  const gap=normalizeDualMarketMinuteHistory(rows,{nowMs:NOW,limit:240});
  assert.equal(gap.status,"warming_up");
  assert.equal(gap.consecutiveBars<240,true);
});

test("accepts only contiguous locally aggregated higher-timeframe bars and waits for sufficient history",()=>{
  function highBars(intervalMinutes,count,latestCloseMs){
    const intervalMs=intervalMinutes*60_000;
    const latestOpen=latestCloseMs-intervalMs;
    return Array.from({length:count},(_,i)=>{
      const openTimeMs=latestOpen-(count-i-1)*intervalMs;
      return {
        candle_open_ms:openTimeMs,candle_close_ms:openTimeMs+intervalMs,
        open_price:"100",high_price:String(Math.max(101,100+i*0.1+1)),low_price:"99",close_price:String(100+i*0.1),
        base_volume:"10",quote_volume:"1000",trade_count:100,
        minute_count:intervalMinutes,trading_minute_count:intervalMinutes,
        continuity_epoch:0,coverage_status:"complete"
      };
    });
  }
  const hourlyClose=Math.floor(NOW/(60*60_000))*(60*60_000);
  const hourly=normalizeDualMarketHigherTimeframeBars(highBars(60,50,hourlyClose),{
    intervalMinutes:60,nowMs:NOW,limit:120
  });
  assert.equal(hourly.status,"ready");
  assert.equal(hourly.bars.length,50);
  const daily=normalizeDualMarketHigherTimeframeBars(highBars(1440,20,
    Math.floor(NOW/(1440*60_000))*(1440*60_000)),{
    intervalMinutes:1440,nowMs:NOW,limit:120
  });
  assert.equal(daily.status,"ready");
  assert.equal(daily.bars.length,20);
  const gap=highBars(60,50,NOW);
  gap[30].candle_open_ms+=60_000;
  const rejected=normalizeDualMarketHigherTimeframeBars(gap,{
    intervalMinutes:60,nowMs:NOW,limit:120
  });
  assert.equal(rejected.status,"history_insufficient");
  assert.ok(rejected.consecutiveBars<50);
});

test("aggregates minute history into supported timeframes and leaves 1d blocked without 1,440 minutes",()=>{
  const result=reportFor({changeBps:20});
  const coverage=result.timeframeCoverage;
  assert.equal(coverage["1m"].readyMarkets,1);
  assert.equal(coverage["5m"].readyMarkets,1);
  assert.equal(coverage["15m"].readyMarkets,1);
  assert.equal(coverage["1d"].waitingMarkets,1);
  assert.equal(result.marketEvaluations[0].timeframes["1d"].status,"history_insufficient");
});

test("publishes multi-timeframe regime diagnostics for both markets without changing paper or live eligibility",()=>{
  const result=reportFor({changeBps:80});
  assert.equal(result.marketRegimes.length,1);
  assert.equal(result.regimeSummary.evaluatedMarkets,1);
  assert.equal(result.marketEvaluations[0].marketRegime.status,"ready");
  assert.equal(result.marketEvaluations[0].marketRegime.primaryTimeframe,"5m");
  const candidate=result.topCandidates.find(row=>row.family==="scalp_momentum");
  assert.ok(candidate);
  assert.equal(candidate.regimeDiagnosticsOnly,true);
  assert.equal(candidate.marketRegime.trendState,"trending_up");
  assert.equal(candidate.strategyRegimeTimeframe,"1m");
  assert.equal(candidate.strategyRegimeFit,"compatible");
  assert.equal(candidate.paperEligible,true);
  assert.equal(candidate.liveEligible,false);
});

test("discovers and ranks scalp/momentum candidates after conservative costs without fabricating win probability",()=>{
  const result=reportFor({changeBps:80});
  assert.ok(result.topCandidates.length>0);
  const candidate=result.topCandidates.find(row=>row.family==="scalp_momentum");
  assert.ok(candidate);
  assert.equal(candidate.paperEligible,true);
  assert.equal(candidate.liveEligible,false);
  assert.equal(candidate.successProbability,null);
  assert.equal(candidate.probabilityCalibration,"uncalibrated_no_success_probability_claim");
  assert.equal(candidate.signalAtMs,NOW);
  assert.equal(candidate.sourceCandleCloseAtMs,minuteStart+240*60_000);
  assert.ok(candidate.signalAtMs>=candidate.sourceCandleCloseAtMs);
  assert.ok(candidate.estimatedRoundTripFrictionBps>=80);
  assert.ok(candidate.historicalMoveMinusEstimatedCostsBps>0);
  assert.equal(result.execution.liveTradingEnabled,false);
});

test("blocks a candidate when current spread exceeds the execution limit",()=>{
  const result=reportFor({
    changeBps:100,
    orderBook:book({bid:99.5,ask:100.5})
  });
  const candidate=result.topCandidates.find(row=>row.family==="scalp_momentum");
  assert.ok(candidate);
  assert.equal(candidate.paperEligible,false);
  assert.ok(candidate.blockers.includes("spread_above_execution_limit"));
});

test("blocks sparse recent trade tapes and stale order books even when price signals exist",()=>{
  const sparseRows=minuteBars({changeBps:100,noTradeAt:Array.from({length:15},(_,i)=>225+i)});
  const sparse=reportFor({changeBps:100,minuteRows:sparseRows});
  const sparseCandidate=sparse.topCandidates.find(row=>row.family==="scalp_momentum");
  if(sparseCandidate) {
    assert.equal(sparseCandidate.paperEligible,false);
    assert.ok(sparseCandidate.blockers.includes("insufficient_recent_trade_count"));
  }

  const stale=reportFor({changeBps:100,now:NOW,tradeAgeMs:300_000});
  const staleCandidate=stale.topCandidates.find(row=>row.family==="scalp_momentum");
  assert.ok(staleCandidate);
  assert.equal(staleCandidate.paperEligible,false);
  assert.ok(staleCandidate.blockers.includes("actual_trade_tape_stale"));
});

test("keeps USDT and IRT markets in separate quote groups with explicit cross-quote conversion metadata",()=>{
  const usdt=market("BTCUSDT","BTC","USDT");
  const irt=market("BTCIRT","BTC","IRT");
  const fx=book({bid:299000,ask:299010,quantity:1000,scale:1_000_000});
  const report=buildDualMarketOpportunityReport({
    markets:[usdt,irt],
    marketDataBySymbol:{
      BTCUSDT:{minuteBars:minuteBars({changeBps:50}),tradeState:{last_trade_time_ms:NOW-1000},
        orderBook:book({bid:99.95,ask:100.05,quantity:1000}),bookReceivedAtMs:NOW-100},
      BTCIRT:{minuteBars:minuteBars({start:30_000_000,changeBps:50}),tradeState:{last_trade_time_ms:NOW-1000},
        orderBook:book({bid:30_500_000,ask:30_520_000,quantity:1000,scale:100_000}),bookReceivedAtMs:NOW-100}
    },
    usdtIrtBook:fx,nowMs:NOW
  });
  assert.equal(report.universe.byQuoteAsset.USDT.markets,1);
  assert.equal(report.universe.byQuoteAsset.IRT.markets,1);
  assert.equal(report.marketEvaluations.find(row=>row.symbol==="BTCIRT").quoteUnit,"TOMAN");
  assert.equal(report.fxBridge.usable,true);
  for(const candidate of report.topCandidates.filter(row=>row.symbol==="BTCIRT")) {
    assert.equal(candidate.quoteUnit,"TOMAN");
  }
});


test("derives a fresh Toman-per-USDT valuation bridge from matched BTC and ETH Spot books without USDTIRT",()=>{
  const markets=[
    market("BTCUSDT","BTC","USDT"),market("BTCIRT","BTC","IRT"),
    market("ETHUSDT","ETH","USDT"),market("ETHIRT","ETH","IRT")
  ];
  const marketDataBySymbol={
    BTCUSDT:{minuteBars:minuteBars({changeBps:20}),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:99.95,ask:100.05,quantity:1000}),bookReceivedAtMs:NOW-100},
    BTCIRT:{minuteBars:minuteBars({start:30_000_000,changeBps:20}),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:30_000_000,ask:30_150_000,quantity:1000}),bookReceivedAtMs:NOW-150},
    ETHUSDT:{minuteBars:minuteBars({start:2000,changeBps:20}),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:1999.5,ask:2000.5,quantity:1000}),bookReceivedAtMs:NOW-120},
    ETHIRT:{minuteBars:minuteBars({start:600_000_000,changeBps:20}),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:600_000_000,ask:603_000_000,quantity:1000}),bookReceivedAtMs:NOW-170}
  };
  const report=buildDualMarketOpportunityReport({markets,marketDataBySymbol,nowMs:NOW});
  assert.equal(report.fxBridge.usable,true);
  assert.equal(report.fxBridge.source,"synthetic_matched_spot_pairs");
  assert.deepEqual(report.fxBridge.sourceBases,["BTC","ETH"]);
  assert.deepEqual(report.fxBridge.sourceSymbols,["BTCUSDT","BTCIRT","ETHUSDT","ETHIRT"]);
  assert.ok(report.fxBridge.bestBid<report.fxBridge.bestAsk);
  assert.ok(report.fxBridge.midIrtPerUsdt>299_000);
  assert.ok(report.fxBridge.midIrtPerUsdt<301_000);
  assert.ok(report.fxBridge.sourceDisagreementBps<100);
  assert.ok(report.fxBridge.spreadBps>50);
  assert.equal(report.marketEvaluations.find(row=>row.symbol==="BTCIRT").bookQuality.ready,false);
});


test("blocks a synthetic bridge when BTC and ETH implied conversion rates materially disagree",()=>{
  const markets=[
    market("BTCUSDT","BTC","USDT"),market("BTCIRT","BTC","IRT"),
    market("ETHUSDT","ETH","USDT"),market("ETHIRT","ETH","IRT")
  ];
  const marketDataBySymbol={
    BTCUSDT:{orderBook:book({bid:99.95,ask:100.05,quantity:1000}),bookReceivedAtMs:NOW-100},
    BTCIRT:{orderBook:book({bid:30_000_000,ask:30_150_000,quantity:1000}),bookReceivedAtMs:NOW-150},
    ETHUSDT:{orderBook:book({bid:1999.5,ask:2000.5,quantity:1000}),bookReceivedAtMs:NOW-120},
    ETHIRT:{orderBook:book({bid:610_000_000,ask:613_000_000,quantity:1000}),bookReceivedAtMs:NOW-170}
  };
  const report=buildDualMarketOpportunityReport({markets,marketDataBySymbol,nowMs:NOW});
  assert.equal(report.fxBridge.usable,false);
  assert.equal(report.fxBridge.reason,"synthetic_usdt_irt_bridge_sources_disagree");
  assert.ok(report.fxBridge.sourceDisagreementBps>100);
});

test("blocks synthetic FX valuation when a required matched source book is stale or shallow",()=>{
  const markets=[
    market("BTCUSDT","BTC","USDT"),market("BTCIRT","BTC","IRT"),
    market("ETHUSDT","ETH","USDT"),market("ETHIRT","ETH","IRT")
  ];
  const base={
    BTCUSDT:{minuteBars:minuteBars(),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:99.95,ask:100.05,quantity:1000}),bookReceivedAtMs:NOW-100},
    BTCIRT:{minuteBars:minuteBars({start:30_000_000}),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:30_000_000,ask:30_020_000,quantity:1000}),bookReceivedAtMs:NOW-100},
    ETHUSDT:{minuteBars:minuteBars({start:2000}),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:1999.5,ask:2000.5,quantity:1000}),bookReceivedAtMs:NOW-120},
    ETHIRT:{minuteBars:minuteBars({start:600_000_000}),tradeState:{last_trade_time_ms:NOW-1000},
      orderBook:book({bid:600_000_000,ask:600_200_000,quantity:1000}),bookReceivedAtMs:NOW-170}
  };
  const stale=buildDualMarketOpportunityReport({markets,marketDataBySymbol:{
    ...base,BTCIRT:{...base.BTCIRT,bookReceivedAtMs:NOW-20_000}
  },nowMs:NOW});
  assert.equal(stale.fxBridge.usable,false);
  assert.equal(stale.fxBridge.reason,"synthetic_usdt_irt_bridge_sources_insufficient");
  assert.ok(stale.fxBridge.sourceErrors.some(x=>x.base==="BTC"&&x.reason==="source_book_stale"));
  const shallow=buildDualMarketOpportunityReport({markets,marketDataBySymbol:{
    ...base,BTCIRT:{...base.BTCIRT,orderBook:book({bid:30_000_000,ask:30_020_000,quantity:0.001})}
  },nowMs:NOW});
  assert.equal(shallow.fxBridge.usable,false);
  assert.equal(shallow.fxBridge.reason,"synthetic_usdt_irt_bridge_sources_insufficient");
  assert.ok(shallow.fxBridge.sourceErrors.some(x=>x.base==="BTC"&&x.reason==="source_depth_too_thin"));
});

test("detects cross-quote basis as watch-only, never as an atomic executable arbitrage",()=>{
  const result=buildDualMarketOpportunityReport({
    markets:[market("BTCUSDT","BTC","USDT"),market("BTCIRT","BTC","IRT")],
    marketDataBySymbol:{
      BTCUSDT:{minuteBars:minuteBars({changeBps:20}),tradeState:{last_trade_time_ms:NOW-1000},
        orderBook:book({bid:99.95,ask:100.05,quantity:1000}),bookReceivedAtMs:NOW-100},
      BTCIRT:{minuteBars:minuteBars({start:30_000_000,changeBps:20}),tradeState:{last_trade_time_ms:NOW-1000},
        orderBook:book({bid:30_500_000,ask:30_520_000,quantity:1000,scale:1_000_000}),bookReceivedAtMs:NOW-100}
    },
    usdtIrtBook:book({bid:299000,ask:299010,quantity:1000,scale:1_000_000}),
    nowMs:NOW
  });
  const arb=result.topCandidates.find(row=>row.family==="cross_quote_arbitrage_watch");
  assert.ok(arb);
  assert.equal(arb.paperEligible,false);
  assert.equal(arb.liveEligible,false);
  assert.ok(arb.blockers.includes("three_leg_execution_is_not_atomic"));
});

test("paper risk sizing enforces reserve, position risk, exposure and quote-unit conversion",()=>{
  const report=reportFor({changeBps:100});
  const candidate=report.topCandidates.find(row=>row.family==="scalp_momentum");
  assert.ok(candidate);
  const plan=buildDualMarketPaperRiskPlan({
    candidate:{...candidate,atr14Bps:50},
    portfolio:{
      freeQuoteByAsset:{USDT:1000,IRT:10_000_000},
      equityUsdtEquivalent:1000,grossExposureUsdtEquivalent:0,
      dailyLossPct:0,drawdownPct:0,openPositions:[],pendingOrders:[],
      balanceObservedAtMs:NOW
    },
    fxBridge:{usable:true,midIrtPerUsdt:300_000},
    nowMs:NOW
  });
  assert.equal(plan.status,"paper_sizing_plan_ready");
  assert.equal(plan.liveEligible,false);
  assert.ok(plan.plan.quoteWalletReserve>=200-1e-8);
  assert.ok(plan.plan.plannedLossPctEquityUsdt<=POLICY.risk.maxPlannedLossPerEntryPctEquity+1e-6);
  assert.equal(plan.exchangeOrderSubmitted,false);
  assert.equal(plan.fundsMoved,false);
});


test("sizes IRT paper risk using conservative bridge ask instead of the midpoint",()=>{
  const candidate={
    symbol:"BTCIRT",baseAsset:"BTC",quoteAsset:"IRT",quoteUnit:"TOMAN",
    family:"short_term_momentum",timeframe:"5m",signalAtMs:NOW,
    observedMoveBps:200,rankScore:80,paperEligible:true,atr14Bps:100,
    marketRules:{minQty:"0.001",maxQty:"1000000",stepSize:"0.001",minNotional:"1"},
    bookQuality:{bestBid:29_900_000,bestAsk:30_000_000,spreadBps:33}
  };
  const portfolio={
    freeQuoteByAsset:{USDT:100,IRT:30_000_000},
    equityUsdtEquivalent:100+30_000_000/330_000,grossExposureUsdtEquivalent:0,
    dailyLossPct:0,drawdownPct:0,openPositions:[],pendingOrders:[],
    balanceObservedAtMs:NOW
  };
  const plan=buildDualMarketPaperRiskPlan({
    candidate,portfolio,
    fxBridge:{usable:true,bestBid:299_000,bestAsk:330_000,midIrtPerUsdt:300_000},
    nowMs:NOW
  });
  assert.equal(plan.status,"paper_sizing_plan_ready");
  assert.equal(plan.plan.riskBudgetQuote,157_500);
  assert.ok(plan.plan.plannedLossPctEquityUsdt<=POLICY.risk.maxPlannedLossPerEntryPctEquity+1e-8);
});

test("paper risk sizing fails closed on kill switch, daily loss, unresolved orders and high drawdown",()=>{
  const candidate=reportFor({changeBps:100}).topCandidates.find(row=>row.family==="scalp_momentum");
  const base={
    freeQuoteByAsset:{USDT:1000,IRT:1_000_000},equityUsdtEquivalent:1000,
    grossExposureUsdtEquivalent:0,dailyLossPct:0,drawdownPct:0,
    openPositions:[],pendingOrders:[],balanceObservedAtMs:NOW
  };
  const common={candidate,fxBridge:{usable:true,midIrtPerUsdt:300_000},nowMs:NOW};
  assert.equal(buildDualMarketPaperRiskPlan({...common,portfolio:base,killSwitch:true}).reason,"kill_switch_active");
  assert.equal(buildDualMarketPaperRiskPlan({...common,portfolio:{...base,dailyLossPct:2}}).reason,"daily_loss_stop_reached");
  assert.equal(buildDualMarketPaperRiskPlan({...common,portfolio:{...base,drawdownPct:20}}).reason,"portfolio_drawdown_stop_reached");
  assert.equal(buildDualMarketPaperRiskPlan({...common,portfolio:{...base,pendingOrders:[{symbol:"BTCUSDT"}]}}).reason,
    "unresolved_orders_require_reconciliation");
});

test("does not claim every timeframe is ready or any strategy is live-qualified",()=>{
  const result=reportFor({changeBps:100});
  assert.equal(result.execution.automaticLiveTradingEnabled,false);
  assert.equal(result.liveEligibleCount,0);
  assert.ok(result.limitations.includes("success_probability_is_null_until_out_of_sample_calibration_exists"));
});

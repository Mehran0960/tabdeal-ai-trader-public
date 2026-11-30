import test from "node:test";
import assert from "node:assert/strict";
import {
  allocateTabdealSpotEntry,
  LIVE_PORTFOLIO_ALLOCATOR_POLICY
} from "../src/live-portfolio-allocator.js";

const NOW=Date.parse("2026-11-29T04:00:00.000Z");
const mandate={
  authorization:{status:"granted",scope:["BUY","SELL"],perOrderConfirmationRequired:false},
  execution:{venueAllowlist:["tabdeal"],accountType:"SPOT",
    sizingMode:"dynamic_portfolio_risk_budget",projectWideFixedPerOrderQuoteNotionalCap:null},
  activation:{automaticLiveTradingEnabled:true}
};
const portfolio=overrides=>({
  equityUsdt:10_000,freeQuoteUsdt:10_000,currentGrossExposureUsdt:0,
  dailyLossFraction:0,drawdownFraction:0,openPositions:[],openOrders:[],
  balanceObservedAtMs:NOW-1000,...overrides
});
function candidate(overrides={}) {
  return {
    symbol:"ETHUSDT",venue:"tabdeal",productType:"spot",side:"BUY",quoteAsset:"USDT",
    marketStatus:"TRADING",spotTradingAllowed:true,
    strategyQualified:true,forwardPaperQualified:true,signalFresh:true,dataQualityGood:true,
    pointInTimeUniverseConfirmed:true,sourceRightsVerified:true,quoteUnitVerified:true,
    marketRulesVerified:true,localBookVerified:true,bookSequenceSemanticsVerified:true,
    bookAgeMs:250,signalAgeMs:15_000,expectedGrossEdgeBps:250,
    bestBid:99.9,bestAsk:100,limitPrice:100.05,stopPrice:98,
    minQty:"0.001",maxQty:"1000000",stepSize:"0.001",minNotional:"5",tickSize:"0.01",
    feeBpsPerSide:40,entrySlippageBps:5,exitSlippageBps:5,spreadBps:10,
    maximumSpreadBps:35,...overrides
  };
}

test("allocates dynamic risk-based size above and below the former 1.5 USDT reference",()=>{
  const large=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio({equityUsdt:10_000,freeQuoteUsdt:10_000}),candidates:[candidate()],nowMs:NOW
  });
  assert.equal(large.status,"sizing_plan_ready");
  assert.ok(large.plan.quoteNotionalUsdt>1.5);
  assert.ok(large.plan.plannedLossAtStopUsdt<=large.plan.riskBudgetUsdt+1e-8);
  assert.ok(large.plan.allInDebitUsdt<=10_000);
  assert.equal(large.executionPreflightEligible,true);
  assert.equal(large.tradeAuthorized,false);
  assert.equal(large.perOrderConfirmationRequired,false);
  assert.equal(large.exchangeOrderSubmitted,false);

  const small=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio({equityUsdt:10,freeQuoteUsdt:10}),candidates:[candidate()],nowMs:NOW
  });
  assert.notEqual(small.status,"sizing_plan_ready");
});

test("requires a 25 bps net-edge reserve after fee, spread and slippage estimates",()=>{
  assert.equal(LIVE_PORTFOLIO_ALLOCATOR_POLICY.minimumNetEdgeBps,25);
  const belowReserve=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),candidates:[candidate({expectedGrossEdgeBps:129})],nowMs:NOW
  });
  assert.equal(belowReserve.status,"blocked");
  assert.equal(belowReserve.evaluatedCandidates[0].reason,
    "expected_edge_does_not_cover_fee_spread_and_slippage");
  const aboveReserve=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),candidates:[candidate({expectedGrossEdgeBps:131})],nowMs:NOW
  });
  assert.equal(aboveReserve.status,"sizing_plan_ready");
  assert.ok(aboveReserve.plan.estimatedNetEdgeBps>25);
});

test("does not apply any fixed 1.5 USDT ceiling when risk, balance and venue minimum allow more",()=>{
  const result=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),candidates:[candidate({expectedGrossEdgeBps:400})],nowMs:NOW
  });
  assert.equal(result.status,"sizing_plan_ready");
  assert.ok(result.plan.quoteNotionalUsdt>1.5);
  assert.equal(result.plan.orderType,"LIMIT");
});

test("rejects every unqualified or unverified candidate with explicit reasons",()=>{
  for(const key of [
    "strategyQualified","forwardPaperQualified","signalFresh","dataQualityGood",
    "pointInTimeUniverseConfirmed","sourceRightsVerified","quoteUnitVerified",
    "marketRulesVerified","localBookVerified","bookSequenceSemanticsVerified"
  ]) {
    const result=allocateTabdealSpotEntry({
      mandate,portfolio:portfolio(),candidates:[candidate({[key]:false})],nowMs:NOW
    });
    assert.equal(result.status,"blocked",key);
    assert.equal(result.reason,"no_candidate_passed_all_entry_gates",key);
    assert.equal(result.evaluatedCandidates[0].reason,({
      strategyQualified:"strategy_not_research_qualified",
      forwardPaperQualified:"forward_paper_not_qualified",
      signalFresh:"signal_stale_or_unconfirmed",
      dataQualityGood:"market_data_quality_not_confirmed",
      pointInTimeUniverseConfirmed:"point_in_time_market_universe_unconfirmed",
      sourceRightsVerified:"data_source_rights_unverified",
      quoteUnitVerified:"quote_unit_unverified",
      marketRulesVerified:"market_rules_unverified",
      localBookVerified:"local_venue_book_unverified",
      bookSequenceSemanticsVerified:"order_book_sequence_semantics_unverified"
    })[key]);
  }
});

test("blocks if strategy has not passed forward Paper and OOS qualification",()=>{
  const result=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),candidates:[candidate({strategyQualified:false})],nowMs:NOW
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.evaluatedCandidates[0].reason,"strategy_not_research_qualified");
});

test("blocks stale account snapshots, stale signals, stale books and unverified quote units",()=>{
  const staleBalance=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio({balanceObservedAtMs:NOW-20_000}),candidates:[candidate()],nowMs:NOW
  });
  assert.equal(staleBalance.reason,"account_balance_snapshot_stale");
  for(const overrides of [
    {signalAgeMs:120_001},
    {bookAgeMs:8001},
    {quoteAsset:"IRT",quoteUnitVerified:false}
  ]) {
    const result=allocateTabdealSpotEntry({
      mandate,portfolio:portfolio(),candidates:[candidate(overrides)],nowMs:NOW
    });
    assert.equal(result.status,"blocked");
  }
});

test("respects per-entry loss, total gross exposure and free quote constraints",()=>{
  const result=allocateTabdealSpotEntry({
    mandate,
    portfolio:portfolio({equityUsdt:1000,freeQuoteUsdt:20,currentGrossExposureUsdt:190}),
    candidates:[candidate({bestAsk:100,limitPrice:100.05,stopPrice:95})],
    nowMs:NOW
  });
  assert.equal(result.status,"sizing_plan_ready");
  assert.ok(result.plan.plannedLossAtStopUsdt<=result.plan.riskBudgetUsdt+1e-8);
  assert.ok(result.plan.exposureAfterUsdt<=200+1e-8);
  assert.ok(result.plan.allInDebitUsdt<=20+1e-8);
});

test("rejects order when calculated risk size is below the exchange MIN_NOTIONAL",()=>{
  const result=allocateTabdealSpotEntry({
    mandate,
    portfolio:portfolio({equityUsdt:100,freeQuoteUsdt:100}),
    candidates:[candidate({minNotional:"10",stopPrice:50})],
    nowMs:NOW
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.evaluatedCandidates[0].reason,"risk_budget_below_exchange_minimum_notional");
});

test("subtracts existing exposure and refuses new entries while any open order needs reconciliation",()=>{
  const full=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio({currentGrossExposureUsdt:2000}),candidates:[candidate()],nowMs:NOW
  });
  assert.equal(full.reason,"gross_exposure_limit_reached");
  const open=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio({openOrders:[{symbol:"BTCUSDT",status:"NEW"}]}),
    candidates:[candidate()],nowMs:NOW
  });
  assert.equal(open.reason,"existing_open_orders_require_reconciliation");
});

test("respects daily loss, drawdown and emergency kill switch",()=>{
  assert.equal(allocateTabdealSpotEntry({
    mandate,portfolio:portfolio({dailyLossFraction:0.02}),candidates:[candidate()],nowMs:NOW
  }).reason,"daily_loss_stop_reached");
  assert.equal(allocateTabdealSpotEntry({
    mandate,portfolio:portfolio({drawdownFraction:0.2}),candidates:[candidate()],nowMs:NOW
  }).reason,"portfolio_drawdown_stop_reached");
  assert.equal(allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),candidates:[candidate()],nowMs:NOW,killSwitch:true
  }).reason,"kill_switch_active");
});

test("no per-order approval is needed, but standing mandate and activation gate are both required",()=>{
  const noMandate=allocateTabdealSpotEntry({
    mandate:{...mandate,authorization:{...mandate.authorization,perOrderConfirmationRequired:true}},
    portfolio:portfolio(),candidates:[candidate()],nowMs:NOW
  });
  assert.equal(noMandate.reason,"standing_buy_authorization_missing_or_invalid");
  const inactive=allocateTabdealSpotEntry({
    mandate:{...mandate,activation:{automaticLiveTradingEnabled:false}},
    portfolio:portfolio(),candidates:[candidate()],nowMs:NOW
  });
  assert.equal(inactive.reason,"automatic_live_trading_not_activated");
  assert.equal(inactive.perOrderConfirmationRequired,false);
});

test("rounds quantity down to LOT_SIZE and verifies PRICE_FILTER tick alignment",()=>{
  const valid=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),candidates:[candidate({stepSize:"0.003",limitPrice:100.05,tickSize:"0.01"})],nowMs:NOW
  });
  assert.equal(valid.status,"sizing_plan_ready");
  assert.equal((Number(valid.plan.quantity)%0.003)<1e-8,true);
  const badTick=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),candidates:[candidate({bestBid:100,bestAsk:100.01,limitPrice:100.051,tickSize:"0.01",spreadBps:1})],nowMs:NOW
  });
  assert.equal(badTick.reason,"no_candidate_passed_all_entry_gates");
  assert.equal(badTick.evaluatedCandidates[0].reason,"limit_price_not_aligned_to_tick");
});

test("ranks candidates after all costs and never submits or moves funds",()=>{
  const result=allocateTabdealSpotEntry({
    mandate,portfolio:portfolio(),
    candidates:[
      candidate({symbol:"BTCUSDT",expectedGrossEdgeBps:180}),
      candidate({symbol:"ETHUSDT",expectedGrossEdgeBps:260})
    ],nowMs:NOW
  });
  assert.equal(result.status,"sizing_plan_ready");
  assert.equal(result.plan.symbol,"ETHUSDT");
  assert.deepEqual([result.exchangeOrderSubmitted,result.fundsMoved],[false,false]);
});

test("fails closed when all-in debit or risk data is invalid",()=>{
  for(const overrides of [
    {feeBpsPerSide:-1},{entrySlippageBps:-1},{exitSlippageBps:-1},
    {expectedGrossEdgeBps:0},{stopPrice:100},{stepSize:"0"}
  ]) {
    const result=allocateTabdealSpotEntry({
      mandate,portfolio:portfolio(),candidates:[candidate(overrides)],nowMs:NOW
    });
    assert.equal(result.status,"blocked");
  }
});

test("policy keeps the user's no-leverage Spot-only boundaries and dynamic capital sizing",()=>{
  assert.equal(LIVE_PORTFOLIO_ALLOCATOR_POLICY.quoteAsset,"USDT");
  assert.equal(LIVE_PORTFOLIO_ALLOCATOR_POLICY.maxPlannedLossPerEntryPctEquity,0.25);
  assert.equal(LIVE_PORTFOLIO_ALLOCATOR_POLICY.maxGrossExposurePctEquity,20);
  assert.equal(LIVE_PORTFOLIO_ALLOCATOR_POLICY.maxConcurrentPositions,1);
});

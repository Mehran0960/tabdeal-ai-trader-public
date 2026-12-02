import test from "node:test";
import assert from "node:assert/strict";
import {evaluateLeveragedPaperSetup} from "../src/leveraged-risk-gates.js";

const valid = {
  equityQuote:2,
  stopDistanceBps:100,
  targetDistanceBps:200,
  allInRoundTripCostsBps:10,
  allInCostsVerified:true,
  tpFirstProbabilityLower95Pct:80,
  independentOutOfSampleTradeCount:120,
  probabilityCalibrated:true,
  outOfSampleValidated:true,
  noLookaheadBiasVerified:true,
  requestedLeverage:20,
  exchangeMaxLeverage:100,
  accountMaxLeverage:50,
  verifiedMinimumNotionalQuote:0.1,
  minimumNotionalVerified:true,
  verifiedAvailableCollateralQuote:1,
  availableCollateralVerified:true,
  marketActive:true,
  fapiTradeEnabled:true,
  marginModeVerified:true,
  serverSideStopVerified:true,
  liquidationBufferVerified:true,
  liquidationBufferBeyondStopBps:150
};

test("risk sizing keeps notional bounded by loss budget and gross exposure, not leverage",()=>{
  const result=evaluateLeveragedPaperSetup(valid);
  assert.equal(result.status,"paper_eligible_only");
  assert.equal(result.liveExecutionAllowed,false);
  assert.ok(result.sizing.riskSizedNotionalQuote<=0.4+1e-12);
  assert.ok(result.sizing.modeledLossAtStopQuote<=0.005+1e-12);
  assert.equal(result.sizing.initialMarginRequiredQuote,result.sizing.riskSizedNotionalQuote/20);
  assert.equal(result.policy.noFixedSoftwareLeverageCap,true);
});

test("increasing leverage reduces initial margin but never increases risk-sized notional",()=>{
  const low=evaluateLeveragedPaperSetup({...valid,requestedLeverage:2});
  const high=evaluateLeveragedPaperSetup({...valid,requestedLeverage:40});
  assert.equal(low.sizing.riskSizedNotionalQuote,high.sizing.riskSizedNotionalQuote);
  assert.ok(high.sizing.initialMarginRequiredQuote<low.sizing.initialMarginRequiredQuote);
});

test("high TP confidence is not accepted without calibration and independent OOS evidence",()=>{
  const result=evaluateLeveragedPaperSetup({...valid,
    probabilityCalibrated:false,
    outOfSampleValidated:false,
    independentOutOfSampleTradeCount:15
  });
  assert.equal(result.paperEligible,false);
  assert.ok(result.blockers.includes("tp_probability_not_calibrated"));
  assert.ok(result.blockers.includes("untouched_out_of_sample_validation_missing"));
  assert.ok(result.blockers.includes("insufficient_independent_out_of_sample_trades"));
});

test("high win probability still fails when it is below break-even plus margin",()=>{
  const result=evaluateLeveragedPaperSetup({...valid,tpFirstProbabilityLower95Pct:55});
  assert.equal(result.paperEligible,false);
  assert.ok(result.blockers.includes("tp_first_probability_below_high_confidence_threshold"));
});

test("position is blocked when min order or collateral is not feasible",()=>{
  const result=evaluateLeveragedPaperSetup({...valid,
    verifiedMinimumNotionalQuote:1,
    verifiedAvailableCollateralQuote:0.0001
  });
  assert.equal(result.paperEligible,false);
  assert.ok(result.blockers.includes("risk_sized_notional_below_verified_exchange_minimum"));
  assert.ok(result.blockers.includes("insufficient_verified_collateral_after_reserve"));
});

test("arbitrary leverage is rejected beyond actual account or exchange maximum",()=>{
  const result=evaluateLeveragedPaperSetup({...valid,requestedLeverage:101});
  assert.equal(result.paperEligible,false);
  assert.ok(result.blockers.includes("requested_leverage_exceeds_exchange_or_account_limit"));
});

test("unknown liquidation distance, trading permission and execution stop block a setup",()=>{
  const result=evaluateLeveragedPaperSetup({...valid,
    liquidationBufferVerified:false,
    liquidationBufferBeyondStopBps:null,
    fapiTradeEnabled:false,
    serverSideStopVerified:false
  });
  assert.equal(result.paperEligible,false);
  assert.ok(result.blockers.includes("liquidation_buffer_not_verified"));
  assert.ok(result.blockers.includes("fapi_trade_permission_not_verified"));
  assert.ok(result.blockers.includes("server_side_stop_not_verified"));
});

test("no setup can authorize or submit a live order from this risk calculator",()=>{
  const result=evaluateLeveragedPaperSetup(valid);
  assert.equal(result.liveExecutionAllowed,false);
  assert.equal(result.ordersSubmitted,false);
  assert.equal(result.leverageChanged,false);
  assert.equal(result.fundsMoved,false);
});


test("rejects a TP target that cannot cover round-trip costs",()=>{
  const result=evaluateLeveragedPaperSetup({...valid,
    targetDistanceBps:10,
    allInRoundTripCostsBps:12
  });
  assert.equal(result.paperEligible,false);
  assert.ok(result.blockers.includes("target_does_not_cover_round_trip_costs"));
  assert.ok(result.blockers.includes("break_even_probability_unavailable"));
});

test("rejects an attractive target when fee evidence is unverified",()=>{
  const result=evaluateLeveragedPaperSetup({...valid,allInCostsVerified:false});
  assert.equal(result.paperEligible,false);
  assert.ok(result.blockers.includes("all_in_round_trip_costs_not_verified"));
});

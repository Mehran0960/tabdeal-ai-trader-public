const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const nonNegative = value => finite(value) && Number(value) >= 0;

export const LIVE_PORTFOLIO_ALLOCATOR_POLICY = Object.freeze({
  quoteAsset: "USDT",
  maxPlannedLossPerEntryPctEquity: 0.25,
  maxGrossExposurePctEquity: 20,
  dailyLossStopPctEquity: 2,
  portfolioDrawdownStopPct: 20,
  maxConcurrentPositions: 1,
  maxOpenOrdersBeforeNewEntry: 0,
  maxBookAgeMs: 8_000,
  maxSignalAgeMs: 120_000,
  maxEntryPriceDeviationBps: 5,
  minimumNetEdgeBps: 0,
  requirePointInTimeUniverse: true,
  requireStrategyQualification: true,
  requireForwardPaperQualification: true,
  requireVerifiedExecutionBook: true,
  requireLicensedDataProvenance: true
});

function fail(code) { throw new Error(code); }
function precisionOf(value) {
  const text=String(value ?? "");
  if(!DECIMAL.test(text))return null;
  const point=text.indexOf(".");
  return point<0?0:text.length-point-1;
}
function toUnits(value, precision) {
  const text=String(value);
  if(!DECIMAL.test(text))fail("allocator_decimal_invalid");
  const [whole,fraction=""]=text.split(".");
  if(fraction.length>precision&&/[1-9]/.test(fraction.slice(precision))) {
    fail("allocator_decimal_precision_exceeded");
  }
  return BigInt(whole)*(10n**BigInt(precision))+
    BigInt((fraction.slice(0,precision)+"0".repeat(precision)).slice(0,precision)||"0");
}
function fromUnits(value, precision) {
  const base=10n**BigInt(precision);
  const whole=value/base;
  const fraction=(value%base).toString().padStart(precision,"0");
  return precision?whole.toString()+"."+fraction:whole.toString();
}
function floorToStep(value,step) {
  const precision=Math.max(precisionOf(value)??0,precisionOf(step)??0);
  if(precision>24)fail("allocator_filter_precision_unsupported");
  const valueUnits=toUnits(value,precision);
  const stepUnits=toUnits(step,precision);
  if(stepUnits<=0n)fail("allocator_step_size_invalid");
  return fromUnits((valueUnits/stepUnits)*stepUnits,precision);
}
function multipleOf(value,step) {
  const precision=Math.max(precisionOf(value)??0,precisionOf(step)??0);
  if(precision>24)return false;
  const stepUnits=toUnits(step,precision);
  return stepUnits>0n&&toUnits(value,precision)%stepUnits===0n;
}
function validMandate(mandate) {
  const auth=mandate?.authorization;
  const execution=mandate?.execution;
  return isRecord(auth)&&auth.status==="granted"&&
    Array.isArray(auth.scope)&&auth.scope.includes("BUY")&&
    auth.perOrderConfirmationRequired===false&&
    isRecord(execution)&&execution.venueAllowlist?.includes("tabdeal")&&
    execution.accountType==="SPOT"&&execution.sizingMode==="dynamic_portfolio_risk_budget"&&
    execution.projectWideFixedPerOrderQuoteNotionalCap===null;
}
function reject(reason,extra={}) {
  return {status:"blocked",approved:false,reason,plan:null,tradeAuthorized:false,
    exchangeOrderSubmitted:false,fundsMoved:false,...extra};
}
function assessCandidate(candidate,portfolio,policy) {
  if(!isRecord(candidate))return {ok:false,reason:"candidate_invalid"};
  const flags=[
    ["strategyQualified","strategy_not_research_qualified"],
    ["forwardPaperQualified","forward_paper_not_qualified"],
    ["signalFresh","signal_stale_or_unconfirmed"],
    ["dataQualityGood","market_data_quality_not_confirmed"],
    ["pointInTimeUniverseConfirmed","point_in_time_market_universe_unconfirmed"],
    ["sourceRightsVerified","data_source_rights_unverified"],
    ["quoteUnitVerified","quote_unit_unverified"],
    ["marketRulesVerified","market_rules_unverified"],
    ["localBookVerified","local_venue_book_unverified"],
    ["bookSequenceSemanticsVerified","order_book_sequence_semantics_unverified"]
  ];
  for(const [key,reason] of flags) {
    if(candidate[key]!==true)return {ok:false,reason};
  }
  if(String(candidate.venue??"").toLowerCase()!=="tabdeal")return {ok:false,reason:"execution_venue_not_allowlisted"};
  if(String(candidate.productType??"").toLowerCase()!=="spot")return {ok:false,reason:"non_spot_product_not_allowed"};
  if(String(candidate.side??"").toUpperCase()!=="BUY")return {ok:false,reason:"only_long_spot_entries_supported"};
  if(String(candidate.quoteAsset??"").toUpperCase()!==policy.quoteAsset)return {ok:false,reason:"quote_asset_not_approved"};
  const symbol=String(candidate.symbol??"").trim().toUpperCase();
  if(!/^[A-Z0-9]{4,24}$/.test(symbol))return {ok:false,reason:"symbol_invalid"};
  if(candidate.marketStatus!=="TRADING"||candidate.spotTradingAllowed!==true)return {ok:false,reason:"market_not_tradable_spot"};
  if(!Number.isSafeInteger(Number(candidate.bookAgeMs))||Number(candidate.bookAgeMs)<0||
     Number(candidate.bookAgeMs)>policy.maxBookAgeMs)return {ok:false,reason:"order_book_stale"};
  if(!Number.isSafeInteger(Number(candidate.signalAgeMs))||Number(candidate.signalAgeMs)<0||
     Number(candidate.signalAgeMs)>policy.maxSignalAgeMs)return {ok:false,reason:"signal_stale"};
  const values=["bestBid","bestAsk","limitPrice","stopPrice","minQty","stepSize","minNotional","tickSize","feeBpsPerSide","entrySlippageBps","exitSlippageBps","spreadBps","expectedGrossEdgeBps"];
  if(values.some(key=>!positive(candidate[key])))return {ok:false,reason:"candidate_market_or_cost_input_invalid"};
  if(Number(candidate.bestAsk)<=Number(candidate.bestBid))return {ok:false,reason:"crossed_or_locked_order_book"};
  if(Number(candidate.spreadBps)>Number(candidate.maximumSpreadBps??35))return {ok:false,reason:"spread_above_execution_limit"};
  if(Number(candidate.limitPrice)<Number(candidate.bestAsk))return {ok:false,reason:"buy_limit_not_marketable"};
  const priceDeviationBps=(Number(candidate.limitPrice)/Number(candidate.bestAsk)-1)*10_000;
  if(priceDeviationBps>policy.maxEntryPriceDeviationBps)return {ok:false,reason:"buy_limit_price_exceeds_slippage_boundary"};
  if(Number(candidate.stopPrice)>=Number(candidate.bestBid))return {ok:false,reason:"long_stop_not_below_current_bid"};
  if(!multipleOf(String(candidate.limitPrice),String(candidate.tickSize)))return {ok:false,reason:"limit_price_not_aligned_to_tick"};
  if(candidate.maxQty!==undefined&&candidate.maxQty!==null&&!positive(candidate.maxQty))return {ok:false,reason:"max_quantity_filter_invalid"};
  const friction=2*Number(candidate.feeBpsPerSide)+Number(candidate.spreadBps)+
    Number(candidate.entrySlippageBps)+Number(candidate.exitSlippageBps)+priceDeviationBps;
  const netEdge=Number(candidate.expectedGrossEdgeBps)-friction;
  if(!Number.isFinite(netEdge)||netEdge<=policy.minimumNetEdgeBps)return {
    ok:false,reason:"expected_edge_does_not_cover_fee_spread_and_slippage",
    estimatedRoundTripFrictionBps:friction,estimatedNetEdgeBps:netEdge
  };
  return {ok:true,symbol,friction,netEdge,priceDeviationBps};
}

/**
 * Builds a dynamic, single-entry Spot risk plan from a fresh portfolio snapshot.
 * This module never sends an order. It is intentionally fail-closed and expects
 * upstream research, data provenance, point-in-time universe and order-book
 * verification flags to be explicitly true.
 */
export function allocateTabdealSpotEntry({
  mandate,portfolio,candidates,nowMs=Date.now(),killSwitch=false,
  policy=LIVE_PORTFOLIO_ALLOCATOR_POLICY
}={}) {
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)return reject("allocator_clock_invalid");
  if(killSwitch===true)return reject("kill_switch_active");
  if(!validMandate(mandate))return reject("standing_buy_authorization_missing_or_invalid");
  if(!isRecord(mandate.activation))return reject("mandate_activation_block_missing");
  if(!isRecord(portfolio)||!Array.isArray(candidates))return reject("portfolio_or_candidate_snapshot_invalid");
  const equity=Number(portfolio.equityUsdt);
  const freeQuote=Number(portfolio.freeQuoteUsdt);
  const currentExposure=Number(portfolio.currentGrossExposureUsdt??0);
  const dailyLossFraction=Number(portfolio.dailyLossFraction??0);
  const drawdownFraction=Number(portfolio.drawdownFraction??0);
  const openPositions=Array.isArray(portfolio.openPositions)?portfolio.openPositions:[];
  const openOrders=Array.isArray(portfolio.openOrders)?portfolio.openOrders:[];
  if(![equity,freeQuote,currentExposure,dailyLossFraction,drawdownFraction].every(Number.isFinite)||
     equity<=0||freeQuote<0||currentExposure<0||dailyLossFraction<0||drawdownFraction<0) {
    return reject("portfolio_snapshot_values_invalid");
  }
  if(dailyLossFraction>=policy.dailyLossStopPctEquity/100)return reject("daily_loss_stop_reached");
  if(drawdownFraction>=policy.portfolioDrawdownStopPct/100)return reject("portfolio_drawdown_stop_reached");
  if(openOrders.length>policy.maxOpenOrdersBeforeNewEntry)return reject("existing_open_orders_require_reconciliation");
  if(openPositions.length>=policy.maxConcurrentPositions)return reject("position_limit_reached");
  if(portfolio.balanceObservedAtMs===undefined||!Number.isSafeInteger(Number(portfolio.balanceObservedAtMs))||
     nowMs-Number(portfolio.balanceObservedAtMs)<0||nowMs-Number(portfolio.balanceObservedAtMs)>policy.maxBookAgeMs) {
    return reject("account_balance_snapshot_stale");
  }
  if(mandate.activation.automaticLiveTradingEnabled!==true) {
    return reject("automatic_live_trading_not_activated",{
      authorizationStatus:"standing_authorization_granted",
      perOrderConfirmationRequired:false,
      proposedSizingMode:"dynamic_portfolio_risk_budget"
    });
  }
  const maxExposure=equity*policy.maxGrossExposurePctEquity/100;
  const exposureRemaining=Math.max(0,maxExposure-currentExposure);
  if(exposureRemaining<=0)return reject("gross_exposure_limit_reached");
  const riskBudget=equity*policy.maxPlannedLossPerEntryPctEquity/100;
  const availableQuote=Math.min(freeQuote,exposureRemaining);
  if(riskBudget<=0||availableQuote<=0)return reject("no_available_risk_or_quote_budget");
  const checked=[];
  for(const candidate of candidates) {
    const eligibility=assessCandidate(candidate,portfolio,policy);
    if(!eligibility.ok) {
      checked.push({symbol:candidate?.symbol??null,eligible:false,reason:eligibility.reason,
        estimatedRoundTripFrictionBps:eligibility.estimatedRoundTripFrictionBps??null,
        estimatedNetEdgeBps:eligibility.estimatedNetEdgeBps??null});
      continue;
    }
    const feeRate=Number(candidate.feeBpsPerSide)/10_000;
    const entrySlipRate=Number(candidate.entrySlippageBps)/10_000;
    const exitSlipRate=Number(candidate.exitSlippageBps)/10_000;
    // Size against the worst permitted BUY fill (the submitted LIMIT price), not the optimistic touch price.
    const entryPrice=Number(candidate.limitPrice);
    const stopExitPrice=Number(candidate.stopPrice)*(1-exitSlipRate);
    const feePerUnit=entryPrice*feeRate+stopExitPrice*feeRate;
    const lossPerUnit=entryPrice-stopExitPrice+feePerUnit;
    if(!Number.isFinite(lossPerUnit)||lossPerUnit<=0) {
      checked.push({symbol:eligibility.symbol,eligible:false,reason:"stop_risk_calculation_invalid"});
      continue;
    }
    const riskLimitedQuantity=riskBudget/lossPerUnit;
    const exposureLimitedQuantity=exposureRemaining/entryPrice;
    const feeAdjustedAffordableQuantity=freeQuote/(entryPrice*(1+feeRate));
    const maxQty=candidate.maxQty===undefined||candidate.maxQty===null
      ?Number.POSITIVE_INFINITY:Number(candidate.maxQty);
    const rawQuantity=Math.min(riskLimitedQuantity,exposureLimitedQuantity,feeAdjustedAffordableQuantity,maxQty);
    let quantity;
    try { quantity=floorToStep(String(rawQuantity),String(candidate.stepSize)); }
    catch {
      checked.push({symbol:eligibility.symbol,eligible:false,reason:"quantity_step_rounding_failed"});
      continue;
    }
    const quantityNumber=Number(quantity);
    const notional=quantityNumber*Number(candidate.limitPrice);
    const entryFee=notional*feeRate;
    const totalDebit=notional+entryFee;
    const stopLossAtExit=quantityNumber*lossPerUnit;
    if(!positive(quantityNumber)||quantityNumber+1e-12<Number(candidate.minQty)) {
      checked.push({symbol:eligibility.symbol,eligible:false,reason:"risk_budget_below_minimum_quantity",
        riskBudgetUsdt:riskBudget});
      continue;
    }
    if(!Number.isFinite(notional)||notional+1e-10<Number(candidate.minNotional)) {
      checked.push({symbol:eligibility.symbol,eligible:false,reason:"risk_budget_below_exchange_minimum_notional",
        proposedNotionalUsdt:notional,minNotionalUsdt:Number(candidate.minNotional),
        riskBudgetUsdt:riskBudget});
      continue;
    }
    if(totalDebit>freeQuote+1e-9||notional>exposureRemaining+1e-9||
       stopLossAtExit>riskBudget+Math.max(1e-8,riskBudget*1e-8)) {
      checked.push({symbol:eligibility.symbol,eligible:false,reason:"rounded_order_exceeds_portfolio_risk_budget"});
      continue;
    }
    checked.push({
      symbol:eligibility.symbol,eligible:true,reason:"all_entry_gates_passed",
      netEdgeBps:eligibility.netEdge,notionalUsdt:notional,estimatedFeeUsdt:entryFee,
      allInDebitUsdt:totalDebit,plannedLossAtStopUsdt:stopLossAtExit,
      riskBudgetUsdt:riskBudget,quantity,limitPrice:String(candidate.limitPrice),
      stopPrice:String(candidate.stopPrice),exposureAfterUsdt:currentExposure+notional
    });
  }
  const ranked=checked.filter(row=>row.eligible).sort((a,b)=>
    b.netEdgeBps-a.netEdgeBps||b.notionalUsdt-a.notionalUsdt||a.symbol.localeCompare(b.symbol)
  );
  if(!ranked.length)return reject("no_candidate_passed_all_entry_gates",{
    portfolio:{equityUsdt:equity,freeQuoteUsdt:freeQuote,currentGrossExposureUsdt:currentExposure,
      riskBudgetUsdt:riskBudget,maximumGrossExposureUsdt:maxExposure},
    evaluatedCandidates:checked
  });
  const selected=ranked[0];
  return {
    status:"sizing_plan_ready",
    approved:true,
    reason:"dynamic_risk_budget_and_all_candidate_gates_passed",
    plan:{
      symbol:selected.symbol,side:"BUY",productType:"SPOT",quoteAsset:policy.quoteAsset,
      quantity:selected.quantity,limitPrice:selected.limitPrice,quoteNotionalUsdt:selected.notionalUsdt,
      estimatedFeeUsdt:selected.estimatedFeeUsdt,allInDebitUsdt:selected.allInDebitUsdt,
      plannedLossAtStopUsdt:selected.plannedLossAtStopUsdt,
      riskBudgetUsdt:selected.riskBudgetUsdt,
      portfolioEquityUsdt:equity,
      currentGrossExposureUsdt:currentExposure,
      estimatedNetEdgeBps:selected.netEdgeBps,
      exposureAfterUsdt:selected.exposureAfterUsdt,
      clientOrderIdRequired:true,orderType:"LIMIT"
    },
    rankedEligibleCandidates:ranked,
    evaluatedCandidates:checked,
    standingAuthorizationConsumed:true,
    perOrderConfirmationRequired:false,
    executionPreflightEligible:true,
    tradeAuthorized:false,
    exchangeOrderSubmitted:false,
    fundsMoved:false,
    executionInstruction:"SIZING_ONLY_NO_EXCHANGE_ORDER_CREATED"
  };
}

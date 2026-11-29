import {allocateTabdealSpotEntry,LIVE_PORTFOLIO_ALLOCATOR_POLICY} from "./live-portfolio-allocator.js";

const DECIMAL=/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const CLIENT_ORDER_ID=/^[A-Za-z0-9._-]{1,36}$/;
const record=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const finite=value=>Number.isFinite(Number(value));
const positive=value=>finite(value)&&Number(value)>0;

export const TABDEAL_PORTFOLIO_CYCLE_POLICY=Object.freeze({
  quoteAsset:"USDT",
  maxBookAgeMs:8_000,
  maxBalanceAgeMs:8_000,
  maxSignalAgeMs:120_000,
  maxSpreadBps:35,
  maxExitSlippageBps:50,
  maxPositions:1,
  maxOrdersPerCycle:1,
  allowedExitReasons:Object.freeze([
    "STOP_LOSS","TAKE_PROFIT","STRATEGY_EXIT","ROTATION",
    "PORTFOLIO_KILL_SWITCH","MANUAL_RISK_REDUCTION"
  ])
});

function reject(reason,extra={}) {
  return {status:"blocked",reason,orderIntent:null,execution:null,
    perOrderConfirmationRequired:false,exchangeOrderSubmitted:false,fundsMoved:false,...extra};
}
function standingAuthorization(mandate,side) {
  return record(mandate?.authorization)&&mandate.authorization.status==="granted"&&
    mandate.authorization.perOrderConfirmationRequired===false&&
    Array.isArray(mandate.authorization.scope)&&mandate.authorization.scope.includes(side);
}
function decimalUnits(value,precision) {
  const text=String(value??"");
  if(!DECIMAL.test(text))throw new Error("cycle_decimal_invalid");
  const [whole,fraction=""]=text.split(".");
  if(fraction.length>precision&&/[1-9]/.test(fraction.slice(precision))) {
    throw new Error("cycle_decimal_precision_exceeded");
  }
  return BigInt(whole)*(10n**BigInt(precision))+
    BigInt((fraction.slice(0,precision)+"0".repeat(precision)).slice(0,precision)||"0");
}
function fromUnits(value,precision) {
  const base=10n**BigInt(precision);
  const fraction=(value%base).toString().padStart(precision,"0");
  return precision?String(value/base)+"."+fraction:String(value/base);
}
function precision(value) {
  const text=String(value??"");
  return text.includes(".")?text.length-text.indexOf(".")-1:0;
}
function floorToStep(value,step) {
  const places=Math.max(precision(value),precision(step));
  if(places>24)throw new Error("cycle_filter_precision_unsupported");
  const stepUnits=decimalUnits(step,places);
  if(stepUnits<=0n)throw new Error("cycle_step_size_invalid");
  const units=decimalUnits(value,places);
  return fromUnits((units/stepUnits)*stepUnits,places);
}
function isMultiple(value,step) {
  const places=Math.max(precision(value),precision(step));
  if(places>24)return false;
  const stepUnits=decimalUnits(step,places);
  return stepUnits>0n&&decimalUnits(value,places)%stepUnits===0n;
}
function validBalanceSnapshot(portfolio,nowMs,policy) {
  const at=Number(portfolio?.balanceObservedAtMs);
  return Number.isSafeInteger(at)&&at>0&&nowMs-at>=0&&nowMs-at<=policy.maxBalanceAgeMs;
}
function clientIdValid(value) {
  return typeof value==="string"&&CLIENT_ORDER_ID.test(value);
}

/**
 * Calculates a risk-reducing sell for an existing long Spot position.
 * It never creates short exposure, never submits an order and does not rely
 * on a per-order owner confirmation.
 */
export function buildTabdealSpotExitPlan({
  mandate,portfolio,position,exitCandidate,nowMs=Date.now(),killSwitch=false
}={}) {
  const policy=TABDEAL_PORTFOLIO_CYCLE_POLICY;
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)return reject("portfolio_cycle_clock_invalid");
  if(!standingAuthorization(mandate,"SELL"))return reject("standing_sell_authorization_missing");
  if(!record(portfolio)||!record(position)||!record(exitCandidate))return reject("exit_snapshot_invalid");
  if(!validBalanceSnapshot(portfolio,nowMs,policy))return reject("exit_balance_snapshot_stale");
  if(!Array.isArray(portfolio.openOrders))return reject("exit_open_orders_snapshot_missing");
  if(portfolio.openOrders.length!==0)return reject("existing_open_orders_require_reconciliation");
  if(!Array.isArray(portfolio.openPositions)||portfolio.openPositions.length!==1||
     portfolio.openPositions[0]?.id!==position.id)return reject("exit_position_snapshot_mismatch");
  if(position.status!=="OPEN")return reject("position_not_open");
  if(!positive(position.quantity)||!positive(position.freeQuantity)||
     Number(position.freeQuantity)>Number(position.quantity)+1e-12) {
    return reject("position_free_quantity_invalid");
  }
  if(!record(portfolio.freeBalancesByAsset)||
     !positive(portfolio.freeBalancesByAsset[position.baseAsset])) {
    return reject("exchange_free_base_balance_missing_or_invalid");
  }
  const exchangeFreeBase=Number(portfolio.freeBalancesByAsset[position.baseAsset]);
  const verifiedFreeBase=Math.min(exchangeFreeBase,Number(position.freeQuantity));
  if(!positive(verifiedFreeBase))return reject("no_verified_free_base_balance_for_exit");
  if(exitCandidate.exitTriggered!==true)return reject("no_qualified_exit_trigger");
  const exitReason=String(exitCandidate.exitReason??"");
  if(!policy.allowedExitReasons.includes(exitReason))return reject("exit_reason_not_allowlisted");
  const emergency=exitReason==="PORTFOLIO_KILL_SWITCH"&&
    (killSwitch===true||Number(portfolio.dailyLossFraction)>=0.02||
      Number(portfolio.drawdownFraction)>=0.20);
  if(!emergency&&
     (exitCandidate.strategyQualified!==true||exitCandidate.forwardPaperQualified!==true||
      exitCandidate.signalFresh!==true||!Number.isSafeInteger(Number(exitCandidate.signalAgeMs))||
      Number(exitCandidate.signalAgeMs)<0||Number(exitCandidate.signalAgeMs)>policy.maxSignalAgeMs)) {
    return reject("exit_strategy_or_signal_not_qualified");
  }
  const requiredFlags=[
    "dataQualityGood","pointInTimeUniverseConfirmed","sourceRightsVerified",
    "quoteUnitVerified","marketRulesVerified","localBookVerified",
    "bookSequenceSemanticsVerified"
  ];
  for(const key of requiredFlags)if(exitCandidate[key]!==true)return reject("exit_gate_"+key+"_failed");
  if(String(exitCandidate.venue??"").toLowerCase()!=="tabdeal"||
     String(exitCandidate.productType??"").toLowerCase()!=="spot")return reject("exit_not_tabdeal_spot");
  if(String(exitCandidate.side??"").toUpperCase()!=="SELL")return reject("exit_side_not_sell");
  if(String(exitCandidate.symbol??"").toUpperCase()!==String(position.symbol??"").toUpperCase()||
     String(exitCandidate.baseAsset??"").toUpperCase()!==String(position.baseAsset??"").toUpperCase()) {
    return reject("exit_position_symbol_mismatch");
  }
  if(String(exitCandidate.quoteAsset??"").toUpperCase()!==policy.quoteAsset||
     String(position.quoteAsset??"").toUpperCase()!==policy.quoteAsset) {
    return reject("exit_quote_asset_not_verified");
  }
  if(exitCandidate.marketStatus!=="TRADING"||exitCandidate.spotTradingAllowed!==true) {
    return reject("exit_market_not_tradable_spot");
  }
  const bookAge=Number(exitCandidate.bookAgeMs);
  if(!Number.isSafeInteger(bookAge)||bookAge<0||bookAge>policy.maxBookAgeMs) {
    return reject("exit_book_stale");
  }
  const bestBid=Number(exitCandidate.bestBid),bestAsk=Number(exitCandidate.bestAsk);
  const limitPrice=Number(exitCandidate.limitPrice);
  const spread=Number(exitCandidate.spreadBps);
  const maxSpread=Math.min(Number(exitCandidate.maximumSpreadBps??policy.maxSpreadBps),policy.maxSpreadBps);
  const maxSlippage=Math.min(Number(exitCandidate.maxExitSlippageBps??policy.maxExitSlippageBps),policy.maxExitSlippageBps);
  if(![bestBid,bestAsk,limitPrice,spread,maxSpread,maxSlippage].every(Number.isFinite)||
     bestBid<=0||bestAsk<=bestBid||limitPrice<=0||spread<0||maxSpread<0||
     maxSlippage<0||spread>maxSpread)return reject("exit_book_or_price_invalid");
  if(limitPrice>bestBid)return reject("sell_limit_price_above_best_bid");
  const priceDeviationBps=(bestBid-limitPrice)/bestBid*10_000;
  if(priceDeviationBps>maxSlippage)return reject("sell_limit_price_beyond_slippage_boundary");
  const stepSize=String(exitCandidate.stepSize??"");
  const minQty=Number(exitCandidate.minQty);
  const maxQty=exitCandidate.maxQty===undefined||exitCandidate.maxQty===null
    ?Number.POSITIVE_INFINITY:Number(exitCandidate.maxQty);
  const minNotional=Number(exitCandidate.minNotional);
  const tickSize=String(exitCandidate.tickSize??"");
  if(!positive(minQty)||!positive(stepSize)||!positive(minNotional)||!positive(tickSize)||
     !Number.isFinite(maxQty)&&maxQty!==Number.POSITIVE_INFINITY||
     (maxQty!==Number.POSITIVE_INFINITY&&maxQty<=0))return reject("exit_exchange_filters_invalid");
  let maxOrderQuote=Number(portfolio.maxOrderNotionalQuote);
  if(!positive(maxOrderQuote))return reject("exit_dynamic_order_cap_missing");
  if(!isMultiple(String(exitCandidate.limitPrice),tickSize))return reject("exit_price_not_aligned_to_tick");
  const requested=exitCandidate.requestedQuantity===undefined||exitCandidate.requestedQuantity===null
    ?verifiedFreeBase:Number(exitCandidate.requestedQuantity);
  if(!positive(requested)||requested>verifiedFreeBase+1e-12) {
    return reject("exit_requested_quantity_exceeds_free_balance");
  }
  let quantity;
  try {
    const capQty=maxOrderQuote/limitPrice;
    quantity=floorToStep(String(Math.min(requested,verifiedFreeBase,maxQty,capQty)),stepSize);
  } catch(error) {
    return reject(String(error?.message||error).slice(0,120));
  }
  const qty=Number(quantity);
  const notional=qty*limitPrice;
  if(!positive(qty)||qty+1e-12<minQty)return reject("exit_quantity_below_exchange_minimum");
  if(!Number.isFinite(notional)||notional+1e-10<minNotional) {
    return reject("exit_notional_below_exchange_minimum",{quantity,notionalUsdt:notional,minNotionalUsdt:minNotional});
  }
  if(qty>verifiedFreeBase+1e-12||notional>maxOrderQuote+1e-9) {
    return reject("exit_order_exceeds_free_balance_or_dynamic_order_cap");
  }
  if(!clientIdValid(exitCandidate.clientOrderId))return reject("exit_client_order_id_invalid");
  const feeRate=Number(exitCandidate.feeBpsPerSide)/10_000;
  if(!Number.isFinite(feeRate)||feeRate<0||feeRate>1)return reject("exit_fee_assumption_invalid");
  return {
    status:"exit_plan_ready",
    approved:true,
    reason:"verified_position_backed_spot_exit",
    plan:{
      symbol:position.symbol,baseAsset:position.baseAsset,quoteAsset:policy.quoteAsset,
      side:"SELL",productType:"SPOT",orderType:"LIMIT",
      quantity,limitPrice:String(exitCandidate.limitPrice),
      quoteNotionalUsdt:notional,estimatedFeeUsdt:notional*feeRate,
      estimatedNetProceedsUsdt:notional*(1-feeRate),
      exitReason,positionId:String(position.id),freeBaseQuantity:String(verifiedFreeBase),exchangeFreeBaseQuantity:String(exchangeFreeBase),
      clientOrderId:exitCandidate.clientOrderId,
      riskPlan:{
        approved:true,quantity:qty,notional,riskReducingExit:true,
        positionId:String(position.id),freeBaseQuantity:verifiedFreeBase,
        exitReason,
        assumptions:{leverage:false,shorting:false,noNewExposure:true}
      }
    },
    standingAuthorizationConsumed:true,
    perOrderConfirmationRequired:false,
    tradeAuthorized:true,
    exchangeOrderSubmitted:false,
    fundsMoved:false
  };
}

/**
 * A single autonomous portfolio cycle. It will never open a second position
 * while one is already held, and never opens a BUY before the prior SELL is
 * reconciled from a fresh balance/position snapshot.
 */
export async function runTabdealAutonomousPortfolioCycle({
  mandate,portfolio,buyCandidates=[],exitCandidate=null,nowMs=Date.now(),
  liveTradingEnabled=false,killSwitch=true,executionClient=null,decisionId=null
}={}) {
  if(!record(portfolio)||!Array.isArray(portfolio.openPositions)||!Array.isArray(portfolio.openOrders)) {
    return reject("portfolio_cycle_snapshot_invalid");
  }
  if(portfolio.openPositions.length>1)return reject("portfolio_cycle_multiple_positions_not_supported");
  if(portfolio.openOrders.length>0)return reject("portfolio_cycle_open_orders_need_reconciliation");
  if(portfolio.openPositions.length===1) {
    if(!exitCandidate?.exitTriggered) {
      const emergencyRequired=killSwitch===true||
        Number(portfolio.dailyLossFraction)>=0.02||Number(portfolio.drawdownFraction)>=0.20;
      if(emergencyRequired)return reject("portfolio_kill_switch_exit_market_data_unavailable",{
        openPositionId:portfolio.openPositions[0].id,
        requiresFreshExitBook:true
      });
      return {
        status:"holding_existing_position",reason:"no_qualified_exit_trigger",
        openPositionId:portfolio.openPositions[0].id,tradeAuthorized:false,
        perOrderConfirmationRequired:false,exchangeOrderSubmitted:false,fundsMoved:false
      };
    }
    const result=buildTabdealSpotExitPlan({
      mandate,portfolio,position:portfolio.openPositions[0],exitCandidate,
      nowMs,killSwitch
    });
    if(result.status!=="exit_plan_ready")return result;
    if(liveTradingEnabled!==true||!executionClient||
       typeof executionClient.submitLimitOrder!=="function") {
      return {...result,status:"exit_plan_ready_not_submitted",
        reason:liveTradingEnabled!==true?"live_execution_flag_disabled":"execution_client_unavailable",
        tradeAuthorized:false,exchangeOrderSubmitted:false,fundsMoved:false};
    }
    const intent={
      symbol:result.plan.symbol,side:"SELL",quantity:result.plan.quantity,
      price:result.plan.limitPrice,clientOrderId:result.plan.clientOrderId,
      riskPlan:result.plan.riskPlan
    };
    let execution;
    try{execution=await executionClient.submitLimitOrder(intent);}
    catch(error){return {...result,status:"exit_execution_error_halt",
      reason:String(error?.message||error).slice(0,150),
      execution:null,exchangeOrderSubmitted:"unknown",fundsMoved:false};}
    const submitted=execution?.status!=="pre_submit_lookup_failed_halt"&&
      execution?.status!=="rejected"&&execution?.status!=="existing_client_order_reconciled";
    return {...result,status:"exit_execution_result",execution,
      exchangeOrderSubmitted:submitted,fundsMoved:false,
      requiresFreshPortfolioReconciliation:true};
  }
  const allocation=allocateTabdealSpotEntry({
    mandate,portfolio,candidates:buyCandidates,nowMs,
    killSwitch:killSwitch===true,policy:LIVE_PORTFOLIO_ALLOCATOR_POLICY
  });
  if(allocation.status!=="sizing_plan_ready")return {
    ...allocation,cycleAction:"NO_BUY",perOrderConfirmationRequired:false,
    exchangeOrderSubmitted:false,fundsMoved:false
  };
  if(liveTradingEnabled!==true||!executionClient||
     typeof executionClient.submitLimitOrder!=="function") {
    return {...allocation,status:"buy_plan_ready_not_submitted",
      reason:liveTradingEnabled!==true?"live_execution_flag_disabled":"execution_client_unavailable",
      cycleAction:"BUY_PLAN_ONLY",tradeAuthorized:false,exchangeOrderSubmitted:false,fundsMoved:false};
  }
  if(!clientIdValid(decisionId))return reject("buy_decision_client_order_id_required");
  if(!positive(portfolio.maxOrderNotionalQuote)||
     allocation.plan.quoteNotionalUsdt>Number(portfolio.maxOrderNotionalQuote)+1e-9) {
    return reject("buy_plan_exceeds_executor_order_cap");
  }
  const riskPlan={
    approved:true,
    quantity:Number(allocation.plan.quantity),
    notional:Number(allocation.plan.quoteNotionalUsdt),
    riskBudgetUsdt:Number(allocation.plan.riskBudgetUsdt),
    plannedLossAtStopUsdt:Number(allocation.plan.plannedLossAtStopUsdt),
    portfolioEquityUsdt:Number(allocation.plan.portfolioEquityUsdt),
    exposureAfterUsdt:Number(allocation.plan.exposureAfterUsdt),
    maxPlannedLossPerEntryPctEquity:LIVE_PORTFOLIO_ALLOCATOR_POLICY.maxPlannedLossPerEntryPctEquity,
    maxGrossExposurePctEquity:LIVE_PORTFOLIO_ALLOCATOR_POLICY.maxGrossExposurePctEquity,
    assumptions:{leverage:false,shorting:false,noNewExposure:false}
  };
  const intent={
    symbol:allocation.plan.symbol,side:"BUY",quantity:allocation.plan.quantity,
    price:allocation.plan.limitPrice,clientOrderId:decisionId,riskPlan
  };
  let execution;
  try{execution=await executionClient.submitLimitOrder(intent);}
  catch(error){return {...allocation,status:"buy_execution_error_halt",
    reason:String(error?.message||error).slice(0,150),
    execution:null,exchangeOrderSubmitted:"unknown",fundsMoved:false};}
  const submitted=execution?.status!=="pre_submit_lookup_failed_halt"&&
    execution?.status!=="rejected"&&execution?.status!=="existing_client_order_reconciled";
  return {...allocation,status:"buy_execution_result",execution,
    cycleAction:"BUY",exchangeOrderSubmitted:submitted,fundsMoved:false,
    requiresFreshPortfolioReconciliation:true};
}

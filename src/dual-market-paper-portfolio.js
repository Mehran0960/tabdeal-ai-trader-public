import {
  DUAL_MARKET_OPPORTUNITY_POLICY as POLICY,
  buildDualMarketPaperRiskPlan
} from "./dual-market-opportunity-engine.js";

const MINUTE_MS=60_000;
const isRecord=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const finite=value=>value!==null&&value!==undefined&&value!==""&&Number.isFinite(Number(value));
const positive=value=>finite(value)&&Number(value)>0;
const round=value=>Number(Number(value).toFixed(8));
const clone=value=>JSON.parse(JSON.stringify(value));
const utcDateKey=value=>new Date(value).toISOString().slice(0,10);

export const DUAL_MARKET_PAPER_PORTFOLIO_POLICY=Object.freeze({
  portfolioId:"tabdeal-dual-market-paper-v1",
  quoteAssets:Object.freeze(["USDT","IRT"]),
  quoteUnits:Object.freeze({USDT:"USDT",IRT:"TOMAN"}),
  initialCashByQuoteAsset:Object.freeze({USDT:100,IRT:30_000_000}),
  feeBpsPerSide:40,
  slippageReserveBpsPerSide:5,
  exitSpreadReserveBps:POLICY.maximumSpreadBps,
  maxEntrySlippageBps:20,
  maxHoldingMs:24*60*60_000,
  takeProfits:Object.freeze([
    Object.freeze({name:"TP1",multipleR:1,fraction:0.40}),
    Object.freeze({name:"TP2",multipleR:2,fraction:0.30}),
    Object.freeze({name:"TP3",multipleR:3,fraction:0.30})
  ]),
  maxLossStreak:3,
  lossStreakCooldownMs:6*60*60_000
});

export function createDualMarketPaperPortfolioState(nowMs=Date.now(),fxRateIrtPerUsdt=null){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0||!positive(fxRateIrtPerUsdt))
    throw new Error("dual_market_paper_initial_state_invalid");
  const cash=clone(DUAL_MARKET_PAPER_PORTFOLIO_POLICY.initialCashByQuoteAsset);
  const initialEquity=round(cash.USDT+cash.IRT/fxRateIrtPerUsdt);
  return {
    schemaVersion:1,
    portfolioId:DUAL_MARKET_PAPER_PORTFOLIO_POLICY.portfolioId,
    quoteAssets:["USDT","IRT"],
    quoteUnits:{USDT:"USDT",IRT:"TOMAN"},
    initialCashByQuoteAsset:cash,
    cashByQuoteAsset:clone(cash),
    initialEquityUsdtEquivalent:initialEquity,
    equityUsdtEquivalent:initialEquity,
    realizedPnlUsdtEquivalent:0,
    unrealizedPnlUsdtEquivalent:0,
    peakEquityUsdtEquivalent:initialEquity,
    lastFxRateIrtPerUsdt:Number(fxRateIrtPerUsdt),
    maxDrawdownPct:0,
    dayKeyUtc:utcDateKey(nowMs),
    dayStartEquityUsdtEquivalent:initialEquity,
    dailyLossPct:0,
    completedTrades:0,
    wins:0,
    losses:0,
    grossProfitUsdtEquivalent:0,
    grossLossUsdtEquivalent:0,
    lossStreak:0,
    cooldownUntilMs:0,
    position:null,
    halted:false,
    haltReason:null,
    executionBlockedReason:null,
    lastDecision:{status:"initialized",reason:"dual_market_paper_portfolio_initialized"},
    updatedAtMs:nowMs
  };
}

function fxRate(quoteAsset,bridge){
  if(quoteAsset==="USDT") return 1;
  return bridge?.usable===true&&positive(bridge.midIrtPerUsdt)
    ?Number(bridge.midIrtPerUsdt):null;
}

function walkBuyBase(asks,baseQuantity){
  if(!Array.isArray(asks)||!positive(baseQuantity))return null;
  let remaining=Number(baseQuantity),quoteSpent=0,baseFilled=0;
  const levels=asks.slice().sort((a,b)=>Number(a[0])-Number(b[0]));
  for(const [rawPrice,rawQuantity] of levels){
    const price=Number(rawPrice),quantity=Number(rawQuantity);
    if(!positive(price)||!positive(quantity))continue;
    const take=Math.min(remaining,quantity);
    quoteSpent+=take*price;
    baseFilled+=take;
    remaining-=take;
    if(remaining<=Math.max(1e-12,baseQuantity*1e-10))break;
  }
  if(remaining>Math.max(1e-12,baseQuantity*1e-8)||baseFilled<=0)return null;
  return {quantity:baseFilled,quoteNotional:quoteSpent,averagePrice:quoteSpent/baseFilled,
    slippageBps:(quoteSpent/baseFilled/Number(levels[0]?.[0])-1)*10_000};
}

function walkSellBase(bids,baseQuantity){
  if(!Array.isArray(bids)||!positive(baseQuantity))return null;
  let remaining=Number(baseQuantity),quoteReceived=0,baseFilled=0;
  const levels=bids.slice().sort((a,b)=>Number(b[0])-Number(a[0]));
  for(const [rawPrice,rawQuantity] of levels){
    const price=Number(rawPrice),quantity=Number(rawQuantity);
    if(!positive(price)||!positive(quantity))continue;
    const take=Math.min(remaining,quantity);
    quoteReceived+=take*price;
    baseFilled+=take;
    remaining-=take;
    if(remaining<=Math.max(1e-12,baseQuantity*1e-10))break;
  }
  if(remaining>Math.max(1e-12,baseQuantity*1e-8)||baseFilled<=0)return null;
  return {quantity:baseFilled,quoteNotional:quoteReceived,averagePrice:quoteReceived/baseFilled,
    slippageBps:(Number(levels[0]?.[0])-quoteReceived/baseFilled)/Number(levels[0]?.[0])*10_000};
}

function positionLiquidationQuote(position,markPrice){
  if(!position)return 0;
  const price=positive(markPrice)?Number(markPrice):Number(position.lastMarkPrice);
  const gross=Number(position.remainingQuantity)*price;
  const fee=gross*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.feeBpsPerSide/10_000;
  const slip=gross*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.slippageReserveBpsPerSide/10_000;
  const spread=gross*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.exitSpreadReserveBps/10_000;
  return Math.max(0,gross-fee-slip-spread);
}

function calculatePortfolioEquity(state,bridge,markPrice=null){
  const irtRate=fxRate("IRT",bridge)||Number(state.lastFxRateIrtPerUsdt);
  if(Number(state.cashByQuoteAsset.IRT||0)>0&&!positive(irtRate))return null;
  let equity=Number(state.cashByQuoteAsset.USDT||0)+
    (positive(irtRate)?Number(state.cashByQuoteAsset.IRT||0)/irtRate:0);
  if(state.position){
    const rate=fxRate(state.position.quoteAsset,bridge)||
      (state.position.quoteAsset==="IRT"?Number(state.lastFxRateIrtPerUsdt):1);
    if(!positive(rate))return null;
    equity+=positionLiquidationQuote(state.position,markPrice)/rate;
  }
  return round(equity);
}

function updateRiskMetrics(state,bridge,markPrice,nowMs){
  const equity=calculatePortfolioEquity(state,bridge,markPrice);
  if(!positive(equity)){
    state.executionBlockedReason="portfolio_equity_or_fx_unavailable";
    return null;
  }
  state.equityUsdtEquivalent=equity;
  const positionRate=state.position
    ?(fxRate(state.position.quoteAsset,bridge)||
      (state.position.quoteAsset==="IRT"?Number(state.lastFxRateIrtPerUsdt):1))
    :1;
  state.unrealizedPnlUsdtEquivalent=state.position
    ?round((positionLiquidationQuote(state.position,markPrice)-
      Number(state.position.remainingEntryNotionalQuote)-
      Number(state.position.remainingEntryFeeQuote))/positionRate)
    :0;
  state.peakEquityUsdtEquivalent=Math.max(Number(state.peakEquityUsdtEquivalent),equity);
  state.maxDrawdownPct=Math.max(Number(state.maxDrawdownPct),
    (Number(state.peakEquityUsdtEquivalent)-equity)/Number(state.peakEquityUsdtEquivalent)*100);
  if(state.dayKeyUtc!==utcDateKey(nowMs)){
    state.dayKeyUtc=utcDateKey(nowMs);
    state.dayStartEquityUsdtEquivalent=equity;
    state.dailyLossPct=0;
  }else{
    state.dailyLossPct=Math.max(0,
      (Number(state.dayStartEquityUsdtEquivalent)-equity)/
      Number(state.dayStartEquityUsdtEquivalent)*100);
  }
  return equity;
}

function makeEvent({eventId,symbol,quoteAsset,side,eventAtMs,candleOpenMs,quantity,price,
  notional,fee,realizedPnl=null,reason,metadata={}}){
  return {
    eventId,symbol,quoteAsset,quoteUnit:quoteAsset==="IRT"?"TOMAN":"USDT",side,
    eventAtMs,candleOpenMs,quantity:round(quantity),averagePrice:round(price),
    quoteNotional:round(notional),feePaid:round(fee),
    realizedPnlQuote:realizedPnl===null?null:round(realizedPnl),
    reason,metadata
  };
}

function finalizePosition(state,position,nowMs,bridge){
  const rate=fxRate(position.quoteAsset,bridge)||
    (position.quoteAsset==="IRT"?Number(state.lastFxRateIrtPerUsdt):1);
  const pnlUsdtEq=positive(rate)?round(Number(position.tradeRealizedPnlQuote)/rate):null;
  state.completedTrades++;
  if(pnlUsdtEq!==null&&pnlUsdtEq>0){
    state.wins++;
    state.lossStreak=0;
    state.grossProfitUsdtEquivalent=round(state.grossProfitUsdtEquivalent+pnlUsdtEq);
  }else{
    state.losses++;
    state.lossStreak++;
    state.grossLossUsdtEquivalent=round(state.grossLossUsdtEquivalent+Math.abs(pnlUsdtEq||0));
    if(state.lossStreak>=DUAL_MARKET_PAPER_PORTFOLIO_POLICY.maxLossStreak)
      state.cooldownUntilMs=nowMs+DUAL_MARKET_PAPER_PORTFOLIO_POLICY.lossStreakCooldownMs;
  }
  state.realizedPnlUsdtEquivalent=round(state.realizedPnlUsdtEquivalent+(pnlUsdtEq||0));
  state.lastClosedTrade={
    symbol:position.symbol,quoteAsset:position.quoteAsset,
    entryAtMs:position.entryAtMs,exitAtMs:nowMs,
    realizedPnlQuote:round(position.tradeRealizedPnlQuote),
    realizedPnlUsdtEquivalent:pnlUsdtEq,
    exitReason:position.lastExitReason||"position_closed"
  };
  state.position=null;
}

function closeSlice(state,position,{quantity,referencePrice,reason,candle,nowMs,bridge,events}){
  const available=Number(position.remainingQuantity);
  const qty=Math.min(available,Number(quantity));
  if(!positive(qty)||!positive(referencePrice))return false;
  const slippageBps=DUAL_MARKET_PAPER_PORTFOLIO_POLICY.slippageReserveBpsPerSide;
  const spreadReserveBps=DUAL_MARKET_PAPER_PORTFOLIO_POLICY.exitSpreadReserveBps;
  // The trigger candle can predate the current REST snapshot. Do not apply a
  // later book to a historical fill; reserve maximum permitted spread plus
  // modeled slippage instead of pretending the candle close is executable.
  const totalExecutionReserveBps=slippageBps+spreadReserveBps;
  const fillPrice=Number(referencePrice)*(1-totalExecutionReserveBps/10_000);
  const notional=qty*fillPrice;
  if(!positive(fillPrice))return false;
  const fraction=Math.min(1,qty/available);
  const entryNotional=Number(position.remainingEntryNotionalQuote)*fraction;
  const entryFee=Number(position.remainingEntryFeeQuote)*fraction;
  const exitFee=notional*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.feeBpsPerSide/10_000;
  const realized=notional-exitFee-entryNotional-entryFee;
  state.cashByQuoteAsset[position.quoteAsset]=round(
    Number(state.cashByQuoteAsset[position.quoteAsset])+notional-exitFee
  );
  position.remainingQuantity=round(Math.max(0,available-qty));
  position.remainingEntryNotionalQuote=round(Math.max(0,
    Number(position.remainingEntryNotionalQuote)-entryNotional));
  position.remainingEntryFeeQuote=round(Math.max(0,
    Number(position.remainingEntryFeeQuote)-entryFee));
  position.tradeRealizedPnlQuote=round(Number(position.tradeRealizedPnlQuote)+realized);
  position.exitFeePaidQuote=round(Number(position.exitFeePaidQuote)+exitFee);
  position.lastExitReason=reason;
  const rate=fxRate(position.quoteAsset,bridge)||
    (position.quoteAsset==="IRT"?Number(state.lastFxRateIrtPerUsdt):1);
  events.push(makeEvent({
    eventId:position.entryEventId+":SELL:"+candle.minuteOpenMs+":"+reason,
    symbol:position.symbol,quoteAsset:position.quoteAsset,side:"SELL",
    eventAtMs:candle.minuteOpenMs+MINUTE_MS,candleOpenMs:candle.minuteOpenMs,quantity:qty,
    price:fillPrice,notional,fee:exitFee,realizedPnl:realized,reason,
    metadata:{
      entryEventId:position.entryEventId,
      exitSlippageBps:round(slippageBps),
      exitSpreadReserveBps:round(spreadReserveBps),
      exitTotalExecutionReserveBps:round(totalExecutionReserveBps),
      allocatedEntryNotionalQuote:round(entryNotional),
      allocatedEntryFeeQuote:round(entryFee),
      realizedPnlUsdtEquivalent:rate===null?null:round(realized/rate)
    }
  }));
  if(position.remainingQuantity<=Math.max(1e-12,Number(position.initialQuantity)*1e-9))
    position.remainingQuantity=0;
  return true;
}

function finalizeIfFlat(state,position,nowMs,bridge){
  if(position.remainingQuantity!==0)return false;
  state.position=position;
  finalizePosition(state,position,nowMs,bridge);
  return true;
}

function processPositionCandle(state,position,bar,nowMs,bridge,events){
  if(bar.minuteOpenMs<=Number(position.lastProcessedCandleOpenMs))return "unchanged";
  const expected=Number(position.lastProcessedCandleOpenMs)+MINUTE_MS;
  if(bar.minuteOpenMs!==expected||bar.continuityEpoch!==Number(position.continuityEpoch)){
    state.executionBlockedReason="paper_position_candle_gap_or_epoch_change";
    return "blocked";
  }
  position.lastProcessedCandleOpenMs=bar.minuteOpenMs;
  position.lastMarkPrice=bar.close;
  position.lastMarkAtMs=bar.minuteOpenMs+MINUTE_MS;
  if(bar.coverageStatus==="no_trade"){
    updateRiskMetrics(state,bridge,bar.close,nowMs);
    return "marked";
  }
  updateRiskMetrics(state,bridge,bar.close,nowMs);
  const dailyLimit=Number(state.dailyLossPct)>=POLICY.risk.dailyLossStopPctEquity;
  const drawdownLimit=Number(state.maxDrawdownPct)>=POLICY.risk.portfolioDrawdownStopPct;
  const stop=Number(position.stopPrice);
  if(dailyLimit||drawdownLimit||bar.low<=stop){
    const reason=dailyLimit?"daily_loss_circuit_breaker":drawdownLimit?"drawdown_circuit_breaker":"stop_loss";
    const reference=dailyLimit||drawdownLimit?bar.close:(bar.open<=stop?Math.min(bar.open,stop):stop);
    closeSlice(state,position,{quantity:position.remainingQuantity,referencePrice:reference,
      reason,candle:bar,nowMs,bridge,events});
    finalizeIfFlat(state,position,nowMs,bridge);
    if(dailyLimit||drawdownLimit){
      state.halted=true;
      state.haltReason=dailyLimit?"daily_loss_stop_reached":"portfolio_drawdown_stop_reached";
    }
    updateRiskMetrics(state,bridge,bar.close,nowMs);
    return "closed";
  }
  for(const target of DUAL_MARKET_PAPER_PORTFOLIO_POLICY.takeProfits){
    if(position.targetsHit.includes(target.name))continue;
    const targetPrice=Number(position.entryPrice)+Number(position.initialRiskPerUnit)*target.multipleR;
    if(bar.high<targetPrice)continue;
    const quantity=target.name==="TP3"?Number(position.remainingQuantity):
      Number(position.initialQuantity)*target.fraction;
    const success=closeSlice(state,position,{quantity,referencePrice:targetPrice,
      reason:target.name,candle:bar,nowMs,bridge,events});
    if(!success)continue;
    position.targetsHit.push(target.name);
    if(target.name==="TP1"){
      const breakEven=Number(position.entryPrice)*(1+
        (2*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.feeBpsPerSide+
          2*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.slippageReserveBpsPerSide+
          DUAL_MARKET_PAPER_PORTFOLIO_POLICY.exitSpreadReserveBps)/10_000);
      position.stopPrice=Math.max(Number(position.stopPrice),breakEven);
      position.stopActivationAfterCandleOpenMs=bar.minuteOpenMs;
    }else if(target.name==="TP2"){
      position.stopPrice=Math.max(Number(position.stopPrice),
        Number(position.entryPrice)+Number(position.initialRiskPerUnit));
      position.stopActivationAfterCandleOpenMs=bar.minuteOpenMs;
    }
    // A single OHLC candle does not reveal whether the post-target stop or a
    // later target happened first. After TP1/TP2, assume the newly raised stop
    // was touched before any higher target in the same candle. This is the
    // conservative path and avoids optimistic same-candle pyramiding.
    if((target.name==="TP1"||target.name==="TP2")&&
       position.remainingQuantity>0&&bar.low<=Number(position.stopPrice)){
      const raisedStop=Number(position.stopPrice);
      const stopReference=bar.open<=raisedStop?Math.min(bar.open,raisedStop):raisedStop;
      closeSlice(state,position,{quantity:position.remainingQuantity,
        referencePrice:stopReference,reason:"post_target_stop_same_candle",
        candle:bar,nowMs,bridge,events});
      finalizeIfFlat(state,position,nowMs,bridge);
      break;
    }
    if(finalizeIfFlat(state,position,nowMs,bridge))break;
  }
  if(state.position&&nowMs-Number(position.entryAtMs)>=DUAL_MARKET_PAPER_PORTFOLIO_POLICY.maxHoldingMs){
    closeSlice(state,position,{quantity:position.remainingQuantity,referencePrice:bar.close,
      reason:"time_stop_24h",candle:bar,nowMs,bridge,events});
    finalizeIfFlat(state,position,nowMs,bridge);
  }
  updateRiskMetrics(state,bridge,bar.close,nowMs);
  return state.position?"position_marked":"position_closed_or_updated";
}

function normalizeState(input,nowMs,bridge){
  if(!input)return createDualMarketPaperPortfolioState(nowMs,fxRate("IRT",bridge));
  if(input.schemaVersion!==1||input.portfolioId!=="tabdeal-dual-market-paper-v1"||
     !isRecord(input.cashByQuoteAsset)||!finite(input.cashByQuoteAsset.USDT)||
     !finite(input.cashByQuoteAsset.IRT)||Number(input.cashByQuoteAsset.USDT)<0||
     Number(input.cashByQuoteAsset.IRT)<0)throw new Error("dual_market_paper_state_invalid");
  const state=clone(input);
  state.updatedAtMs=nowMs;
  state.position=state.position||null;
  return state;
}

function portfolioView(state,bridge,nowMs){
  const equity=calculatePortfolioEquity(state,bridge,state.position?.lastMarkPrice);
  const fx=fxRate("IRT",bridge)||Number(state.lastFxRateIrtPerUsdt);
  if(equity===null||!positive(fx))return {status:"blocked",reason:"current_fx_or_equity_missing"};
  const exposure=state.position
    ?Number(state.position.remainingQuantity)*Number(state.position.lastMarkPrice)/
      (state.position.quoteAsset==="IRT"?fx:1):0;
  return {
    freeQuoteByAsset:{USDT:Number(state.cashByQuoteAsset.USDT),IRT:Number(state.cashByQuoteAsset.IRT)},
    equityUsdtEquivalent:equity,
    grossExposureUsdtEquivalent:exposure,
    dailyLossPct:Number(state.dailyLossPct),
    drawdownPct:Number(state.maxDrawdownPct),
    openPositions:state.position?[{symbol:state.position.symbol}]:[],
    pendingOrders:[],
    balanceObservedAtMs:nowMs
  };
}

export function advanceDualMarketPaperPortfolio(inputState,{
  historiesBySymbol={},booksBySymbol={},fxBridge=null,candidate=null,nowMs=Date.now(),killSwitch=false
}={}){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)throw new Error("dual_market_paper_clock_invalid");
  const bridge=fxBridge;
  const state=normalizeState(inputState,nowMs,bridge);
  if(bridge?.usable===true&&positive(bridge.midIrtPerUsdt))
    state.lastFxRateIrtPerUsdt=Number(bridge.midIrtPerUsdt);
  const events=[];
  let position=state.position;
  if(position){
    const history=historiesBySymbol[position.symbol];
    if(!history?.bars?.length){
      state.executionBlockedReason="open_position_history_missing";
      state.updatedAtMs=nowMs;
      return {status:"blocked",reason:state.executionBlockedReason,state,events};
    }
    const bars=history.bars;
    const book=booksBySymbol[position.symbol];
    for(const bar of bars){
      const result=processPositionCandle(state,position,bar,nowMs,bridge,events);
      if(result==="blocked"){
        state.updatedAtMs=nowMs;
        return {status:"blocked",reason:state.executionBlockedReason,state,events};
      }
      if(!state.position||state.halted){position=null;break;}
      position=state.position;
    }
    state.executionBlockedReason=null;
  }
  updateRiskMetrics(state,bridge,position?.lastMarkPrice,nowMs);
  if(state.halted){
    state.updatedAtMs=nowMs;
    return {status:"halted",reason:state.haltReason,state,events};
  }
  if(killSwitch){
    state.lastDecision={status:"blocked",reason:"kill_switch_active",atMs:nowMs};
    state.updatedAtMs=nowMs;
    return {status:"blocked",reason:"kill_switch_active",state,events};
  }
  if(!candidate){
    state.lastDecision={status:state.position?"position_open":"no_candidate",
      reason:state.position?"position_is_being_managed":"no_eligible_paper_candidate",atMs:nowMs};
    state.updatedAtMs=nowMs;
    return {status:state.position?"position_managed":"idle",state,events};
  }
  if(state.position){
    state.lastDecision={status:"entry_rejected",reason:"single_position_limit",atMs:nowMs};
    state.updatedAtMs=nowMs;
    return {status:"entry_rejected",reason:"single_position_limit",state,events};
  }
  if(state.cooldownUntilMs>nowMs){
    state.lastDecision={status:"entry_rejected",reason:"loss_streak_cooldown",atMs:nowMs};
    state.updatedAtMs=nowMs;
    return {status:"entry_rejected",reason:"loss_streak_cooldown",state,events};
  }
  const marketData=historiesBySymbol[candidate.symbol];
  const book=booksBySymbol[candidate.symbol];
  if(!marketData?.bars?.length||!book){
    state.updatedAtMs=nowMs;
    return {status:"entry_rejected",reason:"candidate_history_or_book_missing",state,events};
  }
  // The combined USDT + Toman wallet cannot allocate new risk against an
  // outdated cross-quote conversion, even for a USDT-denominated candidate.
  if(bridge?.usable!==true||!positive(bridge.midIrtPerUsdt)){
    state.lastDecision={status:"entry_rejected",
      reason:"fresh_usdt_irt_bridge_required_for_shared_equity",atMs:nowMs};
    state.updatedAtMs=nowMs;
    return {status:"entry_rejected",reason:"fresh_usdt_irt_bridge_required_for_shared_equity",state,events};
  }
  const portfolio=portfolioView(state,bridge,nowMs);
  if(portfolio.status==="blocked"){
    state.executionBlockedReason=portfolio.reason;
    state.updatedAtMs=nowMs;
    return {status:"blocked",reason:portfolio.reason,state,events};
  }
  const plan=buildDualMarketPaperRiskPlan({
    candidate,
    portfolio,
    fxBridge:bridge,
    nowMs,
    killSwitch:false
  });
  if(plan.status!=="paper_sizing_plan_ready"){
    state.lastDecision={status:"entry_rejected",reason:plan.reason,atMs:nowMs,
      quoteAsset:candidate.quoteAsset};
    state.updatedAtMs=nowMs;
    return {status:"entry_rejected",reason:plan.reason,state,events,plan};
  }
  const desiredQuantity=Number(plan.plan.quantity);
  const fill=walkBuyBase(book.asks,desiredQuantity);
  if(!fill||fill.slippageBps>DUAL_MARKET_PAPER_PORTFOLIO_POLICY.maxEntrySlippageBps){
    state.lastDecision={status:"entry_rejected",reason:"paper_depth_walk_or_slippage_gate_failed",
      atMs:nowMs,slippageBps:fill?.slippageBps??null};
    state.updatedAtMs=nowMs;
    return {status:"entry_rejected",reason:"paper_depth_walk_or_slippage_gate_failed",state,events,plan};
  }
  const quote=candidate.quoteAsset;
  const rate=fxRate(quote,bridge);
  const fee=fill.quoteNotional*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.feeBpsPerSide/10_000;
  const debit=fill.quoteNotional+fee;
  const stopPrice=Number(plan.plan.stopPrice);
  const riskPerUnit=fill.averagePrice-stopPrice;
  const actualRoundTripRisk=fill.quantity*(riskPerUnit+
    fill.averagePrice*DUAL_MARKET_PAPER_PORTFOLIO_POLICY.feeBpsPerSide/10_000+
    stopPrice*(DUAL_MARKET_PAPER_PORTFOLIO_POLICY.feeBpsPerSide+
      DUAL_MARKET_PAPER_PORTFOLIO_POLICY.slippageReserveBpsPerSide+
      DUAL_MARKET_PAPER_PORTFOLIO_POLICY.exitSpreadReserveBps)/10_000);
  if(!positive(rate)||!positive(riskPerUnit)||
     debit>Number(state.cashByQuoteAsset[quote])||
     actualRoundTripRisk/rate>portfolio.equityUsdtEquivalent*
       POLICY.risk.maxPlannedLossPerEntryPctEquity/100+1e-8){
    state.lastDecision={status:"entry_rejected",reason:"actual_depth_fill_exceeds_risk_or_cash_budget",atMs:nowMs};
    state.updatedAtMs=nowMs;
    return {status:"entry_rejected",reason:"actual_depth_fill_exceeds_risk_or_cash_budget",state,events,plan};
  }
  const entryCandle=marketData.bars.at(-1);
  const signalAt=Number(candidate.signalAtMs);
  const entryEventId="dual-paper-v1:"+candidate.symbol+":"+candidate.family+":"+signalAt;
  const quantity=round(fill.quantity);
  const positionRecord={
    symbol:candidate.symbol,
    quoteAsset:quote,
    quoteUnit:quote==="IRT"?"TOMAN":"USDT",
    strategyFamily:candidate.family,
    timeframe:candidate.timeframe,
    entryEventId,
    entryAtMs:nowMs,
    entrySignalAtMs:signalAt,
    entryCandleOpenMs:entryCandle.minuteOpenMs,
    continuityEpoch:entryCandle.continuityEpoch,
    entryPrice:fill.averagePrice,
    initialQuantity:quantity,
    remainingQuantity:quantity,
    entryNotionalQuote:fill.quoteNotional,
    remainingEntryNotionalQuote:fill.quoteNotional,
    entryFeeQuote:fee,
    remainingEntryFeeQuote:fee,
    initialRiskPerUnit:riskPerUnit,
    stopPrice,
    targetsHit:[],
    exitFeePaidQuote:0,
    tradeRealizedPnlQuote:0,
    lastProcessedCandleOpenMs:entryCandle.minuteOpenMs,
    lastMarkPrice:entryCandle.close,
    lastMarkAtMs:entryCandle.minuteOpenMs+MINUTE_MS,
    entrySlippageBps:fill.slippageBps
  };
  state.cashByQuoteAsset[quote]=round(Number(state.cashByQuoteAsset[quote])-debit);
  state.position=positionRecord;
  state.lastDecision={status:"entry_opened",reason:"depth_walked_paper_fill",
    symbol:candidate.symbol,quoteUnit:positionRecord.quoteUnit,atMs:nowMs,
    rankScore:candidate.rankScore,plannedRiskUsdtEquivalent:round(actualRoundTripRisk/rate)};
  events.push(makeEvent({
    eventId:entryEventId,symbol:candidate.symbol,quoteAsset:quote,side:"BUY",
    eventAtMs:nowMs,candleOpenMs:entryCandle.minuteOpenMs,quantity,
    price:fill.averagePrice,notional:fill.quoteNotional,fee,
    reason:"paper_depth_walk_fill",
    metadata:{
      strategyFamily:candidate.family,timeframe:candidate.timeframe,
      rankScore:candidate.rankScore,entrySlippageBps:fill.slippageBps,
      feeBpsPerSide:DUAL_MARKET_PAPER_PORTFOLIO_POLICY.feeBpsPerSide,
      stopPrice,quoteWalletDebit:round(debit),
      plannedRiskUsdtEquivalent:round(actualRoundTripRisk/rate),
      sizingPolicy:"0.25pct_equity_risk_20pct_exposure_20pct_cash_reserve"
    }
  }));
  state.updatedAtMs=nowMs;
  return {status:"entry_opened",reason:"risk_checked_depth_walk_paper_entry",
    state,events,plan,paperOnly:true,exchangeOrderSubmitted:false,fundsMoved:false};
}

export async function initializeDualMarketPaperPortfolio(env,nowMs=Date.now(),fxRateIrtPerUsdt=null){
  const state=createDualMarketPaperPortfolioState(nowMs,fxRateIrtPerUsdt);
  await env.DB.prepare(
    "INSERT OR IGNORE INTO tabdeal_dual_market_paper_state "+
    "(portfolio_id,state_json,lease_token,lease_until_ms,updated_at_ms) VALUES (?,?,NULL,0,?)"
  ).bind(DUAL_MARKET_PAPER_PORTFOLIO_POLICY.portfolioId,JSON.stringify(state),nowMs).run();
  const row=await env.DB.prepare(
    "SELECT state_json FROM tabdeal_dual_market_paper_state WHERE portfolio_id=?"
  ).bind(DUAL_MARKET_PAPER_PORTFOLIO_POLICY.portfolioId).first();
  return row?.state_json?JSON.parse(row.state_json):state;
}

export async function readDualMarketPaperPortfolioSummary(env){
  const [stored,events]=await Promise.all([
    env.DB.prepare(
      "SELECT state_json,updated_at_ms FROM tabdeal_dual_market_paper_state WHERE portfolio_id=?"
    ).bind(DUAL_MARKET_PAPER_PORTFOLIO_POLICY.portfolioId).first(),
    env.DB.prepare(
      "SELECT event_id,symbol,quote_asset,side,event_at_ms,candle_open_ms,quantity,average_price,"+
      "quote_notional,fee_paid,realized_pnl_quote,reason,metadata_json "+
      "FROM tabdeal_dual_market_paper_events WHERE portfolio_id=? ORDER BY event_at_ms DESC LIMIT 25"
    ).bind(DUAL_MARKET_PAPER_PORTFOLIO_POLICY.portfolioId).all()
  ]);
  let state=null;
  try{state=stored?.state_json?JSON.parse(stored.state_json):null;}catch{}
  const recentEvents=(events.results||[]).map(row=>{
    let metadata={};try{metadata=JSON.parse(row.metadata_json||"{}");}catch{}
    return {
      eventId:row.event_id,symbol:row.symbol,quoteAsset:row.quote_asset,
      quoteUnit:row.quote_asset==="IRT"?"TOMAN":"USDT",side:row.side,
      eventAt:new Date(Number(row.event_at_ms)).toISOString(),
      candleOpenAt:new Date(Number(row.candle_open_ms)).toISOString(),
      quantity:Number(row.quantity),averagePrice:Number(row.average_price),
      quoteNotional:Number(row.quote_notional),feePaid:Number(row.fee_paid),
      realizedPnlQuote:row.realized_pnl_quote===null?null:Number(row.realized_pnl_quote),
      reason:row.reason,metadata
    };
  });
  return {
    provider:"TABDEAL",market:"SPOT",
    portfolioId:DUAL_MARKET_PAPER_PORTFOLIO_POLICY.portfolioId,
    status:!state?"not_started":state.halted?"halted":state.executionBlockedReason?"blocked":"running",
    virtualCapital:true,
    initialCashByQuoteAsset:state?.initialCashByQuoteAsset??DUAL_MARKET_PAPER_PORTFOLIO_POLICY.initialCashByQuoteAsset,
    cashByQuoteAsset:state?.cashByQuoteAsset??null,
    quoteUnits:{USDT:"USDT",IRT:"TOMAN"},
    equityUsdtEquivalent:state?.equityUsdtEquivalent??null,
    realizedPnlUsdtEquivalent:state?.realizedPnlUsdtEquivalent??null,
    unrealizedPnlUsdtEquivalent:state?.unrealizedPnlUsdtEquivalent??null,
    maxDrawdownPct:state?.maxDrawdownPct??null,
    dailyLossPct:state?.dailyLossPct??null,
    position:state?.position?{
      symbol:state.position.symbol,quoteAsset:state.position.quoteAsset,
      quoteUnit:state.position.quoteUnit,strategyFamily:state.position.strategyFamily,
      timeframe:state.position.timeframe,entryAt:new Date(Number(state.position.entryAtMs)).toISOString(),
      entryPrice:Number(state.position.entryPrice),
      remainingQuantity:Number(state.position.remainingQuantity),
      stopPrice:Number(state.position.stopPrice),targetsHit:[...state.position.targetsHit],
      lastMarkPrice:Number(state.position.lastMarkPrice)
    }:null,
    performance:{
      completedTrades:Number(state?.completedTrades||0),wins:Number(state?.wins||0),
      losses:Number(state?.losses||0),
      winRatePct:Number(state?.completedTrades)?Number(state.wins)/Number(state.completedTrades)*100:null,
      profitFactor:Number(state?.grossLossUsdtEquivalent)>0
        ?Number(state.grossProfitUsdtEquivalent)/Number(state.grossLossUsdtEquivalent)
        :Number(state?.grossProfitUsdtEquivalent)>0?null:0
    },
    halted:state?.halted===true,haltReason:state?.haltReason||null,
    executionBlockedReason:state?.executionBlockedReason||null,
    lastDecision:state?.lastDecision||null,
    recentEvents,
    execution:{paperOnly:true,liveTradingEnabled:false,automaticLiveTradingEnabled:false,
      privateAccountApiUsed:false,exchangeOrdersCreated:0,fundsMoved:false}
  };
}

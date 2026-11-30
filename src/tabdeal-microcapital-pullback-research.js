import {normalizeInternationalResearchRows} from "./international-strategy-research.js";

const INTERVAL_SECONDS=14_400;
const DAY_SECONDS=86_400;
const DEFAULT_SYMBOLS=Object.freeze(["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT","DOGEUSDT"]);

export const TABDEAL_MICROCAPITAL_PULLBACK_POLICY=Object.freeze({
  id:"trend-pullback-4h-v1",
  interval:"4h",
  symbols:DEFAULT_SYMBOLS,
  minimumHistoryBars:2_000,
  maximumLatestCandleAgeMs:12*60*60*1000,
  discoveryFraction:0.60,
  outOfSampleFraction:0.20,
  holdoutFraction:0.20,
  fastEmaBars:20,
  trendEmaBars:50,
  regimeEmaBars:200,
  regimeSlopeLookbackBars:30,
  pullbackLookbackBars:6,
  pullbackTouchToleranceFraction:0.005,
  atrLookbackBars:20,
  initialStopAtrMultiple:2.5,
  trailingStopAtrMultiple:3,
  riskFraction:0.0025,
  maxExposureFraction:0.20,
  initialCapitalUsdt:25,
  costScenarios:Object.freeze([
    Object.freeze({id:"base",feeBpsPerSide:40,slippageBpsPerSide:10}),
    Object.freeze({id:"moderate",feeBpsPerSide:50,slippageBpsPerSide:25}),
    Object.freeze({id:"severe",feeBpsPerSide:75,slippageBpsPerSide:50})
  ])
});

const finite=value=>Number.isFinite(Number(value));
const positive=value=>finite(value)&&Number(value)>0;
const average=values=>values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
const maximum=values=>values.length?Math.max(...values):null;
const minimum=values=>values.length?Math.min(...values):null;
function fail(code){throw new Error(code);}

function emaSeries(values,period){
  const output=Array(values.length).fill(null);
  if(values.length<period)return output;
  let current=average(values.slice(0,period));
  output[period-1]=current;
  const alpha=2/(period+1);
  for(let i=period;i<values.length;i++){
    current=alpha*values[i]+(1-alpha)*current;
    output[i]=current;
  }
  return output;
}

function atrSeries(candles,period){
  const output=Array(candles.length).fill(null);
  if(candles.length<=period)return output;
  const ranges=[];
  for(let i=1;i<candles.length;i++){
    const row=candles[i],priorClose=Number(candles[i-1].close);
    ranges.push(Math.max(
      Number(row.high)-Number(row.low),
      Math.abs(Number(row.high)-priorClose),
      Math.abs(Number(row.low)-priorClose)
    ));
  }
  if(ranges.length<period)return output;
  let atr=average(ranges.slice(0,period));
  output[period]=atr;
  for(let i=period+1;i<candles.length;i++){
    atr=((atr*(period-1))+ranges[i-1])/period;
    output[i]=atr;
  }
  return output;
}

function contiguousTail(candles){
  if(!Array.isArray(candles)||!candles.length)return [];
  let start=candles.length-1;
  for(let i=candles.length-1;i>0;i--){
    if(Number(candles[i].time)-Number(candles[i-1].time)!==INTERVAL_SECONDS)break;
    start=i-1;
  }
  return candles.slice(start);
}

export function computeTrendPullbackFeatures(candles){
  if(!Array.isArray(candles))fail("microcapital_pullback_candles_invalid");
  const count=candles.length;
  const closes=candles.map(row=>Number(row.close));
  const highs=candles.map(row=>Number(row.high));
  const lows=candles.map(row=>Number(row.low));
  if(candles.some((row,index)=>!positive(closes[index])||!positive(Number(row.open))||
    !positive(highs[index])||!positive(lows[index])||
    highs[index]<Math.max(Number(row.open),closes[index],lows[index])||
    lows[index]>Math.min(Number(row.open),closes[index],highs[index])||
    !Number.isSafeInteger(Number(row.time))||
    (index>0&&Number(row.time)-Number(candles[index-1].time)!==INTERVAL_SECONDS))){
    fail("microcapital_pullback_candle_sequence_invalid");
  }

  const policy=TABDEAL_MICROCAPITAL_PULLBACK_POLICY;
  const fastEma=emaSeries(closes,policy.fastEmaBars);
  const trendEma=emaSeries(closes,policy.trendEmaBars);
  const regimeEma=emaSeries(closes,policy.regimeEmaBars);
  const atr=atrSeries(candles,policy.atrLookbackBars);
  const entrySignals=Array(count).fill(false);
  const trendExitSignals=Array(count).fill(false);
  const trendStrength=Array(count).fill(null);

  for(let i=policy.regimeEmaBars+policy.regimeSlopeLookbackBars;i<count;i++){
    const regimeReady=positive(regimeEma[i])&&positive(regimeEma[i-policy.regimeSlopeLookbackBars])&&
      positive(trendEma[i])&&positive(fastEma[i])&&positive(atr[i]);
    if(!regimeReady)continue;
    const bullishRegime=closes[i]>regimeEma[i]&&trendEma[i]>regimeEma[i]&&
      regimeEma[i]>regimeEma[i-policy.regimeSlopeLookbackBars];
    let touchedFastEma=false;
    const pullbackStart=Math.max(0,i-policy.pullbackLookbackBars);
    for(let j=pullbackStart;j<i;j++){
      if(positive(fastEma[j])&&lows[j]<=fastEma[j]*(1+policy.pullbackTouchToleranceFraction)){
        touchedFastEma=true;
        break;
      }
    }
    const reclaimed=closes[i]>fastEma[i]&&closes[i-1]<=fastEma[i-1]&&closes[i]>closes[i-1];
    entrySignals[i]=bullishRegime&&touchedFastEma&&reclaimed;
    trendExitSignals[i]=closes[i]<=trendEma[i];
    trendStrength[i]=(closes[i]/regimeEma[i]-1)/
      Math.max(atr[i]/closes[i],0.0001);
  }
  return {fastEma,trendEma,regimeEma,atr,entrySignals,trendExitSignals,trendStrength};
}

function riskSizedQuantity({equity,cash,entryPrice,stopPrice,feeRate,slippageRate}){
  if(!positive(equity)||!positive(cash)||!positive(entryPrice)||!positive(stopPrice))return 0;
  const entryFill=entryPrice*(1+slippageRate);
  const stopFill=stopPrice*(1-slippageRate);
  const lossPerUnit=Math.max(0,entryFill-stopFill)+entryFill*feeRate+stopFill*feeRate;
  if(!positive(lossPerUnit))return 0;
  const riskBudget=equity*TABDEAL_MICROCAPITAL_PULLBACK_POLICY.riskFraction;
  const exposureCap=equity*TABDEAL_MICROCAPITAL_PULLBACK_POLICY.maxExposureFraction;
  const riskQuantity=riskBudget/lossPerUnit;
  const exposureQuantity=exposureCap/entryFill;
  const affordableQuantity=cash/(entryFill*(1+feeRate));
  return Math.max(0,Math.min(riskQuantity,exposureQuantity,affordableQuantity));
}

function benchmarkReturn(candles,startIndex,endIndex,scenario,initialCapital){
  if(endIndex<=startIndex)return {totalReturnPct:0,finalEquityUsdt:initialCapital};
  const feeRate=scenario.feeBpsPerSide/10_000;
  const slipRate=scenario.slippageBpsPerSide/10_000;
  const allocation=initialCapital*TABDEAL_MICROCAPITAL_PULLBACK_POLICY.maxExposureFraction;
  const entry=candles[startIndex+1].open*(1+slipRate);
  const quantity=allocation/(entry*(1+feeRate));
  const exit=candles[endIndex].close*(1-slipRate)*(1-feeRate);
  const finalEquity=initialCapital-allocation+quantity*exit;
  return {totalReturnPct:(finalEquity/initialCapital-1)*100,finalEquityUsdt:finalEquity};
}

function summarize(curve,initialCapital,trades,fees,exposureBars,totalBars){
  const finalEquity=curve.at(-1)??initialCapital;
  let peak=initialCapital,maximumDrawdown=0;
  for(const value of curve){
    peak=Math.max(peak,value);
    if(peak>0)maximumDrawdown=Math.max(maximumDrawdown,(peak-value)/peak);
  }
  const wins=trades.filter(row=>row.netPnlUsdt>0);
  const holdDays=trades.map(row=>row.holdDays);
  return {
    initialCapitalUsdt:initialCapital,
    finalEquityUsdt:finalEquity,
    totalReturnPct:(finalEquity/initialCapital-1)*100,
    maximumDrawdownPct:maximumDrawdown*100,
    tradeCount:trades.length,
    winRatePct:trades.length?wins.length/trades.length*100:null,
    averageHoldDays:holdDays.length?average(holdDays):null,
    totalFeesUsdt:fees,
    marketExposurePct:totalBars>0?exposureBars/totalBars*100:0,
    trades
  };
}

function simulate({candles,features,startIndex,endIndex,scenario,initialCapital}){
  if(!Array.isArray(candles)||!features||startIndex<0||endIndex>=candles.length||endIndex<=startIndex){
    fail("microcapital_pullback_simulation_window_invalid");
  }
  const feeRate=scenario.feeBpsPerSide/10_000;
  const slipRate=scenario.slippageBpsPerSide/10_000;
  let cash=initialCapital,position=null,totalFees=0,exposureBars=0;
  const trades=[],curve=[initialCapital];

  function closePosition(rawPrice,reason,time){
    if(!position)return;
    const exitFill=rawPrice*(1-slipRate);
    const exitNotional=position.quantity*exitFill;
    const exitFee=exitNotional*feeRate;
    const proceeds=exitNotional-exitFee;
    cash+=proceeds;
    totalFees+=exitFee;
    const entryCost=position.entryNotional+position.entryFee;
    const netPnl=proceeds-entryCost;
    trades.push({
      entryTime:position.entryTime,
      exitTime:time,
      entryPrice:position.entryPrice,
      exitPrice:exitFill,
      quantity:position.quantity,
      entryFee:position.entryFee,
      exitFee,
      netPnlUsdt:netPnl,
      netReturnOnEntryCostPct:entryCost>0?netPnl/entryCost*100:null,
      holdDays:Math.max(0,(time-position.entryTime)/DAY_SECONDS),
      exitReason:reason
    });
    position=null;
  }

  for(let i=startIndex+1;i<=endIndex;i++){
    const current=candles[i],signalIndex=i-1;
    let exitedThisBar=false;
    if(position){
      const signalClose=Number(candles[signalIndex].close);
      position.highestClose=Math.max(position.highestClose,signalClose);
      const signalAtr=Number(features.atr[signalIndex]);
      if(positive(signalAtr)){
        const tightened=position.highestClose-
          TABDEAL_MICROCAPITAL_PULLBACK_POLICY.trailingStopAtrMultiple*signalAtr;
        if(finite(tightened))position.stopPrice=Math.max(position.stopPrice,tightened);
      }
      const stopTouched=Number(current.open)<=position.stopPrice||
        Number(current.low)<=position.stopPrice;
      if(stopTouched){
        closePosition(Math.min(Number(current.open),position.stopPrice),
          "atr_trailing_stop",Number(current.time));
        exitedThisBar=true;
      }else if(features.trendExitSignals[signalIndex]===true){
        closePosition(Number(current.open),"ema50_trend_exit",Number(current.time));
        exitedThisBar=true;
      }
    }

    if(!position&&!exitedThisBar&&features.entrySignals[signalIndex]===true){
      const entryPrice=Number(current.open);
      const signalAtr=Number(features.atr[signalIndex]);
      if(positive(entryPrice)&&positive(signalAtr)){
        const initialStop=entryPrice-TABDEAL_MICROCAPITAL_PULLBACK_POLICY.initialStopAtrMultiple*signalAtr;
        const quantity=riskSizedQuantity({
          equity:cash,cash,entryPrice,stopPrice:initialStop,feeRate,slippageRate:slipRate
        });
        if(positive(quantity)){
          const entryFill=entryPrice*(1+slipRate);
          const entryNotional=quantity*entryFill;
          const entryFee=entryNotional*feeRate;
          const totalDebit=entryNotional+entryFee;
          if(totalDebit<=cash+1e-10){
            cash-=totalDebit;
            totalFees+=entryFee;
            position={
              quantity,entryPrice:entryFill,entryNotional,entryFee,
              stopPrice:initialStop,highestClose:Number(candles[signalIndex].close),
              entryTime:Number(current.time)
            };
            // The position is entered at this bar's open. Its low is therefore
            // eligible to trigger the initial stop during the same 4h candle.
            // Conservatively assume the stop was touched after entry.
            if(Number(current.open)<=initialStop||Number(current.low)<=initialStop){
              closePosition(Math.min(Number(current.open),initialStop),
                "initial_atr_stop_same_bar",Number(current.time));
              exitedThisBar=true;
            }
          }
        }
      }
    }

    if(position)exposureBars++;
    const marked=position
      ?cash+position.quantity*Number(current.close)*(1-slipRate)*(1-feeRate)
      :cash;
    curve.push(marked);
  }

  if(position){
    closePosition(Number(candles[endIndex].close),"end_of_test_liquidation",Number(candles[endIndex].time));
    curve[curve.length-1]=cash;
  }
  return summarize(curve,initialCapital,trades,totalFees,exposureBars,endIndex-startIndex);
}

function evaluateSymbol(candles,symbol,quality,policy){
  const tail=contiguousTail(candles);
  const latestAge=Number(quality?.latestClosedAgeMs);
  if(tail.length<policy.minimumHistoryBars||
     !Number.isFinite(latestAge)||latestAge<0||latestAge>policy.maximumLatestCandleAgeMs){
    return {symbol,available:false,reason:tail.length<policy.minimumHistoryBars
      ?"insufficient_contiguous_history":"stale_or_invalid_latest_candle",
      contiguousBars:tail.length,latestClosedAgeMs:Number.isFinite(latestAge)?latestAge:null};
  }
  const features=computeTrendPullbackFeatures(tail);
  const discoveryEnd=Math.floor(tail.length*policy.discoveryFraction);
  const oosStart=discoveryEnd;
  const holdoutStart=Math.floor(tail.length*(policy.discoveryFraction+policy.outOfSampleFraction));
  const lastIndex=tail.length-1;
  if(oosStart<policy.regimeEmaBars+policy.regimeSlopeLookbackBars||
     holdoutStart<=oosStart+1||lastIndex<=holdoutStart+1){
    return {symbol,available:false,reason:"chronological_split_invalid",contiguousBars:tail.length};
  }
  const scenarios=policy.costScenarios.map(scenario=>{
    const oos=simulate({
      candles:tail,features,startIndex:oosStart,endIndex:holdoutStart-1,
      scenario,initialCapital:policy.initialCapitalUsdt
    });
    const holdout=simulate({
      candles:tail,features,startIndex:holdoutStart,endIndex:lastIndex,
      scenario,initialCapital:policy.initialCapitalUsdt
    });
    const oosBenchmark=benchmarkReturn(tail,oosStart,holdoutStart-1,scenario,policy.initialCapitalUsdt);
    const holdoutBenchmark=benchmarkReturn(tail,holdoutStart,lastIndex,scenario,policy.initialCapitalUsdt);
    return {
      costScenario:scenario.id,
      feeBpsPerSide:scenario.feeBpsPerSide,
      slippageBpsPerSide:scenario.slippageBpsPerSide,
      oos:{...oos,benchmarkReturnPct:oosBenchmark.totalReturnPct,
        excessVsBenchmarkPct:oos.totalReturnPct-oosBenchmark.totalReturnPct},
      holdout:{...holdout,benchmarkReturnPct:holdoutBenchmark.totalReturnPct,
        excessVsBenchmarkPct:holdout.totalReturnPct-holdoutBenchmark.totalReturnPct}
    };
  });
  return {
    symbol,available:true,
    contiguousBars:tail.length,
    latestCandleTime:new Date((tail.at(-1).time+INTERVAL_SECONDS)*1000).toISOString(),
    split:{discoveryBars:discoveryEnd,oosStartBar:oosStart,
      holdoutStartBar:holdoutStart,holdoutBars:tail.length-holdoutStart},
    scenarios
  };
}

export function runTabdealMicrocapitalPullbackResearch({
  rows,nowMs=Date.now(),policy=TABDEAL_MICROCAPITAL_PULLBACK_POLICY
}={}){
  if(!Array.isArray(rows)||!Number.isSafeInteger(nowMs)||nowMs<=0){
    fail("microcapital_pullback_research_input_invalid");
  }
  let history;
  try{
    history=normalizeInternationalResearchRows(rows,{nowMs,interval:policy.interval});
  }catch(error){
    const reason=String(error?.message||"");
    return {
      schemaVersion:1,status:"data_not_ready",
      reason:/^[a-z0-9_]+$/.test(reason)?reason:"history_normalization_failed",
      strategy:{id:policy.id,mode:"research_only"},
      results:[],
      promotion:{paperAllowed:false,liveTradingAllowed:false},
      safety:{usesPrivateCredentials:false,writesD1:false,placesOrders:false,
        liveTradingEnabled:false,exchangeOrdersPlaced:0,fundsMoved:false}
    };
  }
  const results=policy.symbols.map(symbol=>evaluateSymbol(
    history.candlesBySymbol[symbol]||[],symbol,history.qualityBySymbol[symbol],policy
  ));
  const ready=results.filter(row=>row.available);
  return {
    schemaVersion:1,
    status:ready.length>=3?"research_complete":"data_not_ready",
    reason:ready.length>=3?null:"fewer_than_three_symbols_have_fresh_contiguous_history",
    generatedAt:new Date(nowMs).toISOString(),
    strategy:{
      id:policy.id,
      name:"4h trend pullback continuation",
      timeframe:"4h closed candles",
      universe:policy.symbols,
      entry:"In a rising EMA200 regime with EMA50 above EMA200, enter after price closes back above EMA20 following a recent EMA20 pullback; execute at the next 4h open.",
      exit:"Exit at the next 4h open after a closed close below EMA50, or on a conservative 3x ATR(20) trailing stop. Initial stop is 2.5x ATR(20). No fixed maximum holding period.",
      sizing:"One long-only position per symbol simulation; 0.25% equity planned stop risk and 20% maximum gross exposure; no leverage or shorting.",
      initialCapitalUsdt:policy.initialCapitalUsdt,
      riskFraction:policy.riskFraction,
      maxExposureFraction:policy.maxExposureFraction,
      minimumExchangeNotionalApplied:false
    },
    history:{
      source:"Binance Spot historical 4h candles",
      symbols:results.map(row=>({symbol:row.symbol,available:row.available,
        contiguousBars:row.contiguousBars??0,reason:row.reason??null})),
      selectedRecordCount:history.selectedRecordCount,
      excludedIncompleteCandleCount:history.excludedIncompleteCandleCount,
      ignoredRecordCount:history.ignoredRecordCount,
      duplicateCount:history.duplicateCount
    },
    results,
    decision:"research_only_no_paper_or_live_promotion",
    warnings:[
      "This is an additional exploratory hypothesis, not a proven profitable strategy.",
      "The historical holdout overlaps research periods already inspected by other project hypotheses and is not an independent fresh holdout.",
      "Historical Binance candles are not Tabdeal-local executable fills.",
      "Per-symbol Tabdeal minimum-notional, LOT_SIZE, tick-size and account-balance constraints are not simulated.",
      "Do not tune this rule against the reported holdout; a changed rule requires a future untouched evaluation period."
    ],
    promotion:{paperAllowed:false,liveTradingAllowed:false,
      requiresProspectiveTabdeal4hEvidence:true,requiresMeasuredFillsAndFees:true},
    safety:{usesPrivateCredentials:false,writesD1:false,placesOrders:false,
      liveTradingEnabled:false,exchangeOrdersPlaced:0,fundsMoved:false}
  };
}

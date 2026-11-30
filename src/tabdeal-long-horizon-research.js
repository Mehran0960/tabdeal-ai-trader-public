import {normalizeInternationalResearchRows} from "./international-strategy-research.js";

const INTERVAL_MS = 4 * 60 * 60 * 1000;
const INTERVAL_SECONDS = 4 * 60 * 60;
const DAY_BARS = 6;
const SYMBOLS = Object.freeze(["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT","DOGEUSDT"]);

export const TABDEAL_LONG_HORIZON_POLICY = Object.freeze({
  interval: "4h",
  intervalMs: INTERVAL_MS,
  symbols: SYMBOLS,
  discoveryFraction: 0.60,
  outOfSampleFraction: 0.20,
  holdoutFraction: 0.20,
  minimumBars: 2_000,
  entryLookbackDays: 55,
  entryLookbackBars: 55 * DAY_BARS,
  exitLookbackDays: 20,
  exitLookbackBars: 20 * DAY_BARS,
  regimeSmaDays: 200,
  regimeSmaBars: 200 * DAY_BARS,
  regimeSlopeDays: 30,
  regimeSlopeBars: 30 * DAY_BARS,
  atrLookbackDays: 20,
  atrLookbackDailyBars: 20,
  trailingAtrMultiple: 3,
  riskFraction: 0.0025,
  maxExposureFraction: 0.20,
  initialCapitalUsdt: 1_000,
  maximumLatestCandleAgeMs: 12 * 60 * 60 * 1000,
  costScenarios: Object.freeze([
    Object.freeze({id:"base",feeBpsPerSide:40,slippageBpsPerSide:10}),
    Object.freeze({id:"moderate",feeBpsPerSide:50,slippageBpsPerSide:25}),
    Object.freeze({id:"severe",feeBpsPerSide:75,slippageBpsPerSide:50})
  ])
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const fail = code => { throw new Error(code); };
const average = values => values.length ? values.reduce((sum,value)=>sum+value,0)/values.length : null;
const max = values => values.length ? Math.max(...values) : null;
const min = values => values.length ? Math.min(...values) : null;

export function computePositionFeatures(candles) {
  const count = candles.length;
  const closes = candles.map(row=>Number(row.close));
  const highs = candles.map(row=>Number(row.high));
  const lows = candles.map(row=>Number(row.low));
  const sma200 = Array(count).fill(null);
  const atr20d = Array(count).fill(null);
  const entryHigh = Array(count).fill(null);
  const exitLow = Array(count).fill(null);

  // Build true UTC daily candles from six consecutive, completed 4h candles.
  // The ATR value becomes available only when that UTC day has fully closed.
  const dayGroups = new Map();
  for(let i=0;i<count;i++){
    const dayStartSeconds=Math.floor(Number(candles[i].time)/86_400)*86_400;
    if(!dayGroups.has(dayStartSeconds))dayGroups.set(dayStartSeconds,[]);
    dayGroups.get(dayStartSeconds).push(i);
  }
  const dailyBars=[];
  for(const [dayStartSeconds,indexes] of dayGroups){
    if(indexes.length!==DAY_BARS)continue;
    const complete=indexes.every((index,offset)=>
      Number(candles[index].time)===dayStartSeconds+offset*INTERVAL_SECONDS);
    if(!complete)continue;
    dailyBars.push({
      dayStartSeconds,
      closeTimeMs:(dayStartSeconds+86_400)*1000,
      high:max(indexes.map(index=>highs[index])),
      low:min(indexes.map(index=>lows[index])),
      close:closes[indexes.at(-1)],
      lastCandleIndex:indexes.at(-1)
    });
  }
  dailyBars.sort((a,b)=>a.dayStartSeconds-b.dayStartSeconds);

  const completedDailyAtr=[];
  let previousDailyClose=null;
  let atr=null;
  let warmupRanges=[];
  for(const daily of dailyBars){
    if(previousDailyClose!==null){
      const trueRange=Math.max(
        daily.high-daily.low,
        Math.abs(daily.high-previousDailyClose),
        Math.abs(daily.low-previousDailyClose)
      );
      if(atr===null){
        warmupRanges.push(trueRange);
        if(warmupRanges.length===TABDEAL_LONG_HORIZON_POLICY.atrLookbackDailyBars){
          atr=average(warmupRanges);
          warmupRanges=[];
        }
      }else{
        // Wilder's standard ATR smoothing over 20 completed daily ranges.
        atr=((atr*(TABDEAL_LONG_HORIZON_POLICY.atrLookbackDailyBars-1))+trueRange)/
          TABDEAL_LONG_HORIZON_POLICY.atrLookbackDailyBars;
      }
    }
    previousDailyClose=daily.close;
    if(positive(atr)){
      completedDailyAtr.push({closeTimeMs:daily.closeTimeMs,value:atr});
    }
  }

  // At each 4h close, expose only the most recent fully completed UTC daily ATR.
  // For the first five bars of a UTC day, yesterday's ATR remains in force.
  let dailyCursor=0;
  let latestDailyAtr=null;
  for(let i=0;i<count;i++){
    const candleCloseTimeMs=(Number(candles[i].time)+INTERVAL_SECONDS)*1000;
    while(dailyCursor<completedDailyAtr.length&&
      completedDailyAtr[dailyCursor].closeTimeMs<=candleCloseTimeMs){
      latestDailyAtr=completedDailyAtr[dailyCursor].value;
      dailyCursor++;
    }
    atr20d[i]=latestDailyAtr;
  }

  let closeSum=0;
  for(let i=0;i<count;i++){
    closeSum+=closes[i];
    if(i>=TABDEAL_LONG_HORIZON_POLICY.regimeSmaBars){
      closeSum-=closes[i-TABDEAL_LONG_HORIZON_POLICY.regimeSmaBars];
    }
    if(i>=TABDEAL_LONG_HORIZON_POLICY.regimeSmaBars-1){
      sma200[i]=closeSum/TABDEAL_LONG_HORIZON_POLICY.regimeSmaBars;
    }

    const entryStart=i-TABDEAL_LONG_HORIZON_POLICY.entryLookbackBars;
    const exitStart=i-TABDEAL_LONG_HORIZON_POLICY.exitLookbackBars;
    if(entryStart>=0)entryHigh[i]=max(highs.slice(entryStart,i));
    if(exitStart>=0)exitLow[i]=min(lows.slice(exitStart,i));
  }

  return {sma200,atr20d,entryHigh,exitLow};
}

function riskAdjustedQuantity({equity,entryPrice,stopPrice,cash,feeRate,slippageRate}){
  const entryFill=entryPrice*(1+slippageRate);
  const exitFill=stopPrice*(1-slippageRate);
  const lossPerUnit=Math.max(0,entryFill-exitFill)+
    entryFill*feeRate+exitFill*feeRate;
  if(!positive(lossPerUnit))return 0;
  const riskBudget=equity*TABDEAL_LONG_HORIZON_POLICY.riskFraction;
  const exposureCap=equity*TABDEAL_LONG_HORIZON_POLICY.maxExposureFraction;
  const riskQuantity=riskBudget/lossPerUnit;
  const exposureQuantity=exposureCap/entryFill;
  const affordableQuantity=cash/(entryFill*(1+feeRate));
  return Math.max(0,Math.min(riskQuantity,exposureQuantity,affordableQuantity));
}

function benchmarkReturn(candles,startIndex,endIndex,scenario,initialCapital){
  const feeRate=scenario.feeBpsPerSide/10_000;
  const slipRate=scenario.slippageBpsPerSide/10_000;
  const start=candles[startIndex].open*(1+slipRate)*(1+feeRate);
  const end=candles[endIndex].close*(1-slipRate)*(1-feeRate);
  const invested=initialCapital*TABDEAL_LONG_HORIZON_POLICY.maxExposureFraction;
  const cash=initialCapital-invested;
  const final=cash+invested*(end/start);
  return {finalEquityUsdt:final,totalReturnPct:(final/initialCapital-1)*100};
}

function summarizeEquity(equityCurve,initialCapital,barCount){
  const final=equityCurve.at(-1)??initialCapital;
  let peak=initialCapital,maxDrawdown=0;
  for(const value of equityCurve){
    peak=Math.max(peak,value);
    if(peak>0)maxDrawdown=Math.max(maxDrawdown,(peak-value)/peak);
  }
  const years=Math.max(1,barCount)*INTERVAL_SECONDS/(365.25*24*60*60);
  return {
    finalEquityUsdt:final,
    totalReturnPct:(final/initialCapital-1)*100,
    cagrPct:years>0&&final>0?(Math.pow(final/initialCapital,1/years)-1)*100:null,
    maxDrawdownPct:maxDrawdown*100
  };
}

function simulatePositionTrend({candles,features,startIndex,endIndex,scenario,initialCapital=TABDEAL_LONG_HORIZON_POLICY.initialCapitalUsdt}){
  if(!Array.isArray(candles)||!Array.isArray(features?.sma200))fail("position_trend_simulation_input_invalid");
  if(!Number.isSafeInteger(startIndex)||!Number.isSafeInteger(endIndex)||
     startIndex<0||endIndex>=candles.length||endIndex<=startIndex){
    fail("position_trend_window_invalid");
  }
  const feeRate=scenario.feeBpsPerSide/10_000;
  const slipRate=scenario.slippageBpsPerSide/10_000;
  let cash=initialCapital;
  let position=null;
  let exposureBars=0;
  let skippedEntries=0;
  const trades=[];
  const curve=[initialCapital];

  function closePosition(rawPrice,reason,time){
    if(!position)return;
    const exitPrice=rawPrice*(1-slipRate);
    const gross=position.quantity*exitPrice;
    const fee=gross*feeRate;
    const proceeds=gross-fee;
    cash+=proceeds;
    const entryCost=position.entryNotional+position.entryFee;
    const pnl=proceeds-entryCost;
    const holdDays=Math.max(0,(time-position.entryTime)/86_400);
    trades.push({
      entryTime:position.entryTime,
      exitTime:time,
      entryPrice:position.entryPrice,
      exitPrice,
      quantity:position.quantity,
      entryFee:position.entryFee,
      exitFee:fee,
      entryNotional:position.entryNotional,
      exitNotional:gross,
      netPnlUsdt:pnl,
      netReturnOnEntryCostPct:entryCost>0?pnl/entryCost*100:null,
      holdDays,
      exitReason:reason
    });
    position=null;
  }

  for(let i=startIndex+1;i<=endIndex;i++){
    const current=candles[i];
    const signalIndex=i-1;
    const feature=features;
    let exitedThisBar=false;

    if(position){
      exposureBars++;
      const atr=feature.atr20d[signalIndex];
      if(positive(atr)){
        const tightened=position.highestClose-TABDEAL_LONG_HORIZON_POLICY.trailingAtrMultiple*atr;
        if(finite(tightened))position.stopPrice=Math.max(position.stopPrice,tightened);
      }
      const stopTouched=Number(current.open)<=position.stopPrice||Number(current.low)<=position.stopPrice;
      const regimeExit=Number(candles[signalIndex].close)<=Number(feature.sma200[signalIndex]);
      const channelExit=Number(candles[signalIndex].close)<=Number(feature.exitLow[signalIndex]);
      if(stopTouched){
        closePosition(Math.min(Number(current.open),position.stopPrice),"trailing_atr_stop",Number(current.time));
        exitedThisBar=true;
      }else if(regimeExit||channelExit){
        closePosition(Number(current.open),regimeExit?"200d_regime_exit":"20d_channel_exit",Number(current.time));
        exitedThisBar=true;
      }
    }

    if(!position&&!exitedThisBar){
      const close=Number(candles[signalIndex].close);
      const sma=Number(feature.sma200[signalIndex]);
      const priorSma=Number(feature.sma200[signalIndex-TABDEAL_LONG_HORIZON_POLICY.regimeSlopeBars]);
      const priorHigh=Number(feature.entryHigh[signalIndex]);
      const atr=Number(feature.atr20d[signalIndex]);
      const trendConfirmed=positive(sma)&&positive(priorSma)&&
        close>sma&&sma>priorSma;
      const breakout=positive(priorHigh)&&close>priorHigh;
      if(trendConfirmed&&breakout&&positive(atr)){
        const rawEntry=Number(current.open);
        const entryPrice=rawEntry*(1+slipRate);
        const stopPrice=entryPrice-TABDEAL_LONG_HORIZON_POLICY.trailingAtrMultiple*atr;
        const priorEquity=cash;
        const quantity=riskAdjustedQuantity({
          equity:priorEquity,entryPrice:rawEntry,stopPrice,cash,feeRate,slippageRate:slipRate
        });
        if(quantity>0&&stopPrice>0){
          const notional=quantity*entryPrice;
          const entryFee=notional*feeRate;
          if(notional+entryFee<=cash+1e-10){
            cash-=notional+entryFee;
            position={
              entryTime:Number(current.time),
              entryPrice,
              quantity,
              entryNotional:notional,
              entryFee,
              stopPrice,
              highestClose:Number(current.close)
            };
            // OHLC bars do not show the intrabar path. An entry-bar stop touch
            // is assumed to occur after entry and is filled conservatively.
            if(Number(current.low)<=position.stopPrice){
              closePosition(Math.min(Number(current.open),position.stopPrice),
                "entry_bar_trailing_stop",Number(current.time));
              exitedThisBar=true;
            }
          }else{
            skippedEntries++;
          }
        }else{
          skippedEntries++;
        }
      }
    }

    if(position){
      position.highestClose=Math.max(position.highestClose,Number(current.close));
    }
    const equity=cash+(position?position.quantity*Number(current.close):0);
    curve.push(equity);
  }

  if(position){
    const last=candles[endIndex];
    closePosition(Number(last.close),"end_of_test_liquidation",Number(last.time));
    curve[curve.length-1]=cash;
  }

  const metrics=summarizeEquity(curve,initialCapital,endIndex-startIndex);
  const benchmark=benchmarkReturn(candles,startIndex,endIndex,scenario,initialCapital);
  const completed=trades.length;
  const winners=trades.filter(row=>row.netPnlUsdt>0);
  const losers=trades.filter(row=>row.netPnlUsdt<0);
  const grossProfit=winners.reduce((sum,row)=>sum+row.netPnlUsdt,0);
  const grossLoss=Math.abs(losers.reduce((sum,row)=>sum+row.netPnlUsdt,0));
  const avgHold=completed?average(trades.map(row=>row.holdDays)):null;
  const sortedHolds=trades.map(row=>row.holdDays).sort((a,b)=>a-b);
  const medianHold=sortedHolds.length
    ?sortedHolds[Math.floor((sortedHolds.length-1)/2)]:null;
  return {
    available:true,
    startAt:new Date(Number(candles[startIndex].time)*1000).toISOString(),
    endAt:new Date(Number(candles[endIndex].time)*1000).toISOString(),
    barCount:endIndex-startIndex+1,
    ...metrics,
    benchmarkReturnPct:benchmark.totalReturnPct,
    excessVsBenchmarkPct:metrics.totalReturnPct-benchmark.totalReturnPct,
    tradeCount:completed,
    winRatePct:completed?winners.length/completed*100:null,
    profitFactor:grossLoss>0?grossProfit/grossLoss:null,
    averageHoldDays:avgHold,
    medianHoldDays:medianHold,
    exposurePct:exposureBars/Math.max(1,endIndex-startIndex)*100,
    skippedEntryCount:skippedEntries,
    exitReasons:Object.fromEntries([...new Set(trades.map(row=>row.exitReason))]
      .map(reason=>[reason,trades.filter(row=>row.exitReason===reason).length])),
    trades
  };
}

export function runTabdealLongHorizonResearch({rows,nowMs=Date.now()}={}){
  if(!Array.isArray(rows)||!Number.isSafeInteger(nowMs))fail("position_trend_rows_or_clock_invalid");
  const normalized=normalizeInternationalResearchRows(rows,{nowMs,interval:"4h"});
  const dataQuality=SYMBOLS.map(symbol=>{
    const quality=normalized.qualityBySymbol[symbol];
    return {symbol,...quality,readyForResearch:
      quality.fresh===true&&quality.candleCount>=TABDEAL_LONG_HORIZON_POLICY.minimumBars&&
      quality.gapCount===0&&Number(normalized.excludedIncompleteBySymbol[symbol]||0)===0};
  });
  const results=[];
  for(const symbol of SYMBOLS){
    const quality=dataQuality.find(row=>row.symbol===symbol);
    if(!quality.readyForResearch){
      results.push({symbol,available:false,reason:"history_freshness_or_continuity_gate"});
      continue;
    }
    const candles=normalized.candlesBySymbol[symbol];
    const features=computePositionFeatures(candles);
    const count=candles.length;
    const discoveryEnd=Math.floor(count*TABDEAL_LONG_HORIZON_POLICY.discoveryFraction)-1;
    const oosStart=discoveryEnd+1;
    const oosEnd=Math.floor(count*(TABDEAL_LONG_HORIZON_POLICY.discoveryFraction+
      TABDEAL_LONG_HORIZON_POLICY.outOfSampleFraction))-1;
    const holdoutStart=oosEnd+1;
    const holdoutEnd=count-1;
    const symbolResults={symbol,available:true,candleCount:count,
      firstCandleAt:new Date(Number(candles[0].time)*1000).toISOString(),
      latestCandleAt:new Date(Number(candles.at(-1).time)*1000).toISOString(),
      discovery:{startIndex:0,endIndex:discoveryEnd,barCount:discoveryEnd+1},
      scenarios:[]};
    for(const scenario of TABDEAL_LONG_HORIZON_POLICY.costScenarios){
      let oos,holdout;
      try{
        oos=simulatePositionTrend({candles,features,startIndex:oosStart,endIndex:oosEnd,scenario});
      }catch(error){
        oos={available:false,reason:String(error?.message||error).slice(0,120)};
      }
      try{
        holdout=simulatePositionTrend({candles,features,startIndex:holdoutStart,endIndex:holdoutEnd,scenario});
      }catch(error){
        holdout={available:false,reason:String(error?.message||error).slice(0,120)};
      }
      symbolResults.scenarios.push({
        costScenario:scenario.id,feeBpsPerSide:scenario.feeBpsPerSide,
        slippageBpsPerSide:scenario.slippageBpsPerSide,oos,untouchedHoldout:holdout
      });
    }
    results.push(symbolResults);
  }
  const allReady=dataQuality.filter(row=>row.readyForResearch).length;
  return {
    schemaVersion:1,
    reportType:"TABDEAL_LONG_HORIZON_POSITION_RESEARCH",
    generatedAt:new Date(nowMs).toISOString(),
    status:allReady>=3?"research_only_not_promotable":"data_not_ready",
    strategy:{
      id:"55d_breakout_200d_rising_regime_20d_exit_3atr_trail",
      venue:"Tabdeal Spot is the intended execution venue; historical reference prices are Binance Spot only",
      interval:"4h",
      entry:"Closed 4h close above the previous 55-day high while price is above the 200-day SMA and the SMA is rising versus 30 days earlier",
      exit:"Next 4h open after a 20-day channel-low break or a close below the 200-day SMA; also use a 3×20-day-ATR trailing stop, filled conservatively on intrabar touches",
      holdingPeriod:"No fixed maximum holding time. Hold while the registered trend/exit rules remain valid.",
      sizing:"0.25% equity risk budget per entry, maximum 20% gross exposure, long-only",
      leverage:false,shortSelling:false
    },
    policy:TABDEAL_LONG_HORIZON_POLICY,
    dataQuality:{selectedRecordCount:normalized.selectedRecordCount,
      duplicateCount:normalized.duplicateCount,ignoredRecordCount:normalized.ignoredRecordCount,
      excludedIncompleteCandleCount:normalized.excludedIncompleteCandleCount,
      symbols:dataQuality,readySymbolCount:allReady},
    methodology:{
      split:"Chronological 60% discovery/warm-up, 20% fixed out-of-sample, final 20% untouched holdout",
      execution:"Signals on completed 4h bars; fills at the next 4h open with per-side slippage and fees",
      stopHandling:"Intrabar stop touch uses the worse of the current open and stop price; no favorable same-bar path assumption",
      noMaximumHoldingBars:true,
      costCases:TABDEAL_LONG_HORIZON_POLICY.costScenarios.map(row=>({...row,verifiedFee:true,slippageAssumption:true})),
      caveats:[
        "The discovery segment is warm-up/initial history only; this registered rule is not parameter-optimized on the OOS or holdout segment.",
      "The trailing stop uses a true 20-day daily ATR from six closed 4h candles per UTC day; partial current-day ranges never enter the ATR and no daily lookahead is used.",
        "The final 20% holdout must remain untouched for future strategy changes; any change to the rule resets the holdout.",
        "Historical prices are Binance Spot candles, not Tabdeal fills, order books or liquidity. Local prospective Paper validation remains mandatory.",
        "A 40 bps per-side fee is the latest observed account commission; 10 bps base slippage is still an assumption.",
        "Five large-cap symbols are not the full Tabdeal universe and are not a point-in-time historical universe; selection bias remains possible.",
        "OOS/holdout samples may contain very few completed round trips. Do not infer stable expectancy from a handful of trades."
      ]
    },
    results,
    promotion:{
      paperAllowed:false,liveTradingAllowed:false,reason:"research_only; prospective Tabdeal-local Paper evidence, execution-grade books and durable restart-safe order management are still required"
    },
    safety:{privateCredentialsUsed:false,accountDataRead:false,exchangeOrdersPlaced:0,
      fundsMoved:false,paperLedgerWritten:false,paperTradingEnabled:false,liveTradingEnabled:false}
  };
}

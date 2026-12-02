import {createHash} from "node:crypto";

const SOURCE = "TABDEAL_OFFICIAL_OHLCV";
const MIN_SYMBOLS = 3;
const MAX_SYMBOLS = 20;
const DISCOVERY_FRACTION = 0.70;
const MAX_STALE_MS = 36 * 60 * 60 * 1000;
const INITIAL_CAPITAL = 1_000;
const MIN_WINDOWS = 12;
const MIN_SWITCHES = 6;
const MAX_DRAWDOWN_PCT = 20;
const MIN_OUTPERFORMANCE_RATE_PCT = 60;
const MAX_FDR_Q = 0.05;
const EPS = 1e-12;

const INTERVALS = Object.freeze({
  "5": {name:"5m",ms:5*60_000},
  "15": {name:"15m",ms:15*60_000},
  "60": {name:"1h",ms:60*60_000},
  "240": {name:"4h",ms:4*60*60_000}
});
const COSTS = Object.freeze([
  {id:"base",feeBpsPerOrder:40,slippageBpsPerOrder:10},
  {id:"moderate",feeBpsPerOrder:50,slippageBpsPerOrder:25},
  {id:"severe",feeBpsPerOrder:75,slippageBpsPerOrder:50}
]);
const STRATEGIES = Object.freeze([
  {id:"ema_momentum_rotation",name:"6h/24h EMA trend + risk-adjusted 24h momentum"},
  {id:"donchian_breakout",name:"72h Donchian breakout / 24h channel exit"},
  {id:"rsi2_trend_reversion",name:"RSI(2) pullback inside rising 7-day trend"}
]);

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
function officialCandleFingerprint(row){
  return createHash("sha256").update([
    row.open,row.high,row.low,row.close,row.volume
  ].map(value=>String(value)).join("|")).digest("hex");
}
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const median = values => {
  if (!values.length) return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
};
const mean = values => values.length ? values.reduce((sum,value)=>sum+value,0)/values.length : null;
function sampleStd(values,average=mean(values)){
  if(values.length<2||!finite(average))return null;
  return Math.sqrt(values.reduce((sum,value)=>sum+(value-average)**2,0)/(values.length-1));
}
function barsForHours(hours,intervalMs){
  return Math.max(1,Math.ceil(hours*60*60_000/intervalMs));
}
function emaSeries(values,period){
  const out=Array(values.length).fill(null);
  if(values.length<period)return out;
  let current=mean(values.slice(0,period));
  out[period-1]=current;
  const alpha=2/(period+1);
  for(let i=period;i<values.length;i++){
    current=alpha*values[i]+(1-alpha)*current;
    out[i]=current;
  }
  return out;
}
function smaSeries(values,period){
  const out=Array(values.length).fill(null);
  if(values.length<period)return out;
  let total=0;
  for(let i=0;i<period;i++)total+=values[i];
  out[period-1]=total/period;
  for(let i=period;i<values.length;i++){
    total+=values[i]-values[i-period];
    out[i]=total/period;
  }
  return out;
}
function rsi2(values,index){
  if(index<2)return null;
  const change1=values[index-1]-values[index-2];
  const change2=values[index]-values[index-1];
  const gains=Math.max(0,change1)+Math.max(0,change2);
  const losses=Math.max(0,-change1)+Math.max(0,-change2);
  if(gains+losses<=EPS)return 50;
  if(losses<=EPS)return 100;
  if(gains<=EPS)return 0;
  return 100*gains/(gains+losses);
}
function exactBinomialUpperTail(wins,total){
  if(!Number.isSafeInteger(wins)||!Number.isSafeInteger(total)||wins<0||wins>total||total<0||total>512){
    throw new Error("tabdeal_ohlcv_research_binomial_input_invalid");
  }
  if(total===0||wins===0)return 1;
  let term=2**(-total),tail=0;
  for(let k=0;k<=total;k++){
    if(k>=wins)tail+=term;
    if(k<total)term*=(total-k)/(k+1);
  }
  return Math.max(0,Math.min(1,tail));
}
function benjaminiHochberg(rows){
  const ordered=rows.map((row,index)=>({index,p:row.pValue})).sort((a,b)=>a.p-b.p||a.index-b.index);
  const out=new Array(rows.length);let running=1;
  for(let i=ordered.length-1;i>=0;i--){
    running=Math.min(running,ordered[i].p*ordered.length/(i+1),1);
    out[ordered[i].index]=running;
  }
  return out;
}
function quoteMatches(row,quoteAsset){
  return row.quoteAsset===quoteAsset &&
    row.quoteUnit===(quoteAsset==="IRT"?"TOMAN":"USDT");
}

/**
 * Read the append-only official Tabdeal chart archive. Later candle_revision
 * rows replace earlier values for research, but the original JSONL evidence
 * remains untouched. Volume is validated as a non-negative number but never
 * used by any signal because Tabdeal has not confirmed its denomination.
 */
export function normalizeTabdealOfficialOhlcvResearchHistory(rows,{nowMs=Date.now()}={}){
  if(!Array.isArray(rows)||!Number.isSafeInteger(nowMs)||nowMs<=0){
    throw new Error("tabdeal_ohlcv_research_input_invalid");
  }
  const latestByKey=new Map();
  let ignoredRecordCount=0,invalidRecordCount=0,revisionRecordCount=0;
  for(const row of rows){
    if(!isRecord(row)){invalidRecordCount++;continue;}
    if(!["candle","candle_revision"].includes(row.recordType)||row.source!==SOURCE||
       row.market!=="SPOT"||row.volumeUnit!=="UNVERIFIED"||
       !["USDT","IRT"].includes(String(row.quoteAsset||"").toUpperCase())||
       !["5","15","60","240"].includes(String(row.resolution))){
      ignoredRecordCount++;continue;
    }
    const symbol=String(row.symbol||"").toUpperCase();
    const base=String(row.baseAsset||"").toUpperCase();
    const quote=String(row.quoteAsset||"").toUpperCase();
    const unit=String(row.quoteUnit||"").toUpperCase();
    const resolution=String(row.resolution);
    const interval=INTERVALS[resolution];
    const openTimeMs=Number(row.openTimeMs);
    const closeTimeMs=Number(row.closeTimeMs);
    const capturedAtMs=Number(row.capturedAtMs);
    const open=Number(row.open),high=Number(row.high),low=Number(row.low),close=Number(row.close);
    const volume=Number(row.volume);
    const valid=symbol===base+quote&&/^[A-Z0-9]{2,20}$/.test(base)&&
      quoteMatches({...row,quoteAsset:quote,quoteUnit:unit},quote)&&
      Number.isSafeInteger(openTimeMs)&&openTimeMs>0&&
      Number.isSafeInteger(closeTimeMs)&&closeTimeMs===openTimeMs+interval.ms-1&&
      Number.isSafeInteger(capturedAtMs)&&capturedAtMs>0&&capturedAtMs<=nowMs&&
      [open,high,low,close].every(positive)&&finite(volume)&&volume>=0&&
      high>=Math.max(open,close,low)&&low<=Math.min(open,close,high);
    if(!valid){invalidRecordCount++;continue;}
    // A forming bar is valid source data but is not a closed research candle.
    // Exclude it before requiring capture time to be after its future close.
    if(openTimeMs+interval.ms>nowMs){ignoredRecordCount++;continue;}
    if(capturedAtMs<closeTimeMs){invalidRecordCount++;continue;}
    const key=[quote,resolution,symbol,openTimeMs].join("|");
    const revisionNumber=Number.isSafeInteger(Number(row.revisionNumber))
      ?Number(row.revisionNumber):0;
    const fingerprint=officialCandleFingerprint(row);
    const candidate={quoteAsset:quote,quoteUnit:unit,resolution,interval,
      symbol,baseAsset:base,openTimeMs,closeTimeMs,open,high,low,close,
      captureTimeMs:capturedAtMs,revisionNumber,fingerprint,source:SOURCE};
    const prior=latestByKey.get(key);
    if(!prior){
      if(row.recordType!=="candle"||revisionNumber!==0){
        invalidRecordCount++;
        continue;
      }
      latestByKey.set(key,candidate);
      continue;
    }
    if(fingerprint===prior.fingerprint){
      if(row.recordType==="candle"){
        continue;
      }
      invalidRecordCount++;
      continue;
    }
    if(row.recordType!=="candle_revision"||
       revisionNumber!==prior.revisionNumber+1||
       row.supersedesFingerprint!==prior.fingerprint||
       capturedAtMs<prior.captureTimeMs){
      invalidRecordCount++;
      continue;
    }
    revisionRecordCount++;
    latestByKey.set(key,candidate);
  }

  const rawGroups=new Map();
  for(const candle of latestByKey.values()){
    const key=[candle.quoteAsset,candle.resolution].join("|");
    if(!rawGroups.has(key))rawGroups.set(key,new Map());
    const bySymbol=rawGroups.get(key);
    if(!bySymbol.has(candle.symbol))bySymbol.set(candle.symbol,[]);
    bySymbol.get(candle.symbol).push(candle);
  }

  const groups=[];
  for(const [key,bySymbol] of rawGroups){
    const [quoteAsset,resolution]=key.split("|");
    const interval=INTERVALS[resolution];
    const symbolStats=[],eligible=new Map();
    for(const [symbol,records] of bySymbol){
      records.sort((a,b)=>a.openTimeMs-b.openTimeMs);
      const phases=new Set(records.map(row=>row.openTimeMs%interval.ms));
      const duplicateTimes=new Set();
      let previous=null,gapCount=0,phaseStable=phases.size===1;
      for(const row of records){
        if(previous!==null){
          const diff=row.openTimeMs-previous;
          if(diff===0)duplicateTimes.add(row.openTimeMs);
          else if(diff!==interval.ms)gapCount++;
        }
        previous=row.openTimeMs;
      }
      if(!phaseStable||duplicateTimes.size){
        symbolStats.push({symbol,status:"quarantined",reason:!phaseStable?"timestamp_phase_changed":"duplicate_timestamp",
          barCount:records.length,gapCount});
        continue;
      }
      eligible.set(symbol,new Map(records.map(row=>[row.openTimeMs,row])));
      symbolStats.push({symbol,status:"eligible",barCount:records.length,gapCount,
        alignmentOffsetMs:[...phases][0],latestOpenTimeMs:records.at(-1)?.openTimeMs??null});
    }

    const symbols=[...eligible.keys()].sort();
    if(symbols.length<MIN_SYMBOLS){
      groups.push({available:false,reason:"too_few_clean_symbols",quoteAsset,
        quoteUnit:quoteAsset==="IRT"?"TOMAN":"USDT",resolution,interval:interval.name,
        symbolCount:symbols.length,symbolStats,latestContiguousBars:0});
      continue;
    }
    const first=eligible.get(symbols[0]);
    const commonTimes=[...first.keys()].filter(time=>symbols.every(symbol=>eligible.get(symbol).has(time))).sort((a,b)=>a-b);
    const segments=[];let segment=[];
    for(const time of commonTimes){
      if(segment.length&&time-segment.at(-1)!==interval.ms){segments.push(segment);segment=[];}
      segment.push(time);
    }
    if(segment.length)segments.push(segment);
    const latest=segments.at(-1)||[];
    const phaseSet=new Set(symbols.flatMap(symbol=>symbolStats
      .filter(row=>row.symbol===symbol).map(row=>row.alignmentOffsetMs)));
    const samePhaseAcrossSymbols=phaseSet.size===1;
    const latestClosedAtMs=latest.length?latest.at(-1)+interval.ms:null;
    const latestAgeMs=latestClosedAtMs===null?null:nowMs-latestClosedAtMs;
    const warmupBars=Math.max(
      barsForHours(24*7,interval.ms)+barsForHours(24,interval.ms),
      barsForHours(72,interval.ms)+2
    );
    const minimumBars=Math.max(warmupBars+100,500);
    const available=samePhaseAcrossSymbols&&latest.length>=minimumBars&&
      latestAgeMs!==null&&latestAgeMs>=0&&latestAgeMs<=MAX_STALE_MS;
    const candlesBySymbol={};
    if(available){
      for(const symbol of symbols){
        const map=eligible.get(symbol);
        candlesBySymbol[symbol]=latest.map(time=>{
          const row=map.get(time);
          return {time,open:row.open,high:row.high,low:row.low,close:row.close};
        });
      }
    }
    groups.push({
      available,
      reason:available?null:!samePhaseAcrossSymbols?"symbol_timestamp_phases_not_aligned":
        latest.length<minimumBars?"insufficient_common_contiguous_history":
        latestAgeMs===null||latestAgeMs<0||latestAgeMs>MAX_STALE_MS?"latest_chart_history_stale":"history_unavailable",
      quoteAsset,quoteUnit:quoteAsset==="IRT"?"TOMAN":"USDT",
      resolution,interval:interval.name,intervalMs:interval.ms,
      symbols:available?symbols:[],candidateSymbols:symbols,
      symbolCount:symbols.length,symbolStats,
      alignedBars:commonTimes.length,latestContiguousBars:latest.length,
      firstOpenTimeMs:latest[0]??null,latestOpenTimeMs:latest.at(-1)??null,
      latestClosedAtMs,latestAgeMs,
      alignmentOffsetMs:samePhaseAcrossSymbols?[...phaseSet][0]:null,
      alignmentOffsetMinutes:samePhaseAcrossSymbols?[...phaseSet][0]/60_000:null,
      warmupBars,minimumBars,candlesBySymbol:available?candlesBySymbol:null,
      historicalBackfillOnly:true,volumeUnit:"UNVERIFIED",volumeUsedForSignals:false,
      prospectiveValidationEligible:false,executionEvidence:false
    });
  }
  groups.sort((a,b)=>a.quoteAsset.localeCompare(b.quoteAsset)||a.intervalMs-b.intervalMs);
  return {
    status:groups.some(group=>group.available)?"history_normalized":"history_not_ready",
    groups,groupCount:groups.length,
    validCandleCount:latestByKey.size,revisionRecordCount,
    ignoredRecordCount,invalidRecordCount,
    historicalBackfillOnly:true,volumeUsedForSignals:false,
    prospectiveValidationEligible:false,executionEvidence:false
  };
}

function buildFeatures(group){
  const symbols=group.symbols,series=group.candlesBySymbol;
  const count=group.latestContiguousBars,intervalMs=group.intervalMs;
  const fastBars=barsForHours(6,intervalMs);
  const slowBars=barsForHours(24,intervalMs);
  const trendBars=barsForHours(24*7,intervalMs);
  const slopeBars=barsForHours(24,intervalMs);
  const momentumBars=slowBars;
  const volatilityBars=slowBars;
  const breakoutBars=barsForHours(72,intervalMs);
  const exitBars=slowBars;
  const rsiExitBars=fastBars;
  const minHoldBars=barsForHours(6,intervalMs);
  const maxHoldBars=barsForHours(48,intervalMs);
  const closes=Object.fromEntries(symbols.map(symbol=>[symbol,series[symbol].map(row=>row.close)]));
  const highs=Object.fromEntries(symbols.map(symbol=>[symbol,series[symbol].map(row=>row.high)]));
  const lows=Object.fromEntries(symbols.map(symbol=>[symbol,series[symbol].map(row=>row.low)]));
  const ema=Object.fromEntries(symbols.map(symbol=>[symbol,{
    fast:emaSeries(closes[symbol],fastBars),slow:emaSeries(closes[symbol],slowBars)
  }]));
  const trendSma=Object.fromEntries(symbols.map(symbol=>[symbol,smaSeries(closes[symbol],trendBars)]));
  const exitSma=Object.fromEntries(symbols.map(symbol=>[symbol,smaSeries(closes[symbol],rsiExitBars)]));
  const features=Array(count).fill(null);
  const firstIndex=Math.max(trendBars+slopeBars,breakoutBars+volatilityBars,slowBars+2);
  for(let i=firstIndex;i<count;i++){
    const assets={},returns=[],trendSymbols=[];
    for(const symbol of symbols){
      const price=closes[symbol][i];
      const fast=ema[symbol].fast[i],slow=ema[symbol].slow[i];
      const trend=trendSma[symbol][i],priorTrend=trendSma[symbol][i-slopeBars];
      const return24=price/closes[symbol][i-momentumBars]-1;
      const logReturns=[];
      for(let j=i-volatilityBars+1;j<=i;j++){
        logReturns.push(Math.log(closes[symbol][j]/closes[symbol][j-1]));
      }
      const volatility=sampleStd(logReturns);
      const score=volatility>EPS?return24/Math.max(volatility*Math.sqrt(volatilityBars),0.0001):null;
      const priorHigh=Math.max(...highs[symbol].slice(i-breakoutBars,i));
      const priorLow=Math.min(...lows[symbol].slice(i-exitBars,i));
      const trueRanges=[];
      for(let j=i-volatilityBars+1;j<=i;j++){
        const previousClose=closes[symbol][j-1];
        trueRanges.push(Math.max(highs[symbol][j]-lows[symbol][j],
          Math.abs(highs[symbol][j]-previousClose),Math.abs(lows[symbol][j]-previousClose)));
      }
      const atr=mean(trueRanges);
      const breakoutStrength=atr>EPS?(price-priorHigh)/atr:null;
      const breakout=finite(breakoutStrength)&&breakoutStrength>0;
      const breakoutExit=price<priorLow;
      const rsi=rsi2(closes[symbol],i);
      const shortSma=exitSma[symbol][i];
      const trendConfirmed=positive(fast)&&positive(slow)&&price>slow&&fast>slow;
      const longTrendConfirmed=positive(trend)&&positive(priorTrend)&&price>trend&&trend>priorTrend;
      const meanReversionEntry=longTrendConfirmed&&finite(rsi)&&rsi<=5;
      const meanReversionExit=!longTrendConfirmed||rsi>=70||
        (positive(shortSma)&&price>=shortSma);
      assets[symbol]={close:price,return24,volatility,score,
        fastEma:fast,slowEma:slow,trendSma:trend,longTrendConfirmed,
        trendConfirmed,breakoutStrength,breakout,breakoutExit,
        rsi2:rsi,meanReversionEntry,meanReversionExit};
      returns.push(return24);
      if(trendConfirmed)trendSymbols.push(symbol);
    }
    const breadth=trendSymbols.length/symbols.length;
    const medianReturn24=median(returns);
    features[i]={assets,breadth,medianReturn24,
      riskOn:breadth>=0.60&&finite(medianReturn24)&&medianReturn24>0};
  }
  return {features,firstIndex,periods:{fastBars,slowBars,trendBars,slopeBars,momentumBars,
    volatilityBars,breakoutBars,exitBars,rsiExitBars,minHoldBars,maxHoldBars}};
}

export function chooseTabdealChartResearchTarget(strategyId,featureRow,heldSymbol,heldBars,periods){
  if(!featureRow)return {target:null,reason:"features_unavailable"};
  const assets=featureRow.assets,symbols=Object.keys(assets);
  if(strategyId==="ema_momentum_rotation"){
    if(!featureRow.riskOn)return {target:null,reason:"broad_trend_risk_off"};
    const candidates=symbols.filter(symbol=>assets[symbol].trendConfirmed&&
      assets[symbol].return24>0&&positive(assets[symbol].score))
      .sort((a,b)=>assets[b].score-assets[a].score||a.localeCompare(b));
    const candidate=candidates[0]||null;
    if(!heldSymbol)return {target:candidate,reason:candidate?"ema_trend_momentum_entry":"no_trend_candidate"};
    const held=assets[heldSymbol];
    if(!held||!held.trendConfirmed||held.return24<=0){
      return {target:candidate===heldSymbol?null:candidate,
        reason:candidate&&candidate!==heldSymbol?"trend_lost_rotate":"trend_lost_exit"};
    }
    if(candidate&&candidate!==heldSymbol&&heldBars>=periods.minHoldBars&&
       assets[candidate].score>held.score+0.20){
      return {target:candidate,reason:"stronger_risk_adjusted_momentum"};
    }
    return {target:heldSymbol,reason:"hold_trend_position"};
  }
  if(strategyId==="donchian_breakout"){
    const candidates=symbols.filter(symbol=>assets[symbol].breakout)
      .sort((a,b)=>assets[b].breakoutStrength-assets[a].breakoutStrength||a.localeCompare(b));
    const candidate=candidates[0]||null;
    if(!heldSymbol)return {target:candidate,reason:candidate?"72h_breakout_entry":"no_breakout"};
    const held=assets[heldSymbol];
    if(!held||held.breakoutExit){
      return {target:candidate===heldSymbol?null:candidate,
        reason:candidate&&candidate!==heldSymbol?"channel_breakdown_rotate":"channel_breakdown_exit"};
    }
    if(candidate&&candidate!==heldSymbol&&heldBars>=periods.minHoldBars&&
       assets[candidate].breakoutStrength>held.breakoutStrength+0.25){
      return {target:candidate,reason:"stronger_breakout_rotation"};
    }
    return {target:heldSymbol,reason:"hold_breakout_position"};
  }
  if(strategyId==="rsi2_trend_reversion"){
    const candidates=symbols.filter(symbol=>assets[symbol].meanReversionEntry)
      .sort((a,b)=>assets[a].rsi2-assets[b].rsi2||a.localeCompare(b));
    const candidate=candidates[0]||null;
    if(!heldSymbol)return {target:candidate,reason:candidate?"rsi2_bull_trend_entry":"no_rsi2_entry"};
    const held=assets[heldSymbol];
    if(!held||held.meanReversionExit||heldBars>=periods.maxHoldBars){
      return {target:candidate===heldSymbol?null:candidate,
        reason:candidate&&candidate!==heldSymbol?"rsi2_exit_rotate":"rsi2_exit"};
    }
    return {target:heldSymbol,reason:"hold_rsi2_position"};
  }
  throw new Error("tabdeal_ohlcv_research_strategy_not_allowlisted");
}

function executeOrder({cash,position,target,sellPrice,buyPrice,feeRate,slippageRate}){
  let nextCash=cash,nextPosition=position,orderCount=0;
  if(position&&position.symbol!==target){
    if(!positive(sellPrice))throw new Error("tabdeal_research_sell_price_invalid");
    nextCash=position.quantity*sellPrice*(1-slippageRate)*(1-feeRate);
    nextPosition=null;orderCount++;
  }
  if(target&&(!nextPosition||nextPosition.symbol!==target)){
    if(!positive(buyPrice))throw new Error("tabdeal_research_buy_price_invalid");
    const quantity=nextCash*(1-feeRate)/(buyPrice*(1+slippageRate));
    if(!positive(quantity))throw new Error("tabdeal_research_quantity_invalid");
    nextPosition={symbol:target,quantity};nextCash=0;orderCount++;
  }
  return {cash:nextCash,position:nextPosition,orderCount};
}
function equityAt(cash,position,series,index){
  return position?position.quantity*series[position.symbol][index].close:cash;
}
function maxDrawdown(curve){
  let peak=0,max=0;
  for(const value of curve){peak=Math.max(peak,value);if(peak>0)max=Math.max(max,(peak-value)/peak*100);}
  return max;
}
function equalWeightReturn(series,symbols,startIndex,endIndex,feeRate,slippageRate,initialCapital){
  const allocation=initialCapital/symbols.length;let final=0;
  for(const symbol of symbols){
    const entry=series[symbol][startIndex+1].open*(1+slippageRate);
    const quantity=allocation*(1-feeRate)/entry;
    final+=quantity*series[symbol][endIndex].close*(1-slippageRate)*(1-feeRate);
  }
  return (final/initialCapital-1)*100;
}
function windowStats(equityCurve,group,startIndex,endIndex,feeRate,slippageRate,initialCapital){
  const barsPer12h=barsForHours(12,group.intervalMs),output=[];
  for(let offset=0;offset+barsPer12h<equityCurve.length;offset+=barsPer12h){
    const first=offset,last=offset+barsPer12h;
    const startEquity=equityCurve[first],endEquity=equityCurve[last];
    const globalStart=startIndex+first,globalEnd=Math.min(endIndex,startIndex+last);
    if(!(startEquity>0&&endEquity>0)||globalEnd<=globalStart+1)continue;
    const benchmarkReturn=equalWeightReturn(group.candlesBySymbol,group.symbols,
      globalStart,globalEnd,feeRate,slippageRate,initialCapital);
    const strategyReturn=(endEquity/startEquity-1)*100;
    output.push({startOpenTimeMs:group.candlesBySymbol[group.symbols[0]][globalStart].time,
      endOpenTimeMs:group.candlesBySymbol[group.symbols[0]][globalEnd].time,
      strategyReturnPct:strategyReturn,benchmarkReturnPct:benchmarkReturn,
      excessReturnPct:strategyReturn-benchmarkReturn});
  }
  return output;
}
function simulate({strategyId,group,features,periods,splitIndex,cost}){
  const symbols=group.symbols,series=group.candlesBySymbol;
  const lastIndex=group.latestContiguousBars-1;
  const feeRate=cost.feeBpsPerOrder/10_000,slippageRate=cost.slippageBpsPerOrder/10_000;
  let cash=INITIAL_CAPITAL,position=null,heldBars=0;
  let orderCount=0,switchCount=0,entryCount=0,exitCount=0,exposedBars=0;
  const equityCurve=[INITIAL_CAPITAL],riskCurve=[INITIAL_CAPITAL],events=[];
  for(let i=splitIndex;i<lastIndex;i++){
    const decision=chooseTabdealChartResearchTarget(strategyId,features[i],position?.symbol||null,heldBars,periods);
    const target=decision.target,executionIndex=i+1,previous=position?.symbol||null;
    if(target!==previous){
      const fill=executeOrder({
        cash,position,target,
        sellPrice:position?series[previous][executionIndex].open:null,
        buyPrice:target?series[target][executionIndex].open:null,
        feeRate,slippageRate
      });
      cash=fill.cash;position=fill.position;orderCount+=fill.orderCount;
      if(previous&&target)switchCount++;
      else if(!previous&&target)entryCount++;
      else if(previous&&!target)exitCount++;
      events.push({signalCandleOpenTimeMs:series[symbols[0]][i].time,
        executionCandleOpenTimeMs:series[symbols[0]][executionIndex].time,
        from:previous,to:target,reason:decision.reason,orders:fill.orderCount});
      heldBars=0;
    }else if(position)heldBars++;
    if(position)exposedBars++;
    const closeEquity=equityAt(cash,position,series,executionIndex);
    equityCurve.push(closeEquity);
    const lowEquity=position?position.quantity*series[position.symbol][executionIndex].low:cash;
    riskCurve.push(Math.min(closeEquity,lowEquity));
  }
  let finalEquity=cash;
  if(position){
    finalEquity=position.quantity*series[position.symbol][lastIndex].close*
      (1-slippageRate)*(1-feeRate);
    orderCount++;exitCount++;
  }
  equityCurve[equityCurve.length-1]=finalEquity;
  riskCurve[riskCurve.length-1]=Math.min(riskCurve.at(-1),finalEquity);
  const totalReturnPct=(finalEquity/INITIAL_CAPITAL-1)*100;
  const maxDrawdownPct=maxDrawdown(riskCurve);
  const elapsedMs=series[symbols[0]][lastIndex].time-series[symbols[0]][splitIndex].time+group.intervalMs;
  const years=Math.max(elapsedMs/(365.25*24*60*60*1000),1/365.25);
  const cagrPct=(finalEquity>0?(finalEquity/INITIAL_CAPITAL)**(1/years)-1:-1)*100;
  const periodReturns=equityCurve.slice(1).map((value,index)=>equityCurve[index]>0?value/equityCurve[index]-1:0);
  const avg=mean(periodReturns)||0,std=sampleStd(periodReturns,avg)||0;
  const barsPerYear=365.25*24*60*60*1000/group.intervalMs;
  const sharpeRatio=std>EPS?avg/std*Math.sqrt(barsPerYear):null;
  const equalWeightReturnPct=equalWeightReturn(series,symbols,splitIndex,lastIndex,
    feeRate,slippageRate,INITIAL_CAPITAL);
  const windows=windowStats(equityCurve,group,splitIndex,lastIndex,feeRate,slippageRate,INITIAL_CAPITAL);
  const wins=windows.filter(row=>row.excessReturnPct>0).length;
  const nonTies=windows.filter(row=>row.excessReturnPct!==0).length;
  return {
    quoteAsset:group.quoteAsset,quoteUnit:group.quoteUnit,interval:group.interval,
    resolution:group.resolution,symbols,strategyId,costScenario:cost.id,
    feeBpsPerOrder:cost.feeBpsPerOrder,slippageBpsPerOrder:cost.slippageBpsPerOrder,
    initialCapitalQuote:INITIAL_CAPITAL,finalEquityQuote:finalEquity,
    totalReturnPct,cagrPct,maxDrawdownPct,equalWeightReturnPct,
    excessVsEqualWeightPct:totalReturnPct-equalWeightReturnPct,sharpeRatio,
    exposurePct:exposedBars/Math.max(1,lastIndex-splitIndex)*100,
    switchCount,entryCount,exitCount,orderCount,windowCount:windows.length,
    outperformanceWindows:wins,
    outperformanceWindowRatePct:nonTies?wins/nonTies*100:0,
    signTestPValue:exactBinomialUpperTail(wins,nonTies),
    windows,trades:events.slice(-100),
    dataSource:SOURCE,volumeUsedForSignals:false,
    historicalBackfillOnly:true,prospectiveValidationEligible:false,
    liveTradingEnabled:false,leverageUsed:false,shortSellingUsed:false
  };
}

export function runTabdealOfficialOhlcvStrategyResearch({rows,nowMs=Date.now()}={}){
  const normalized=normalizeTabdealOfficialOhlcvResearchHistory(rows,{nowMs});
  const groups=normalized.groups.filter(group=>group.available);
  const unavailableGroups=normalized.groups.filter(group=>!group.available).map(group=>({
    quoteAsset:group.quoteAsset,quoteUnit:group.quoteUnit,interval:group.interval,
    resolution:group.resolution,reason:group.reason,candidateSymbols:group.candidateSymbols,
    alignedBars:group.alignedBars??0,latestContiguousBars:group.latestContiguousBars??0
  }));
  const pending=[];
  const groupReports=[];
  for(const group of groups){
    const {features,firstIndex,periods}=buildFeatures(group);
    const splitIndex=Math.floor(group.latestContiguousBars*DISCOVERY_FRACTION);
    if(splitIndex<firstIndex+1||splitIndex>=group.latestContiguousBars-2){
      unavailableGroups.push({quoteAsset:group.quoteAsset,quoteUnit:group.quoteUnit,
        interval:group.interval,resolution:group.resolution,
        reason:"walk_forward_warmup_or_holdout_too_short",
        bars:group.latestContiguousBars,firstFeatureIndex:firstIndex,splitIndex});
      continue;
    }
    const groupResults=[];
    for(const strategy of STRATEGIES){
      for(const cost of COSTS){
        const result=simulate({strategyId:strategy.id,group,features,periods,splitIndex,cost});
        groupResults.push(result);
        pending.push(result);
      }
    }
    groupReports.push({
      quoteAsset:group.quoteAsset,quoteUnit:group.quoteUnit,interval:group.interval,
      resolution:group.resolution,symbols:group.symbols,
      alignedBars:group.alignedBars,latestContiguousBars:group.latestContiguousBars,
      firstOpenTimeMs:group.firstOpenTimeMs,latestOpenTimeMs:group.latestOpenTimeMs,
      latestClosedAtMs:group.latestClosedAtMs,latestAgeMs:group.latestAgeMs,
      alignmentOffsetMs:group.alignmentOffsetMs,
      alignmentOffsetMinutes:group.alignmentOffsetMinutes,
      discoveryBars:splitIndex,oosBars:group.latestContiguousBars-splitIndex-1,
      firstFeatureIndex:firstIndex,periods,
      results:groupResults
    });
  }
  const qValues=benjaminiHochberg(pending.map(row=>({pValue:row.signTestPValue})));
  pending.forEach((row,index)=>{row.fdrQValue=qValues[index];});
  const familyGates=[];
  for(const group of groupReports){
    const familyRows=[];
    for(const strategy of STRATEGIES){
      const cases=group.results.filter(row=>row.strategyId===strategy.id).map(row=>{
        const passed=row.totalReturnPct>0&&row.excessVsEqualWeightPct>0&&
          row.maxDrawdownPct<=MAX_DRAWDOWN_PCT&&row.switchCount>=MIN_SWITCHES&&
          row.windowCount>=MIN_WINDOWS&&
          row.outperformanceWindowRatePct>=MIN_OUTPERFORMANCE_RATE_PCT&&
          row.fdrQValue<=MAX_FDR_Q;
        return {costScenario:row.costScenario,passed,totalReturnPct:row.totalReturnPct,
          excessVsEqualWeightPct:row.excessVsEqualWeightPct,maxDrawdownPct:row.maxDrawdownPct,
          switchCount:row.switchCount,windowCount:row.windowCount,
          outperformanceWindowRatePct:row.outperformanceWindowRatePct,fdrQValue:row.fdrQValue};
      });
      const passAll=cases.length===COSTS.length&&cases.every(row=>row.passed);
      familyRows.push({quoteAsset:group.quoteAsset,interval:group.interval,
        strategyId:strategy.id,name:strategy.name,passedAllCostScenarios:passAll,
        status:passAll?"candidate_for_prospective_paper_review":"research_only_no_promotion",
        costCases:cases});
    }
    familyGates.push(...familyRows);
  }
  const qualified=familyGates.filter(row=>row.passedAllCostScenarios);
  return {
    reportType:"TABDEAL_OFFICIAL_OHLCV_STRATEGY_RESEARCH",
    status:!groupReports.length?"data_not_ready":qualified.length
      ?"candidate_for_prospective_paper_review":"completed_no_strategy_qualified",
    available:groupReports.length>0,
    capturedAt:new Date(nowMs).toISOString(),
    source:SOURCE,
    summary:{
      archivedCandleCount:normalized.validCandleCount,
      revisionRecordCount:normalized.revisionRecordCount,
      ignoredRecordCount:normalized.ignoredRecordCount,
      invalidRecordCount:normalized.invalidRecordCount,
      availableGroupCount:groupReports.length,
      unavailableGroupCount:unavailableGroups.length,
      testedStrategyCostCases:pending.length,
      qualifiedStrategyGroupCount:qualified.length
    },
    dataQuality:groupReports.map(group=>({
      quoteAsset:group.quoteAsset,interval:group.interval,symbols:group.symbols,
      alignedBars:group.alignedBars,latestContiguousBars:group.latestContiguousBars,
      alignmentOffsetMinutes:group.alignmentOffsetMinutes,latestAgeMs:group.latestAgeMs
    })),
    groups:groupReports,unavailableGroups,familyGates,
    qualifiedCandidates:qualified,
    assumptions:{
      fixedDiscoveryFraction:DISCOVERY_FRACTION,
      executionTiming:"signal is calculated after candle close; entry/exit occurs at next candle open",
      executionFriction:"both fee and slippage are charged on every buy and sell leg",
      feeScenarios:"40/50/75 bps per order; account-specific current fee schedule still needs verification",
      slippageScenarios:"10/25/50 bps per order; conservative research assumptions, not measured fills",
      equalWeightBenchmark:"same quote-asset group; buy-and-hold equally weighted over the OOS period",
      volume:"unverified source volume is not used in any signal or sizing calculation",
      candleExecution:"OHLCV is not an executable order book; queue position, spread and partial fills are not simulated",
      historical:"bulk backfill is in-sample/OOS historical research only, not prospective forward validation",
      universe:"fixed current Tabdeal liquid-market shortlist; historical listing/survivorship bias may remain",
      timeframe:"6h fast EMA, 24h slow EMA/momentum, 72h breakout, 7d long trend, 12h evaluation windows"
    },
    safety:{
      historicalResearchOnly:true,volumeUsedForSignals:false,
      paperTradingEnabled:false,liveTradingEnabled:false,
      exchangeOrdersPlaced:0,fundsMoved:false,
      leverageUsed:false,shortSellingUsed:false,borrowingUsed:false
    }
  };
}

export const TABDEAL_OFFICIAL_OHLCV_RESEARCH_POLICY=Object.freeze({
  source:SOURCE,minimumSymbols:MIN_SYMBOLS,discoveryFraction:DISCOVERY_FRACTION,
  costs:COSTS,strategies:STRATEGIES,volumeUsedForSignals:false,
  historicalBackfillOnly:true,prospectiveValidationEligible:false,
  paperTradingEnabled:false,liveTradingEnabled:false,
  leverageUsed:false,shortSellingUsed:false
});

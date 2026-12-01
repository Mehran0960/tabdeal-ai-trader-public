const QUOTE_UNITS = Object.freeze({USDT:"USDT",IRT:"TOMAN"});
const MINUTE_MS = 60_000;
const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

export const DUAL_MARKET_OPPORTUNITY_POLICY = Object.freeze({
  version: "dual-market-opportunity-v1",
  quoteAssets: Object.freeze(["USDT","IRT"]),
  timeframes: Object.freeze([
    Object.freeze({name:"1m",minutes:1}),
    Object.freeze({name:"5m",minutes:5}),
    Object.freeze({name:"15m",minutes:15}),
    Object.freeze({name:"1h",minutes:60}),
    Object.freeze({name:"4h",minutes:240}),
    Object.freeze({name:"1d",minutes:1440})
  ]),
  maxBookAgeMs: 8_000,
  maxSignalAgeMs: 120_000,
  maxEventLagMs: 10_000,
  maximumSpreadBps: 30,
  maximumBridgeSpreadBps: 100,
  maximumBridgeSourceSpreadBps: 75,
  maximumBridgeSourceDisagreementBps: 100,
  syntheticBridgeBaseAssets: Object.freeze(["BTC","ETH"]),
  minimumBridgeSources: 2,
  minimumBridgeDepthUsdt: 25,
  minimumSideDepthUsdt: Object.freeze({USDT:1_000,IRT:25}),
  referenceNotional: Object.freeze({USDT:1.5,IRT:75_000}),
  feeBpsPerSide: 40,
  slippageReserveBpsPerSide: 5,
  latencyReserveBps: 5,
  minimumRecentTrades15m: 3,
  maximumNoTradeRatio60m: 0.75,
  minimumContiguousMinuteBars: 30,
  maximumMinuteBars: 240,
  maxMarketEvaluations: 20,
  maxDiscoveryCandidates: 40,
  strategyResearchOnly: true,
  regimeClassification: Object.freeze({
    adxPeriod: 14,
    adxRangeMax: 18,
    adxTrendMin: 25,
    atrExpansionHigh: 1.5,
    atrCompressionLow: 0.75
  }),
  risk: Object.freeze({
    maxPlannedLossPerEntryPctEquity: 0.25,
    maxGrossExposurePctEquity: 20,
    dailyLossStopPctEquity: 2,
    portfolioDrawdownStopPct: 20,
    maxConcurrentPositions: 1,
    cashReservePct: 20,
    maxStopDistancePct: 2,
    minStopDistancePct: 0.5
  })
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => value!==null&&value!==undefined&&value!==""&&Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const clamp = (value,min,max) => Math.max(min,Math.min(max,Number(value)));
const round = value => Number(Number(value).toFixed(8));

function fail(code) { throw new Error(code); }

function quoteUnit(quoteAsset) {
  return QUOTE_UNITS[String(quoteAsset ?? "").trim().toUpperCase()] ?? "UNVERIFIED";
}

function findFilter(market,type) {
  return Array.isArray(market?.filters)
    ? market.filters.find(row=>isRecord(row)&&row.filterType===type) ?? null
    : null;
}

export function normalizeDualMarketSpotMarket(market) {
  if (!isRecord(market)) return {valid:false,reason:"market_metadata_invalid"};
  const symbol=String(market.symbol ?? "").trim().toUpperCase();
  const baseAsset=String(market.baseAsset ?? "").trim().toUpperCase();
  const quoteAsset=String(market.quoteAsset ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,30}$/.test(symbol) ||
      !/^[A-Z0-9]{1,20}$/.test(baseAsset) ||
      !["USDT","IRT"].includes(quoteAsset) ||
      symbol!==baseAsset+quoteAsset) {
    return {valid:false,reason:"market_identity_or_quote_unit_invalid",symbol:symbol||null};
  }
  const active=market.status==="TRADING";
  const spotAllowed=market.isSpotTradingAllowed===true &&
    Array.isArray(market.permissions) && market.permissions.includes("SPOT");
  const lot=findFilter(market,"LOT_SIZE");
  const marketLot=findFilter(market,"MARKET_LOT_SIZE");
  const notional=findFilter(market,"MIN_NOTIONAL") ?? findFilter(market,"NOTIONAL");
  const price=findFilter(market,"PRICE_FILTER");
  const rules={
    minQty:lot?.minQty ?? null,
    maxQty:lot?.maxQty ?? null,
    stepSize:lot?.stepSize ?? null,
    marketMinQty:marketLot?.minQty ?? null,
    marketStepSize:marketLot?.stepSize ?? null,
    minNotional:notional?.minNotional ?? null,
    tickSize:price?.tickSize ?? null
  };
  const marketRulesReady=positive(rules.minQty)&&positive(rules.stepSize)&&
    positive(rules.minNotional)&&positive(rules.tickSize);
  return {
    valid:true,symbol,baseAsset,quoteAsset,quoteUnit:quoteUnit(quoteAsset),
    active,spotAllowed,marketRulesReady,rules,
    marketOrderRulesReady:positive(rules.marketMinQty)&&positive(rules.marketStepSize),
    blockers:[
      ...(!active?["market_not_trading"]:[]),
      ...(!spotAllowed?["spot_trading_not_allowed"]:[]),
      ...(!marketRulesReady?["market_rules_incomplete"]:[])
    ]
  };
}

function normalizeMinuteBar(row) {
  const minuteOpenMs=Number(row?.minute_open_ms ?? row?.minuteOpenMs ?? row?.time);
  const open=Number(row?.open_price ?? row?.open);
  const high=Number(row?.high_price ?? row?.high);
  const low=Number(row?.low_price ?? row?.low);
  const close=Number(row?.close_price ?? row?.close);
  const quoteVolume=Number(row?.quote_volume ?? row?.quoteVolume ?? 0);
  const baseVolume=Number(row?.base_volume ?? row?.baseVolume ?? 0);
  const tradeCount=Number(row?.trade_count ?? row?.tradeCount ?? 0);
  const continuityEpoch=Number(row?.continuity_epoch ?? row?.continuityEpoch ?? 0);
  const coverageStatus=String(row?.coverage_status ?? row?.coverageStatus ?? "");
  const isClosed=row?.is_closed===undefined&&row?.isClosed===undefined
    ? true : Number(row?.is_closed ?? row?.isClosed)===1 || row?.isClosed===true;
  if (!Number.isSafeInteger(minuteOpenMs)||minuteOpenMs<=0||minuteOpenMs%MINUTE_MS!==0||
      ![open,high,low,close].every(positive)||
      high<Math.max(open,close,low)||low>Math.min(open,close,high)||
      !finite(quoteVolume)||quoteVolume<0||!finite(baseVolume)||baseVolume<0||
      !Number.isSafeInteger(tradeCount)||tradeCount<0||
      !Number.isSafeInteger(continuityEpoch)||continuityEpoch<0||
      !["complete","no_trade"].includes(coverageStatus)||!isClosed||
      (coverageStatus==="complete"&&(tradeCount<1||quoteVolume<=0))||
      (coverageStatus==="no_trade"&&(tradeCount!==0||quoteVolume!==0||
        open!==high||open!==low||open!==close))) {
    return null;
  }
  return {minuteOpenMs,open,high,low,close,quoteVolume,baseVolume,tradeCount,
    continuityEpoch,coverageStatus};
}

export function normalizeDualMarketMinuteHistory(rows,{nowMs=Date.now(),limit=240}={}) {
  if (!Array.isArray(rows)||!Number.isSafeInteger(nowMs)||nowMs<=0||
      !Number.isSafeInteger(limit)||limit<1||limit>DUAL_MARKET_OPPORTUNITY_POLICY.maximumMinuteBars) {
    return {status:"blocked",reason:"minute_history_input_invalid",bars:[],consecutiveBars:0};
  }
  const clean=[];
  let invalidCount=0;
  for (const row of rows) {
    const normalized=normalizeMinuteBar(row);
    if (!normalized) { invalidCount++; continue; }
    if (normalized.minuteOpenMs+MINUTE_MS>nowMs) continue;
    clean.push(normalized);
  }
  clean.sort((a,b)=>a.minuteOpenMs-b.minuteOpenMs);
  for (let i=1;i<clean.length;i++) {
    if (clean[i].minuteOpenMs===clean[i-1].minuteOpenMs) {
      return {status:"blocked",reason:"duplicate_minute_bar",bars:[],consecutiveBars:0,
        invalidCount};
    }
  }
  const trailing=[];
  for (let i=clean.length-1;i>=0&&trailing.length<limit;i--) {
    const row=clean[i];
    if (trailing.length) {
      const newer=trailing[0];
      if (newer.minuteOpenMs-row.minuteOpenMs!==MINUTE_MS ||
          newer.continuityEpoch!==row.continuityEpoch) break;
    }
    trailing.unshift(row);
  }
  const latest=trailing.at(-1) ?? null;
  const latestAgeMs=latest?nowMs-(latest.minuteOpenMs+MINUTE_MS):null;
  const fresh=latestAgeMs!==null&&latestAgeMs>=0&&latestAgeMs<=DUAL_MARKET_OPPORTUNITY_POLICY.maxSignalAgeMs;
  const noTradeCount=trailing.filter(row=>row.coverageStatus==="no_trade").length;
  const recent60=trailing.slice(-60);
  const noTradeRatio=recent60.length?recent60.filter(row=>row.coverageStatus==="no_trade").length/recent60.length:1;
  return {
    status:trailing.length>=DUAL_MARKET_OPPORTUNITY_POLICY.minimumContiguousMinuteBars&&fresh
      ?"ready":"warming_up",
    reason:trailing.length<DUAL_MARKET_OPPORTUNITY_POLICY.minimumContiguousMinuteBars
      ?"minute_history_insufficient":!fresh?"latest_minute_history_stale":"contiguous_history_ready",
    bars:trailing,
    consecutiveBars:trailing.length,
    invalidCount,
    latestMinuteCloseAtMs:latest?latest.minuteOpenMs+MINUTE_MS:null,
    latestAgeMs,
    fresh,
    tradeCount:trailing.reduce((sum,row)=>sum+row.tradeCount,0),
    noTradeRatio
  };
}

function aggregateTimeframeBars(minuteBars,minutes) {
  if (!Array.isArray(minuteBars)||!Number.isSafeInteger(minutes)||minutes<1) return [];
  if (minutes===1) return minuteBars;
  const intervalMs=minutes*MINUTE_MS;
  const groups=new Map();
  for (const bar of minuteBars) {
    const bucket=Math.floor(bar.minuteOpenMs/intervalMs)*intervalMs;
    if (!groups.has(bucket)) groups.set(bucket,[]);
    groups.get(bucket).push(bar);
  }
  const result=[];
  for (const [bucket,rows] of groups) {
    if (rows.length!==minutes) continue;
    let valid=true;
    for (let i=0;i<rows.length;i++) {
      if (rows[i].minuteOpenMs!==bucket+i*MINUTE_MS ||
          rows[i].continuityEpoch!==rows[0].continuityEpoch) { valid=false; break; }
    }
    if (!valid) continue;
    const first=rows[0],last=rows.at(-1);
    result.push({
      openTimeMs:bucket,closeTimeMs:bucket+intervalMs,
      open:first.open,high:Math.max(...rows.map(row=>row.high)),
      low:Math.min(...rows.map(row=>row.low)),close:last.close,
      quoteVolume:rows.reduce((sum,row)=>sum+row.quoteVolume,0),
      baseVolume:rows.reduce((sum,row)=>sum+row.baseVolume,0),
      tradeCount:rows.reduce((sum,row)=>sum+row.tradeCount,0),
      tradeMinuteCount:rows.filter(row=>row.coverageStatus==="complete").length,
      noTradeMinuteCount:rows.filter(row=>row.coverageStatus==="no_trade").length,
      continuityEpoch:first.continuityEpoch
    });
  }
  return result.sort((a,b)=>a.openTimeMs-b.openTimeMs);
}

export function normalizeDualMarketHigherTimeframeBars(rows,{
  intervalMinutes,nowMs=Date.now(),limit=120
}={}) {
  if(!Array.isArray(rows)||!Number.isSafeInteger(intervalMinutes)||
     ![60,240,1440].includes(intervalMinutes)||!Number.isSafeInteger(nowMs)||nowMs<=0||
     !Number.isSafeInteger(limit)||limit<1||limit>120){
    return {status:"blocked",reason:"higher_timeframe_history_input_invalid",bars:[],consecutiveBars:0};
  }
  const intervalMs=intervalMinutes*MINUTE_MS;
  const clean=[];
  let invalidCount=0;
  for(const row of rows){
    const openTimeMs=Number(row?.candle_open_ms??row?.openTimeMs);
    const closeTimeMs=Number(row?.candle_close_ms??row?.closeTimeMs);
    const open=Number(row?.open_price??row?.open);
    const high=Number(row?.high_price??row?.high);
    const low=Number(row?.low_price??row?.low);
    const close=Number(row?.close_price??row?.close);
    const quoteVolume=Number(row?.quote_volume??row?.quoteVolume);
    const baseVolume=Number(row?.base_volume??row?.baseVolume);
    const tradeCount=Number(row?.trade_count??row?.tradeCount);
    const minuteCount=Number(row?.minute_count??row?.minuteCount);
    const tradingMinuteCount=Number(row?.trading_minute_count??row?.tradingMinuteCount);
    const continuityEpoch=Number(row?.continuity_epoch??row?.continuityEpoch);
    const coverageStatus=String(row?.coverage_status??row?.coverageStatus??"");
    const isClosed= row?.is_closed===undefined&&row?.isClosed===undefined
      ? closeTimeMs<=nowMs
      : Number(row?.is_closed??row?.isClosed)===1||row?.isClosed===true;
    if(!Number.isSafeInteger(openTimeMs)||openTimeMs<=0||openTimeMs%intervalMs!==0||
       closeTimeMs!==openTimeMs+intervalMs||closeTimeMs>nowMs||!isClosed||
       ![open,high,low,close].every(positive)||
       high<Math.max(open,close,low)||low>Math.min(open,close,high)||
       !finite(quoteVolume)||quoteVolume<=0||!finite(baseVolume)||baseVolume<=0||
       !Number.isSafeInteger(tradeCount)||tradeCount<1||
       minuteCount!==intervalMinutes||!Number.isSafeInteger(tradingMinuteCount)||
       tradingMinuteCount<1||tradingMinuteCount>intervalMinutes||
       !Number.isSafeInteger(continuityEpoch)||continuityEpoch<0||
       coverageStatus!=="complete"){
      invalidCount++;
      continue;
    }
    clean.push({openTimeMs,closeTimeMs,open,high,low,close,quoteVolume,baseVolume,
      tradeCount,tradingMinuteCount,noTradeMinuteCount:intervalMinutes-tradingMinuteCount,
      continuityEpoch});
  }
  clean.sort((a,b)=>a.openTimeMs-b.openTimeMs);
  for(let i=1;i<clean.length;i++){
    if(clean[i].openTimeMs===clean[i-1].openTimeMs){
      return {status:"blocked",reason:"higher_timeframe_duplicate_candle",bars:[],
        consecutiveBars:0,invalidCount};
    }
  }
  const trailing=[];
  for(let i=clean.length-1;i>=0&&trailing.length<limit;i--){
    const row=clean[i];
    if(trailing.length){
      const newer=trailing[0];
      if(newer.openTimeMs-row.openTimeMs!==intervalMs||
         newer.continuityEpoch!==row.continuityEpoch)break;
    }
    trailing.unshift(row);
  }
  const latest=trailing.at(-1)??null;
  const latestAgeMs=latest?nowMs-latest.closeTimeMs:null;
  const fresh=latestAgeMs!==null&&latestAgeMs>=0&&latestAgeMs<=intervalMs+15*60_000;
  const requiredBars=intervalMinutes===1440?20:50;
  return {
    status:trailing.length>=requiredBars&&fresh?"ready":"history_insufficient",
    reason:trailing.length<requiredBars?"higher_timeframe_history_insufficient":
      !fresh?"higher_timeframe_latest_candle_stale":"higher_timeframe_history_ready",
    bars:trailing,consecutiveBars:trailing.length,invalidCount,latestAgeMs,fresh
  };
}

function ema(values,period) {
  if (!Array.isArray(values)||values.length<period) return null;
  const alpha=2/(period+1);
  let current=values.slice(0,period).reduce((sum,value)=>sum+value,0)/period;
  for (let i=period;i<values.length;i++) current=alpha*values[i]+(1-alpha)*current;
  return current;
}

function median(values) {
  const clean=values.filter(Number.isFinite).sort((a,b)=>a-b);
  if (!clean.length) return null;
  const mid=Math.floor(clean.length/2);
  return clean.length%2?clean[mid]:(clean[mid-1]+clean[mid])/2;
}

function calculateRsi(values,period=14) {
  if (!Array.isArray(values)||values.length<=period) return null;
  let gains=0,losses=0;
  for(let i=values.length-period;i<values.length;i++) {
    const change=values[i]-values[i-1];
    if(change>0) gains+=change; else losses-=change;
  }
  const averageGain=gains/period,averageLoss=losses/period;
  if(averageLoss===0) return averageGain===0?50:100;
  const rs=averageGain/averageLoss;
  return 100-(100/(1+rs));
}

function calculateAtrBps(bars,period=14) {
  if (!Array.isArray(bars)||bars.length<=period) return null;
  const ranges=[];
  for(let i=bars.length-period;i<bars.length;i++) {
    const current=bars[i],previous=bars[i-1];
    const tr=Math.max(current.high-current.low,Math.abs(current.high-previous.close),
      Math.abs(current.low-previous.close));
    ranges.push(tr);
  }
  const mean=ranges.reduce((sum,value)=>sum+value,0)/ranges.length;
  const last=bars.at(-1)?.close;
  return positive(last)?mean/last*10_000:null;
}

export function calculateAdx14(bars,period=14) {
  if(!Array.isArray(bars)||!Number.isSafeInteger(period)||period<2||bars.length<period*2)
    return null;
  const trueRanges=[],positiveMoves=[],negativeMoves=[];
  for(let i=1;i<bars.length;i++){
    const current=bars[i],previous=bars[i-1];
    const currentHigh=Number(current?.high),currentLow=Number(current?.low);
    const previousHigh=Number(previous?.high),previousLow=Number(previous?.low);
    const previousClose=Number(previous?.close);
    if(![currentHigh,currentLow,previousHigh,previousLow,previousClose].every(Number.isFinite))
      return null;
    const upMove=currentHigh-previousHigh;
    const downMove=previousLow-currentLow;
    trueRanges.push(Math.max(currentHigh-currentLow,
      Math.abs(currentHigh-previousClose),Math.abs(currentLow-previousClose)));
    positiveMoves.push(upMove>downMove&&upMove>0?upMove:0);
    negativeMoves.push(downMove>upMove&&downMove>0?downMove:0);
  }
  if(trueRanges.length<period*2-1)return null;
  let smoothedTr=trueRanges.slice(0,period).reduce((sum,value)=>sum+value,0);
  let smoothedPositive=positiveMoves.slice(0,period).reduce((sum,value)=>sum+value,0);
  let smoothedNegative=negativeMoves.slice(0,period).reduce((sum,value)=>sum+value,0);
  const dxValues=[];
  for(let i=period-1;i<trueRanges.length;i++){
    if(i>=period){
      smoothedTr=smoothedTr-smoothedTr/period+trueRanges[i];
      smoothedPositive=smoothedPositive-smoothedPositive/period+positiveMoves[i];
      smoothedNegative=smoothedNegative-smoothedNegative/period+negativeMoves[i];
    }
    const plusDi=smoothedTr>0?100*smoothedPositive/smoothedTr:0;
    const minusDi=smoothedTr>0?100*smoothedNegative/smoothedTr:0;
    const denominator=plusDi+minusDi;
    dxValues.push(denominator>0?Math.abs(plusDi-minusDi)/denominator*100:0);
  }
  if(dxValues.length<period)return null;
  let adx=dxValues.slice(0,period).reduce((sum,value)=>sum+value,0)/period;
  for(let i=period;i<dxValues.length;i++)
    adx=((adx*(period-1))+dxValues[i])/period;
  return round(adx);
}

export function calculateBollinger20(values,period=20){
  if(!Array.isArray(values)||!Number.isSafeInteger(period)||period<2||values.length<period)
    return null;
  const sample=values.slice(-period);
  if(!sample.every(Number.isFinite))return null;
  const mean=sample.reduce((sum,value)=>sum+value,0)/period;
  if(!positive(mean))return null;
  const variance=sample.reduce((sum,value)=>sum+(value-mean)**2,0)/period;
  const deviation=Math.sqrt(variance);
  const lower=mean-2*deviation;
  const upper=mean+2*deviation;
  const last=sample.at(-1);
  return {
    widthBps:round((upper-lower)/mean*10_000),
    position:deviation>0?round((last-lower)/(upper-lower)):0.5
  };
}

function calculateZScore(values,lookback=20) {
  if(!Array.isArray(values)||values.length<lookback) return null;
  const sample=values.slice(-lookback);
  const mean=sample.reduce((sum,value)=>sum+value,0)/sample.length;
  const variance=sample.reduce((sum,value)=>sum+(value-mean)**2,0)/sample.length;
  const sd=Math.sqrt(variance);
  return sd>0?(sample.at(-1)-mean)/sd:0;
}

function calculateStats(bars) {
  const count=bars.length;
  const closes=bars.map(row=>row.close);
  const last=bars.at(-1) ?? null;
  const ret=(period)=>count>period&&positive(closes[count-1-period])
    ?(closes[count-1]/closes[count-1-period]-1)*10_000:null;
  const atr14Bps=calculateAtrBps(bars,14);
  const adx14=calculateAdx14(bars,DUAL_MARKET_OPPORTUNITY_POLICY.regimeClassification.adxPeriod);
  const bollinger=calculateBollinger20(closes,20);
  const priorAtr=[];
  if(count>=35) {
    for(let end=count-1;end>=count-20;end--) {
      const sample=bars.slice(0,end+1);
      const value=calculateAtrBps(sample,14);
      if(Number.isFinite(value)) priorAtr.push(value);
    }
  }
  const baselineAtr=median(priorAtr);
  const previousHigh=count>=21
    ?Math.max(...bars.slice(-21,-1).map(row=>row.high)):null;
  const previousLow=count>=21
    ?Math.min(...bars.slice(-21,-1).map(row=>row.low)):null;
  const positiveVolumes=bars.slice(-21,-1).map(row=>row.quoteVolume).filter(value=>value>0);
  const medianVolume=median(positiveVolumes);
  return {
    barCount:count,
    latestCloseAtMs:last?.closeTimeMs ?? null,
    close:last?.close ?? null,
    return1Bps:ret(1),
    return3Bps:ret(3),
    return6Bps:ret(6),
    return12Bps:ret(12),
    return24Bps:ret(24),
    ema20:ema(closes,20),
    ema50:ema(closes,50),
    rsi14:calculateRsi(closes,14),
    atr14Bps,
    atrExpansionRatio:positive(baselineAtr)&&positive(atr14Bps)?atr14Bps/baselineAtr:null,
    adx14,
    bollingerWidth20Bps:bollinger?.widthBps??null,
    bollingerPosition20:bollinger?.position??null,
    zScore20:calculateZScore(closes,20),
    volumeRatio:positive(medianVolume)&&last?last.quoteVolume/medianVolume:null,
    breakout20:previousHigh!==null&&last?last.close>previousHigh:false,
    breakdown20:previousLow!==null&&last?last.close<previousLow:false,
    priorHigh20:previousHigh,
    priorLow20:previousLow
  };
}

function timeframeReport(minuteBars,higherTimeframeBarsByName={},nowMs=Date.now()) {
  const output={};
  for(const item of DUAL_MARKET_OPPORTUNITY_POLICY.timeframes) {
    const highTimeframe=item.minutes>=60;
    const higher=highTimeframe
      ?normalizeDualMarketHigherTimeframeBars(higherTimeframeBarsByName[item.name]||[],{
        intervalMinutes:item.minutes,nowMs,limit:120
      })
      :null;
    const bars=highTimeframe
      ?(higher?.bars||[])
      :aggregateTimeframeBars(minuteBars,item.minutes);
    const needed=item.minutes===1?10:item.minutes===5?4:item.minutes===15?3:
      item.minutes===1440?20:50;
    const ready=highTimeframe
      ?higher.status==="ready"
      :bars.length>=needed;
    output[item.name]={
      intervalMinutes:item.minutes,
      status:ready?"ready":"history_insufficient",
      barsAvailable:bars.length,
      barsRequired:needed,
      latestAgeMs:highTimeframe?higher.latestAgeMs:null,
      historyReason:highTimeframe?higher.reason:null,
      stats:calculateStats(bars)
    };
  }
  return output;
}

function classifyTimeframeRegime(timeframe){
  const stats=isRecord(timeframe?.stats)?timeframe.stats:{};
  const adx=finite(stats.adx14)?Number(stats.adx14):null;
  if(timeframe?.status!=="ready"||adx===null){
    return {
      status:"insufficient_history",
      trendState:"insufficient_history",
      direction:"unknown",
      volatilityState:"unknown",
      adx14:adx,
      barsAvailable:Number(timeframe?.barsAvailable)||0
    };
  }
  const hasClose=finite(stats.close),hasEma20=finite(stats.ema20),hasEma50=finite(stats.ema50);
  const close=hasClose?Number(stats.close):null;
  const ema20=hasEma20?Number(stats.ema20):null;
  const ema50=hasEma50?Number(stats.ema50):null;
  let direction="neutral";
  if(hasClose&&hasEma20&&hasEma50){
    if(close>ema20&&ema20>ema50)direction="up";
    else if(close<ema20&&ema20<ema50)direction="down";
  }else if(hasClose&&hasEma20&&finite(stats.return6Bps)){
    if(close>ema20&&Number(stats.return6Bps)>0)direction="up";
    else if(close<ema20&&Number(stats.return6Bps)<0)direction="down";
  }
  const policy=DUAL_MARKET_OPPORTUNITY_POLICY.regimeClassification;
  const trendState=adx<policy.adxRangeMax?"range":
    adx>=policy.adxTrendMin&&direction==="up"?"trending_up":
    adx>=policy.adxTrendMin&&direction==="down"?"trending_down":"transition";
  const expansion=finite(stats.atrExpansionRatio)?Number(stats.atrExpansionRatio):null;
  const volatilityState=expansion===null?"unknown":
    expansion>=policy.atrExpansionHigh?"high":
    expansion<=policy.atrCompressionLow?"low":"normal";
  return {
    status:"ready",
    trendState,
    direction,
    trendStrength:adx>=policy.adxTrendMin?"strong":adx<policy.adxRangeMax?"weak":"moderate",
    volatilityState,
    adx14:round(adx),
    atr14Bps:finite(stats.atr14Bps)?Number(stats.atr14Bps):null,
    atrExpansionRatio:expansion,
    bollingerWidth20Bps:finite(stats.bollingerWidth20Bps)?Number(stats.bollingerWidth20Bps):null,
    bollingerPosition20:finite(stats.bollingerPosition20)?Number(stats.bollingerPosition20):null,
    barsAvailable:Number(timeframe?.barsAvailable)||Number(stats.barCount)||0
  };
}

export function classifyDualMarketRegime(timeframes={}){
  const names=DUAL_MARKET_OPPORTUNITY_POLICY.timeframes.map(row=>row.name);
  const regimesByTimeframe={};
  for(const name of names)regimesByTimeframe[name]=classifyTimeframeRegime(timeframes[name]);
  const priority=["15m","5m","1m","1h","4h","1d"];
  const primaryTimeframe=priority.find(name=>regimesByTimeframe[name]?.status==="ready")??null;
  if(!primaryTimeframe){
    return {
      status:"insufficient_history",
      primaryTimeframe:null,
      trendState:"insufficient_history",
      direction:"unknown",
      volatilityState:"unknown",
      adx14:null,
      higherTimeframeAlignment:"unavailable",
      regimesByTimeframe
    };
  }
  const primary=regimesByTimeframe[primaryTimeframe];
  const higherTimeframeAlignment=classifyHigherTimeframeAlignment(
    regimesByTimeframe,primaryTimeframe
  );
  return {
    status:"ready",
    primaryTimeframe,
    trendState:primary.trendState,
    direction:primary.direction,
    trendStrength:primary.trendStrength,
    volatilityState:primary.volatilityState,
    adx14:primary.adx14,
    atr14Bps:primary.atr14Bps,
    atrExpansionRatio:primary.atrExpansionRatio,
    bollingerWidth20Bps:primary.bollingerWidth20Bps,
    bollingerPosition20:primary.bollingerPosition20,
    higherTimeframeAlignment,
    regimesByTimeframe
  };
}

function classifyHigherTimeframeAlignment(regimesByTimeframe,referenceTimeframe){
  const reference=regimesByTimeframe?.[referenceTimeframe];
  if(reference?.status!=="ready")return "unavailable";
  if(reference.trendState!=="trending_up"&&reference.trendState!=="trending_down")
    return "not_applicable";
  const referenceMinutes=DUAL_MARKET_OPPORTUNITY_POLICY.timeframes
    .find(row=>row.name===referenceTimeframe)?.minutes??Infinity;
  const higher=DUAL_MARKET_OPPORTUNITY_POLICY.timeframes
    .filter(row=>row.minutes>referenceMinutes)
    .map(row=>regimesByTimeframe[row.name])
    .filter(row=>row?.status==="ready");
  const directional=higher.filter(row=>
    row.trendState==="trending_up"||row.trendState==="trending_down");
  const opposite=reference.trendState==="trending_up"?"trending_down":"trending_up";
  if(directional.some(row=>row.trendState===opposite))return "conflicting";
  if(directional.length>0)return "aligned";
  return higher.length>0?"no_directional_confirmation":"unavailable";
}

function assessStrategyRegimeFit(family,marketRegime,signalTimeframe){
  const timeframeRegime=marketRegime?.regimesByTimeframe?.[signalTimeframe];
  if(marketRegime?.status!=="ready"||timeframeRegime?.status!=="ready")
    return "unavailable";
  const trend=timeframeRegime.trendState;
  const volatility=timeframeRegime.volatilityState;
  const alignment=classifyHigherTimeframeAlignment(
    marketRegime.regimesByTimeframe,signalTimeframe
  );
  if(family==="controlled_mean_reversion"){
    if(trend==="range")return "compatible";
    if(trend==="trending_down")return "conflict";
    return trend==="transition"?"conditional":"neutral";
  }
  if(family==="volume_confirmed_breakout"){
    if(trend==="trending_up"&&alignment!=="conflicting")return "compatible";
    if(trend==="trending_down")return "conflict";
    return "conditional";
  }
  if(family==="volatility_expansion"){
    if(trend==="trending_up"&&volatility==="high"&&alignment!=="conflicting")
      return "compatible";
    if(trend==="trending_down")return "conflict";
    return "conditional";
  }
  if(["scalp_momentum","short_term_momentum","multi_hour_trend","daily_trend"].includes(family)){
    if(trend==="trending_up"&&alignment!=="conflicting")return "compatible";
    if(trend==="trending_down"||trend==="range")return "conflict";
    return "conditional";
  }
  return "unclassified";
}

function summarizeMarketRegimes(evaluations){
  const summary={
    evaluatedMarkets:evaluations.length,
    classifiedMarkets:0,
    byTrendState:{trending_up:0,trending_down:0,range:0,transition:0,insufficient_history:0},
    byVolatilityState:{high:0,normal:0,low:0,unknown:0},
    byHigherTimeframeAlignment:{aligned:0,conflicting:0,no_directional_confirmation:0,
      not_applicable:0,unavailable:0}
  };
  for(const row of evaluations){
    const regime=row.marketRegime||{};
    if(regime.status==="ready")summary.classifiedMarkets++;
    const trend=summary.byTrendState[regime.trendState]!==undefined
      ?regime.trendState:"insufficient_history";
    summary.byTrendState[trend]++;
    const volatility=summary.byVolatilityState[regime.volatilityState]!==undefined
      ?regime.volatilityState:"unknown";
    summary.byVolatilityState[volatility]++;
    const alignment=summary.byHigherTimeframeAlignment[regime.higherTimeframeAlignment]!==undefined
      ?regime.higherTimeframeAlignment:"unavailable";
    summary.byHigherTimeframeAlignment[alignment]++;
  }
  return summary;
}

function normalizeBook(payload,{receivedAtMs,quoteAsset}) {
  if (!isRecord(payload)||!Array.isArray(payload.bids)||!Array.isArray(payload.asks)||
      !Number.isSafeInteger(receivedAtMs)) return null;
  const parse=(rows,descending)=>{
    const levels=[];
    for(const row of rows.slice(0,100)) {
      if(!Array.isArray(row)||!positive(row[0])||!positive(row[1])) continue;
      levels.push({price:Number(row[0]),quantity:Number(row[1])});
    }
    levels.sort((a,b)=>descending?b.price-a.price:a.price-b.price);
    return levels;
  };
  const bids=parse(payload.bids,true),asks=parse(payload.asks,false);
  if(!bids.length||!asks.length||asks[0].price<=bids[0].price) return null;
  const bestBid=bids[0].price,bestAsk=asks[0].price;
  const mid=(bestBid+bestAsk)/2;
  const spreadBps=(bestAsk-bestBid)/mid*10_000;
  const bidDepthTop5=bids.slice(0,5).reduce((sum,row)=>sum+row.price*row.quantity,0);
  const askDepthTop5=asks.slice(0,5).reduce((sum,row)=>sum+row.price*row.quantity,0);
  return {quoteAsset,receivedAtMs,bids,asks,bestBid,bestAsk,mid,spreadBps,
    bidDepthTop5,askDepthTop5};
}

function walkBuyQuote(asks,quoteNotional) {
  if(!Array.isArray(asks)||!positive(quoteNotional)) return null;
  let remaining=quoteNotional,base=0,cost=0;
  for(const level of asks) {
    const available=level.price*level.quantity;
    const used=Math.min(remaining,available);
    if(used<=0) continue;
    const qty=used/level.price;
    base+=qty;cost+=used;remaining-=used;
    if(remaining<=1e-8) break;
  }
  if(remaining>Math.max(1e-8,quoteNotional*1e-8)||base<=0) return null;
  return {baseQuantity:base,quoteSpent:cost,vwap:cost/base,
    slippageBps:(cost/base/asks[0].price-1)*10_000};
}

function walkSellBase(bids,baseQuantity) {
  if(!Array.isArray(bids)||!positive(baseQuantity)) return null;
  let remaining=baseQuantity,proceeds=0,filled=0;
  for(const level of bids) {
    const qty=Math.min(remaining,level.quantity);
    if(qty<=0) continue;
    proceeds+=qty*level.price;filled+=qty;remaining-=qty;
    if(remaining<=1e-12) break;
  }
  if(remaining>Math.max(1e-12,baseQuantity*1e-8)||filled<=0) return null;
  return {baseQuantity:filled,quoteReceived:proceeds,vwap:proceeds/filled,
    slippageBps:(bids[0].price-proceeds/filled)/bids[0].price*10_000};
}

function normalizeFxBridge(book,receivedAtMs,nowMs=Date.now(),markets=[],marketDataBySymbol={}) {
  if(book){
    const ageMs=nowMs-Number(receivedAtMs);
    if(!Number.isFinite(ageMs)||ageMs<0||ageMs>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs)
      return {usable:false,reason:"usdt_irt_bridge_stale",receivedAtMs,ageMs};
    const normalized=normalizeBook(book,{receivedAtMs,quoteAsset:"IRT"});
    if(!normalized)return {usable:false,reason:"usdt_irt_bridge_book_invalid"};
    const mid=(normalized.bestBid+normalized.bestAsk)/2;
    if(normalized.spreadBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumBridgeSpreadBps)
      return {usable:false,reason:"usdt_irt_bridge_spread_too_wide",bestBid:normalized.bestBid,
        bestAsk:normalized.bestAsk,midIrtPerUsdt:mid,spreadBps:normalized.spreadBps,receivedAtMs};
    return {usable:true,bestBid:normalized.bestBid,bestAsk:normalized.bestAsk,
      midIrtPerUsdt:mid,spreadBps:normalized.spreadBps,receivedAtMs,
      bidDepthTop5Irt:normalized.bidDepthTop5,askDepthTop5Irt:normalized.askDepthTop5,
      source:"direct_usdt_irt_book",sourceBase:null,sourceSymbols:["USDTIRT"]};
  }
  const bases=DUAL_MARKET_OPPORTUNITY_POLICY.syntheticBridgeBaseAssets;
  const bySymbol=new Map(markets.map(row=>[row.symbol,row]));
  const sources=[],sourceErrors=[];
  for(const base of bases){
    const usdtMarket=bySymbol.get(base+"USDT"),irtMarket=bySymbol.get(base+"IRT");
    if(!usdtMarket||!irtMarket||!usdtMarket.active||!irtMarket.active||
       !usdtMarket.spotAllowed||!irtMarket.spotAllowed){
      sourceErrors.push({base,reason:"matched_spot_pairs_missing"});continue;
    }
    const usdtData=marketDataBySymbol[usdtMarket.symbol]||{};
    const irtData=marketDataBySymbol[irtMarket.symbol]||{};
    const usdtReceivedAtMs=Number(usdtData.bookReceivedAtMs);
    const irtReceivedAtMs=Number(irtData.bookReceivedAtMs);
    const usdtBook=normalizeBook(usdtData.orderBook,{receivedAtMs:usdtReceivedAtMs,quoteAsset:"USDT"});
    const irtBook=normalizeBook(irtData.orderBook,{receivedAtMs:irtReceivedAtMs,quoteAsset:"IRT"});
    if(!usdtBook||!irtBook){sourceErrors.push({base,reason:"source_book_invalid"});continue;}
    const observedAtMs=Math.min(usdtReceivedAtMs,irtReceivedAtMs);
    const ageMs=nowMs-observedAtMs;
    if(!Number.isFinite(ageMs)||ageMs<0||ageMs>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs){
      sourceErrors.push({base,reason:"source_book_stale",ageMs});continue;
    }
    if(usdtBook.spreadBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumBridgeSourceSpreadBps||
       irtBook.spreadBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumBridgeSourceSpreadBps){
      sourceErrors.push({base,reason:"source_spread_too_wide",
        usdtSpreadBps:usdtBook.spreadBps,irtSpreadBps:irtBook.spreadBps});continue;
    }
    const provisionalMid=irtBook.mid/usdtBook.mid;
    const minimumIrtDepth=DUAL_MARKET_OPPORTUNITY_POLICY.minimumBridgeDepthUsdt*provisionalMid;
    if(usdtBook.bidDepthTop5<DUAL_MARKET_OPPORTUNITY_POLICY.minimumBridgeDepthUsdt||
       usdtBook.askDepthTop5<DUAL_MARKET_OPPORTUNITY_POLICY.minimumBridgeDepthUsdt||
       irtBook.bidDepthTop5<minimumIrtDepth||irtBook.askDepthTop5<minimumIrtDepth){
      sourceErrors.push({base,reason:"source_depth_too_thin"});continue;
    }
    const bestBid=irtBook.bestBid/usdtBook.bestAsk;
    const bestAsk=irtBook.bestAsk/usdtBook.bestBid;
    if(!positive(bestBid)||!positive(bestAsk)||bestAsk<=bestBid){
      sourceErrors.push({base,reason:"synthetic_rate_crossed"});continue;
    }
    sources.push({base,bestBid,bestAsk,mid:(bestBid+bestAsk)/2,receivedAtMs:observedAtMs,
      usdtSpreadBps:usdtBook.spreadBps,irtSpreadBps:irtBook.spreadBps,
      bidDepthTop5Irt:irtBook.bidDepthTop5,askDepthTop5Irt:irtBook.askDepthTop5,
      symbols:[usdtMarket.symbol,irtMarket.symbol]});
  }
  if(sources.length<DUAL_MARKET_OPPORTUNITY_POLICY.minimumBridgeSources){
    return {usable:false,reason:"synthetic_usdt_irt_bridge_sources_insufficient",
      source:"synthetic_matched_spot_pairs",sourceBases:sources.map(x=>x.base),
      sourceErrors,requiredSources:DUAL_MARKET_OPPORTUNITY_POLICY.minimumBridgeSources};
  }
  const median=values=>{const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
    return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;};
  const sourceMids=sources.map(x=>x.mid);
  const dispersionBps=(Math.max(...sourceMids)-Math.min(...sourceMids))/median(sourceMids)*10_000;
  if(dispersionBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumBridgeSourceDisagreementBps){
    return {usable:false,reason:"synthetic_usdt_irt_bridge_sources_disagree",
      source:"synthetic_matched_spot_pairs",sourceBases:sources.map(x=>x.base),
      sourceMids,dispersionBps,sourceErrors};
  }
  const bestBid=median(sources.map(x=>x.bestBid));
  const bestAsk=median(sources.map(x=>x.bestAsk));
  const mid=(bestBid+bestAsk)/2;
  const spreadBps=(bestAsk-bestBid)/mid*10_000;
  const observedAtMs=Math.min(...sources.map(x=>x.receivedAtMs));
  if(spreadBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumBridgeSpreadBps)
    return {usable:false,reason:"synthetic_usdt_irt_bridge_spread_too_wide",bestBid,bestAsk,
      midIrtPerUsdt:mid,spreadBps,receivedAtMs:observedAtMs,
      source:"synthetic_matched_spot_pairs",sourceBases:sources.map(x=>x.base),sourceErrors};
  return {usable:true,bestBid,bestAsk,midIrtPerUsdt:mid,spreadBps,
    receivedAtMs:observedAtMs,source:"synthetic_matched_spot_pairs",
    sourceBase:null,sourceBases:sources.map(x=>x.base),
    sourceSymbols:sources.flatMap(x=>x.symbols),
    sourceBookSpreadsBps:Object.fromEntries(sources.map(x=>[x.base,{USDT:x.usdtSpreadBps,IRT:x.irtSpreadBps}])),
    sourceDisagreementBps:dispersionBps,
    bidDepthTop5Irt:Math.min(...sources.map(x=>x.bidDepthTop5Irt)),
    askDepthTop5Irt:Math.min(...sources.map(x=>x.askDepthTop5Irt)),sourceErrors};
}
function bookQuality({book,quoteAsset,fxBridge,nowMs,referenceNotional}) {
  if(!book) return {ready:false,blockers:["order_book_missing"]};
  const ageMs=nowMs-Number(book.receivedAtMs);
  const blockers=[];
  if(!Number.isFinite(ageMs)||ageMs<0||ageMs>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs)
    blockers.push("order_book_stale");
  if(book.spreadBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumSpreadBps)
    blockers.push("spread_above_execution_limit");
  let fxMid=1;
  if(quoteAsset==="IRT") {
    if(!fxBridge?.usable) blockers.push("usdt_irt_bridge_unavailable");
    else {
      // Conservative valuation: use the ask-side IRT-per-USDT bound to
      // avoid overstating Toman depth when measuring a USDT-equivalent floor.
      fxMid=Number(fxBridge.bestAsk??fxBridge.midIrtPerUsdt);
      const bridgeAge=nowMs-Number(fxBridge.receivedAtMs);
      if(bridgeAge<0||bridgeAge>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs)
        blockers.push("usdt_irt_bridge_stale");
    }
  }
  const minimumDepthUsdt=DUAL_MARKET_OPPORTUNITY_POLICY.minimumSideDepthUsdt[quoteAsset];
  const minimumDepthQuote=quoteAsset==="IRT"?minimumDepthUsdt*fxMid:minimumDepthUsdt;
  if(book.bidDepthTop5<minimumDepthQuote) blockers.push("bid_depth_below_execution_floor");
  if(book.askDepthTop5<minimumDepthQuote) blockers.push("ask_depth_below_execution_floor");
  const buy=walkBuyQuote(book.asks,referenceNotional);
  const sell=buy?walkSellBase(book.bids,buy.baseQuantity):null;
  if(!buy||!sell) blockers.push("reference_notional_depth_walk_failed");
  return {
    ready:blockers.length===0,
    blockers,
    ageMs,
    spreadBps:book.spreadBps,
    bidDepthTop5Quote:book.bidDepthTop5,
    askDepthTop5Quote:book.askDepthTop5,
    minimumDepthQuote,
    referenceNotionalQuote:referenceNotional,
    estimatedEntrySlippageBps:buy?buy.slippageBps:null,
    estimatedExitSlippageBps:sell?sell.slippageBps:null,
    buyVwap:buy?.vwap ?? null,
    sellVwap:sell?.vwap ?? null,
    bestBid:book.bestBid,bestAsk:book.bestAsk,mid:book.mid
  };
}

function pushSignal(signals,family,timeframe,observedMoveBps,reason,extras={}) {
  if(!Number.isFinite(Number(observedMoveBps))||Number(observedMoveBps)<=0) return;
  if(signals.some(row=>row.family===family)) return;
  signals.push({family,timeframe,observedMoveBps:round(observedMoveBps),reason,...extras});
}

function detectStrategySignals(timeframes) {
  const one=timeframes["1m"]?.stats ?? {};
  const five=timeframes["5m"]?.stats ?? {};
  const fifteen=timeframes["15m"]?.stats ?? {};
  const hour=timeframes["1h"]?.stats ?? {};
  const fourHour=timeframes["4h"]?.stats ?? {};
  const daily=timeframes["1d"]?.stats ?? {};
  const signals=[];
  if (finite(one.return3Bps)&&one.return3Bps>=10&&
      finite(five.return1Bps)&&five.return1Bps>=8&&
      finite(fifteen.return1Bps)&&fifteen.return1Bps>0) {
    pushSignal(signals,"scalp_momentum","1m",Math.min(one.return3Bps,five.return1Bps),
      "positive_1m_5m_15m_momentum_alignment");
  }
  if (finite(five.return3Bps)&&five.return3Bps>=20&&
      finite(fifteen.return1Bps)&&fifteen.return1Bps>0&&
      (hour.return1Bps===null||hour.return1Bps>-50)) {
    pushSignal(signals,"short_term_momentum","5m",Math.min(five.return3Bps,Math.max(0,fifteen.return1Bps)),
      "5m_momentum_with_15m_confirmation");
  }
  if (finite(fifteen.zScore20)&&fifteen.zScore20<=-1.5&&
      finite(fifteen.rsi14)&&fifteen.rsi14<=35&&
      finite(one.return1Bps)&&one.return1Bps>0&&
      finite(five.return1Bps)&&five.return1Bps>0) {
    const reversalStrength=Math.abs(fifteen.zScore20)*Math.max(1,Number(fifteen.atr14Bps||0));
    pushSignal(signals,"controlled_mean_reversion","15m",reversalStrength,
      "oversold_15m_deviation_with_short_term_recovery");
  }
  if (five.breakout20===true&&finite(five.volumeRatio)&&five.volumeRatio>=1.5&&
      finite(five.return1Bps)&&five.return1Bps>0) {
    pushSignal(signals,"volume_confirmed_breakout","5m",five.return1Bps,
      "5m_close_above_prior_20_bar_high_with_volume_expansion",
      {volumeRatio:round(five.volumeRatio)});
  }
  if (finite(five.atrExpansionRatio)&&five.atrExpansionRatio>=1.5&&
      finite(five.return3Bps)&&five.return3Bps>0) {
    pushSignal(signals,"volatility_expansion","5m",five.return3Bps,
      "5m_atr_expansion_with_positive_momentum",
      {atrExpansionRatio:round(five.atrExpansionRatio)});
  }
  if (finite(hour.ema20)&&finite(hour.ema50)&&hour.ema20>hour.ema50&&
      finite(fourHour.ema20)&&finite(fourHour.ema50)&&fourHour.ema20>fourHour.ema50&&
      finite(hour.return1Bps)&&hour.return1Bps>0) {
    pushSignal(signals,"multi_hour_trend","1h",hour.return1Bps,
      "1h_and_4h_trend_alignment");
  }
  if (finite(daily.ema20)&&finite(daily.rsi14)&&finite(daily.close)&&
      daily.close>daily.ema20&&daily.rsi14>=50&&
      finite(daily.return1Bps)&&daily.return1Bps>0) {
    pushSignal(signals,"daily_trend","1d",daily.return1Bps,
      "daily_close_above_ema20_with_positive_return_and_rsi_confirmation");
  }
  return signals;
}

function calculateRankScore(signal,quality,timeframes) {
  const moveScore=clamp(Number(signal.observedMoveBps)/100*35,0,35);
  const aligned=[timeframes["1m"],timeframes["5m"],timeframes["15m"],timeframes["1h"]]
    .filter(item=>finite(item?.stats?.return1Bps)&&Number(item.stats.return1Bps)>0).length;
  const alignmentScore=aligned/4*20;
  const bookScore=quality.ready?20:
    (quality.spreadBps!==undefined&&quality.spreadBps<=DUAL_MARKET_OPPORTUNITY_POLICY.maximumSpreadBps?8:0);
  const friction=Number(quality.estimatedEntrySlippageBps||0)+
    Number(quality.estimatedExitSlippageBps||0)+
    Number(quality.spreadBps||0)+2*DUAL_MARKET_OPPORTUNITY_POLICY.feeBpsPerSide+
    2*DUAL_MARKET_OPPORTUNITY_POLICY.slippageReserveBpsPerSide;
  const costScore=clamp((200-friction)/200,0,1)*15;
  const volume=Number(signal.volumeRatio||timeframes["5m"]?.stats?.volumeRatio||1);
  const volumeScore=clamp((volume-1)/2,0,1)*10;
  return round(clamp(moveScore+alignmentScore+bookScore+costScore+volumeScore,0,100));
}

function buildCandidate({market,signal,quality,history,tradeState,fxBridge,nowMs,timeframes,marketRegime}) {
  const recentBars=history.bars.slice(-15);
  const recentTradeCount=recentBars.reduce((sum,row)=>sum+row.tradeCount,0);
  const tradeAgeMs=tradeState?.last_trade_time_ms===undefined
    ?null:nowMs-Number(tradeState.last_trade_time_ms);
  const signalAgeMs=history.latestAgeMs;
  const blockers=[...quality.blockers,...market.blockers];
  if(history.status!=="ready") blockers.push("minute_history_not_ready");
  if(history.noTradeRatio>DUAL_MARKET_OPPORTUNITY_POLICY.maximumNoTradeRatio60m)
    blockers.push("trade_tape_too_sparse");
  if(recentTradeCount<DUAL_MARKET_OPPORTUNITY_POLICY.minimumRecentTrades15m)
    blockers.push("insufficient_recent_trade_count");
  if(!Number.isFinite(signalAgeMs)||signalAgeMs<0||signalAgeMs>DUAL_MARKET_OPPORTUNITY_POLICY.maxSignalAgeMs)
    blockers.push("signal_stale");
  if(tradeAgeMs===null||tradeAgeMs<0||tradeAgeMs>180_000)
    blockers.push("actual_trade_tape_stale");
  const uniqueBlockers=[...new Set(blockers)];
  const estimatedFrictionBps=round(
    2*DUAL_MARKET_OPPORTUNITY_POLICY.feeBpsPerSide+
    Number(quality.spreadBps||0)+
    Number(quality.estimatedEntrySlippageBps||0)+
    Number(quality.estimatedExitSlippageBps||0)+
    2*DUAL_MARKET_OPPORTUNITY_POLICY.slippageReserveBpsPerSide+
    DUAL_MARKET_OPPORTUNITY_POLICY.latencyReserveBps
  );
  const historicalMoveMinusCostsBps=round(Number(signal.observedMoveBps)-estimatedFrictionBps);
  const paperEligible=uniqueBlockers.length===0&&historicalMoveMinusCostsBps>0&&
    signal.family!=="cross_quote_arbitrage_watch";
  const score=calculateRankScore(signal,quality,history.timeframes);
  return {
    symbol:market.symbol,
    baseAsset:market.baseAsset,
    quoteAsset:market.quoteAsset,
    quoteUnit:market.quoteUnit,
    family:signal.family,
    timeframe:signal.timeframe,
    signalReason:signal.reason,
    marketRegime:marketRegime?{
      status:marketRegime.status,
      primaryTimeframe:marketRegime.primaryTimeframe,
      trendState:marketRegime.trendState,
      direction:marketRegime.direction,
      volatilityState:marketRegime.volatilityState,
      adx14:marketRegime.adx14,
      higherTimeframeAlignment:marketRegime.higherTimeframeAlignment
    }:null,
    strategyRegimeTimeframe:signal.timeframe,
    strategyRegimeFit:assessStrategyRegimeFit(signal.family,marketRegime,signal.timeframe),
    regimeDiagnosticsOnly:true,
    // Use the time this opportunity was actually observed for forward
    // markouts and paper entry identity. Keep the source candle close
    // separately so no pre-observation movement leaks into future returns.
    signalAtMs:nowMs,
    sourceCandleCloseAtMs:history.latestMinuteCloseAtMs,
    signalAgeMs,
    observedMoveBps:signal.observedMoveBps,
    historicalMoveMinusEstimatedCostsBps:historicalMoveMinusCostsBps,
    estimatedRoundTripFrictionBps:estimatedFrictionBps,
    estimatedFeeBpsPerSide:DUAL_MARKET_OPPORTUNITY_POLICY.feeBpsPerSide,
    estimatedEntrySlippageBps:quality.estimatedEntrySlippageBps,
    estimatedExitSlippageBps:quality.estimatedExitSlippageBps,
    spreadBps:quality.spreadBps,
    bidDepthTop5Quote:quality.bidDepthTop5Quote,
    askDepthTop5Quote:quality.askDepthTop5Quote,
    recentTradeCount15m:recentTradeCount,
    noTradeRatio60m:history.noTradeRatio,
    atr14Bps:timeframes[signal.timeframe]?.stats?.atr14Bps ?? timeframes["5m"]?.stats?.atr14Bps ?? null,
    marketRules:market.rules,
    bookQuality:{...quality,bestBid:quality.bestBid,bestAsk:quality.bestAsk},
    rankScore:score,
    successProbability:null,
    probabilityCalibration:"uncalibrated_no_success_probability_claim",
    blockers:uniqueBlockers,
    paperEligible,
    strategyQualified:false,
    liveEligible:false,
    liveBlockers:[
      "strategy_family_not_oos_qualified",
      "spot_depth_snapshot_delta_recovery_semantics_unverified",
      "durable_multi_market_order_lifecycle_not_enabled",
      "read_only_account_balances_not_attached_to_opportunity_engine"
    ],
    execution:{paperOnly:true,liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false}
  };
}

function buildCrossQuoteBasis({marketsBySymbol,booksBySymbol,fxBridge,nowMs}) {
  if (!fxBridge?.usable) return [];
  const fxAgeMs=nowMs-Number(fxBridge.receivedAtMs);
  if(!Number.isFinite(fxAgeMs)||fxAgeMs<0||fxAgeMs>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs) return [];
  const byBase=new Map();
  for(const market of marketsBySymbol.values()) {
    if(!market.active||!market.spotAllowed) continue;
    if(!byBase.has(market.baseAsset)) byBase.set(market.baseAsset,{});
    byBase.get(market.baseAsset)[market.quoteAsset]=market;
  }
  const candidates=[];
  for(const [base,pairs] of byBase) {
    if((fxBridge.sourceBases||[fxBridge.sourceBase]).includes(base)||!pairs.USDT||!pairs.IRT) continue;
    const usdtBook=booksBySymbol.get(pairs.USDT.symbol);
    const irtBook=booksBySymbol.get(pairs.IRT.symbol);
    if(!usdtBook||!irtBook) continue;
    const ageUsdt=nowMs-usdtBook.receivedAtMs,ageIrt=nowMs-irtBook.receivedAtMs;
    if(ageUsdt<0||ageIrt<0||ageUsdt>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs||
       ageIrt>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs||
       usdtBook.spreadBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumSpreadBps||
       irtBook.spreadBps>DUAL_MARKET_OPPORTUNITY_POLICY.maximumSpreadBps||
       usdtBook.bidDepthTop5<DUAL_MARKET_OPPORTUNITY_POLICY.minimumSideDepthUsdt.USDT||
       usdtBook.askDepthTop5<DUAL_MARKET_OPPORTUNITY_POLICY.minimumSideDepthUsdt.USDT||
       irtBook.bidDepthTop5<DUAL_MARKET_OPPORTUNITY_POLICY.minimumSideDepthUsdt.IRT*Number(fxBridge.midIrtPerUsdt)||
       irtBook.askDepthTop5<DUAL_MARKET_OPPORTUNITY_POLICY.minimumSideDepthUsdt.IRT*Number(fxBridge.midIrtPerUsdt)) continue;
    const fxAsk=Number(fxBridge.bestAsk),fxBid=Number(fxBridge.bestBid);
    const sellIrtProceedsUsdt=irtBook.bestBid/fxAsk;
    const buyUsdtCost=usdtBook.bestAsk;
    const buyIrtCostUsdt=irtBook.bestAsk/fxBid;
    const sellUsdtProceeds=usdtBook.bestBid;
    const firstEdge=(sellIrtProceedsUsdt/buyUsdtCost-1)*10_000;
    const secondEdge=(sellUsdtProceeds/buyIrtCostUsdt-1)*10_000;
    const totalFee=3*DUAL_MARKET_OPPORTUNITY_POLICY.feeBpsPerSide;
    const totalSlippage=3*DUAL_MARKET_OPPORTUNITY_POLICY.slippageReserveBpsPerSide;
    for(const direction of [
      {name:"buy_usdt_sell_irt",rawEdgeBps:firstEdge,
       buySymbol:pairs.USDT.symbol,sellSymbol:pairs.IRT.symbol},
      {name:"buy_irt_sell_usdt",rawEdgeBps:secondEdge,
       buySymbol:pairs.IRT.symbol,sellSymbol:pairs.USDT.symbol}
    ]) {
      const netAfterConservativeCosts=direction.rawEdgeBps-totalFee-totalSlippage;
      if(!Number.isFinite(netAfterConservativeCosts)||netAfterConservativeCosts<=0) continue;
      candidates.push({
        family:"cross_quote_arbitrage_watch",
        baseAsset:base,
        direction:direction.name,
        buySymbol:direction.buySymbol,
        sellSymbol:direction.sellSymbol,
        quoteAssets:["USDT","IRT"],
        rawCrossQuoteBasisBps:round(direction.rawEdgeBps),
        estimatedThreeLegCostsBps:round(totalFee+totalSlippage),
        historicalMoveMinusEstimatedCostsBps:round(netAfterConservativeCosts),
        rankScore:round(clamp(netAfterConservativeCosts/100*30,0,30)),
        successProbability:null,
        probabilityCalibration:"uncalibrated_no_success_probability_claim",
        paperEligible:false,
        liveEligible:false,
        blockers:[
          "cross_quote_inventory_and_fx_conversion_not_reconciled",
          "three_leg_execution_is_not_atomic",
          "partial_fill_second_leg_recovery_not_verified"
        ],
        execution:{paperOnly:true,liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false}
      });
    }
  }
  return candidates;
}

export function buildDualMarketOpportunityReport({
  markets=[],
  marketDataBySymbol={},
  usdtIrtBook=null,
  nowMs=Date.now(),
  usdtIrtBookReceivedAtMs=null
}={}) {
  if(!Number.isSafeInteger(nowMs)||nowMs<=0||!Array.isArray(markets)||!isRecord(marketDataBySymbol))
    fail("dual_market_opportunity_input_invalid");
  const bridgeReceivedAtMs=Number.isSafeInteger(usdtIrtBookReceivedAtMs)
    ?usdtIrtBookReceivedAtMs:nowMs;
  const normalizedMarkets=[];
  const excluded=[];
  for(const row of markets) {
    const normalized=normalizeDualMarketSpotMarket(row);
    if(!normalized.valid) { excluded.push({symbol:normalized.symbol??null,reason:normalized.reason}); continue; }
    normalizedMarkets.push(normalized);
  }
  const unique=new Map();
  const duplicates=new Set();
  for(const market of normalizedMarkets) {
    if(unique.has(market.symbol)) duplicates.add(market.symbol);
    else unique.set(market.symbol,market);
  }
  for(const symbol of duplicates) unique.delete(symbol);
  const fxBridge=normalizeFxBridge(usdtIrtBook,bridgeReceivedAtMs,nowMs,[...unique.values()],marketDataBySymbol);
  const evaluations=[],discoveryCandidates=[],booksBySymbol=new Map(),historyBySymbol=new Map();
  const timeframeCoverage={};
  for(const market of unique.values()) {
    const data=marketDataBySymbol[market.symbol]||{};
    const history=normalizeDualMarketMinuteHistory(data.minuteBars||[],{nowMs,limit:240});
    const timeframes=timeframeReport(history.bars,data.timeframeBarsByName||{},nowMs);
    history.timeframes=timeframes;
    historyBySymbol.set(market.symbol,history);
    for(const item of DUAL_MARKET_OPPORTUNITY_POLICY.timeframes) {
      const name=item.name;
      if(!timeframeCoverage[name]) timeframeCoverage[name]={markets:0,readyMarkets:0,waitingMarkets:0};
      timeframeCoverage[name].markets++;
      if(timeframes[name].status==="ready") timeframeCoverage[name].readyMarkets++;
      else timeframeCoverage[name].waitingMarkets++;
    }
    const book=normalizeBook(data.orderBook,{receivedAtMs:Number(data.bookReceivedAtMs||nowMs),
      quoteAsset:market.quoteAsset});
    if(book) booksBySymbol.set(market.symbol,book);
    const reference=DUAL_MARKET_OPPORTUNITY_POLICY.referenceNotional[market.quoteAsset];
    const quality=bookQuality({book,quoteAsset:market.quoteAsset,fxBridge,nowMs,referenceNotional:reference});
    const signals=detectStrategySignals(timeframes);
    const marketRegime=classifyDualMarketRegime(timeframes);
    const blockers=[
      ...market.blockers,
      ...(history.status!=="ready"?[history.reason]:[]),
      ...quality.blockers
    ];
    evaluations.push({
      symbol:market.symbol,baseAsset:market.baseAsset,quoteAsset:market.quoteAsset,
      quoteUnit:market.quoteUnit,marketStatus:market.active?"TRADING":"NOT_TRADING",
      spotAllowed:market.spotAllowed,marketRulesReady:market.marketRulesReady,
      marketOrderRulesReady:market.marketOrderRulesReady,
      historyStatus:history.status,consecutiveMinuteBars:history.consecutiveBars,
      recentTradeCount15m:history.bars.slice(-15).reduce((sum,row)=>sum+row.tradeCount,0),
      noTradeRatio60m:history.noTradeRatio,
      bookQuality:quality,
      timeframes,
      marketRegime,
      signalFamilies:signals.map(row=>row.family),
      blockers:[...new Set(blockers)]
    });
    for(const signal of signals) {
      const candidate=buildCandidate({market,signal,quality,history,tradeState:data.tradeState,
        fxBridge,nowMs,timeframes,marketRegime});
      discoveryCandidates.push(candidate);
    }
  }
  const crossQuoteCandidates=buildCrossQuoteBasis({marketsBySymbol:unique,booksBySymbol,fxBridge,nowMs});
  discoveryCandidates.push(...crossQuoteCandidates);
  const ranked=[...discoveryCandidates].sort((a,b)=>
    Number(b.rankScore)-Number(a.rankScore)||
    Number(b.historicalMoveMinusEstimatedCostsBps||0)-Number(a.historicalMoveMinusEstimatedCostsBps||0)||
    String(a.symbol||a.baseAsset||"").localeCompare(String(b.symbol||b.baseAsset||""))||
    String(a.family).localeCompare(String(b.family))
  );
  const top=ranked.slice(0,DUAL_MARKET_OPPORTUNITY_POLICY.maxDiscoveryCandidates);
  const regimeSummary=summarizeMarketRegimes(evaluations);
  const marketRegimes=evaluations.map(row=>({
    symbol:row.symbol,quoteAsset:row.quoteAsset,quoteUnit:row.quoteUnit,
    ...row.marketRegime
  }));
  const groupSummary={USDT:{markets:0,candidates:0,paperEligible:0},IRT:{markets:0,candidates:0,paperEligible:0}};
  for(const market of unique.values()) groupSummary[market.quoteAsset].markets++;
  for(const candidate of discoveryCandidates) {
    if(candidate.quoteAssets) continue;
    const row=groupSummary[candidate.quoteAsset];
    if(!row) continue;
    row.candidates++;
    if(candidate.paperEligible) row.paperEligible++;
  }
  return {
    schemaVersion:1,
    engine:DUAL_MARKET_OPPORTUNITY_POLICY.version,
    generatedAt:new Date(nowMs).toISOString(),
    mode:"continuous_dual_market_discovery_forward_paper",
    status:top.length?"candidates_ranked":"no_qualified_opportunities_in_current_window",
    universe:{
      evaluatedMarketCount:unique.size,
      excludedMarketCount:excluded.length+duplicates.size,
      excluded,
      duplicateSymbols:[...duplicates],
      byQuoteAsset:groupSummary
    },
    fxBridge:{
      usable:fxBridge.usable,
      bestBid:fxBridge.bestBid??null,
      bestAsk:fxBridge.bestAsk??null,
      midIrtPerUsdt:fxBridge.midIrtPerUsdt??null,
      spreadBps:fxBridge.spreadBps??null,
      source:fxBridge.source??null,
      sourceBase:fxBridge.sourceBase??null,
      sourceBases:fxBridge.sourceBases??[],
      sourceSymbols:fxBridge.sourceSymbols??[],
      sourceDisagreementBps:fxBridge.sourceDisagreementBps??fxBridge.dispersionBps??null,
      sourceErrors:fxBridge.sourceErrors??[],
      valuationRateIrtPerUsdt:fxBridge.bestAsk??fxBridge.midIrtPerUsdt??null,
      reason:fxBridge.reason??"usdt_irt_bridge_ready"
    },
    timeframeCoverage,
    regimeSummary,
    marketRegimes,
    signalFamilyCounts:discoveryCandidates.reduce((counts,row)=>{
      counts[row.family]=(counts[row.family]||0)+1;return counts;
    },{}),
    paperEligibleCount:discoveryCandidates.filter(row=>row.paperEligible).length,
    liveEligibleCount:0,
    topCandidates:top,
    marketEvaluations:evaluations,
    limitations:[
      "rank_score_is_a_research_priority_score_not_a_success_probability",
      "success_probability_is_null_until_out_of_sample_calibration_exists",
      "paper_markouts_are_forward_price_observations_not_exchange_fills",
      "spot_depth_snapshot_delta_recovery_semantics_are_not_verified_for_live_execution",
      "cross_quote_basis_is_watch_only_without_inventory_and_atomic_three_leg_reconciliation",
      "1h_4h_and_1d_families_wait_for_sufficient_native_local_trade_history",
      "market_regime_classification_is_diagnostic_and_does_not_control_entries"
    ],
    execution:{
      paperOnly:true,liveTradingEnabled:false,automaticLiveTradingEnabled:false,
      exchangeOrdersCreated:0,privateAccountApiUsed:false,fundsMoved:false
    }
  };
}

function decimalUnits(value,precision) {
  const text=String(value??"");
  if(!DECIMAL.test(text)) fail("dual_market_decimal_invalid");
  const [whole,fraction=""]=text.split(".");
  if(fraction.length>precision&&/[1-9]/.test(fraction.slice(precision)))
    fail("dual_market_decimal_precision_exceeded");
  return BigInt(whole)*(10n**BigInt(precision))+
    BigInt((fraction.slice(0,precision)+"0".repeat(precision)).slice(0,precision)||"0");
}

function decimalFromUnits(value,precision) {
  const base=10n**BigInt(precision);
  const whole=value/base;
  const fraction=(value%base).toString().padStart(precision,"0");
  return precision?whole.toString()+"."+fraction:whole.toString();
}

function floorToStep(value,step) {
  const precision=Math.max(String(value).split(".")[1]?.length||0,String(step).split(".")[1]?.length||0);
  if(precision>24) fail("dual_market_step_precision_unsupported");
  const units=decimalUnits(value,precision),stepUnits=decimalUnits(step,precision);
  if(stepUnits<=0n) fail("dual_market_step_invalid");
  return decimalFromUnits(units/stepUnits*stepUnits,precision);
}

export function buildDualMarketPaperRiskPlan({
  candidate,portfolio,fxBridge,nowMs=Date.now(),killSwitch=false
}={}) {
  const blocked=(reason,extra={})=>({status:"blocked",reason,plan:null,
    liveEligible:false,exchangeOrderSubmitted:false,fundsMoved:false,...extra});
  if(!Number.isSafeInteger(nowMs)||nowMs<=0) return blocked("risk_clock_invalid");
  if(killSwitch===true) return blocked("kill_switch_active");
  if(!isRecord(candidate)||candidate.paperEligible!==true||candidate.quoteAssets)
    return blocked("candidate_not_eligible_for_single_leg_paper_sizing");
  if(!isRecord(portfolio)||!isRecord(portfolio.freeQuoteByAsset))
    return blocked("paper_portfolio_snapshot_invalid");
  const quote=String(candidate.quoteAsset||"").toUpperCase();
  if(!["USDT","IRT"].includes(quote)) return blocked("quote_asset_not_supported");
  // Use the higher IRT-per-USDT bound for sizing and equity risk conversion.
  // This is intentionally more conservative than valuing local cash at mid.
  const fx=quote==="USDT"?1:Number(fxBridge?.bestAsk??fxBridge?.midIrtPerUsdt);
  if(quote==="IRT"&&(!fxBridge?.usable||!positive(fx)))
    return blocked("fresh_usdt_irt_bridge_required_for_toman_sizing");
  const wallet=Number(portfolio.freeQuoteByAsset[quote]);
  const equity=Number(portfolio.equityUsdtEquivalent);
  const exposure=Number(portfolio.grossExposureUsdtEquivalent||0);
  const dailyLoss=Number(portfolio.dailyLossPct||0);
  const drawdown=Number(portfolio.drawdownPct||0);
  const observed=Number(portfolio.balanceObservedAtMs);
  if(![wallet,equity,exposure,dailyLoss,drawdown,observed].every(Number.isFinite)||
     wallet<0||equity<=0||exposure<0||dailyLoss<0||drawdown<0)
    return blocked("paper_portfolio_values_invalid");
  if(nowMs-observed<0||nowMs-observed>DUAL_MARKET_OPPORTUNITY_POLICY.maxBookAgeMs)
    return blocked("portfolio_balance_snapshot_stale");
  if(dailyLoss>=DUAL_MARKET_OPPORTUNITY_POLICY.risk.dailyLossStopPctEquity)
    return blocked("daily_loss_stop_reached");
  if(drawdown>=DUAL_MARKET_OPPORTUNITY_POLICY.risk.portfolioDrawdownStopPct)
    return blocked("portfolio_drawdown_stop_reached");
  if((portfolio.openPositions||[]).length>=DUAL_MARKET_OPPORTUNITY_POLICY.risk.maxConcurrentPositions)
    return blocked("concurrent_position_limit_reached");
  if((portfolio.pendingOrders||[]).length)
    return blocked("unresolved_orders_require_reconciliation");
  const reserveRate=DUAL_MARKET_OPPORTUNITY_POLICY.risk.cashReservePct/100;
  const spendableQuote=wallet*(1-reserveRate);
  const maxGross=equity*DUAL_MARKET_OPPORTUNITY_POLICY.risk.maxGrossExposurePctEquity/100;
  const exposureRemainingUsdt=Math.max(0,maxGross-exposure);
  const quoteExposureRemaining=quote==="IRT"?exposureRemainingUsdt*fx:exposureRemainingUsdt;
  const riskBudgetUsdt=equity*DUAL_MARKET_OPPORTUNITY_POLICY.risk.maxPlannedLossPerEntryPctEquity/100;
  const riskBudgetQuote=quote==="IRT"?riskBudgetUsdt*fx:riskBudgetUsdt;
  const entryPrice=Number(candidate.bookQuality?.bestAsk||candidate.entryPrice);
  const atrBps=Number(candidate.atr14Bps||candidate.atrBps);
  if(!positive(entryPrice)||!positive(atrBps)) return blocked("entry_price_or_atr_missing");
  const stopDistance=Math.max(entryPrice*DUAL_MARKET_OPPORTUNITY_POLICY.risk.minStopDistancePct/100,
    entryPrice*atrBps/10_000*1.5);
  if(stopDistance/entryPrice*100>DUAL_MARKET_OPPORTUNITY_POLICY.risk.maxStopDistancePct)
    return blocked("stop_distance_exceeds_risk_limit");
  const stopPrice=entryPrice-stopDistance;
  const feeRate=DUAL_MARKET_OPPORTUNITY_POLICY.feeBpsPerSide/10_000;
  const slippageRate=DUAL_MARKET_OPPORTUNITY_POLICY.slippageReserveBpsPerSide/10_000;
  const effectiveEntryPrice=entryPrice*(1+slippageRate);
  // Candle-close exits have no contemporaneous executable book. Reserve the
  // maximum permitted spread plus modeled slippage on the exit side.
  const exitExecutionReserveRate=(DUAL_MARKET_OPPORTUNITY_POLICY.slippageReserveBpsPerSide+
    DUAL_MARKET_OPPORTUNITY_POLICY.maximumSpreadBps)/10_000;
  const effectiveStopPrice=stopPrice*(1-exitExecutionReserveRate);
  const lossPerUnit=effectiveEntryPrice-effectiveStopPrice+
    effectiveEntryPrice*feeRate+effectiveStopPrice*feeRate;
  if(!positive(lossPerUnit)) return blocked("per_unit_risk_invalid");
  const riskQuantity=riskBudgetQuote/lossPerUnit;
  const exposureQuantity=quoteExposureRemaining/effectiveEntryPrice;
  const affordableQuantity=spendableQuote/(effectiveEntryPrice*(1+feeRate));
  const minQty=Number(candidate.marketRules?.minQty);
  const maxQty=positive(candidate.marketRules?.maxQty)?Number(candidate.marketRules.maxQty):Infinity;
  const stepSize=String(candidate.marketRules?.stepSize||"");
  const minNotional=Number(candidate.marketRules?.minNotional);
  if(!positive(minQty)||!positive(stepSize)||!positive(minNotional))
    return blocked("market_lot_or_notional_rules_missing");
  let quantity;
  try {
    quantity=floorToStep(String(Math.min(riskQuantity,exposureQuantity,affordableQuantity,maxQty)),stepSize);
  } catch {
    return blocked("quantity_step_rounding_failed");
  }
  const qty=Number(quantity);
  const notional=qty*effectiveEntryPrice;
  const fee=notional*feeRate;
  const plannedLoss=qty*lossPerUnit;
  if(!positive(qty)||qty+1e-12<minQty)
    return blocked("risk_budget_below_market_minimum_quantity");
  if(!positive(notional)||notional+1e-10<minNotional)
    return blocked("risk_budget_below_market_minimum_notional");
  return {
    status:"paper_sizing_plan_ready",
    reason:"risk_based_size_respects_quote_wallet_reserve_and_total_exposure",
    plan:{
      symbol:candidate.symbol,quoteAsset:quote,quoteUnit:candidate.quoteUnit,
      quantity,entryPrice:round(effectiveEntryPrice),stopPrice:round(stopPrice),
      quoteNotional:round(notional),estimatedEntryFee:round(fee),
      quoteWalletFree:round(wallet),quoteWalletReserve:round(wallet*reserveRate),
      spendableQuote:round(spendableQuote),riskBudgetQuote:round(riskBudgetQuote),
      plannedLossAtStop:round(plannedLoss),plannedLossPctEquityUsdt:round(plannedLoss/(quote==="IRT"?fx:1)/equity*100),
      grossExposureAfterUsdtEquivalent:round(exposure+notional/(quote==="IRT"?fx:1)),
      maxConcurrentPositions:DUAL_MARKET_OPPORTUNITY_POLICY.risk.maxConcurrentPositions
    },
    paperOnly:true,liveEligible:false,exchangeOrderSubmitted:false,fundsMoved:false
  };
}

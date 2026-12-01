const MINUTE_MS=60_000;
const FOUR_HOUR_MS=4*60*60*1000;
const REQUIRED_MINUTES=FOUR_HOUR_MS/MINUTE_MS;
const MAX_DECIMAL_PLACES=18;
const SLOW_TREND_BARS=200*24/4;

const isRecord=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const positive=value=>Number.isFinite(Number(value))&&Number(value)>0;

export const TABDEAL_LOCAL_FOUR_HOUR_POLICY=Object.freeze({
  interval:"4h",
  intervalMs:FOUR_HOUR_MS,
  requiredMinuteBars:REQUIRED_MINUTES,
  slowTrendLookbackBars:SLOW_TREND_BARS,
  slowTrendLookbackDays:200,
  maximumHistoryStalenessMs:12*60*60*1000,
  archiveRetentionDays:null
});

function decimalParts(value){
  if(typeof value!=="string"&&typeof value!=="number")return null;
  const text=String(value).trim();
  if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(text))return null;
  const [whole,fraction=""]=text.split(".");
  if(fraction.length>MAX_DECIMAL_PLACES||!Number.isFinite(Number(text)))return null;
  return {whole,fraction,text,number:Number(text)};
}
function sumDecimalStrings(values){
  const parts=values.map(decimalParts);
  if(parts.some(row=>!row))return null;
  const scale=Math.max(0,...parts.map(row=>row.fraction.length));
  let total=0n;
  for(const row of parts){
    total+=BigInt(row.whole)*(10n**BigInt(scale))+
      BigInt((row.fraction+"0".repeat(scale)).slice(0,scale)||"0");
  }
  const base=10n**BigInt(scale);
  const whole=(total/base).toString();
  const fraction=scale?(total%base).toString().padStart(scale,"0").replace(/0+$/,""):"";
  return fraction?whole+"."+fraction:whole;
}
function sameDecimal(a,b){
  const x=decimalParts(a),y=decimalParts(b);
  return Boolean(x&&y&&x.number===y.number);
}
function blocked(reason,extra={}){
  return {status:"blocked",reason,candle:null,...extra};
}

export function latestClosedTabdealFourHourWindow(nowMs=Date.now()){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)return null;
  const closeMs=Math.floor(nowMs/FOUR_HOUR_MS)*FOUR_HOUR_MS;
  const openMs=closeMs-FOUR_HOUR_MS;
  if(openMs<=0)return null;
  return {windowOpenMs:openMs,windowCloseMs:closeMs};
}

/**
 * Cloudflare Cron runs every minute. Aggregate only the first scheduled minute
 * after a UTC 4h boundary; allow a delayed invocation to recover for 15 minutes.
 */
export function shouldAggregateTabdealFourHourWindow(event={},nowMs=Date.now()){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)return false;
  const raw=Number(event?.scheduledTime);
  const scheduledMs=Number.isFinite(raw)&&raw>0
    ?(raw<1_000_000_000_000?raw*1000:raw):nowMs;
  if(!Number.isSafeInteger(Math.trunc(scheduledMs)))return false;
  const minuteStart=Math.floor(scheduledMs/MINUTE_MS)*MINUTE_MS;
  const delay=nowMs-minuteStart;
  return minuteStart%FOUR_HOUR_MS===0&&delay>=0&&delay<=15*60_000;
}

/**
 * Run the broad historical 4h archive repair once per UTC day at 00:15.
 * This is intentionally separate from the live 4h boundary aggregation.
 * The scheduled event may arrive up to 15 minutes late; missed daily repair
 * is safe because it is historical-only and the live archive path continues.
 */
export function shouldRunTabdealFourHourBackfill(event={},nowMs=Date.now()){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)return false;
  const raw=Number(event?.scheduledTime);
  const scheduledAtMs=Number.isFinite(raw)&&raw>0
    ?(raw<1_000_000_000_000?raw*1000:raw):nowMs;
  if(!Number.isSafeInteger(Math.trunc(scheduledAtMs)))return false;
  const minuteStart=Math.floor(scheduledAtMs/MINUTE_MS)*MINUTE_MS;
  const delay=nowMs-minuteStart;
  const date=new Date(minuteStart);
  return date.getUTCDate()>0&&date.getUTCHours()===0&&date.getUTCMinutes()===15&&
    delay>=0&&delay<=15*60_000;
}

export function buildTabdealFourHourCandle(rows,{symbol,windowOpenMs}={}){
  const normalizedSymbol=String(symbol??"").trim().toUpperCase();
  if(!/^[A-Z0-9]{4,26}$/.test(normalizedSymbol))return blocked("four_hour_symbol_invalid");
  if(!Number.isSafeInteger(windowOpenMs)||windowOpenMs<=0||windowOpenMs%FOUR_HOUR_MS!==0){
    return blocked("four_hour_window_alignment_invalid");
  }
  if(!Array.isArray(rows))return blocked("four_hour_minute_rows_invalid");
  if(rows.length!==REQUIRED_MINUTES){
    return blocked("four_hour_minute_coverage_incomplete",{
      expectedMinuteCount:REQUIRED_MINUTES,actualMinuteCount:rows.length
    });
  }

  let continuityEpoch=null;
  let tradeCount=0,tradingMinuteCount=0,noTradeMinuteCount=0;
  let firstTradeTimeMs=null,lastTradeTimeMs=null,sourceUpdatedAtMs=0;
  let high=-Infinity,low=Infinity;
  const volumeRows=[],quoteVolumeRows=[];
  for(let index=0;index<rows.length;index++){
    const row=rows[index];
    if(!isRecord(row))return blocked("four_hour_minute_row_invalid",{rowIndex:index});
    const expectedOpen=windowOpenMs+index*MINUTE_MS;
    const minuteOpenMs=Number(row.minute_open_ms);
    const open=decimalParts(row.open_price),minuteHigh=decimalParts(row.high_price);
    const minuteLow=decimalParts(row.low_price),close=decimalParts(row.close_price);
    const baseVolume=decimalParts(row.base_volume),quoteVolume=decimalParts(row.quote_volume);
    const count=Number(row.trade_count),epoch=Number(row.continuity_epoch);
    const status=String(row.coverage_status??"");
    const isClosed=Number(row.is_closed)===1;
    if(minuteOpenMs!==expectedOpen||!Number.isSafeInteger(minuteOpenMs)||
       !isClosed||![open,minuteHigh,minuteLow,close,baseVolume,quoteVolume].every(Boolean)||
       ![open.number,minuteHigh.number,minuteLow.number,close.number].every(positive)||
       !Number.isSafeInteger(count)||count<0||
       !Number.isSafeInteger(epoch)||epoch<0||
       minuteHigh.number<Math.max(open.number,close.number,minuteLow.number)||
       minuteLow.number>Math.min(open.number,close.number,minuteHigh.number)){
      return blocked("four_hour_minute_row_invalid",{rowIndex:index});
    }
    if(!["complete","no_trade"].includes(status)){
      return blocked("four_hour_minute_coverage_status_invalid",{rowIndex:index});
    }
    if(continuityEpoch===null)continuityEpoch=epoch;
    if(epoch!==continuityEpoch){
      return blocked("four_hour_continuity_epoch_mismatch",{rowIndex:index});
    }
    if(status==="complete"){
      if(count<1||baseVolume.number<=0||quoteVolume.number<=0){
        return blocked("four_hour_traded_minute_values_invalid",{rowIndex:index});
      }
      tradingMinuteCount++;
      const first=Number(row.first_trade_time_ms),last=Number(row.last_trade_time_ms);
      if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<minuteOpenMs||
         last<first||last>=minuteOpenMs+MINUTE_MS){
        return blocked("four_hour_trade_time_invalid",{rowIndex:index});
      }
      firstTradeTimeMs=firstTradeTimeMs===null?first:Math.min(firstTradeTimeMs,first);
      lastTradeTimeMs=lastTradeTimeMs===null?last:Math.max(lastTradeTimeMs,last);
    }else{
      if(count!==0||baseVolume.number!==0||quoteVolume.number!==0||
         !sameDecimal(row.open_price,row.high_price)||
         !sameDecimal(row.open_price,row.low_price)||
         !sameDecimal(row.open_price,row.close_price)){
        return blocked("four_hour_no_trade_minute_invalid",{rowIndex:index});
      }
      noTradeMinuteCount++;
    }
    tradeCount+=count;
    if(!Number.isSafeInteger(tradeCount))return blocked("four_hour_trade_count_overflow");
    high=Math.max(high,minuteHigh.number);
    low=Math.min(low,minuteLow.number);
    volumeRows.push(baseVolume.text);
    quoteVolumeRows.push(quoteVolume.text);
    sourceUpdatedAtMs=Math.max(sourceUpdatedAtMs,Number(row.updated_at_ms)||0);
  }
  if(tradingMinuteCount<1||tradeCount<1||firstTradeTimeMs===null||lastTradeTimeMs===null){
    return blocked("four_hour_window_has_no_real_trades");
  }
  const baseVolume=sumDecimalStrings(volumeRows);
  const quoteVolume=sumDecimalStrings(quoteVolumeRows);
  if(baseVolume===null||quoteVolume===null)return blocked("four_hour_volume_aggregation_invalid");
  const first=rows[0],last=rows.at(-1);
  const candle={
    symbol:normalizedSymbol,
    candle_open_ms:windowOpenMs,
    candle_close_ms:windowOpenMs+FOUR_HOUR_MS,
    open_price:String(first.open_price),
    high_price:String(maxForDecimal(rows.map(row=>row.high_price))),
    low_price:String(minForDecimal(rows.map(row=>row.low_price))),
    close_price:String(last.close_price),
    base_volume:baseVolume,
    quote_volume:quoteVolume,
    trade_count:tradeCount,
    minute_count:REQUIRED_MINUTES,
    trading_minute_count:tradingMinuteCount,
    no_trade_minute_count:noTradeMinuteCount,
    continuity_epoch:continuityEpoch,
    first_trade_time_ms:firstTradeTimeMs,
    last_trade_time_ms:lastTradeTimeMs,
    coverage_status:"complete",
    source_updated_at_ms:sourceUpdatedAtMs
  };
  return {status:"ready",reason:"all_240_closed_minutes_contiguous",candle};
}

function maxForDecimal(values){
  return values.reduce((best,value)=>Number(value)>Number(best)?String(value):String(best));
}
function minForDecimal(values){
  return values.reduce((best,value)=>Number(value)<Number(best)?String(value):String(best));
}

export async function runTabdealLocalFourHourAggregation(env,{
  symbol,nowMs=Date.now(),windowOpenMs=null
}={}){
  const normalizedSymbol=String(symbol??"").trim().toUpperCase();
  if(!/^[A-Z0-9]{4,26}$/.test(normalizedSymbol)){
    return {status:"blocked",reason:"four_hour_symbol_invalid",symbol:normalizedSymbol};
  }
  const window=windowOpenMs===null
    ?latestClosedTabdealFourHourWindow(nowMs)
    :{windowOpenMs,windowCloseMs:windowOpenMs+FOUR_HOUR_MS};
  if(!window||!Number.isSafeInteger(window.windowOpenMs)||
     window.windowOpenMs%FOUR_HOUR_MS!==0||nowMs<window.windowCloseMs){
    return {status:"blocked",reason:"four_hour_window_not_closed",symbol:normalizedSymbol};
  }
  const existing=await env.DB.prepare(
    "SELECT candle_open_ms FROM tabdeal_spot_candles_4h WHERE symbol=? AND candle_open_ms=?"
  ).bind(normalizedSymbol,window.windowOpenMs).first();
  if(existing)return {status:"already_aggregated",symbol:normalizedSymbol,
    candleOpenMs:window.windowOpenMs,minuteCount:REQUIRED_MINUTES};
  const result=await env.DB.prepare(
    "SELECT minute_open_ms,open_price,high_price,low_price,close_price,base_volume,quote_volume,"+
    "trade_count,first_trade_time_ms,last_trade_time_ms,continuity_epoch,coverage_status,is_closed,updated_at_ms "+
    "FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms>=? AND minute_open_ms<? "+
    "ORDER BY minute_open_ms ASC"
  ).bind(normalizedSymbol,window.windowOpenMs,window.windowCloseMs).all();
  const built=buildTabdealFourHourCandle(result.results||[],{
    symbol:normalizedSymbol,windowOpenMs:window.windowOpenMs
  });
  if(built.status!=="ready"){
    return {status:"incomplete",symbol:normalizedSymbol,windowOpenMs:window.windowOpenMs,
      reason:built.reason,expectedMinuteCount:built.expectedMinuteCount??REQUIRED_MINUTES,
      actualMinuteCount:built.actualMinuteCount??(result.results||[]).length};
  }
  const c=built.candle;
  const write=await env.DB.prepare(
    "INSERT OR IGNORE INTO tabdeal_spot_candles_4h ("+
    "symbol,candle_open_ms,candle_close_ms,open_price,high_price,low_price,close_price,"+
    "base_volume,quote_volume,trade_count,minute_count,trading_minute_count,no_trade_minute_count,"+
    "continuity_epoch,first_trade_time_ms,last_trade_time_ms,coverage_status,source_updated_at_ms,created_at_ms) "+
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    c.symbol,c.candle_open_ms,c.candle_close_ms,c.open_price,c.high_price,c.low_price,c.close_price,
    c.base_volume,c.quote_volume,c.trade_count,c.minute_count,c.trading_minute_count,c.no_trade_minute_count,
    c.continuity_epoch,c.first_trade_time_ms,c.last_trade_time_ms,c.coverage_status,c.source_updated_at_ms,nowMs
  ).run();
  const inserted=Number(write.meta?.changes||0)===1;
  return {status:inserted?"aggregated":"already_aggregated",symbol:normalizedSymbol,
    candleOpenMs:c.candle_open_ms,candleCloseMs:c.candle_close_ms,minuteCount:c.minute_count,
    tradingMinuteCount:c.trading_minute_count,noTradeMinuteCount:c.no_trade_minute_count,
    tradeCount:c.trade_count,quoteVolume:c.quote_volume};
}


/**
 * Recover missed 4h archive windows from already-persisted Tabdeal trade-derived
 * 1m candles. This is an historical research backfill, never a source of
 * prospective validation evidence. Every candidate is revalidated by the same
 * strict 240-minute builder used by the live boundary aggregator.
 */
export async function backfillTabdealLocalFourHourHistory(env,{
  symbol,nowMs=Date.now(),lookbackDays=7,maxWindows=8
}={}) {
  const normalizedSymbol=String(symbol??"").trim().toUpperCase();
  if(!/^[A-Z0-9]{4,26}$/.test(normalizedSymbol)||
     !Number.isSafeInteger(nowMs)||nowMs<=0||
     !Number.isSafeInteger(lookbackDays)||lookbackDays<1||lookbackDays>30||
     !Number.isSafeInteger(maxWindows)||maxWindows<1||maxWindows>24) {
    return {status:"blocked",reason:"four_hour_backfill_request_invalid",
      symbol:normalizedSymbol,aggregatedCount:0};
  }
  const latest=latestClosedTabdealFourHourWindow(nowMs);
  if(!latest) return {status:"blocked",reason:"four_hour_backfill_clock_invalid",
    symbol:normalizedSymbol,aggregatedCount:0};

  const earliestOpenMs=Math.max(0,
    Math.floor((latest.windowOpenMs-lookbackDays*86_400_000)/FOUR_HOUR_MS)*FOUR_HOUR_MS);
  const windowExpression="(m.minute_open_ms / 14400000) * 14400000";
  const candidates=await env.DB.prepare(
    "SELECT "+windowExpression+" AS window_open_ms,COUNT(*) AS minute_count,"+
    "MIN(m.minute_open_ms) AS first_minute_ms,MAX(m.minute_open_ms) AS last_minute_ms,"+
    "COUNT(DISTINCT m.continuity_epoch) AS continuity_epochs,"+
    "SUM(CASE WHEN m.is_closed=1 AND m.coverage_status IN ('complete','no_trade') THEN 1 ELSE 0 END) AS valid_closed_minutes "+
    "FROM tabdeal_spot_candles_1m AS m "+
    "WHERE m.symbol=? AND m.minute_open_ms>=? AND m.minute_open_ms<? "+
    "AND NOT EXISTS (SELECT 1 FROM tabdeal_spot_candles_4h AS c "+
    "WHERE c.symbol=m.symbol AND c.candle_open_ms="+windowExpression+") "+
    "GROUP BY "+windowExpression+" "+
    "HAVING COUNT(*)=240 AND MIN(m.minute_open_ms)="+windowExpression+" "+
    "AND MAX(m.minute_open_ms)="+windowExpression+"+14340000 "+
    "AND COUNT(DISTINCT m.continuity_epoch)=1 "+
    "AND SUM(CASE WHEN m.is_closed=1 AND m.coverage_status IN ('complete','no_trade') THEN 1 ELSE 0 END)=240 "+
    "ORDER BY window_open_ms ASC LIMIT ?"
  ).bind(normalizedSymbol,earliestOpenMs,latest.windowOpenMs,maxWindows).all();

  const candidateRows=(candidates.results||[]).slice(0,maxWindows);
  const outcomes=[];
  for(const candidate of candidateRows) {
    const windowOpenMs=Number(candidate.window_open_ms);
    if(!Number.isSafeInteger(windowOpenMs)||windowOpenMs<=0||
       windowOpenMs%FOUR_HOUR_MS!==0||windowOpenMs>=latest.windowOpenMs) {
      outcomes.push({status:"blocked",reason:"four_hour_backfill_candidate_invalid"});
      continue;
    }
    outcomes.push(await runTabdealLocalFourHourAggregation(env,{
      symbol:normalizedSymbol,nowMs,windowOpenMs
    }));
  }
  const aggregatedCount=outcomes.filter(row=>row.status==="aggregated").length;
  const alreadyAggregatedCount=outcomes.filter(row=>row.status==="already_aggregated").length;
  const incompleteCount=outcomes.filter(row=>row.status==="incomplete").length;
  return {
    status:candidateRows.length?"completed":"no_candidates",
    symbol:normalizedSymbol,
    provenance:"historical_tabdeal_trade_derived_1m_backfill",
    prospectiveValidationEligible:false,
    lookbackDays,maxWindows,
    candidateCount:candidateRows.length,
    aggregatedCount,alreadyAggregatedCount,incompleteCount,
    skippedCount:outcomes.length-aggregatedCount-alreadyAggregatedCount-incompleteCount
  };
}

export async function readTabdealLocalFourHourHistory(env,{symbol,nowMs=Date.now(),limit=20}={}){
  const normalizedSymbol=String(symbol??"").trim().toUpperCase();
  if(!/^[A-Z0-9]{4,26}$/.test(normalizedSymbol)||!Number.isSafeInteger(nowMs)||
     !Number.isSafeInteger(limit)||limit<1||limit>1200){
    throw new Error("four_hour_history_request_invalid");
  }
  const [summary,rows]=await Promise.all([
    env.DB.prepare(
      "SELECT COUNT(*) AS candle_count,MIN(candle_open_ms) AS first_open_ms,"+
      "MAX(candle_open_ms) AS latest_open_ms,MAX(candle_close_ms) AS latest_close_ms "+
      "FROM tabdeal_spot_candles_4h WHERE symbol=?"
    ).bind(normalizedSymbol).first(),
    env.DB.prepare(
      "SELECT candle_open_ms,candle_close_ms,open_price,high_price,low_price,close_price,"+
      "base_volume,quote_volume,trade_count,minute_count,trading_minute_count,no_trade_minute_count,"+
      "continuity_epoch,first_trade_time_ms,last_trade_time_ms,coverage_status,created_at_ms "+
      "FROM tabdeal_spot_candles_4h WHERE symbol=? ORDER BY candle_open_ms DESC LIMIT ?"
    ).bind(normalizedSymbol,SLOW_TREND_BARS).all()
  ]);
  const historyRows=rows.results||[];
  let consecutiveBars=0;
  let prospectiveConsecutiveBars=0;
  let prospectiveRunOpen=true;
  const latestEpoch=historyRows.length?Number(historyRows[0].continuity_epoch):null;
  for(let i=0;i<historyRows.length;i++){
    if(Number(historyRows[i].continuity_epoch)!==latestEpoch)break;
    if(i>0&&Number(historyRows[i-1].candle_open_ms)-Number(historyRows[i].candle_open_ms)!==FOUR_HOUR_MS)break;
    consecutiveBars++;
    const createdAtMs=Number(historyRows[i].created_at_ms);
    const candleCloseMs=Number(historyRows[i].candle_close_ms);
    const historicalBackfill=Number.isSafeInteger(createdAtMs)&&Number.isSafeInteger(candleCloseMs)&&
      createdAtMs-candleCloseMs>15*60_000;
    if(historicalBackfill)prospectiveRunOpen=false;
    else if(prospectiveRunOpen)prospectiveConsecutiveBars++;
  }
  const candles=historyRows.slice(0,limit).reverse();
  const count=Number(summary?.candle_count||0);
  const latestCloseMs=summary?.latest_close_ms===null?null:Number(summary?.latest_close_ms);
  const latestAgeMs=latestCloseMs===null?null:nowMs-latestCloseMs;
  const fresh=latestAgeMs!==null&&latestAgeMs>=0&&latestAgeMs<=TABDEAL_LOCAL_FOUR_HOUR_POLICY.maximumHistoryStalenessMs;
  const slowTrendReady=prospectiveConsecutiveBars>=SLOW_TREND_BARS&&fresh;
  return {
    provider:"TABDEAL",market:"SPOT",symbol:normalizedSymbol,
    quoteUnit:normalizedSymbol.endsWith("IRT")?"TOMAN":normalizedSymbol.endsWith("USDT")?"USDT":"UNVERIFIED",
    status:slowTrendReady?"ready_for_200_day_local_history":
      count===0?"collecting_no_completed_4h_bars":"collecting_local_4h_history",
    candleCount:count,consecutiveBars,prospectiveConsecutiveBars,
    historicalBackfillBarsInReadWindow:historyRows.filter(row=>{
      const createdAtMs=Number(row.created_at_ms),closeMs=Number(row.candle_close_ms);
      return Number.isSafeInteger(createdAtMs)&&Number.isSafeInteger(closeMs)&&createdAtMs-closeMs>15*60_000;
    }).length,
    requiredBarsFor200DayRegime:SLOW_TREND_BARS,
    firstCandleAt:summary?.first_open_ms?new Date(Number(summary.first_open_ms)).toISOString():null,
    latestCandleAt:summary?.latest_open_ms?new Date(Number(summary.latest_open_ms)).toISOString():null,
    latestClosedAt:latestCloseMs===null?null:new Date(latestCloseMs).toISOString(),
    latestAgeMs,fresh,slowTrendReady,
    candles:candles.map(row=>({
      openTimeMs:Number(row.candle_open_ms),closeTimeMs:Number(row.candle_close_ms),
      open:Number(row.open_price),high:Number(row.high_price),low:Number(row.low_price),close:Number(row.close_price),
      baseVolume:row.base_volume,quoteVolume:row.quote_volume,tradeCount:Number(row.trade_count),
      minuteCount:Number(row.minute_count),tradingMinuteCount:Number(row.trading_minute_count),
      noTradeMinuteCount:Number(row.no_trade_minute_count),continuityEpoch:Number(row.continuity_epoch),
      firstTradeTimeMs:Number(row.first_trade_time_ms),lastTradeTimeMs:Number(row.last_trade_time_ms),
      createdAtMs:Number(row.created_at_ms),
      historicalBackfill:Number.isSafeInteger(Number(row.created_at_ms))&&
        Number(row.created_at_ms)-Number(row.candle_close_ms)>15*60_000
    })),
    execution:{researchOnly:true,paperPromotionAllowed:false,liveTradingEnabled:false,
      exchangeOrdersPlaced:0,fundsMoved:false}
  };
}

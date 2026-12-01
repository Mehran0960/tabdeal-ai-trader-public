const MINUTE_MS=60_000;
const MAX_INTERVAL_MINUTES=1_440;
const MAX_DECIMAL_PLACES=18;
const positive=value=>Number.isFinite(Number(value))&&Number(value)>0;

export const TABDEAL_DUAL_MARKET_TIMEFRAME_INTERVALS=Object.freeze({
  "1h":60,
  "1d":1_440
});

function blocked(reason,extra={}){
  return {status:"blocked",reason,candle:null,...extra};
}

function parseVolume(value){
  const text=String(value??"");
  if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(text))return null;
  const [whole,fraction=""]=text.split(".");
  if(fraction.length>MAX_DECIMAL_PLACES||!Number.isFinite(Number(text)))return null;
  return {text,number:Number(text),whole,fraction};
}
function sumVolumes(rows,key){
  const values=rows.map(row=>parseVolume(row[key]));
  if(values.some(value=>!value))return null;
  const scale=Math.max(0,...values.map(value=>value.fraction.length));
  let total=0n;
  for(const value of values){
    total+=BigInt(value.whole)*(10n**BigInt(scale))+
      BigInt((value.fraction+"0".repeat(scale)).slice(0,scale)||"0");
  }
  const base=10n**BigInt(scale);
  const whole=(total/base).toString();
  const fraction=scale?(total%base).toString().padStart(scale,"0").replace(/0+$/,""):"";
  return fraction?whole+"."+fraction:whole;
}

export function shouldAggregateTabdealHigherTimeframe(event={},nowMs=Date.now(),intervalMinutes=60){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0||
     !Number.isSafeInteger(intervalMinutes)||intervalMinutes<60||
     intervalMinutes>MAX_INTERVAL_MINUTES)return false;
  const raw=Number(event?.scheduledTime);
  const scheduledMs=Number.isFinite(raw)&&raw>0
    ?(raw<1_000_000_000_000?raw*1000:raw):nowMs;
  const intervalMs=intervalMinutes*MINUTE_MS;
  const scheduledMinute=Math.floor(scheduledMs/MINUTE_MS)*MINUTE_MS;
  const delay=nowMs-scheduledMinute;
  return scheduledMinute%intervalMs===0&&delay>=0&&delay<=15*60_000;
}

export function buildTabdealHigherTimeframeCandle(rows,{symbol,windowOpenMs,intervalMinutes}={}){
  const normalizedSymbol=String(symbol??"").trim().toUpperCase();
  if(!/^[A-Z0-9]{4,30}$/.test(normalizedSymbol))return blocked("higher_timeframe_symbol_invalid");
  if(!Number.isSafeInteger(intervalMinutes)||intervalMinutes<60||
     intervalMinutes>MAX_INTERVAL_MINUTES||!Number.isSafeInteger(windowOpenMs)||
     windowOpenMs<=0||windowOpenMs%(intervalMinutes*MINUTE_MS)!==0){
    return blocked("higher_timeframe_window_invalid");
  }
  if(!Array.isArray(rows)||rows.length!==intervalMinutes){
    return blocked("higher_timeframe_minute_coverage_incomplete",{
      expectedMinuteCount:intervalMinutes,actualMinuteCount:Array.isArray(rows)?rows.length:0
    });
  }
  let epoch=null,tradeCount=0,tradingMinuteCount=0,noTradeMinuteCount=0;
  let high=-Infinity,low=Infinity;
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    const expected=windowOpenMs+i*MINUTE_MS;
    const time=Number(row?.minute_open_ms);
    const open=Number(row?.open_price),barHigh=Number(row?.high_price);
    const barLow=Number(row?.low_price),close=Number(row?.close_price);
    const count=Number(row?.trade_count),rowEpoch=Number(row?.continuity_epoch);
    const coverage=String(row?.coverage_status??"");
    const isClosed=Number(row?.is_closed)===1;
    const baseVolume=parseVolume(row?.base_volume),quoteVolume=parseVolume(row?.quote_volume);
    if(time!==expected||!Number.isSafeInteger(time)||!isClosed||
       ![open,barHigh,barLow,close].every(positive)||
       barHigh<Math.max(open,close,barLow)||barLow>Math.min(open,close,barHigh)||
       !Number.isSafeInteger(count)||count<0||
       !Number.isSafeInteger(rowEpoch)||rowEpoch<0||
       !baseVolume||!quoteVolume||!["complete","no_trade"].includes(coverage)){
      return blocked("higher_timeframe_minute_row_invalid",{rowIndex:i});
    }
    if(epoch===null)epoch=rowEpoch;
    if(epoch!==rowEpoch)return blocked("higher_timeframe_continuity_epoch_mismatch",{rowIndex:i});
    if(coverage==="complete"){
      if(count<1||baseVolume.number<=0||quoteVolume.number<=0)
        return blocked("higher_timeframe_traded_minute_invalid",{rowIndex:i});
      tradingMinuteCount++;
    }else{
      if(count!==0||baseVolume.number!==0||quoteVolume.number!==0||
         open!==barHigh||open!==barLow||open!==close)
        return blocked("higher_timeframe_no_trade_minute_invalid",{rowIndex:i});
      noTradeMinuteCount++;
    }
    tradeCount+=count;
    high=Math.max(high,barHigh);
    low=Math.min(low,barLow);
  }
  if(tradingMinuteCount===0||tradeCount===0)
    return blocked("higher_timeframe_window_has_no_trades");
  const baseVolume=sumVolumes(rows,"base_volume");
  const quoteVolume=sumVolumes(rows,"quote_volume");
  if(baseVolume===null||quoteVolume===null)return blocked("higher_timeframe_volume_sum_invalid");
  const first=rows[0],last=rows.at(-1);
  const intervalMs=intervalMinutes*MINUTE_MS;
  return {
    status:"ready",
    reason:"all_native_trade_minutes_contiguous",
    candle:{
      symbol:normalizedSymbol,
      candle_open_ms:windowOpenMs,
      candle_close_ms:windowOpenMs+intervalMs,
      open_price:String(first.open_price),
      high_price:String(Math.max(...rows.map(row=>Number(row.high_price)))),
      low_price:String(Math.min(...rows.map(row=>Number(row.low_price)))),
      close_price:String(last.close_price),
      base_volume:baseVolume,
      quote_volume:quoteVolume,
      trade_count:tradeCount,
      minute_count:intervalMinutes,
      trading_minute_count:tradingMinuteCount,
      no_trade_minute_count:noTradeMinuteCount,
      continuity_epoch:epoch,
      coverage_status:"complete"
    }
  };
}

export async function runTabdealHigherTimeframeAggregation(env,{
  symbol,intervalMinutes,nowMs=Date.now()
}={}){
  const normalized=String(symbol??"").trim().toUpperCase();
  if(!/^[A-Z0-9]{4,30}$/.test(normalized)||
     !Number.isSafeInteger(intervalMinutes)||
     ![60,1_440].includes(intervalMinutes)||
     !Number.isSafeInteger(nowMs)||nowMs<=0){
    return {status:"blocked",reason:"higher_timeframe_request_invalid"};
  }
  const intervalMs=intervalMinutes*MINUTE_MS;
  const windowCloseMs=Math.floor(nowMs/intervalMs)*intervalMs;
  const windowOpenMs=windowCloseMs-intervalMs;
  if(windowOpenMs<=0)return {status:"blocked",reason:"higher_timeframe_window_not_closed"};
  const table=intervalMinutes===60?"tabdeal_spot_candles_1h":"tabdeal_spot_candles_1d";
  const existing=await env.DB.prepare(
    "SELECT candle_open_ms FROM "+table+" WHERE symbol=? AND candle_open_ms=?"
  ).bind(normalized,windowOpenMs).first();
  if(existing)return {status:"already_aggregated",symbol:normalized,intervalMinutes,windowOpenMs};
  const rows=await env.DB.prepare(
    "SELECT minute_open_ms,open_price,high_price,low_price,close_price,base_volume,quote_volume,"+
    "trade_count,continuity_epoch,coverage_status,is_closed "+
    "FROM tabdeal_spot_candles_1m WHERE symbol=? AND minute_open_ms>=? AND minute_open_ms<? "+
    "ORDER BY minute_open_ms ASC"
  ).bind(normalized,windowOpenMs,windowCloseMs).all();
  const built=buildTabdealHigherTimeframeCandle(rows.results||[],{
    symbol:normalized,windowOpenMs,intervalMinutes
  });
  if(built.status!=="ready"){
    return {status:"incomplete",symbol:normalized,intervalMinutes,windowOpenMs,
      reason:built.reason,expectedMinuteCount:built.expectedMinuteCount??intervalMinutes,
      actualMinuteCount:(rows.results||[]).length};
  }
  const c=built.candle;
  const inserted=await env.DB.prepare(
    "INSERT OR IGNORE INTO "+table+" "+
    "(symbol,candle_open_ms,candle_close_ms,open_price,high_price,low_price,close_price,"+
    "base_volume,quote_volume,trade_count,minute_count,trading_minute_count,no_trade_minute_count,"+
    "continuity_epoch,coverage_status,created_at_ms) "+
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(c.symbol,c.candle_open_ms,c.candle_close_ms,c.open_price,c.high_price,c.low_price,
    c.close_price,c.base_volume,c.quote_volume,c.trade_count,c.minute_count,
    c.trading_minute_count,c.no_trade_minute_count,c.continuity_epoch,c.coverage_status,nowMs).run();
  return {status:Number(inserted.meta?.changes||0)===1?"aggregated":"already_aggregated",
    symbol:normalized,intervalMinutes,windowOpenMs,windowCloseMs,
    minuteCount:intervalMinutes,tradingMinuteCount:c.trading_minute_count,
    noTradeMinuteCount:c.no_trade_minute_count,tradeCount:c.trade_count};
}

import {
  buildDualMarketOpportunityReport,
  normalizeDualMarketMinuteHistory,
  DUAL_MARKET_OPPORTUNITY_POLICY
} from "./dual-market-opportunity-engine.js";
import {
  advanceDualMarketPaperPortfolio,
  initializeDualMarketPaperPortfolio,
  readDualMarketPaperPortfolioSummary
} from "./dual-market-paper-portfolio.js";

const API_BASE="https://api1.tabdeal.org/r/api/v1";
const RETENTION_MS=30*24*60*60_000;
const MARKOUT_HORIZONS=Object.freeze([
  {minutes:5,column:"5m"},
  {minutes:15,column:"15m"},
  {minutes:60,column:"60m"}
]);

function isRecord(value){return value!==null&&typeof value==="object"&&!Array.isArray(value);}
function fail(code){throw new Error(code);}

function normalizeIndicativeLocalMarketReferences(value,{nowMs}={}) {
  const unavailable={
    provider:"Arzbin",status:"UNAVAILABLE",capturedAt:null,ageMs:null,
    indicativeOnly:true,affectsTradeDirection:false,fiat:[],gold:[],crypto:[]
  };
  if(!isRecord(value)||value.provider!=="Arzbin"||
     value.indicativeOnly!==true||value.affectsTradeDirection!==false||
     !Number.isSafeInteger(nowMs)||nowMs<=0)return unavailable;
  const capturedAtMs=Date.parse(String(value.capturedAt||""));
  if(!Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0||capturedAtMs>nowMs+5*60_000)return unavailable;
  const ageMs=Math.max(0,nowMs-capturedAtMs);
  const inputStatus=["READY","PARTIAL","STALE","UNAVAILABLE"].includes(value.status)?value.status:"UNAVAILABLE";
  const status=ageMs>2*60*60_000&&inputStatus!=="UNAVAILABLE"?"STALE":inputStatus;
  const safeUrl=raw=>{
    try {
      const url=new URL(String(raw||""));
      return url.protocol==="https:"&&url.hostname==="www.arzbin.com"?url.href:null;
    } catch { return null; }
  };
  const price=raw=>{
    const number=Number(raw);
    return Number.isFinite(number)&&number>0?number:null;
  };
  const rows=(raw,allowed,mapper)=>(Array.isArray(raw)?raw:[]).slice(0,8)
    .filter(isRecord).map(row=>{
      const code=String(row.code||"").trim().toUpperCase();
      const canonicalUrl=safeUrl(row.canonicalUrl);
      if(!allowed.includes(code)||!canonicalUrl)return null;
      return mapper(row,code,canonicalUrl);
    }).filter(Boolean);
  const fiat=rows(value.fiat,["USD","EUR","AED","GBP","TRY"],(row,code,canonicalUrl)=>{
    const buyToman=price(row.buyToman),sellToman=price(row.sellToman);
    return buyToman||sellToman?{code,name:String(row.name||"").slice(0,100),buyToman,sellToman,
      change:String(row.change||"").slice(0,20),canonicalUrl}:null;
  });
  const gold=rows(value.gold,["EMAMI","AZADI","GOLD_GRAM","NIM","ROB"],(row,code,canonicalUrl)=>{
    const buyToman=price(row.buyToman),sellToman=price(row.sellToman);
    return buyToman||sellToman?{code,name:String(row.name||"").slice(0,100),
      category:String(row.category||"").slice(0,20),buyToman,sellToman,
      change:String(row.change||"").slice(0,20),canonicalUrl}:null;
  });
  const crypto=rows(value.crypto,["USDT","BTC","ETH","SOL","XRP","DOGE"],(row,code,canonicalUrl)=>{
    const tomanPrice=price(row.tomanPrice),usdPrice=price(row.usdPrice);
    return tomanPrice||usdPrice?{code,name:String(row.name||"").slice(0,80),tomanPrice,usdPrice,
      change24hPct:Number.isFinite(Number(row.change24hPct))?Number(row.change24hPct):null,
      change7dPct:Number.isFinite(Number(row.change7dPct))?Number(row.change7dPct):null,
      isStale:row.isStale===true,updatedAt:String(row.updatedAt||"").slice(0,40),canonicalUrl}:null;
  });
  return {provider:"Arzbin",status,capturedAt:new Date(capturedAtMs).toISOString(),ageMs,
    indicativeOnly:true,affectsTradeDirection:false,fiat,gold,crypto};
}

function normalizePublicDerivativesContext(value,{nowMs}={}) {
  const provider="Gate.io API v4 public USDT perpetual futures";
  const unavailable={
    provider,status:"UNAVAILABLE",capturedAt:null,ageMs:null,markets:[],
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
  };
  if(!isRecord(value)||value.provider!==provider||
     value.researchOnly!==true||value.affectsTradeDirection!==false||
     value.orderAuthorized!==false||value.liveTradingEnabled!==false||
     !Number.isSafeInteger(nowMs)||nowMs<=0)return unavailable;
  const capturedAtMs=Date.parse(String(value.capturedAt||""));
  if(!Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0||
     capturedAtMs>nowMs+5*60_000)return unavailable;
  const ageMs=Math.max(0,nowMs-capturedAtMs);
  if(ageMs>20*60_000)return {...unavailable,status:"STALE",
    capturedAt:new Date(capturedAtMs).toISOString(),ageMs};
  const allowed=new Set(["BTCUSDT","ETHUSDT","SOLUSDT","ADAUSDT"]);
  const markets=(Array.isArray(value.markets)?value.markets:[]).slice(0,4)
    .filter(isRecord).map(row=>{
      const symbol=String(row.symbol||"").trim().toUpperCase();
      if(!allowed.has(symbol))return null;
      const checks=isRecord(row.checks)?row.checks:{};
      const observed=isRecord(row.observedAtMs)?row.observedAtMs:{};
      const number=(raw)=>raw!==null&&raw!==undefined&&raw!==""&&Number.isFinite(Number(raw))?Number(raw):null;
      const positive=(raw)=>{const n=number(raw);return n!==null&&n>0?n:null;};
      const observedTime=(raw)=>Number.isSafeInteger(raw)&&raw>0&&raw<=nowMs+5*60_000?raw:null;
      const premiumAt=observedTime(observed.premium);
      const oiAt=observedTime(observed.openInterest);
      const takerAt=observedTime(observed.takerRatio);
      const premiumFresh=premiumAt!==null&&nowMs-premiumAt<=20*60_000;
      const oiFresh=oiAt!==null&&nowMs-oiAt<=90*60_000;
      const takerFresh=takerAt!==null&&nowMs-takerAt<=90*60_000;
      const ready=checks.premium===true&&checks.openInterest===true&&
        checks.taker===true&&checks.oiHistory===true&&premiumFresh&&oiFresh&&takerFresh&&row.status==="READY";
      return {
        symbol,status:ready?"READY":"PARTIAL",
        fundingRate:number(row.fundingRate),
        markPrice:positive(row.markPrice),
        indexPrice:positive(row.indexPrice),
        nextFundingTimeMs:Number.isSafeInteger(row.nextFundingTimeMs)?row.nextFundingTimeMs:null,
        markIndexBasisBps:number(row.markIndexBasisBps),
        openInterestContracts:positive(row.openInterestContracts),
        openInterestValueUsd:positive(row.openInterestValueUsd),
        openInterestValue1hChangePct:number(row.openInterestValue1hChangePct),
        takerBuySellRatio:positive(row.takerBuySellRatio),
        takerLongSize:positive(row.takerLongSize),
        takerShortSize:positive(row.takerShortSize),
        checks:{
          premium:checks.premium===true&&premiumFresh,
          openInterest:checks.openInterest===true&&oiFresh,
          taker:checks.taker===true&&takerFresh,
          oiHistory:checks.oiHistory===true&&oiFresh
        },
        observedAtMs:{
          premium:premiumAt,
          openInterest:oiAt,
          takerRatio:takerAt
        }
      };
    }).filter(Boolean);
  const readyCount=markets.filter(row=>row.status==="READY").length;
  const inputStatus=["READY","PARTIAL","UNAVAILABLE"].includes(value.status)?value.status:"UNAVAILABLE";
  const status=inputStatus==="READY"&&readyCount===0
    ?(markets.length?"PARTIAL":"UNAVAILABLE")
    :inputStatus==="READY"&&readyCount<markets.length?"PARTIAL":inputStatus;
  return {
    provider,status,capturedAt:new Date(capturedAtMs).toISOString(),ageMs,
    markets,researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
  };
}

export function normalizeTabdealMacroResearchContext(value,{nowMs=Date.now()}={}) {
  const unavailable=(reason)=>({
    status:"UNAVAILABLE",reason,capturedAt:null,ageMs:null,
    globalRegime:"UNCONFIRMED",summaryFa:"",events:[],upcomingEvents:[],
    historicalEventStudy:null,
    localMarketReferences:normalizeIndicativeLocalMarketReferences(null,{nowMs}),
    cryptoDerivatives:normalizePublicDerivativesContext(null,{nowMs}),
    sourceHealthSummary:{freshPrimary:0,freshAggregated:0,successful:0},
    researchOnly:true,affectsTradeDirection:false,
    orderAuthorized:false,liveTradingEnabled:false
  });
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)return unavailable("invalid_clock");
  if(!isRecord(value))return unavailable("missing_shared_context");
  const safeAuthority=value.researchOnly===true&&
    value.affectsTradeDirection===false&&value.orderAuthorized===false&&
    value.liveTradingEnabled===false;
  if(!safeAuthority)return unavailable("macro_authority_contract_rejected");
  const capturedAtMs=Date.parse(String(value.capturedAt||""));
  if(!Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0)return unavailable("macro_timestamp_missing");
  const rawAgeMs=nowMs-capturedAtMs;
  if(rawAgeMs < -5*60_000)return unavailable("macro_timestamp_in_future");
  const ageMs=Math.max(0,rawAgeMs);
  const recent=ageMs<=30*60_000;
  const fresh=recent&&value.status==="RESEARCH_CONTEXT_READY";
  const safeEvents=Array.isArray(value.events)?value.events.slice(0,3).filter(isRecord).map(event=>({
    category:String(event.category||"OTHER").slice(0,40),
    horizon:String(event.horizon||"UNSPECIFIED").slice(0,24),
    headline:String(event.headline||"").slice(0,220),
    evidenceStatus:String(event.evidenceStatus||"UNCONFIRMED").slice(0,60),
    impactStatus:String(event.impactStatus||"HYPOTHESIS_ONLY_NOT_MARKET_CONFIRMED").slice(0,80),
    impacts:isRecord(event.impacts)?{
      gold:String(event.impacts.gold||"UNCERTAIN").slice(0,20),
      oil:String(event.impacts.oil||"UNCERTAIN").slice(0,20),
      usd:String(event.impacts.usd||"UNCERTAIN").slice(0,20),
      riskAssets:String(event.impacts.riskAssets||"UNCERTAIN").slice(0,20),
      crypto:String(event.impacts.crypto||"UNCERTAIN").slice(0,20)
    }:null
  })).filter(event=>event.headline):[];
  // Fresh, degraded context may still inform research; it never sets a regime or grants execution.
  const safeEventsForDisplay=recent?safeEvents:[];
  const upcoming=Array.isArray(value.upcomingEvents)?value.upcomingEvents.slice(0,3).filter(isRecord).map(event=>({
    name:String(event.name||"").slice(0,140),
    category:String(event.category||"OTHER").slice(0,40),
    country:String(event.country||"").slice(0,8),
    scheduledDate:String(event.scheduledDate||"").slice(0,20),
    scheduledAtMs:Number.isSafeInteger(event.scheduledAtMs)?event.scheduledAtMs:null,
    timeZone:String(event.timeZone||"").slice(0,60),
    timePrecision:String(event.timePrecision||"DATE_ONLY").slice(0,20)
  })).filter(event=>event.name&&event.scheduledDate):[];
  const sourceSummary=isRecord(value.sourceHealthSummary)?{
    freshPrimary:Math.max(0,Number(value.sourceHealthSummary.freshPrimary)||0),
    freshAggregated:Math.max(0,Number(value.sourceHealthSummary.freshAggregated)||0),
    successful:Math.max(0,Number(value.sourceHealthSummary.successful)||0)
  }:{freshPrimary:0,freshAggregated:0,successful:0};

  const historyRaw=isRecord(value.historicalEventStudy)?value.historicalEventStudy:null;
  const historyAtMs=historyRaw?.generatedAt?Date.parse(String(historyRaw.generatedAt)):NaN;
  const historyAgeMs=Number.isFinite(historyAtMs)?nowMs-historyAtMs:NaN;
  const historicalEventStudy=historyRaw && Number.isFinite(historyAgeMs) &&
    historyAgeMs>=-5*60_000 && historyAgeMs<=24*60*60_000 ? {
      status:historyRaw.status==="DESCRIPTIVE_READY"?"DESCRIPTIVE_READY":
        historyRaw.status==="UNAVAILABLE"?"UNAVAILABLE":"INSUFFICIENT_SAMPLE",
      generatedAt:new Date(historyAtMs).toISOString(),
      ageMs:Math.max(0,historyAgeMs),
      lookbackDays:Math.max(0,Number(historyRaw.lookbackDays)||0),
      eligibleEventCount:Math.max(0,Number(historyRaw.eligibleEventCount)||0),
      independentlyCorroboratedEventCount:Math.max(0,Number(historyRaw.independentlyCorroboratedEventCount)||0),
      marketObservationCount:Math.max(0,Number(historyRaw.marketObservationCount)||0),
      minimumSampleSize:Math.max(2,Number(historyRaw.minimumSampleSize)||20),
      groups:(Array.isArray(historyRaw.groups)?historyRaw.groups:[]).slice(0,12)
        .filter(isRecord).map(group=>({
          category:String(group.category||"OTHER").slice(0,40),
          symbol:String(group.symbol||"").slice(0,40),
          horizonSessions:Math.max(1,Number(group.horizonSessions)||1),
          sampleCount:Math.max(0,Number(group.sampleCount)||0),
          meanReturnBps:group.meanReturnBps!=null&&Number.isFinite(Number(group.meanReturnBps))?Number(group.meanReturnBps):null,
          medianReturnBps:group.medianReturnBps!=null&&Number.isFinite(Number(group.medianReturnBps))?Number(group.medianReturnBps):null,
          positiveRatePct:group.positiveRatePct!=null&&Number.isFinite(Number(group.positiveRatePct))?Number(group.positiveRatePct):null,
          p25ReturnBps:group.p25ReturnBps!=null&&Number.isFinite(Number(group.p25ReturnBps))?Number(group.p25ReturnBps):null,
          p75ReturnBps:group.p75ReturnBps!=null&&Number.isFinite(Number(group.p75ReturnBps))?Number(group.p75ReturnBps):null,
          sampleStatus:group.sampleStatus==="DESCRIPTIVE_ONLY"?"DESCRIPTIVE_ONLY":"INSUFFICIENT_SAMPLE"
        })).filter(group=>group.symbol),
      recentEvents:(Array.isArray(historyRaw.recentEvents)?historyRaw.recentEvents:[]).slice(0,4)
        .filter(isRecord).map(event=>({
          category:String(event.category||"OTHER").slice(0,40),
          headline:String(event.headline||"").slice(0,180),
          publisherCount:Math.max(0,Number(event.publisherCount)||0),
          evidenceStatus:String(event.evidenceStatus||"UNCONFIRMED").slice(0,40)
        })).filter(event=>event.headline),
      researchOnly:true,
      affectsTradeDirection:false,
      forecastAuthorized:false,
      tradeAuthority:false
    } : null;
  return {
    status:fresh?"RESEARCH_CONTEXT_READY":"DEGRADED",
    reason:fresh?null:(ageMs>30*60_000?"macro_context_stale":"macro_context_not_ready"),
    capturedAt:new Date(capturedAtMs).toISOString(),
    ageMs,
    globalRegime:fresh?String(value.globalRegime||"UNCONFIRMED").slice(0,24):"UNCONFIRMED",
    summaryFa:recent?String(value.summaryFa||"").slice(0,600):"",
    analysisStatus:String(value.analysisStatus||"NOT_AVAILABLE").slice(0,40),
    analysisAvailable:value.analysisAvailable===true,
    recentHeadlines:recent && Array.isArray(value.recentHeadlines)
      ? value.recentHeadlines.slice(0,6).filter(isRecord).map(row=>({
          title:String(row.title||"").slice(0,220),
          source:String(row.source||"").slice(0,80),
          url:String(row.url||"").slice(0,500),
          publishedAtMs:Number.isSafeInteger(row.publishedAtMs)?row.publishedAtMs:null,
          capturedAtMs:Number.isSafeInteger(row.capturedAtMs)?row.capturedAtMs:null
        })).filter(row=>row.title)
      : [],
    events:safeEventsForDisplay,
    upcomingEvents:recent?upcoming:[],
    historicalEventStudy,
    localMarketReferences:normalizeIndicativeLocalMarketReferences(value.localMarketReferences,{nowMs}),
    cryptoDerivatives:normalizePublicDerivativesContext(value.cryptoDerivatives,{nowMs}),
    sourceHealthSummary:sourceSummary,
    researchOnly:true,affectsTradeDirection:false,
    orderAuthorized:false,liveTradingEnabled:false
  };
}

function normalizeSymbols(values){
  if(!Array.isArray(values)) return [];
  return [...new Set(values.map(value=>String(value??"").trim().toUpperCase())
    .filter(symbol=>/^[A-Z0-9]{2,26}(?:USDT|IRT)$/.test(symbol)&&symbol!=="USDTIRT"))].slice(0,20);
}
export async function getJson(url,fetchImpl=fetch,timeoutMs=8_000){
  // Workers does not accept redirect:"error" unless an opt-in compatibility
  // flag is enabled. Manual mode keeps the request fail-closed without
  // following a redirect to an unexpected host.
  const response=await fetchImpl(url,{
    method:"GET",headers:{accept:"application/json"},redirect:"manual",
    signal:AbortSignal.timeout(timeoutMs)
  });
  if(!response?.ok) fail("dual_market_public_get_http_"+(Number(response?.status)||0));
  return response.json();
}
function rowsFromExchangeInfo(payload){
  if(Array.isArray(payload)) return payload;
  if(isRecord(payload)&&Array.isArray(payload.symbols)) return payload.symbols;
  fail("dual_market_exchange_info_schema_invalid");
}
function marketLookup(rows,symbol){
  const matches=rows.filter(row=>isRecord(row)&&String(row.symbol||"").toUpperCase()===symbol);
  return matches.length===1?matches[0]:null;
}
async function readSymbolInputs(env,symbol,market,nowMs,fetchImpl){
  const higherSelect=
    "SELECT candle_open_ms,candle_close_ms,open_price,high_price,low_price,close_price,"+
    "base_volume,quote_volume,trade_count,minute_count,trading_minute_count,"+
    "continuity_epoch,coverage_status FROM ";
  const [candles,state,bookResult,hourly,fourHourly,daily]=await Promise.all([
    env.DB.prepare(
      "SELECT minute_open_ms,open_price,high_price,low_price,close_price,base_volume,quote_volume,"+
      "trade_count,continuity_epoch,coverage_status,is_closed "+
      "FROM tabdeal_spot_candles_1m WHERE symbol=? AND is_closed=1 "+
      "ORDER BY minute_open_ms DESC LIMIT ?"
    ).bind(symbol,DUAL_MARKET_OPPORTUNITY_POLICY.maximumMinuteBars).all(),
    env.DB.prepare(
      "SELECT last_successful_poll_at_ms,last_trade_time_ms,last_poll_status,continuity_epoch "+
      "FROM tabdeal_spot_trade_state WHERE symbol=?"
    ).bind(symbol).first(),
    // A book outage must not discard the local candle history needed to
    // manage an already-open Paper position. Missing books only block entries.
    getJson(API_BASE+"/depth?symbol="+encodeURIComponent(symbol)+"&limit=100",fetchImpl)
      .then(payload=>({payload,receivedAtMs:Date.now()}))
      .catch(()=>({payload:null,receivedAtMs:0})),
    env.DB.prepare(higherSelect+"tabdeal_spot_candles_1h WHERE symbol=? ORDER BY candle_open_ms DESC LIMIT 120")
      .bind(symbol).all(),
    env.DB.prepare(
      "SELECT candle_open_ms,candle_close_ms,open_price,high_price,low_price,close_price,"+
      "base_volume,quote_volume,trade_count,minute_count,trading_minute_count,"+
      "continuity_epoch,coverage_status FROM tabdeal_spot_candles_4h "+
      "WHERE symbol=? ORDER BY candle_open_ms DESC LIMIT 120"
    ).bind(symbol).all(),
    env.DB.prepare(higherSelect+"tabdeal_spot_candles_1d WHERE symbol=? ORDER BY candle_open_ms DESC LIMIT 120")
      .bind(symbol).all()
  ]);
  return {
    minuteBars:[...(candles.results||[])].reverse(),
    timeframeBarsByName:{
      "1h":[...(hourly.results||[])].reverse(),
      "4h":[...(fourHourly.results||[])].reverse(),
      "1d":[...(daily.results||[])].reverse()
    },
    tradeState:state,
    orderBook:bookResult.payload,
    bookReceivedAtMs:bookResult.receivedAtMs
  };
}

function findFutureTradeBar(bars,targetCloseMs,maxDelayMs=15*60_000){
  for(const row of bars){
    const closeMs=Number(row.minute_open_ms)+60_000;
    if(closeMs<targetCloseMs) continue;
    if(closeMs>targetCloseMs+maxDelayMs) return null;
    if(row.coverage_status==="complete"&&Number(row.trade_count)>=1&&Number(row.close_price)>0)
      return {closeMs,closePrice:Number(row.close_price)};
  }
  return null;
}
export function calculateDualMarketForwardMarkout({
  signalAtMs,horizonMinutes,entryPrice,frictionBps,minuteBars,maxDelayMs=15*60_000
}={}){
  if(!Number.isSafeInteger(signalAtMs)||signalAtMs<=0||
     !Number.isSafeInteger(horizonMinutes)||horizonMinutes<1||
     !Number.isFinite(Number(entryPrice))||Number(entryPrice)<=0||
     !Number.isFinite(Number(frictionBps))||Number(frictionBps)<0||
     !Array.isArray(minuteBars)||!Number.isSafeInteger(maxDelayMs)||maxDelayMs<0)
    return {status:"blocked",reason:"forward_markout_input_invalid"};
  const targetCloseMs=signalAtMs+horizonMinutes*60_000;
  const exit=findFutureTradeBar(minuteBars,targetCloseMs,maxDelayMs);
  if(!exit)return {status:"pending",targetCloseMs};
  const grossBps=(exit.closePrice/Number(entryPrice)-1)*10_000;
  return {status:"ready",targetCloseMs,closeMs:exit.closeMs,closePrice:exit.closePrice,
    actualElapsedMs:exit.closeMs-signalAtMs,grossBps,netBps:grossBps-Number(frictionBps)};
}

async function updateForwardMarkouts(env,symbol,minuteBars,nowMs){
  const pending=await env.DB.prepare(
    "SELECT signal_id,signal_at_ms,entry_price,friction_bps,"+
    "markout_5m_net_bps,markout_15m_net_bps,markout_60m_net_bps "+
    "FROM tabdeal_dual_market_opportunity_signals WHERE symbol=? "+
    "AND (markout_5m_net_bps IS NULL OR markout_15m_net_bps IS NULL OR markout_60m_net_bps IS NULL) "+
    "ORDER BY signal_at_ms DESC LIMIT 25"
  ).bind(symbol).all();
  const statements=[];
  for(const row of pending.results||[]){
    const entry=Number(row.entry_price),signalAt=Number(row.signal_at_ms),friction=Number(row.friction_bps);
    if(!Number.isSafeInteger(signalAt)||!Number.isSafeInteger(signalAt+60_000)||
       !Number.isFinite(entry)||entry<=0||!Number.isFinite(friction)||friction<0) continue;
    const assignments=[],values=[];
    for(const horizon of MARKOUT_HORIZONS){
      const column="markout_"+horizon.column+"_net_bps";
      if(row[column]!==null&&row[column]!==undefined) continue;
      const target=signalAt+horizon.minutes*60_000;
      if(nowMs<target) continue;
      const markout=calculateDualMarketForwardMarkout({
        signalAtMs:signalAt,horizonMinutes:horizon.minutes,entryPrice:entry,
        frictionBps:friction,minuteBars
      });
      if(markout.status!=="ready") continue;
      assignments.push("markout_"+horizon.column+"_close_price=?");
      values.push(markout.closePrice);
      assignments.push("markout_"+horizon.column+"_actual_elapsed_ms=?");
      values.push(markout.actualElapsedMs);
      assignments.push("markout_"+horizon.column+"_gross_bps=?");
      values.push(markout.grossBps);
      assignments.push(column+"=?");
      values.push(markout.netBps);
    }
    if(!assignments.length) continue;
    assignments.push("updated_at_ms=?");values.push(nowMs);
    values.push(row.signal_id);
    statements.push(env.DB.prepare(
      "UPDATE tabdeal_dual_market_opportunity_signals SET "+assignments.join(",")+
      " WHERE signal_id=?"
    ).bind(...values));
  }
  if(statements.length) await env.DB.batch(statements);
  return statements.length;
}

export async function runTabdealDualMarketOpportunityScan(env,{
  symbols=[],nowMs=Date.now(),fetchImpl=fetch,macroContext=null
}={}){
  const suppliedSymbols=normalizeSymbols(symbols);
  const killSwitchActive=String(env?.TABDEAL_DUAL_MARKET_KILL_SWITCH??"").trim().toLowerCase()==="true";
  if(!Number.isSafeInteger(nowMs)||nowMs<=0||!suppliedSymbols.length)
    return {status:"blocked",reason:"dual_market_scan_clock_or_symbol_list_invalid",
      execution:{paperOnly:true,liveTradingEnabled:false,exchangeOrdersCreated:0,fundsMoved:false}};

  // Read an existing state before building the universe so an open symbol
  // remains managed even if it leaves the current watchlist. Do not initialize
  // cross-quote equity with a guessed USDT/IRT conversion rate.
  const priorStateRow=await env.DB.prepare(
    "SELECT state_json FROM tabdeal_dual_market_paper_state WHERE portfolio_id=?"
  ).bind("tabdeal-dual-market-paper-v1").first();
  let priorPaperState=null;
  try {
    priorPaperState=priorStateRow?.state_json?JSON.parse(priorStateRow.state_json):null;
  } catch {
    fail("dual_market_paper_state_json_invalid");
  }
  if(priorPaperState && (priorPaperState.schemaVersion!==1 ||
      priorPaperState.portfolioId!=="tabdeal-dual-market-paper-v1")) {
    fail("dual_market_paper_state_identity_invalid");
  }
  const normalized=normalizeSymbols([...suppliedSymbols,priorPaperState?.position?.symbol]);

  // Tabdeal does not list a USDTIRT Spot market. The engine derives a conservative
  // synthetic valuation bridge from matched BTC/ETH Spot pairs.
  const exchangeInfo=await getJson(API_BASE+"/exchangeInfo",fetchImpl);
  const marketRows=rowsFromExchangeInfo(exchangeInfo);
  const markets=normalized.map(symbol=>marketLookup(marketRows,symbol)).filter(Boolean);
  const batches=[];
  for(let i=0;i<normalized.length;i+=4) batches.push(normalized.slice(i,i+4));
  const marketDataBySymbol={};
  for(const batch of batches){
    const results=await Promise.allSettled(batch.map(async symbol=>{
      const market=marketLookup(marketRows,symbol);
      if(!market) return null;
      return [symbol,await readSymbolInputs(env,symbol,market,nowMs,fetchImpl)];
    }));
    for(const result of results){
      if(result.status==="fulfilled"&&Array.isArray(result.value))
        marketDataBySymbol[result.value[0]]=result.value[1];
    }
  }
  const scanAtMs=Date.now();
  const report=buildDualMarketOpportunityReport({
    markets,marketDataBySymbol,usdtIrtBook:null,
    usdtIrtBookReceivedAtMs:null,nowMs:scanAtMs
  });
  report.sharedMacroContext=normalizeTabdealMacroResearchContext(macroContext,{nowMs:scanAtMs});
  report.scanCadenceMinutes=5;
  report.killSwitchActive=killSwitchActive;
  report.execution.killSwitchActive=killSwitchActive;
  report.scannedSymbols=normalized;
  report.unavailableSymbols=normalized.filter(symbol=>!marketDataBySymbol[symbol]);
  report.forwardPaper={
    mode:"depth_walk_virtual_portfolio_with_forward_trade_candle_management",
    notionalPortfolioExecution:true,
    note:"Virtual depth-walk entries and OHLC-triggered exits are estimates, not exchange orders or exchange fills."
  };

  const capturedAtMs=Date.now();
  // Seed virtual USDT + Toman equity only from the fresh synthetic matched-pair
  // bridge included in this scan. Until then discovery continues but Paper
  // allocation remains blocked rather than inventing a conversion price.
  const conservativeFxRate=Number(report.fxBridge?.bestAsk??report.fxBridge?.midIrtPerUsdt);
  if(!priorPaperState && report.fxBridge?.usable===true &&
      Number.isFinite(conservativeFxRate) && conservativeFxRate>0) {
    priorPaperState=await initializeDualMarketPaperPortfolio(
      env,capturedAtMs,conservativeFxRate
    );
  }
  const snapshotId="dual-market-v1:"+Math.floor(capturedAtMs/300_000);
  const snapshotInsert=await env.DB.prepare(
    "INSERT OR REPLACE INTO tabdeal_dual_market_opportunity_snapshots "+
    "(snapshot_id,generated_at_ms,evaluated_market_count,candidate_count,paper_eligible_count,report_json) "+
    "VALUES (?,?,?,?,?,?)"
  ).bind(snapshotId,capturedAtMs,report.universe.evaluatedMarketCount,
    report.topCandidates.length,report.paperEligibleCount,JSON.stringify(report)).run();

  const signalStatements=[];
  for(const candidate of report.topCandidates){
    if(!candidate.symbol||candidate.family==="cross_quote_arbitrage_watch") continue;
    const data=marketDataBySymbol[candidate.symbol];
    const book=data?.orderBook;
    const bestAsk=Number(book?.asks?.[0]?.[0]);
    if(!Number.isFinite(bestAsk)||bestAsk<=0) continue;
    const signalId=[candidate.symbol,candidate.family,candidate.timeframe,candidate.signalAtMs].join(":");
    signalStatements.push(env.DB.prepare(
      "INSERT OR IGNORE INTO tabdeal_dual_market_opportunity_signals "+
      "(signal_id,symbol,base_asset,quote_asset,quote_unit,strategy_family,timeframe,signal_at_ms,"+
      "entry_price,observed_move_bps,friction_bps,rank_score,paper_eligible,blockers_json,created_at_ms,updated_at_ms) "+
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(signalId,candidate.symbol,candidate.baseAsset,candidate.quoteAsset,candidate.quoteUnit,
      candidate.family,candidate.timeframe,candidate.signalAtMs,bestAsk,candidate.observedMoveBps,
      candidate.estimatedRoundTripFrictionBps,candidate.rankScore,candidate.paperEligible?1:0,
      JSON.stringify(candidate.blockers),capturedAtMs,capturedAtMs));
  }
  if(signalStatements.length) await env.DB.batch(signalStatements);
  let markoutsUpdated=0;
  for(const symbol of normalized){
    const data=marketDataBySymbol[symbol];
    if(!data) continue;
    markoutsUpdated+=await updateForwardMarkouts(env,symbol,data.minuteBars,capturedAtMs);
  }

  const historiesBySymbol={};
  const booksBySymbol={};
  for(const symbol of normalized){
    const data=marketDataBySymbol[symbol];
    if(!data) continue;
    historiesBySymbol[symbol]=normalizeDualMarketMinuteHistory(data.minuteBars,{
      nowMs:capturedAtMs,limit:DUAL_MARKET_OPPORTUNITY_POLICY.maximumMinuteBars
    });
    booksBySymbol[symbol]=data.orderBook;
  }

  const candidate=priorPaperState?.position?null:priorPaperState
    ?(report.topCandidates.find(row=>row.paperEligible===true&&
      historiesBySymbol[row.symbol]?.status==="ready")??null)
    :null;
  const lockToken=crypto.randomUUID();
  await env.DB.prepare(
    "UPDATE tabdeal_dual_market_paper_state SET lease_token=?,lease_until_ms=?,updated_at_ms=? "+
    "WHERE portfolio_id=? AND lease_until_ms<=?"
  ).bind(lockToken,capturedAtMs+45_000,capturedAtMs,"tabdeal-dual-market-paper-v1",capturedAtMs).run();
  const locked=await env.DB.prepare(
    "SELECT state_json FROM tabdeal_dual_market_paper_state WHERE portfolio_id=? AND lease_token=?"
  ).bind("tabdeal-dual-market-paper-v1",lockToken).first();

  let paperUpdate=priorPaperState
    ?{status:"skipped_lock_held",reason:"dual_market_paper_lease_held",events:[],state:null}
    :{status:"blocked",reason:"fresh_usdt_irt_bridge_required_for_initial_equity",events:[],state:null};
  let paperCommitted=false;
  if(locked?.state_json){
    try{
      const paperState=JSON.parse(locked.state_json);
      paperUpdate=advanceDualMarketPaperPortfolio(paperState,{
        historiesBySymbol,booksBySymbol,fxBridge:report.fxBridge,
        candidate,nowMs:capturedAtMs,killSwitch:killSwitchActive
      });
      const statements=[
        env.DB.prepare(
          "UPDATE tabdeal_dual_market_paper_state SET state_json=?,updated_at_ms=? "+
          "WHERE portfolio_id=? AND lease_token=?"
        ).bind(JSON.stringify(paperUpdate.state),capturedAtMs,
          "tabdeal-dual-market-paper-v1",lockToken)
      ];
      for(const event of paperUpdate.events){
        statements.push(env.DB.prepare(
          "INSERT OR IGNORE INTO tabdeal_dual_market_paper_events "+
          "(event_id,portfolio_id,symbol,quote_asset,side,event_at_ms,candle_open_ms,quantity,"+
          "average_price,quote_notional,fee_paid,realized_pnl_quote,reason,metadata_json) "+
          "SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS "+
          "(SELECT 1 FROM tabdeal_dual_market_paper_state WHERE portfolio_id=? AND lease_token=?)"
        ).bind(event.eventId,"tabdeal-dual-market-paper-v1",event.symbol,event.quoteAsset,
          event.side,event.eventAtMs,event.candleOpenMs,event.quantity,event.averagePrice,
          event.quoteNotional,event.feePaid,event.realizedPnlQuote,event.reason,
          JSON.stringify(event.metadata),"tabdeal-dual-market-paper-v1",lockToken));
      }
      statements.push(env.DB.prepare(
        "UPDATE tabdeal_dual_market_paper_state SET lease_token=NULL,lease_until_ms=0 "+
        "WHERE portfolio_id=? AND lease_token=?"
      ).bind("tabdeal-dual-market-paper-v1",lockToken));
      const commitResults=await env.DB.batch(statements);
      if(!Array.isArray(commitResults)||Number(commitResults[0]?.meta?.changes||0)!==1)
        fail("dual_market_paper_lease_lost_before_commit");
      paperCommitted=true;
    }finally{
      if(!paperCommitted){
        await env.DB.prepare(
          "UPDATE tabdeal_dual_market_paper_state SET lease_token=NULL,lease_until_ms=0,updated_at_ms=? "+
          "WHERE portfolio_id=? AND lease_token=?"
        ).bind(Date.now(),"tabdeal-dual-market-paper-v1",lockToken).run().catch(()=>{});
      }
    }
  }

  if(new Date(capturedAtMs).getUTCHours()===0&&new Date(capturedAtMs).getUTCMinutes()<5){
    await env.DB.batch([
      env.DB.prepare("DELETE FROM tabdeal_dual_market_opportunity_snapshots WHERE generated_at_ms<?")
        .bind(capturedAtMs-7*24*60*60_000),
      env.DB.prepare("DELETE FROM tabdeal_dual_market_opportunity_signals WHERE signal_at_ms<?")
        .bind(capturedAtMs-RETENTION_MS)
    ]);
  }
  return {
    status:report.status,
    snapshotId,
    evaluatedMarketCount:report.universe.evaluatedMarketCount,
    candidateCount:report.topCandidates.length,
    paperEligibleCount:report.paperEligibleCount,
    signalRowsInserted:signalStatements.length,
    forwardMarkoutsUpdated:markoutsUpdated,
    paperPortfolioUpdate:{
      status:paperUpdate.status,reason:paperUpdate.reason??null,
      eventsRecorded:paperUpdate.events?.length??0,
      candidateSymbol:candidate?.symbol??null
    },
    report,
    snapshotRowsChanged:Number(snapshotInsert.meta?.changes||0),
    execution:report.execution
  };
}

function summarizeDualMarketForwardHorizon(row,horizon){
  const count=Number(row["marked_"+horizon]||0);
  const positiveCount=Number(row["wins_"+horizon]||0);
  const averageGross=row["avg_"+horizon+"_gross_bps"];
  const averageNet=row["avg_"+horizon+"_net_bps"];
  const averageElapsed=row["avg_"+horizon+"_elapsed_ms"];
  const averageNetPerHour=row["avg_"+horizon+"_net_bps_per_hour"];
  return {
    count,
    averageGrossBps:averageGross===null||averageGross===undefined?null:Number(averageGross),
    averageNetBps:averageNet===null||averageNet===undefined?null:Number(averageNet),
    averageActualElapsedMs:averageElapsed===null||averageElapsed===undefined?null:Number(averageElapsed),
    averageNetBpsPerElapsedHour:averageNetPerHour===null||averageNetPerHour===undefined
      ?null:Number(averageNetPerHour),
    netPositiveCount:positiveCount,
    netPositiveRatePct:count?positiveCount/count*100:null
  };
}

export async function readTabdealDualMarketOpportunitySummary(env){
  const [snapshot,groups,recent,paperPortfolio]=await Promise.all([
    env.DB.prepare(
      "SELECT generated_at_ms,report_json FROM tabdeal_dual_market_opportunity_snapshots "+
      "ORDER BY generated_at_ms DESC LIMIT 1"
    ).first(),
    env.DB.prepare(
      "SELECT quote_asset,strategy_family,timeframe,COUNT(*) AS signal_count,"+
      "SUM(CASE WHEN paper_eligible=1 THEN 1 ELSE 0 END) AS paper_eligible_count,"+
      "AVG(observed_move_bps) AS avg_observed_move_bps,AVG(friction_bps) AS avg_friction_bps,"+
      "COUNT(markout_5m_net_bps) AS marked_5m,AVG(markout_5m_gross_bps) AS avg_5m_gross_bps,"+
      "AVG(markout_5m_net_bps) AS avg_5m_net_bps,AVG(markout_5m_actual_elapsed_ms) AS avg_5m_elapsed_ms,"+
      "AVG(CASE WHEN markout_5m_net_bps IS NOT NULL AND markout_5m_actual_elapsed_ms>0 "+
      "THEN markout_5m_net_bps*3600000.0/markout_5m_actual_elapsed_ms END) AS avg_5m_net_bps_per_hour,"+
      "SUM(CASE WHEN markout_5m_net_bps>0 THEN 1 ELSE 0 END) AS wins_5m,"+
      "COUNT(markout_15m_net_bps) AS marked_15m,AVG(markout_15m_gross_bps) AS avg_15m_gross_bps,"+
      "AVG(markout_15m_net_bps) AS avg_15m_net_bps,AVG(markout_15m_actual_elapsed_ms) AS avg_15m_elapsed_ms,"+
      "AVG(CASE WHEN markout_15m_net_bps IS NOT NULL AND markout_15m_actual_elapsed_ms>0 "+
      "THEN markout_15m_net_bps*3600000.0/markout_15m_actual_elapsed_ms END) AS avg_15m_net_bps_per_hour,"+
      "SUM(CASE WHEN markout_15m_net_bps>0 THEN 1 ELSE 0 END) AS wins_15m,"+
      "COUNT(markout_60m_net_bps) AS marked_60m,AVG(markout_60m_gross_bps) AS avg_60m_gross_bps,"+
      "AVG(markout_60m_net_bps) AS avg_60m_net_bps,AVG(markout_60m_actual_elapsed_ms) AS avg_60m_elapsed_ms,"+
      "AVG(CASE WHEN markout_60m_net_bps IS NOT NULL AND markout_60m_actual_elapsed_ms>0 "+
      "THEN markout_60m_net_bps*3600000.0/markout_60m_actual_elapsed_ms END) AS avg_60m_net_bps_per_hour,"+
      "SUM(CASE WHEN markout_60m_net_bps>0 THEN 1 ELSE 0 END) AS wins_60m "+
      "FROM tabdeal_dual_market_opportunity_signals GROUP BY quote_asset,strategy_family,timeframe"
    ).all(),
    env.DB.prepare(
      "SELECT signal_id,symbol,quote_asset,quote_unit,strategy_family,timeframe,signal_at_ms,"+
      "observed_move_bps,friction_bps,rank_score,paper_eligible,"+
      "markout_5m_gross_bps,markout_5m_net_bps,"+
      "markout_15m_gross_bps,markout_15m_net_bps,"+
      "markout_60m_gross_bps,markout_60m_net_bps FROM tabdeal_dual_market_opportunity_signals "+
      "ORDER BY signal_at_ms DESC LIMIT 25"
    ).all(),
    readDualMarketPaperPortfolioSummary(env)
  ]);
  let report=null;
  try { report=snapshot?.report_json?JSON.parse(snapshot.report_json):null; } catch {}
  return {
    provider:"TABDEAL",
    market:"SPOT",
    engine:DUAL_MARKET_OPPORTUNITY_POLICY.version,
    status:report?"running":"waiting_for_first_scan",
    generatedAt:snapshot?.generated_at_ms?new Date(Number(snapshot.generated_at_ms)).toISOString():null,
    summary:report?{
      evaluatedMarkets:report.universe?.evaluatedMarketCount??0,
      candidates:report.topCandidates?.length??0,
      paperEligible:report.paperEligibleCount??0,
      liveEligible:0,
      fxBridge:report.fxBridge??null,
      timeframeCoverage:report.timeframeCoverage??{},
      regimeSummary:report.regimeSummary??null,
      marketRegimes:report.marketRegimes??[],
      signalFamilyCounts:report.signalFamilyCounts??{},
      quoteGroups:report.universe?.byQuoteAsset??{}
    }:null,
    topCandidates:report?.topCandidates??[],
    timeframeCoverage:report?.timeframeCoverage??{},
    methodologyLimitations:report?.limitations??[],
    performanceByFamily:(groups.results||[]).map(row=>({
      quoteAsset:row.quote_asset,
      quoteUnit:row.quote_asset==="IRT"?"TOMAN":row.quote_asset,
      family:row.strategy_family,
      timeframe:row.timeframe,
      signalCount:Number(row.signal_count),
      paperEligibleCount:Number(row.paper_eligible_count),
      averageObservedMoveBps:row.avg_observed_move_bps===null?null:Number(row.avg_observed_move_bps),
      averageFrictionBps:row.avg_friction_bps===null?null:Number(row.avg_friction_bps),
      markouts:{
        fiveMinute:summarizeDualMarketForwardHorizon(row,"5m"),
        fifteenMinute:summarizeDualMarketForwardHorizon(row,"15m"),
        sixtyMinute:summarizeDualMarketForwardHorizon(row,"60m")
      }
    })),
    paperPortfolio,
    recentSignals:(recent.results||[]).map(row=>({
      signalId:row.signal_id,
      symbol:row.symbol,
      quoteAsset:row.quote_asset,
      quoteUnit:row.quote_unit,
      family:row.strategy_family,
      timeframe:row.timeframe,
      signalAt:new Date(Number(row.signal_at_ms)).toISOString(),
      observedMoveBps:Number(row.observed_move_bps),
      estimatedFrictionBps:Number(row.friction_bps),
      rankScore:Number(row.rank_score),
      paperEligible:Number(row.paper_eligible)===1,
      markouts:{
        fiveMinuteGrossBps:row.markout_5m_gross_bps===null?null:Number(row.markout_5m_gross_bps),
        fiveMinuteNetBps:row.markout_5m_net_bps===null?null:Number(row.markout_5m_net_bps),
        fifteenMinuteGrossBps:row.markout_15m_gross_bps===null?null:Number(row.markout_15m_gross_bps),
        fifteenMinuteNetBps:row.markout_15m_net_bps===null?null:Number(row.markout_15m_net_bps),
        sixtyMinuteGrossBps:row.markout_60m_gross_bps===null?null:Number(row.markout_60m_gross_bps),
        sixtyMinuteNetBps:row.markout_60m_net_bps===null?null:Number(row.markout_60m_net_bps)
      }
    })),
    methodology:{
      rankScore:"heuristic research priority only",
      successProbability:"not calibrated; intentionally null",
      forwardMarkouts:"gross is the move from the recorded entry ask to the next eligible local trade-candle close; net subtracts modeled round-trip costs. Neither is an exchange fill or realized PnL",
      forwardHorizonEfficiency:"averageNetBpsPerElapsedHour normalizes each matured net markout by its actual elapsed time before averaging; netPositiveRatePct is a markout sign rate, not a trade win rate. Signals may overlap and are not independent trials, so neither field is a calibrated expectancy or promotion gate.",
      liveTradingEnabled:false
    },
    execution:{paperOnly:true,liveTradingEnabled:false,automaticLiveTradingEnabled:false,
      privateAccountApiUsed:false,exchangeOrdersCreated:0,fundsMoved:false}
  };
}

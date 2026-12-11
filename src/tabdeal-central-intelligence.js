const MAX_CONTEXT_AGE_MS = 30 * 60_000;
const MAX_FUTURE_SKEW_MS = 5 * 60_000;
const MAX_EVENTS = 4;
const MAX_CALENDAR_ITEMS = 6;
const MAX_SOURCE_ITEMS = 12;

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safeText = (value, max = 300) => typeof value === "string" ? value.trim().slice(0,max) : "";
const validEpoch = value => Number.isSafeInteger(Number(value)) && Number(value) > 0
  ? Number(value) : null;


function normalizeHistoricalEventStudy(raw, nowMs) {
  if (!isRecord(raw) || raw.schema_version !== 1) return null;
  const generatedAtMs=validEpoch(raw.generated_at_ms);
  if (generatedAtMs===null || generatedAtMs>nowMs+MAX_FUTURE_SKEW_MS) return null;
  const ageMs=Math.max(0,nowMs-generatedAtMs);
  if (ageMs>24*60*60_000) return null;
  const groups=(Array.isArray(raw.groups)?raw.groups:[]).slice(0,20)
    .filter(isRecord).map(group=>({
      category:safeText(group.category,40)||"OTHER",
      symbol:safeText(group.symbol,40),
      horizonSessions:Math.max(1,Number(group.horizon_sessions)||1),
      sampleCount:Math.max(0,Number(group.sample_count)||0),
      meanReturnBps:group.mean_return_bps!=null&&Number.isFinite(Number(group.mean_return_bps))?Number(group.mean_return_bps):null,
      medianReturnBps:group.median_return_bps!=null&&Number.isFinite(Number(group.median_return_bps))?Number(group.median_return_bps):null,
      positiveRatePct:group.positive_rate_pct!=null&&Number.isFinite(Number(group.positive_rate_pct))?Number(group.positive_rate_pct):null,
      p25ReturnBps:group.p25_return_bps!=null&&Number.isFinite(Number(group.p25_return_bps))?Number(group.p25_return_bps):null,
      p75ReturnBps:group.p75_return_bps!=null&&Number.isFinite(Number(group.p75_return_bps))?Number(group.p75_return_bps):null,
      corroboratedEventCount:Math.max(0,Number(group.corroborated_event_count)||0),
      primaryOnlyEventCount:Math.max(0,Number(group.primary_only_event_count)||0),
      sampleStatus:group.sample_status==="DESCRIPTIVE_ONLY"?"DESCRIPTIVE_ONLY":"INSUFFICIENT_SAMPLE"
    })).filter(group=>group.symbol);
  const recentEvents=(Array.isArray(raw.recent_events)?raw.recent_events:[]).slice(0,6)
    .filter(isRecord).map(event=>({
      category:safeText(event.category,40)||"OTHER",
      eventAt:new Date(validEpoch(event.event_at_ms)||generatedAtMs).toISOString(),
      headline:safeText(event.headline,180),
      publisherCount:Math.max(0,Number(event.publisher_count)||0),
      evidenceStatus:safeText(event.evidence_status,40)||"UNCONFIRMED",
      marketSymbolsWithReturns:Math.max(0,Number(event.market_symbols_with_returns)||0)
    })).filter(event=>event.headline);
  return {
    status:raw.status==="DESCRIPTIVE_READY"?"DESCRIPTIVE_READY":
      raw.status==="UNAVAILABLE"?"UNAVAILABLE":"INSUFFICIENT_SAMPLE",
    generatedAt:new Date(generatedAtMs).toISOString(),
    ageMs,
    lookbackDays:Math.max(0,Number(raw.lookback_days)||0),
    headlineCount:Math.max(0,Number(raw.headline_count)||0),
    eligibleEventCount:Math.max(0,Number(raw.eligible_event_count)||0),
    independentlyCorroboratedEventCount:Math.max(0,Number(raw.independently_corroborated_event_count)||0),
    marketObservationCount:Math.max(0,Number(raw.market_observation_count)||0),
    minimumSampleSize:Math.max(2,Number(raw.minimum_sample_size)||20),
    groups,recentEvents,
    researchOnly:true,
    affectsTradeDirection:false,
    forecastAuthorized:false,
    tradeAuthority:false
  };
}


function positivePrice(value) {
  const number=Number(value);
  return Number.isFinite(number)&&number>0 ? number : null;
}

function normalizeLocalMarketReferences(raw, nowMs) {
  if (!isRecord(raw)) return {
    provider:"Arzbin",status:"UNAVAILABLE",capturedAt:null,ageMs:null,
    indicativeOnly:true,affectsTradeDirection:false,fiat:[],gold:[],crypto:[]
  };
  const status=["READY","PARTIAL","STALE","UNAVAILABLE"].includes(raw.status)
    ? raw.status : "UNAVAILABLE";
  const capturedAtMs=validEpoch(raw.captured_at_ms);
  const ageMs=capturedAtMs===null?null:Math.max(0,nowMs-capturedAtMs);
  const safeUrl=value=>{
    const url=safeText(value,500);
    try {
      const parsed=new URL(url);
      return parsed.protocol==="https:"&&parsed.hostname==="www.arzbin.com" ? url : "";
    } catch { return ""; }
  };
  const fiat=(Array.isArray(raw.fiat)?raw.fiat:[]).slice(0,8).filter(isRecord).map(row=>{
    const code=safeText(row.code,12).toUpperCase();
    const buy=positivePrice(row.buy_toman),sell=positivePrice(row.sell_toman),url=safeUrl(row.canonical_url);
    return ["USD","EUR","AED","GBP","TRY"].includes(code)&&(buy||sell)&&url ? {
      code,name:safeText(row.name,100),buyToman:buy,sellToman:sell,
      change:safeText(row.change,20),canonicalUrl:url
    } : null;
  }).filter(Boolean);
  const gold=(Array.isArray(raw.gold)?raw.gold:[]).slice(0,8).filter(isRecord).map(row=>{
    const code=safeText(row.code,20).toUpperCase();
    const buy=positivePrice(row.buy_toman),sell=positivePrice(row.sell_toman),url=safeUrl(row.canonical_url);
    return ["EMAMI","AZADI","GOLD_GRAM","NIM","ROB"].includes(code)&&(buy||sell)&&url ? {
      code,name:safeText(row.name,100),category:safeText(row.category,20),
      buyToman:buy,sellToman:sell,change:safeText(row.change,20),canonicalUrl:url
    } : null;
  }).filter(Boolean);
  const crypto=(Array.isArray(raw.crypto)?raw.crypto:[]).slice(0,8).filter(isRecord).map(row=>{
    const code=safeText(row.code,12).toUpperCase();
    const toman=positivePrice(row.toman_price),usd=positivePrice(row.usd_price),url=safeUrl(row.canonical_url);
    return ["USDT","BTC","ETH","SOL","XRP","DOGE"].includes(code)&&(toman||usd)&&url ? {
      code,name:safeText(row.name,80),tomanPrice:toman,usdPrice:usd,
      change24hPct:Number.isFinite(Number(row.change_24h_pct))?Number(row.change_24h_pct):null,
      change7dPct:Number.isFinite(Number(row.change_7d_pct))?Number(row.change_7d_pct):null,
      isStale:row.is_stale===true,updatedAt:safeText(row.updated_at,40),canonicalUrl:url
    } : null;
  }).filter(Boolean);
  return {provider:"Arzbin",status,capturedAt:capturedAtMs?new Date(capturedAtMs).toISOString():null,
    ageMs,indicativeOnly:true,affectsTradeDirection:false,fiat,gold,crypto};
}

function finiteNumber(value) {
  const number=Number(value);
  return value!==null&&value!==undefined&&value!==""&&Number.isFinite(number)?number:null;
}

function normalizeCryptoDerivatives(raw,nowMs) {
  const unavailable={
    provider:"Gate.io API v4 public USDT perpetual futures",status:"UNAVAILABLE",
    capturedAt:null,ageMs:null,markets:[],researchOnly:true,
    affectsTradeDirection:false,orderAuthorized:false,liveTradingEnabled:false
  };
  if(!isRecord(raw)||raw.schema_version!==1||
     raw.provider!=="Gate.io API v4 public USDT perpetual futures")return unavailable;
  const capturedAtMs=validEpoch(raw.captured_at_ms);
  if(capturedAtMs===null||capturedAtMs>nowMs+MAX_FUTURE_SKEW_MS)return unavailable;
  const ageMs=Math.max(0,nowMs-capturedAtMs);
  if(ageMs>20*60_000)return {...unavailable,status:"STALE",
    capturedAt:new Date(capturedAtMs).toISOString(),ageMs};
  let status=["READY","PARTIAL","UNAVAILABLE"].includes(raw.status)?raw.status:"UNAVAILABLE";
  const allowed=new Set(["BTCUSDT","ETHUSDT","SOLUSDT","ADAUSDT"]);
  const markets=(Array.isArray(raw.markets)?raw.markets:[]).slice(0,8)
    .filter(isRecord).map(row=>{
      const symbol=safeText(row.symbol,20).toUpperCase();
      if(!allowed.has(symbol))return null;
      const checks=isRecord(row.checks)?row.checks:{};
      const observed=isRecord(row.observed_at_ms)?row.observed_at_ms:{};
      return {
        symbol,status:row.status==="READY"?"READY":"PARTIAL",
        fundingRate:finiteNumber(row.funding_rate),
        markPrice:positivePrice(row.mark_price),
        indexPrice:positivePrice(row.index_price),
        nextFundingTimeMs:validEpoch(row.next_funding_time_ms),
        markIndexBasisBps:finiteNumber(row.mark_index_basis_bps),
        openInterestContracts:positivePrice(row.open_interest_contracts),
        openInterestValueUsd:positivePrice(row.open_interest_value_usd),
        takerLongSize:positivePrice(row.taker_long_size),
        takerShortSize:positivePrice(row.taker_short_size),
        openInterestValue1hChangePct:finiteNumber(row.open_interest_value_1h_change_pct),
        takerBuySellRatio:positivePrice(row.taker_buy_sell_ratio),
        checks:{
          premium:checks.ticker===true,
          openInterest:checks.ticker===true,
          taker:checks.takerTrades===true,
          oiHistory:checks.openInterestHistory===true
        },
        observedAtMs:{
          premium:validEpoch(observed.ticker),
          openInterest:validEpoch(observed.open_interest_history),
          takerRatio:validEpoch(observed.latest_trade)
        }
      };
    }).filter(Boolean);
  if(status==="READY"&&!markets.some(row=>row.status==="READY"))status="PARTIAL";
  return {
    provider:"Gate.io API v4 public USDT perpetual futures",status,
    capturedAt:new Date(capturedAtMs).toISOString(),ageMs,markets,
    researchOnly:true,affectsTradeDirection:false,orderAuthorized:false,
    liveTradingEnabled:false
  };
}

function unavailable(reason, nowMs) {
  return {
    schemaVersion:1,
    service:"mofid-cross-asset-watch",
    status:"UNAVAILABLE",
    reason:safeText(reason,120) || "central_context_unavailable",
    capturedAt:new Date(nowMs).toISOString(),
    ageMs:null,
    globalRegime:"UNCONFIRMED",
    summaryFa:"",
    analysisStatus:"UNAVAILABLE",
    analysisAvailable:false,
    events:[],
    recentHeadlines:[],
    upcomingEvents:[],
    historicalEventStudy:null,
    localMarketReferences:normalizeLocalMarketReferences(null,nowMs),
    cryptoDerivatives:normalizeCryptoDerivatives(null,nowMs),
    sourceHealth:[],
    sourceHealthSummary:{freshPrimary:0,freshAggregated:0,successful:0},
    researchOnly:true,
    affectsTradeDirection:false,
    orderAuthorized:false,
    liveTradingEnabled:false
  };
}

/**
 * Converts the central macro hub payload into a compact, non-authoritative
 * research annotation. It never returns a BUY/SELL instruction.
 */
export function normalizeTabdealCentralTradingContext(payload, {nowMs = Date.now()} = {}) {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    throw new Error("tabdeal_central_context_clock_invalid");
  }
  if (!isRecord(payload) || payload.schema_version !== 1 ||
      payload.service !== "mofid-cross-asset-watch" ||
      !["RESEARCH_CONTEXT_READY","DEGRADED"].includes(payload.status) ||
      !isRecord(payload.freshness) || !isRecord(payload.market_regime) ||
      !isRecord(payload.decision_authority)) {
    return unavailable("central_context_schema_rejected",nowMs);
  }

  const authority=payload.decision_authority;
  const authoritySafe=authority.buy_sell_instruction == null &&
    authority.order_authorized === false &&
    authority.live_orders_enabled === false &&
    authority.probability == null;
  if (!authoritySafe) return unavailable("central_context_authority_rejected",nowMs);

  const capturedAtMs=validEpoch(payload.as_of_ms) ??
    (typeof payload.as_of==="string" ? Date.parse(payload.as_of) : null);
  if (!Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0) {
    return unavailable("central_context_timestamp_missing",nowMs);
  }
  const rawAgeMs=nowMs-capturedAtMs;
  const clockSafe=rawAgeMs >= -MAX_FUTURE_SKEW_MS;
  const ageMs=Math.max(0,rawAgeMs);
  const checks=payload.freshness.quality_checks;
  const allFresh=isRecord(checks) &&
    ["monitor","quotes","news","calendar","primary_sources"].every(key=>checks[key]===true);
  const analysisStatus=safeText(payload.freshness.ai_analysis_status,40) ||
    (checks?.ai===true ? "OK" : "NOT_AVAILABLE");
  const analysisAvailable=checks?.ai===true && isRecord(payload.event_analysis);
  const ready=payload.status==="RESEARCH_CONTEXT_READY" &&
    clockSafe && ageMs<=MAX_CONTEXT_AGE_MS && allFresh;

  const eventAnalysis=isRecord(payload.event_analysis) ? payload.event_analysis : {};
  const sourceEvents=Array.isArray(eventAnalysis.events) ? eventAnalysis.events : [];
  const events=sourceEvents.slice(0,MAX_EVENTS).filter(isRecord).map(event=>({
    category:safeText(event.category,40) || "OTHER",
    horizon:safeText(event.horizon,30) || "UNSPECIFIED",
    headline:safeText(event.headline,240),
    evidenceStatus:safeText(event.evidence_status,50) || "UNCONFIRMED",
    impactStatus:safeText(event.impact_status,70) || "HYPOTHESIS_ONLY_NOT_MARKET_CONFIRMED",
    impacts:isRecord(event.impacts) ? {
      gold:safeText(event.impacts.gold,20) || "UNCERTAIN",
      oil:safeText(event.impacts.oil,20) || "UNCERTAIN",
      usd:safeText(event.impacts.usd,20) || "UNCERTAIN",
      riskAssets:safeText(event.impacts.risk_assets,20) || "UNCERTAIN",
      crypto:safeText(event.impacts.crypto,20) || "UNCERTAIN"
    } : null
  })).filter(event=>event.headline);

  const calendar=isRecord(payload.calendar) ? payload.calendar : {};
  const upcoming=Array.isArray(calendar.upcoming_events) ? calendar.upcoming_events : [];
  const upcomingEvents=upcoming.slice(0,MAX_CALENDAR_ITEMS).filter(isRecord).map(event=>({
    name:safeText(event.event_name,180),
    category:safeText(event.event_category,40) || "OTHER",
    country:safeText(event.country_code,8),
    scheduledDate:safeText(event.scheduled_date,20),
    scheduledAtMs:validEpoch(event.scheduled_at_ms),
    timeZone:safeText(event.time_zone,60),
    timePrecision:safeText(event.time_precision,20) || "DATE_ONLY"
  })).filter(event=>event.name && event.scheduledDate);

  const sourceRows=Array.isArray(payload.source_health) ? payload.source_health : [];
  const sourceHealth=sourceRows.slice(0,MAX_SOURCE_ITEMS).filter(isRecord).map(row=>({
    sourceId:safeText(row.source_id,80),
    sourceName:safeText(row.source_name,100),
    tier:safeText(row.tier,20) || "AGGREGATED",
    category:safeText(row.category,40) || "OTHER",
    lastSuccessAt:validEpoch(row.last_success_ms) ? new Date(Number(row.last_success_ms)).toISOString() : null,
    acceptedItems:Math.max(0,Number(row.last_accepted_count)||0),
    errorCode:safeText(row.error_code,80) || null
  }));
  const sourceSummary={
    freshPrimary:Math.max(0,Number(payload.freshness.fresh_primary_source_count)||0),
    freshAggregated:Math.max(0,Number(payload.freshness.fresh_aggregated_source_count)||0),
    successful:Math.max(0,Number(payload.freshness.successful_source_count)||0)
  };
  const historicalEventStudy=normalizeHistoricalEventStudy(payload.historical_event_study,nowMs);
  const cryptoDerivatives=normalizeCryptoDerivatives(payload.crypto_derivatives,nowMs);
  const recentHeadlines=(Array.isArray(payload.recent_headlines)?payload.recent_headlines:[])
    .slice(0,6).filter(isRecord).map(row=>({
      title:safeText(row.title,220),
      source:safeText(row.source,80),
      url:safeText(row.url,500),
      publishedAtMs:validEpoch(row.published_at_ms),
      capturedAtMs:validEpoch(row.captured_at_ms)
    })).filter(row=>row.title);

  const market=payload.market_regime;
  return {
    schemaVersion:1,
    service:"mofid-cross-asset-watch",
    status:ready ? "RESEARCH_CONTEXT_READY" : "DEGRADED",
    reason:ready ? null : !clockSafe ? "future_dated_context" :
      ageMs>MAX_CONTEXT_AGE_MS ? "context_stale" :
      !allFresh ? "central_quality_checks_not_all_fresh" : "central_context_degraded",
    capturedAt:new Date(capturedAtMs).toISOString(),
    ageMs,
    globalRegime:ready ? safeText(market.direction,24) || "UNCONFIRMED" : "UNCONFIRMED",
    regimeStatus:safeText(market.status,40) || "UNCONFIRMED",
    summaryFa:analysisAvailable ? safeText(eventAnalysis.summary_fa,700) : "",
    analysisStatus,
    analysisAvailable,
    events:analysisAvailable ? events : [],
    recentHeadlines,
    upcomingEventCount:Math.max(0,Number(calendar.last_event_count)||0),
    upcomingEvents,
    historicalEventStudy,
    localMarketReferences:normalizeLocalMarketReferences(payload.local_market_references,nowMs),
    cryptoDerivatives,
    sourceHealth,
    sourceHealthSummary:sourceSummary,
    calibrationStatus:"NOT_CALIBRATED",
    researchOnly:true,
    affectsTradeDirection:false,
    orderAuthorized:false,
    liveTradingEnabled:false
  };
}

export async function fetchTabdealCentralTradingContext(serviceBinding, {
  nowMs = Date.now(),
  timeoutMs = 5_000
} = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 15_000) {
    return unavailable("central_context_timeout_invalid",nowMs);
  }
  if (!serviceBinding || typeof serviceBinding.fetch !== "function") {
    return unavailable("central_context_service_binding_missing",nowMs);
  }
  try {
    const signal=globalThis.AbortSignal?.timeout
      ? globalThis.AbortSignal.timeout(timeoutMs) : undefined;
    const response=await serviceBinding.fetch(new Request(
      "https://mofid-cross-asset-watch/trading-context",
      {method:"GET",headers:{accept:"application/json"},...(signal ? {signal} : {})}
    ));
    if (!response?.ok) return unavailable("central_context_http_"+String(response?.status||"error"),nowMs);
    let payload;
    try { payload=await response.json(); }
    catch { return unavailable("central_context_invalid_json",nowMs); }
    return normalizeTabdealCentralTradingContext(payload,{nowMs});
  } catch (error) {
    const diagnostic = String(error?.name || "Error") + "_" +
      String(error?.message || "fetch_failed");
    const code = diagnostic
      .replace(/https?:\/\/\S+/gi, "url")
      .replace(/[^a-z0-9]+/gi, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 100) || "unknown";
    return unavailable("central_context_fetch_failed_" + code,nowMs);
  }
}

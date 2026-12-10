const REQUEST_TIMEOUT_MS = 7_000;
const RETENTION_DAYS = 30;
const CAPTURE_COOLDOWN_MS = 4 * 60_000;
const MAX_TRADE_ROWS = 100;
const USER_AGENT = "domestic-exchange-market-shadow/1.0";

const ENDPOINTS = Object.freeze({
  tabdealMarkets: "https://api1.tabdeal.org/r/api/v1/exchangeInfo",
  tabdealBook: "https://api1.tabdeal.org/r/api/v1/depth?symbol=BTCUSDT&limit=100",
  tabdealTrades: "https://api1.tabdeal.org/r/api/v1/trades?symbol=BTCUSDT&limit=100",

  bitpinMarkets: "https://api.bitpin.org/api/v1/mkt/markets/",
  bitpinTickers: "https://api.bitpin.org/api/v1/mkt/tickers/",
  bitpinUsdtBook: "https://api.bitpin.org/api/v1/mth/orderbook/BTC_USDT/?limit=50",
  bitpinUsdtTrades: "https://api.bitpin.org/api/v1/mth/matches/BTC_USDT/?limit=50",
  bitpinIrtBook: "https://api.bitpin.org/api/v1/mth/orderbook/BTC_IRT/?limit=50",
  bitpinIrtTrades: "https://api.bitpin.org/api/v1/mth/matches/BTC_IRT/?limit=50",

  nobitexUsdtStats: "https://apiv2.nobitex.ir/market/stats?srcCurrency=btc&dstCurrency=usdt",
  nobitexUsdtBook: "https://apiv2.nobitex.ir/v3/orderbook/BTCUSDT",
  nobitexUsdtTrades: "https://apiv2.nobitex.ir/v2/trades/BTCUSDT",
  nobitexIrtStats: "https://apiv2.nobitex.ir/market/stats?srcCurrency=btc&dstCurrency=rls",
  nobitexIrtBook: "https://apiv2.nobitex.ir/v3/orderbook/BTCIRT",
  nobitexIrtTrades: "https://apiv2.nobitex.ir/v2/trades/BTCIRT"
});

const REQUEST_KEYS = Object.keys(ENDPOINTS);

const MARKETS = Object.freeze([
  {venue:"TABDEAL",symbol:"BTCUSDT",base:"BTC",quote:"USDT",unit:"USDT",
    bookKey:"tabdealBook",tradesKey:"tabdealTrades",tickerKey:null,marketKey:"tabdealMarkets"},
  {venue:"BITPIN",symbol:"BTC_USDT",base:"BTC",quote:"USDT",unit:"USDT",
    bookKey:"bitpinUsdtBook",tradesKey:"bitpinUsdtTrades",tickerKey:"bitpinTickers",marketKey:"bitpinMarkets"},
  {venue:"BITPIN",symbol:"BTC_IRT",base:"BTC",quote:"IRT",unit:"TOMAN",
    bookKey:"bitpinIrtBook",tradesKey:"bitpinIrtTrades",tickerKey:"bitpinTickers",marketKey:"bitpinMarkets"},
  {venue:"NOBITEX",symbol:"BTCUSDT",base:"BTC",quote:"USDT",unit:"USDT",
    bookKey:"nobitexUsdtBook",tradesKey:"nobitexUsdtTrades",tickerKey:"nobitexUsdtStats",marketKey:"nobitexUsdtStats"},
  {venue:"NOBITEX",symbol:"BTCIRT",base:"BTC",quote:"RIAL",unit:"RIAL",
    bookKey:"nobitexIrtBook",tradesKey:"nobitexIrtTrades",tickerKey:"nobitexIrtStats",marketKey:"nobitexIrtStats"}
]);

const INSERT_SQL = `
INSERT INTO domestic_exchange_book_snapshots (
  venue,symbol,base_asset,quote_asset,quote_unit,captured_at_ms,
  source_timestamp_ms,latency_ms,http_status,market_status,book_status,
  best_bid,best_ask,spread_bps,bid_depth_5_quote,ask_depth_5_quote,
  recent_trade_count,latest_trade_time_ms,ticker_last,error_code
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(venue,symbol,captured_at_ms) DO NOTHING
`;


const MIN_RESEARCH_WINDOW_HOURS = 166;
const MIN_RESEARCH_SNAPSHOTS = Math.ceil(7 * 24 * 12 * 0.9);
const MIN_VALID_BOOK_PERCENT = 95;

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function comparableQuoteUnit(rawUnit) {
  const unit = String(rawUnit ?? "").toUpperCase();
  if (unit === "RIAL") return {unit:"TOMAN",factor:0.1,conversion:"RIAL_TO_TOMAN_DIVIDE_BY_10"};
  if (unit === "TOMAN" || unit === "USDT") return {unit,factor:1,conversion:"IDENTITY"};
  return {unit:unit || "UNKNOWN",factor:null,conversion:"UNSUPPORTED"};
}

export function buildVenueComparison(summary, nowMs = Date.now()) {
  const sourceRows = Array.isArray(summary?.summary) ? summary.summary : [];
  const lookbackHours = finiteNumber(summary?.lookbackHours);
  const normalized = sourceRows.map(row => {
    const quote = comparableQuoteUnit(row.quote_unit);
    const snapshots = Math.max(0, finiteNumber(row.snapshots) ?? 0);
    const validBooks = Math.max(0, finiteNumber(row.valid_books) ?? 0);
    const validBookPercent = snapshots > 0
      ? (finiteNumber(row.valid_book_pct) ?? (validBooks / snapshots * 100))
      : 0;
    const firstCaptureMs = finiteNumber(row.first_capture_ms);
    const latestCaptureMs = finiteNumber(row.latest_capture_ms);
    const sampleWindowHours = firstCaptureMs !== null && latestCaptureMs !== null
      ? Math.max(0, (latestCaptureMs - firstCaptureMs) / 3_600_000)
      : 0;
    const latestTradeMs = finiteNumber(row.latest_trade_time_ms);
    const latestTradeAgeSeconds = latestTradeMs !== null
      ? Math.max(0, Math.round((nowMs - latestTradeMs) / 1000))
      : null;
    const latestMarketStatus = String(row.latest_market_status ?? "unknown").toLowerCase();
    const blockers = [];
    if ((lookbackHours ?? 0) < 168) blockers.push("requested_lookback_below_seven_days");
    if (!quote.factor) blockers.push("unsupported_quote_unit");
    if (sampleWindowHours < MIN_RESEARCH_WINDOW_HOURS) blockers.push("less_than_seven_days_of_observations");
    if (snapshots < MIN_RESEARCH_SNAPSHOTS) blockers.push("insufficient_snapshot_count");
    if (validBookPercent < MIN_VALID_BOOK_PERCENT) blockers.push("valid_book_coverage_below_95_percent");
    if (latestMarketStatus !== "active") blockers.push("market_not_confirmed_active");
    const factor = quote.factor ?? 1;
    const rawBidDepth = finiteNumber(row.avg_bid_depth_5_quote);
    const rawAskDepth = finiteNumber(row.avg_ask_depth_5_quote);
    return {
      venue: String(row.venue ?? "UNKNOWN"),
      symbol: String(row.symbol ?? ""),
      market: String(row.base_asset ?? "UNKNOWN").toUpperCase() + "/" + quote.unit,
      baseAsset: String(row.base_asset ?? "UNKNOWN").toUpperCase(),
      rawQuoteAsset: String(row.quote_asset ?? "UNKNOWN").toUpperCase(),
      rawQuoteUnit: String(row.quote_unit ?? "UNKNOWN").toUpperCase(),
      comparableQuoteUnit: quote.unit,
      quoteNormalization: quote.conversion,
      quoteNormalizationFactor: quote.factor,
      snapshots,
      validBooks,
      validBookPercent: Number(validBookPercent.toFixed(2)),
      sampleWindowHours: Number(sampleWindowHours.toFixed(2)),
      averageSpreadBps: finiteNumber(row.avg_spread_bps),
      averageBidDepth5QuoteRaw: rawBidDepth,
      averageAskDepth5QuoteRaw: rawAskDepth,
      averageBidDepth5ComparableQuote: rawBidDepth === null ? null : Number((rawBidDepth * factor).toFixed(2)),
      averageAskDepth5ComparableQuote: rawAskDepth === null ? null : Number((rawAskDepth * factor).toFixed(2)),
      averageRequestLatencyMs: finiteNumber(row.avg_latency_ms),
      latestMarketStatus,
      latestTradeAt: latestTradeMs === null ? null : new Date(latestTradeMs).toISOString(),
      latestTradeAgeSeconds,
      latestTradeFreshWithin180s: latestTradeAgeSeconds !== null && latestTradeAgeSeconds <= 180,
      researchScreeningEligible: blockers.length === 0,
      researchScreeningBlockers: blockers,
      accountFeeVerified: false,
      executableBookWalkAvailable: false,
      executionEligible: false
    };
  });

  const grouped = new Map();
  for (const venue of normalized) {
    if (!venue.baseAsset || venue.baseAsset === "UNKNOWN" || venue.comparableQuoteUnit === "UNKNOWN") continue;
    const key = venue.market;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(venue);
  }

  const groups = [...grouped.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([market, venues]) => {
    const eligibleCount = venues.filter(venue => venue.researchScreeningEligible).length;
    return {
      market,
      comparableQuoteUnit: venues[0]?.comparableQuoteUnit ?? "UNKNOWN",
      venueCount: venues.length,
      researchEligibleVenueCount: eligibleCount,
      comparisonReady: venues.length >= 2 && eligibleCount >= 2,
      status: venues.length >= 2 && eligibleCount >= 2
        ? "ready_for_research_comparison"
        : "insufficient_venue_evidence",
      venues: venues.sort((a,b) => a.venue.localeCompare(b.venue))
    };
  });

  return {
    status: "read_only_public_venue_comparison",
    generatedAt: new Date(nowMs).toISOString(),
    lookbackHours,
    minimumEvidence: {
      sampleWindowHours: MIN_RESEARCH_WINDOW_HOURS,
      snapshotsPerMarket: MIN_RESEARCH_SNAPSHOTS,
      validBookPercent: MIN_VALID_BOOK_PERCENT,
      purpose: "research_comparison_only_not_live_execution"
    },
    decision: groups.some(group => group.comparisonReady)
      ? "AT_LEAST_ONE_MARKET_HAS_MINIMUM_RESEARCH_EVIDENCE"
      : "WAIT_FOR_MORE_COMPARABLE_MARKET_EVIDENCE",
    groups,
    limitations: {
      accountSpecificFeesIncluded: false,
      feeVerificationComplete: false,
      orderBookLevelWalkIncluded: false,
      queuePositionAndPartialFillModelIncluded: false,
      venueRankingProduced: false,
      liveRoutingAllowed: false,
      note: "Spread and top-five depth are descriptive market observations, not net executable prices or proof of arbitrage."
    },
    safety: {
      publicGetOnly: true,
      credentialsUsed: false,
      privateEndpointsUsed: false,
      ordersPlaced: 0,
      cancellationsSent: 0,
      fundsMoved: false
    }
  };
}

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positive = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

export function parseTimestampMs(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" || /^\d+(?:\.\d+)?$/.test(String(value))) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return null;
    return Math.trunc(number < 1_000_000_000_000 ? number * 1000 : number);
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function normalizeBookLevels(rows, side = "bid") {
  if (!Array.isArray(rows)) return [];
  const levels = rows.slice(0, 100).flatMap(row => {
    const price = Array.isArray(row) ? positive(row[0]) : positive(row?.price);
    const quantity = Array.isArray(row)
      ? positive(row[1])
      : positive(row?.quantity ?? row?.amount ?? row?.qty);
    return price && quantity ? [{price,quantity}] : [];
  });
  return levels.sort((a,b) => side === "ask" ? a.price-b.price : b.price-a.price);
}

export function calculateBookMetrics(bidsInput, asksInput) {
  const bids = normalizeBookLevels(bidsInput,"bid");
  const asks = normalizeBookLevels(asksInput,"ask");
  if (!bids.length || !asks.length) {
    return {status:"unavailable",bestBid:null,bestAsk:null,spreadBps:null,
      bidDepth5Quote:null,askDepth5Quote:null};
  }
  const bestBid=bids[0].price;
  const bestAsk=asks[0].price;
  if (!(bestAsk >= bestBid)) {
    return {status:"crossed_book",bestBid,bestAsk,spreadBps:null,
      bidDepth5Quote:null,askDepth5Quote:null};
  }
  const mid=(bestBid+bestAsk)/2;
  const depth=levels=>levels.slice(0,5).reduce((sum,row)=>sum+row.price*row.quantity,0);
  return {
    status:"ready",
    bestBid,
    bestAsk,
    spreadBps:mid>0?(bestAsk-bestBid)/mid*10_000:null,
    bidDepth5Quote:depth(bids),
    askDepth5Quote:depth(asks)
  };
}

function bodyOf(payload) {
  if (isRecord(payload) && payload.body !== undefined) return payload.body;
  return payload;
}

function getRows(payload) {
  const value=bodyOf(payload);
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.trades)) return value.trades;
  if (Array.isArray(value?.results)) return value.results;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.result?.trades)) return value.result.trades;
  if (Array.isArray(value?.result?.latestTrades)) return value.result.latestTrades;
  if (Array.isArray(value?.result?.data)) return value.result.data;
  if (Array.isArray(value?.["btc-usdt"])) return value["btc-usdt"];
  return [];
}

function unwrapBook(venue,payload) {
  const value=bodyOf(payload);
  if (!isRecord(value)) return null;
  if (venue==="EXIR") return value["btc-usdt"] ?? value;
  if (venue==="WALLEX") {
    const result=value.result;
    return isRecord(result)?{bids:result.bid,asks:result.ask,timestamp:result.timestamp}:null;
  }
  if (venue==="NOBITEX") {
    return value.status==="ok"?value:null;
  }
  return value;
}

export function nobitexStatsKey(quote) {
  return quote==="RIAL"?"btc-rls":"btc-usdt";
}

export function statusForMarket(definition,payloads) {
  const payload=bodyOf(payloads[definition.marketKey]?.payload);
  if (!payloads[definition.marketKey]?.ok || !payload) return "unknown";
  if (definition.venue==="EXIR") {
    const active=payload?.pairs?.["btc-usdt"]?.active;
    return active===true?"active":active===false?"inactive":"unknown";
  }
  if (definition.venue==="WALLEX") {
    const market=payload?.result?.symbols?.BTCUSDT;
    if (!market) return "inactive";
    return market.status==="TRADING" || market.isActive===true ? "active" :
      market.isActive===false || market.status==="CLOSED" ? "inactive" : "unknown";
  }
  if (definition.venue==="TABDEAL") {
    const rows=Array.isArray(payload)?payload:Array.isArray(payload?.symbols)?payload.symbols:[];
    const market=rows.find(row=>String(row?.symbol??"").toUpperCase()==="BTCUSDT");
    if (!market) return "inactive";
    return market.status==="TRADING" && market.isSpotTradingAllowed===true ? "active":"inactive";
  }
  if (definition.venue==="BITPIN") {
    const market=getRows(payload).find(row=>String(row?.symbol??"").toUpperCase()===definition.symbol);
    if (!market) return "inactive";
    return market.tradable===true && market.suspended!==true?"active":"inactive";
  }
  if (definition.venue==="NOBITEX") {
    const key=nobitexStatsKey(definition.quote);
    const market=payload?.stats?.[key];
    if (!market) return "unknown";
    if (market.isClosed===true) return "inactive";
    if (market.isClosed===false) return "active";
    return "unknown";
  }
  return "unknown";
}

function tickerFor(definition,payloads) {
  const key=definition.tickerKey;
  if (!key || !payloads[key]?.ok) return null;
  const payload=bodyOf(payloads[key].payload);
  if (!payload) return null;
  if (definition.venue==="EXIR") {
    const row=payload["btc-usdt"]??payload;
    return row?.last??row?.close??null;
  }
  if (definition.venue==="BITPIN") {
    const row=getRows(payload).find(item=>String(item?.symbol??"").toUpperCase()===definition.symbol);
    return row?.price??null;
  }
  if (definition.venue==="NOBITEX") {
    const keyName=nobitexStatsKey(definition.quote);
    return payload?.stats?.[keyName]?.latest??null;
  }
  return null;
}

function tradeTime(row) {
  return parseTimestampMs(row?.time ?? row?.timestamp ?? row?.created_at ??
    row?.createdAt ?? row?.tradeTime ?? row?.date);
}

function tradeSummary(venue,payload) {
  if (!payload?.ok) return {count:null,latestTimeMs:null};
  const rows=getRows(payload.payload);
  const times=rows.map(tradeTime).filter(Number.isSafeInteger);
  return {count:rows.length,latestTimeMs:times.length?Math.max(...times):null};
}

async function fetchPublicJson(url) {
  const started=Date.now();
  try {
    const response=await fetch(url,{
      method:"GET",
      headers:{accept:"application/json","user-agent":USER_AGENT},
      redirect:"follow",
      cache:"no-store",
      signal:AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    const latencyMs=Math.max(0,Date.now()-started);
    if (!response.ok) return {ok:false,status:response.status,latencyMs,payload:null,errorCode:"http_"+response.status};
    const payload=await response.json();
    return {ok:true,status:response.status,latencyMs,payload,errorCode:null};
  } catch (error) {
    return {ok:false,status:null,latencyMs:Math.max(0,Date.now()-started),payload:null,
      errorCode:error?.name==="TimeoutError"?"timeout":"network_error"};
  }
}

function sourceTimestamp(venue,bookPayload) {
  const value=bodyOf(bookPayload);
  const book=unwrapBook(venue,bookPayload);
  return parseTimestampMs(book?.timestamp ?? book?.lastUpdate ?? value?.lastUpdate);
}

function makeSnapshot(definition,payloads,capturedAtMs) {
  const bookResult=payloads[definition.bookKey]??{ok:false,errorCode:"book_request_missing"};
  const book=bookResult.ok?unwrapBook(definition.venue,bookResult.payload):null;
  const metrics=calculateBookMetrics(book?.bids,book?.asks);
  const trades=tradeSummary(definition.venue,payloads[definition.tradesKey]);
  const status=statusForMarket(definition,payloads);
  const ticker=tickerFor(definition,payloads);
  const errorCodes=[];
  if (!bookResult.ok) errorCodes.push(bookResult.errorCode??"book_request_failed");
  else if (metrics.status!=="ready") errorCodes.push("book_"+metrics.status);
  const tradeResult=payloads[definition.tradesKey];
  if (!tradeResult?.ok) errorCodes.push(tradeResult?.errorCode??"trades_request_failed");
  return [
    definition.venue,definition.symbol,definition.base,definition.quote,definition.unit,
    capturedAtMs,bookResult.ok?sourceTimestamp(definition.venue,bookResult.payload):null,
    bookResult.latencyMs??null,bookResult.status??null,status,metrics.status,
    metrics.bestBid,metrics.bestAsk,metrics.spreadBps,
    metrics.bidDepth5Quote,metrics.askDepth5Quote,
    trades.count,trades.latestTimeMs,ticker===null?null:String(ticker),
    errorCodes.length?errorCodes.join("|"):null
  ];
}

async function captureOnce(env,trigger="cron") {
  const startedAtMs=Date.now();
  const lock=await env.DB.prepare(
    "INSERT INTO domestic_exchange_shadow_control (singleton_id,last_started_at_ms,last_status) "+
    "VALUES (1,?,'running') ON CONFLICT(singleton_id) DO UPDATE SET "+
    "last_started_at_ms=excluded.last_started_at_ms,last_finished_at_ms=NULL,"+
    "last_status='running',last_error_code=NULL "+
    "WHERE domestic_exchange_shadow_control.last_started_at_ms<=?"
  ).bind(startedAtMs,startedAtMs-CAPTURE_COOLDOWN_MS).run();
  if (Number(lock.meta?.changes||0)!==1) {
    return {status:"cooldown",trigger,startedAtMs};
  }
  try {
    const keys=[...REQUEST_KEYS];
    const values=await Promise.all(keys.map(key=>fetchPublicJson(ENDPOINTS[key])));
    const payloads=Object.fromEntries(keys.map((key,index)=>[key,values[index]]));
    const capturedAtMs=Date.now();
    const snapshots=MARKETS.map(definition=>makeSnapshot(definition,payloads,capturedAtMs));
    const statements=snapshots.map(row=>env.DB.prepare(INSERT_SQL).bind(...row));
    await env.DB.batch(statements);
    if (new Date(capturedAtMs).getUTCHours()===3 &&
        new Date(capturedAtMs).getUTCMinutes()===0) {
      await env.DB.prepare(
        "DELETE FROM domestic_exchange_book_snapshots WHERE captured_at_ms < ?"
      ).bind(capturedAtMs-RETENTION_DAYS*86_400_000).run();
    }
    const failures=snapshots.filter(row=>row[10]!=="ready").length;
    const finishedAtMs=Date.now();
    await env.DB.prepare(
      "UPDATE domestic_exchange_shadow_control SET last_finished_at_ms=?,"+
      "last_status='complete',last_error_code=NULL WHERE singleton_id=1 AND last_started_at_ms=?"
    ).bind(finishedAtMs,startedAtMs).run();
    console.info("DOMESTIC_EXCHANGE_SHADOW_CAPTURE",JSON.stringify({
      trigger,capturedAt:new Date(capturedAtMs).toISOString(),
      marketCount:snapshots.length,bookFailures:failures,
      requests:keys.length,writes:snapshots.length,liveOrders:0
    }));
    return {status:"complete",trigger,capturedAtMs,marketCount:snapshots.length,
      bookFailures:failures,requests:keys.length};
  } catch(error) {
    const finishedAtMs=Date.now();
    const raw=String(error?.message||"");
    const errorCode=/^[a-z0-9_]+$/i.test(raw)?raw:"capture_failed";
    try {
      await env.DB.prepare(
        "UPDATE domestic_exchange_shadow_control SET last_finished_at_ms=?,"+
        "last_status='error',last_error_code=? WHERE singleton_id=1 AND last_started_at_ms=?"
      ).bind(finishedAtMs,errorCode,startedAtMs).run();
    } catch {}
    console.error("DOMESTIC_EXCHANGE_SHADOW_CAPTURE_FAILED",JSON.stringify({
      trigger,errorCode,liveOrders:0
    }));
    return {status:"error",trigger,errorCode};
  }
}


// Market listings and 24h turnover change much slower than live books. Keep
// broad catalog discovery on a four-hour cadence; the separate cross-venue
// sampler continues checking selected order books at its shorter cadence.
// This keeps the account-wide free D1 write budget available for live candles.
export const DOMESTIC_UNIVERSE_CAPTURE_COOLDOWN_MS = 4 * 60 * 60_000;
const UNIVERSE_CAPTURE_COOLDOWN_MS = DOMESTIC_UNIVERSE_CAPTURE_COOLDOWN_MS;
const UNIVERSE_RETENTION_DAYS = 30;
const UNIVERSE_ENDPOINTS = Object.freeze({
  bitpinMarkets: "https://api.bitpin.org/api/v1/mkt/markets/",
  bitpinTickers: "https://api.bitpin.org/api/v1/mkt/tickers/",
  nobitexStats: "https://apiv2.nobitex.ir/market/stats",
  tabdealMarkets: "https://api1.tabdeal.org/r/api/v1/exchangeInfo"
});

const UNIVERSE_RUN_INSERT_SQL = `
INSERT INTO domestic_exchange_universe_runs (
  captured_at_ms,venue,http_status,request_latency_ms,market_count,active_market_count,error_code
) VALUES (?,?,?,?,?,?,?)
ON CONFLICT(captured_at_ms,venue) DO NOTHING
`;

const UNIVERSE_MARKET_INSERT_SQL = `
INSERT INTO domestic_exchange_universe_snapshots (
  venue,symbol,base_asset,quote_asset,quote_unit,captured_at_ms,source_timestamp_ms,
  market_status,last_price,daily_change_raw,base_volume_24h,quote_volume_24h_raw,
  quote_volume_unit,comparable_quote_volume_24h,quote_conversion_factor,
  spread_bps,min_base_qty,min_quote_notional,base_step,price_tick,error_code
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(venue,symbol,captured_at_ms) DO NOTHING
`;

function canonicalQuote(rawQuote) {
  const quote = String(rawQuote ?? "").toUpperCase();
  if (quote === "IRT" || quote === "RIAL" || quote === "RLS") {
    return {quoteAsset: quote === "RLS" ? "RIAL" : quote, quoteUnit:"TOMAN", conversionFactor:quote === "RIAL" || quote === "RLS" ? 0.1 : 1};
  }
  if (quote === "USDT") return {quoteAsset:"USDT",quoteUnit:"USDT",conversionFactor:1};
  return null;
}

function spotFilter(market, filterType) {
  return Array.isArray(market?.filters)
    ? market.filters.find(filter => filter?.filterType === filterType) ?? null
    : null;
}

function nobitexSpreadBps(market) {
  const bid = positive(market?.bestBuy);
  const ask = positive(market?.bestSell);
  if (!bid || !ask || ask < bid) return null;
  const mid = (bid + ask) / 2;
  return mid > 0 ? (ask - bid) / mid * 10_000 : null;
}

function universeRow({
  venue,symbol,baseAsset,rawQuote,quote,lastPrice = null,dailyChangeRaw = null,
  baseVolume24h = null,quoteVolume24hRaw = null,sourceTimestampMs = null,
  marketStatus = "unknown",spreadBps = null,minBaseQty = null,minQuoteNotional = null,
  baseStep = null,priceTick = null,errorCode = null,capturedAtMs
}) {
  const quoteInfo = quote ?? canonicalQuote(rawQuote);
  if (!quoteInfo) return null;
  const rawVolume = finiteNumber(quoteVolume24hRaw);
  return [
    String(venue).toUpperCase(),String(symbol).toUpperCase(),
    String(baseAsset).toUpperCase(),quoteInfo.quoteAsset,quoteInfo.quoteUnit,
    capturedAtMs,sourceTimestampMs,marketStatus,
    positive(lastPrice),finiteNumber(dailyChangeRaw),finiteNumber(baseVolume24h),rawVolume,
    quoteInfo.quoteAsset==="RIAL"?"RIAL":quoteInfo.quoteUnit,
    rawVolume===null?null:rawVolume*quoteInfo.conversionFactor,
    quoteInfo.conversionFactor,
    finiteNumber(spreadBps),positive(minBaseQty),positive(minQuoteNotional),
    positive(baseStep),positive(priceTick),errorCode
  ];
}

function rowsOf(payload) {
  const body = bodyOf(payload);
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.symbols)) return body.symbols;
  if (Array.isArray(body?.results)) return body.results;
  if (Array.isArray(body?.data)) return body.data;
  return [];
}

export function buildUniverseSnapshot(capturedAtMs,payloads) {
  const runs = [];
  const rows = [];

  const bitpinMarkets = payloads.bitpinMarkets?.ok ? rowsOf(payloads.bitpinMarkets.payload) : [];
  const bitpinTickers = payloads.bitpinTickers?.ok ? rowsOf(payloads.bitpinTickers.payload) : [];
  const bitpinTickerMap = new Map(bitpinTickers.map(row=>[String(row?.symbol??"").toUpperCase(),row]));
  for (const market of bitpinMarkets) {
    const symbol = String(market?.symbol??"").toUpperCase();
    const base = String(market?.base??"").toUpperCase();
    const quote = canonicalQuote(market?.quote);
    if (!symbol || !base || !quote) continue;
    const listed = market.tradable===true || market.tradable===false ||
      market.suspended===true || market.suspended===false;
    const active = market.tradable===true && market.suspended!==true;
    const ticker=bitpinTickerMap.get(symbol);
    const row=universeRow({
      venue:"BITPIN",symbol,baseAsset:base,quote,lastPrice:ticker?.price,
      dailyChangeRaw:ticker?.daily_change_price,
      sourceTimestampMs:parseTimestampMs(ticker?.timestamp),
      marketStatus:!listed?"unknown":active?"active":"inactive",
      capturedAtMs
    });
    if (row) rows.push(row);
  }
  const bitpinActive=rows.filter(row=>row[0]==="BITPIN"&&row[7]==="active").length;
  runs.push({
    venue:"BITPIN",httpStatus:payloads.bitpinMarkets?.status??null,
    latencyMs:payloads.bitpinMarkets?.latencyMs??null,
    marketCount:rows.filter(row=>row[0]==="BITPIN").length,
    activeMarketCount:bitpinActive,
    errorCode:!payloads.bitpinMarkets?.ok?payloads.bitpinMarkets?.errorCode??"markets_unavailable":
      !payloads.bitpinTickers?.ok?payloads.bitpinTickers?.errorCode??"tickers_unavailable":null
  });

  const nobitexBody = payloads.nobitexStats?.ok ? bodyOf(payloads.nobitexStats.payload) : null;
  const nobitexStats = isRecord(nobitexBody?.stats) ? nobitexBody.stats : {};
  const nobitexStart = rows.length;
  for (const [marketKey,market] of Object.entries(nobitexStats)) {
    if (!isRecord(market)) continue;
    const parts=marketKey.toLowerCase().split("-");
    if (parts.length!==2) continue;
    const [base,quoteCode]=parts;
    const quote=canonicalQuote(quoteCode);
    if (!quote) continue;
    const status=market.isClosed===false?"active":market.isClosed===true?"inactive":"unknown";
    const row=universeRow({
      venue:"NOBITEX",symbol:base.toUpperCase()+quoteCode.toUpperCase(),
      baseAsset:base,rawQuote:quoteCode,quote,
      lastPrice:market.latest,dailyChangeRaw:market.dayChange,
      baseVolume24h:market.volumeSrc,quoteVolume24hRaw:market.volumeDst,
      marketStatus:status,spreadBps:nobitexSpreadBps(market),
      capturedAtMs
    });
    if (row) rows.push(row);
  }
  const nobitexRows=rows.slice(nobitexStart);
  runs.push({
    venue:"NOBITEX",httpStatus:payloads.nobitexStats?.status??null,
    latencyMs:payloads.nobitexStats?.latencyMs??null,
    marketCount:nobitexRows.length,
    activeMarketCount:nobitexRows.filter(row=>row[7]==="active").length,
    errorCode:!payloads.nobitexStats?.ok?payloads.nobitexStats?.errorCode??"stats_unavailable":null
  });

  const tabdealMarkets=payloads.tabdealMarkets?.ok?rowsOf(payloads.tabdealMarkets.payload):[];
  const tabdealStart=rows.length;
  for (const market of tabdealMarkets) {
    const base=String(market?.baseAsset??"").toUpperCase();
    const quote=canonicalQuote(market?.quoteAsset);
    const symbol=String(market?.symbol??"").toUpperCase();
    if (!base||!symbol||!quote) continue;
    const spotAllowed=market.isSpotTradingAllowed===true &&
      (!Array.isArray(market.permissions) || market.permissions.includes("SPOT"));
    const marketStatus=market.isSpotTradingAllowed===true&&market.status==="TRADING"
      ? "active"
      : market.isSpotTradingAllowed===false||market.status!=="TRADING"?"inactive":"unknown";
    const lot=spotFilter(market,"MARKET_LOT_SIZE")??spotFilter(market,"LOT_SIZE");
    const notional=spotFilter(market,"NOTIONAL")??spotFilter(market,"MIN_NOTIONAL");
    const price=spotFilter(market,"PRICE_FILTER");
    const row=universeRow({
      venue:"TABDEAL",symbol,baseAsset:base,quote,
      marketStatus:spotAllowed?marketStatus:"inactive",
      minBaseQty:lot?.minQty,minQuoteNotional:notional?.minNotional,
      baseStep:lot?.stepSize,priceTick:price?.tickSize,
      capturedAtMs
    });
    if (row) rows.push(row);
  }
  const tabdealRows=rows.slice(tabdealStart);
  runs.push({
    venue:"TABDEAL",httpStatus:payloads.tabdealMarkets?.status??null,
    latencyMs:payloads.tabdealMarkets?.latencyMs??null,
    marketCount:tabdealRows.length,
    activeMarketCount:tabdealRows.filter(row=>row[7]==="active").length,
    errorCode:!payloads.tabdealMarkets?.ok?payloads.tabdealMarkets?.errorCode??"markets_unavailable":null
  });

  return {capturedAtMs,runs,rows};
}

export function buildUniverseView({latestRows = [],latestRuns = [],history = [],latestCaptureMs = null,lookbackHours = 168}) {
  const grouped=new Map();
  for (const row of latestRows) {
    const base=String(row.base_asset??"").toUpperCase();
    const quoteUnit=String(row.quote_unit??"").toUpperCase();
    if (!base||!quoteUnit) continue;
    const key=base+"/"+quoteUnit;
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push({
      venue:row.venue,symbol:row.symbol,quoteUnit:row.quote_unit,marketStatus:row.market_status,
      lastPrice:finiteNumber(row.last_price),
      dailyChangeRaw:finiteNumber(row.daily_change_raw),
      baseVolume24h:finiteNumber(row.base_volume_24h),
      quoteVolume24hRaw:finiteNumber(row.quote_volume_24h_raw),
      quoteVolumeUnit:row.quote_volume_unit,
      comparableQuoteVolume24h:finiteNumber(row.comparable_quote_volume_24h),
      quoteConversionFactor:finiteNumber(row.quote_conversion_factor),
      observedSpreadBps:finiteNumber(row.spread_bps),
      minBaseQty:finiteNumber(row.min_base_qty),
      minQuoteNotional:finiteNumber(row.min_quote_notional),
      baseStep:finiteNumber(row.base_step),
      priceTick:finiteNumber(row.price_tick),
      sourceTimestampMs:finiteNumber(row.source_timestamp_ms),
      errorCode:row.error_code??null
    });
  }
  const groups=[...grouped.entries()].map(([market,listings])=>{
    const active=listings.filter(row=>row.marketStatus==="active");
    const benchmark=listings
      .filter(row=>row.comparableQuoteVolume24h!==null)
      .sort((a,b)=>b.comparableQuoteVolume24h-a.comparableQuoteVolume24h)[0]??null;
    return {
      market,
      baseAsset:market.split("/")[0],
      quoteUnit:market.split("/")[1],
      venueCount:listings.length,
      activeVenueCount:active.length,
      crossListedForResearch:active.length>=2,
      status:active.length>=2?"cross_listed_for_research":active.length===1?"single_active_venue":"no_active_venue",
      turnoverReference:benchmark?{
        venue:benchmark.venue,quoteVolume24h:benchmark.comparableQuoteVolume24h,
        quoteUnit:market.split("/")[1],
        source:"Nobitex public market stats; indicative reference, not a cross-venue normalized rank"
      }:null,
      listings:listings.sort((a,b)=>a.venue.localeCompare(b.venue))
    };
  }).sort((a,b)=>{
    if(a.quoteUnit!==b.quoteUnit) return a.quoteUnit.localeCompare(b.quoteUnit);
    const av=a.turnoverReference?.quoteVolume24h??-1;
    const bv=b.turnoverReference?.quoteVolume24h??-1;
    return bv-av||a.baseAsset.localeCompare(b.baseAsset);
  });
  return {
    status:"read_only_spot_market_universe",
    generatedAt:new Date().toISOString(),
    requestedLookbackHours:lookbackHours,
    latestCaptureAt:latestCaptureMs?new Date(latestCaptureMs).toISOString():null,
    venueCoverage:latestRuns.map(row=>({
      venue:row.venue,httpStatus:row.http_status,
      requestLatencyMs:row.request_latency_ms,
      listedMarketCount:Number(row.market_count)||0,
      activeMarketCount:Number(row.active_market_count)||0,
      errorCode:row.error_code??null,
      captureAt:row.captured_at_ms?new Date(row.captured_at_ms).toISOString():null
    })),
    historyCoverage:history.map(row=>({
      venue:row.venue,captureCount:Number(row.capture_count)||0,
      marketsObserved:Number(row.markets_observed)||0,
      latestCaptureAt:row.latest_capture_ms?new Date(row.latest_capture_ms).toISOString():null
    })),
    groups,
    summary:{
      marketGroups:groups.length,
      crossListedResearchGroups:groups.filter(group=>group.crossListedForResearch).length,
      activeVenueListings:groups.reduce((sum,group)=>sum+group.activeVenueCount,0),
      executionEligibleMarkets:0
    },
    limitations:{
      bookDepthCapturedForUniverse:false,
      userSpecificFeesVerified:false,
      accountBalancesRead:false,
      fullBookWalkCostKnown:false,
      executionEligible:false,
      automaticRoutingAllowed:false,
      note:"This catalog discovers public Spot listings and indicative turnover references. Markets must separately pass book, history, cost, strategy, account, legal and execution gates."
    },
    safety:{
      publicGetOnly:true,credentialsUsed:false,privateEndpointsUsed:false,
      ordersPlaced:0,cancellationsSent:0,fundsMoved:false
    }
  };
}

async function captureUniverseOnce(env,trigger="cron") {
  const startedAtMs=Date.now();
  const lock=await env.DB.prepare(
    "INSERT INTO domestic_exchange_universe_control (singleton_id,last_started_at_ms,last_status) "+
    "VALUES (1,?,'running') ON CONFLICT(singleton_id) DO UPDATE SET "+
    "last_started_at_ms=excluded.last_started_at_ms,last_finished_at_ms=NULL,"+
    "last_status='running',last_error_code=NULL "+
    "WHERE domestic_exchange_universe_control.last_started_at_ms<=?"
  ).bind(startedAtMs,startedAtMs-UNIVERSE_CAPTURE_COOLDOWN_MS).run();
  if(Number(lock.meta?.changes||0)!==1) return {status:"cooldown",trigger,startedAtMs};
  try {
    const keys=Object.keys(UNIVERSE_ENDPOINTS);
    const values=await Promise.all(keys.map(key=>fetchPublicJson(UNIVERSE_ENDPOINTS[key])));
    const payloads=Object.fromEntries(keys.map((key,index)=>[key,values[index]]));
    const capturedAtMs=Date.now();
    const snapshot=buildUniverseSnapshot(capturedAtMs,payloads);
    const statements=[
      ...snapshot.runs.map(run=>env.DB.prepare(UNIVERSE_RUN_INSERT_SQL).bind(
        capturedAtMs,run.venue,run.httpStatus,run.latencyMs,run.marketCount,
        run.activeMarketCount,run.errorCode
      )),
      ...snapshot.rows.map(row=>env.DB.prepare(UNIVERSE_MARKET_INSERT_SQL).bind(...row))
    ];
    if(statements.length) await env.DB.batch(statements);
    if(new Date(capturedAtMs).getUTCHours()===3&&new Date(capturedAtMs).getUTCMinutes()===0) {
      const cutoff=capturedAtMs-UNIVERSE_RETENTION_DAYS*86_400_000;
      await env.DB.batch([
        env.DB.prepare("DELETE FROM domestic_exchange_universe_snapshots WHERE captured_at_ms<?").bind(cutoff),
        env.DB.prepare("DELETE FROM domestic_exchange_universe_runs WHERE captured_at_ms<?").bind(cutoff)
      ]);
    }
    await env.DB.prepare(
      "UPDATE domestic_exchange_universe_control SET last_finished_at_ms=?,last_status='complete',"+
      "last_error_code=NULL WHERE singleton_id=1 AND last_started_at_ms=?"
    ).bind(Date.now(),startedAtMs).run();
    console.info("DOMESTIC_EXCHANGE_UNIVERSE_CAPTURE",JSON.stringify({
      trigger,capturedAt:new Date(capturedAtMs).toISOString(),
      venues:snapshot.runs.map(run=>({venue:run.venue,markets:run.marketCount,active:run.activeMarketCount,error:run.errorCode})),
      rowsWritten:snapshot.rows.length,liveOrders:0
    }));
    return {status:"complete",trigger,capturedAtMs,venueCount:snapshot.runs.length,marketCount:snapshot.rows.length};
  } catch(error) {
    const raw=String(error?.message||"");
    const errorCode=/^[a-z0-9_]+$/i.test(raw)?raw:"universe_capture_failed";
    try {
      await env.DB.prepare(
        "UPDATE domestic_exchange_universe_control SET last_finished_at_ms=?,last_status='error',"+
        "last_error_code=? WHERE singleton_id=1 AND last_started_at_ms=?"
      ).bind(Date.now(),errorCode,startedAtMs).run();
    } catch {}
    console.error("DOMESTIC_EXCHANGE_UNIVERSE_CAPTURE_FAILED",JSON.stringify({trigger,errorCode,liveOrders:0}));
    return {status:"error",trigger,errorCode};
  }
}

async function readUniverse(env,hours=168) {
  const lookbackHours=Math.max(1,Math.min(168,Math.trunc(Number(hours)||168)));
  const cutoff=Date.now()-lookbackHours*3_600_000;
  const latest=await env.DB.prepare(
    "SELECT MAX(captured_at_ms) AS captured_at_ms FROM domestic_exchange_universe_runs"
  ).first();
  const latestCaptureMs=Number(latest?.captured_at_ms)||null;
  if(!latestCaptureMs) return buildUniverseView({lookbackHours});
  const [latestRuns,latestRows,history]=await Promise.all([
    env.DB.prepare(
      "SELECT captured_at_ms,venue,http_status,request_latency_ms,market_count,active_market_count,error_code "+
      "FROM domestic_exchange_universe_runs WHERE captured_at_ms=? ORDER BY venue"
    ).bind(latestCaptureMs).all(),
    env.DB.prepare(
      "SELECT venue,symbol,base_asset,quote_asset,quote_unit,market_status,last_price,daily_change_raw,"+
      "base_volume_24h,quote_volume_24h_raw,quote_volume_unit,comparable_quote_volume_24h,"+
      "quote_conversion_factor,spread_bps,min_base_qty,min_quote_notional,base_step,price_tick,"+
      "source_timestamp_ms,error_code FROM domestic_exchange_universe_snapshots "+
      "WHERE captured_at_ms=? ORDER BY venue,symbol"
    ).bind(latestCaptureMs).all(),
    env.DB.prepare(
      "SELECT venue,COUNT(DISTINCT captured_at_ms) AS capture_count,"+
      "COUNT(DISTINCT symbol) AS markets_observed,MAX(captured_at_ms) AS latest_capture_ms "+
      "FROM domestic_exchange_universe_snapshots WHERE captured_at_ms>=? GROUP BY venue ORDER BY venue"
    ).bind(cutoff).all()
  ]);
  return buildUniverseView({
    latestRows:latestRows.results??[],
    latestRuns:latestRuns.results??[],
    history:history.results??[],
    latestCaptureMs,
    lookbackHours
  });
}


const BOOK_SAMPLER_COOLDOWN_MS = 25 * 60_000;
const BOOK_SAMPLER_RETENTION_DAYS = 30;
const BOOK_SAMPLER_MAX_VOLUME_PER_QUOTE = 1;
const BOOK_SAMPLER_MAX_ROTATION_PER_QUOTE = 1;
const BOOK_SAMPLER_MAX_ACTIVE_VENUES_PER_GROUP = 3;
const BOOK_SAMPLER_REQUESTS_PER_VENUE = 2;
const BOOK_SAMPLER_FETCH_CONCURRENCY = 4;

export function publicSubrequestBudget() {
  const baseCaptureRequests = REQUEST_KEYS.length;
  const universeDiscoveryRequests = Object.keys(UNIVERSE_ENDPOINTS).length;
  const maxMarketGroups = 2 * (
    BOOK_SAMPLER_MAX_VOLUME_PER_QUOTE + BOOK_SAMPLER_MAX_ROTATION_PER_QUOTE
  );
  const maxSamplerRequests = maxMarketGroups *
    BOOK_SAMPLER_MAX_ACTIVE_VENUES_PER_GROUP *
    BOOK_SAMPLER_REQUESTS_PER_VENUE;
  const maxExternalSubrequests = baseCaptureRequests +
    universeDiscoveryRequests + maxSamplerRequests;
  return {
    baseMarketCaptureRequests: baseCaptureRequests,
    universeDiscoveryRequests,
    maxSamplerMarketGroups: maxMarketGroups,
    maxActiveVenuesPerGroup: BOOK_SAMPLER_MAX_ACTIVE_VENUES_PER_GROUP,
    bookAndTradeRequestsPerVenue: BOOK_SAMPLER_REQUESTS_PER_VENUE,
    maxSamplerRequests,
    maxExternalSubrequestsPerInvocation: maxExternalSubrequests,
    maxSimultaneousOutgoingConnections: BOOK_SAMPLER_FETCH_CONCURRENCY,
    safetyMarginAgainst50ExternalSubrequests: 50 - maxExternalSubrequests
  };
}

const BOOK_SAMPLER_RUN_INSERT_SQL = [
  "INSERT INTO domestic_exchange_book_sampling_runs (",
  "captured_at_ms,universe_capture_ms,selected_group_count,venue_request_count,",
  "valid_book_count,failed_book_count,trade_tape_count,fresh_trade_count,failed_trade_count,error_code",
  ") VALUES (?,?,?,?,?,?,?,?,?,?)",
  "ON CONFLICT(captured_at_ms) DO NOTHING"
].join(" ");

const CROSS_VENUE_BOOK_INSERT_SQL = [
  "INSERT INTO domestic_exchange_cross_venue_book_snapshots (",
  "venue,base_asset,symbol,quote_unit,raw_quote_asset,captured_at_ms,",
  "universe_capture_ms,source_timestamp_ms,request_latency_ms,http_status,",
  "market_status,book_status,best_bid_raw,best_ask_raw,best_bid_comparable,",
  "best_ask_comparable,spread_bps,bid_depth_5_quote_raw,ask_depth_5_quote_raw,",
  "bid_depth_5_quote_comparable,ask_depth_5_quote_comparable,",
  "quote_conversion_factor,selection_reason,error_code,trade_count,",
  "latest_trade_time_ms,trade_request_latency_ms,trade_http_status,trade_error_code",
  ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  "ON CONFLICT(venue,symbol,captured_at_ms) DO NOTHING"
].join(" ");

export function selectCrossVenueBookCandidates(latestRows,lastSamples=[],options={}) {
  const maxVolume=Number.isInteger(options.maxVolumePerQuote)
    ? Math.max(0,options.maxVolumePerQuote)
    : BOOK_SAMPLER_MAX_VOLUME_PER_QUOTE;
  const maxRotation=Number.isInteger(options.maxRotationPerQuote)
    ? Math.max(0,options.maxRotationPerQuote)
    : BOOK_SAMPLER_MAX_ROTATION_PER_QUOTE;
  const grouped=new Map();
  for(const row of Array.isArray(latestRows)?latestRows:[]) {
    if(String(row.market_status??"").toLowerCase()!=="active") continue;
    const base=String(row.base_asset??"").toUpperCase();
    const quoteUnit=String(row.quote_unit??"").toUpperCase();
    const venue=String(row.venue??"").toUpperCase();
    const symbol=String(row.symbol??"").toUpperCase();
    if(!base||!quoteUnit||!venue||!symbol) continue;
    const key=base+"/"+quoteUnit;
    if(!grouped.has(key)) grouped.set(key,{
      key,baseAsset:base,quoteUnit,listings:[],turnoverReference:null,
      lastSampleMs:0,selectionReasons:new Set()
    });
    const group=grouped.get(key);
    group.listings.push({
      venue,symbol,
      rawQuoteAsset:String(row.quote_asset??"").toUpperCase(),
      quoteConversionFactor:finiteNumber(row.quote_conversion_factor)??1,
      marketStatus:"active"
    });
    const turnover=finiteNumber(row.comparable_quote_volume_24h);
    if(venue==="NOBITEX"&&turnover!==null&&turnover>=0) group.turnoverReference=turnover;
  }
  const lastByMarket=new Map();
  for(const row of Array.isArray(lastSamples)?lastSamples:[]) {
    const key=String(row.base_asset??"").toUpperCase()+"/"+String(row.quote_unit??"").toUpperCase();
    lastByMarket.set(key,finiteNumber(row.last_sample_ms)??0);
  }
  const groups=[...grouped.values()].filter(group=>{
    group.lastSampleMs=lastByMarket.get(group.key)??0;
    const venues=new Set(group.listings.map(row=>row.venue));
    group.listings.sort((a,b)=>a.venue.localeCompare(b.venue));
    return venues.size>=2;
  });
  const selected=new Map();
  for(const quoteUnit of ["TOMAN","USDT"]) {
    const quoteGroups=groups.filter(group=>group.quoteUnit===quoteUnit);
    const volumeSorted=quoteGroups
      .filter(group=>group.turnoverReference!==null)
      .sort((a,b)=>(b.turnoverReference-a.turnoverReference)||a.baseAsset.localeCompare(b.baseAsset));
    for(const group of volumeSorted.slice(0,maxVolume)) {
      group.selectionReasons.add("TURNOVER_REFERENCE_PRIORITY");
      selected.set(group.key,group);
    }
    const rotationSorted=[...quoteGroups].sort((a,b)=>
      (a.lastSampleMs-b.lastSampleMs) ||
      ((b.turnoverReference??-1)-(a.turnoverReference??-1)) ||
      a.baseAsset.localeCompare(b.baseAsset)
    );
    for(const group of rotationSorted.slice(0,maxRotation)) {
      group.selectionReasons.add("OLDEST_SAMPLE_ROTATION");
      selected.set(group.key,group);
    }
  }
  return [...selected.values()]
    .sort((a,b)=>a.quoteUnit.localeCompare(b.quoteUnit)||a.baseAsset.localeCompare(b.baseAsset))
    .map(group=>({
      baseAsset:group.baseAsset,
      quoteUnit:group.quoteUnit,
      turnoverReference:group.turnoverReference,
      lastSampleMs:group.lastSampleMs,
      selectionReason:group.selectionReasons.size===2
        ? "TURNOVER_AND_ROTATION"
        : [...group.selectionReasons][0]??"OLDEST_SAMPLE_ROTATION",
      listings:group.listings
    }));
}

export function crossVenueBookSymbol(listing) {
  const base=String(listing.baseAsset??"").toUpperCase();
  if(String(listing.venue??"").toUpperCase()==="NOBITEX") {
    return base+(String(listing.rawQuoteAsset??"").toUpperCase()==="RIAL"?"IRT":"USDT");
  }
  return String(listing.symbol??"").toUpperCase();
}

export function crossVenueBookUrl(listing) {
  const venue=String(listing.venue??"").toUpperCase();
  const symbol=crossVenueBookSymbol(listing);
  if(venue==="BITPIN") return "https://api.bitpin.org/api/v1/mth/orderbook/"+encodeURIComponent(symbol)+"/?limit=50";
  if(venue==="NOBITEX") return "https://apiv2.nobitex.ir/v3/orderbook/"+encodeURIComponent(symbol);
  if(venue==="TABDEAL") return "https://api1.tabdeal.org/r/api/v1/depth?symbol="+encodeURIComponent(symbol)+"&limit=5";
  throw new Error("unsupported_book_venue");
}

export function crossVenueTradeUrl(listing) {
  const venue=String(listing.venue??"").toUpperCase();
  const symbol=crossVenueBookSymbol(listing);
  if(venue==="BITPIN") return "https://api.bitpin.org/api/v1/mth/matches/"+encodeURIComponent(symbol)+"/?limit=50";
  if(venue==="NOBITEX") return "https://apiv2.nobitex.ir/v2/trades/"+encodeURIComponent(symbol);
  if(venue==="TABDEAL") return "https://api1.tabdeal.org/r/api/v1/trades?symbol="+encodeURIComponent(symbol)+"&limit=100";
  throw new Error("unsupported_trade_venue");
}

export function makeCrossVenueBookSnapshot(listing,result,capturedAtMs,universeCaptureMs,selectionReason) {
  const venue=String(listing.venue??"").toUpperCase();
  const envelope=result??{};
  const bookResult=envelope.book??envelope;
  const tradeResult=envelope.trades??{ok:false,status:null,latencyMs:null,payload:null,errorCode:"trades_request_missing"};
  const book=bookResult.ok?unwrapBook(venue,bookResult.payload):null;
  const metrics=calculateBookMetrics(book?.bids,book?.asks);
  const factor=finiteNumber(listing.quoteConversionFactor)??1;
  const rawBid=finiteNumber(metrics.bestBid);
  const rawAsk=finiteNumber(metrics.bestAsk);
  const bidDepth=finiteNumber(metrics.bidDepth5Quote);
  const askDepth=finiteNumber(metrics.askDepth5Quote);
  let errorCode=bookResult.errorCode??null;
  if(!bookResult.ok&&!errorCode) errorCode="book_request_failed";
  if(bookResult.ok&&metrics.status!=="ready") errorCode="book_"+metrics.status;
  const trades=tradeSummary(venue,tradeResult);
  const tradeErrorCode=tradeResult.ok?null:(tradeResult.errorCode??"trades_request_failed");
  return [
    venue,String(listing.baseAsset??"").toUpperCase(),
    crossVenueBookSymbol(listing),String(listing.quoteUnit??"").toUpperCase(),
    String(listing.rawQuoteAsset??"").toUpperCase(),
    capturedAtMs,universeCaptureMs,
    bookResult.ok?sourceTimestamp(venue,bookResult.payload):null,
    finiteNumber(bookResult.latencyMs),finiteNumber(bookResult.status),
    String(listing.marketStatus??"unknown"),bookResult.ok?metrics.status:"unavailable",
    rawBid,rawAsk,
    rawBid===null?null:rawBid*factor,
    rawAsk===null?null:rawAsk*factor,
    finiteNumber(metrics.spreadBps),
    bidDepth,askDepth,
    bidDepth===null?null:bidDepth*factor,
    askDepth===null?null:askDepth*factor,
    factor,selectionReason,errorCode,
    finiteNumber(trades.count),finiteNumber(trades.latestTimeMs),
    finiteNumber(tradeResult.latencyMs),finiteNumber(tradeResult.status),tradeErrorCode
  ];
}

async function mapWithConcurrency(items,concurrency,mapper) {
  const results=new Array(items.length);
  let cursor=0;
  const workerCount=Math.min(Math.max(1,concurrency),items.length);
  const workers=Array.from({length:workerCount},async()=>{
    while(true) {
      const index=cursor++;
      if(index>=items.length) break;
      try { results[index]=await mapper(items[index],index); }
      catch(error) {
        results[index]={ok:false,status:null,latencyMs:null,payload:null,
          errorCode:String(error?.message||"book_fetch_failed").slice(0,80)};
      }
    }
  });
  await Promise.all(workers);
  return results;
}

export function buildCrossVenueBookView({latestRows=[],history=[],latestRun=null,latestCaptureMs=null,lookbackHours=168,nowMs=Date.now()}) {
  const grouped=new Map();
  for(const row of Array.isArray(latestRows)?latestRows:[]) {
    const base=String(row.base_asset??"").toUpperCase();
    const quoteUnit=String(row.quote_unit??"").toUpperCase();
    if(!base||!quoteUnit) continue;
    const key=base+"/"+quoteUnit;
    if(!grouped.has(key)) grouped.set(key,[]);
    const sourceMs=finiteNumber(row.source_timestamp_ms);
    const capturedMs=finiteNumber(row.captured_at_ms);
    const tradeMs=finiteNumber(row.latest_trade_time_ms);
    const tradeAgeAtCapture=capturedMs===null||tradeMs===null?null:capturedMs-tradeMs;
    const tradeAgeAtResponse=tradeMs===null?null:nowMs-tradeMs;
    grouped.get(key).push({
      venue:row.venue,symbol:row.symbol,rawQuoteAsset:row.raw_quote_asset,
      marketStatus:row.market_status,bookStatus:row.book_status,
      bestBidRaw:finiteNumber(row.best_bid_raw),bestAskRaw:finiteNumber(row.best_ask_raw),
      bestBidComparable:finiteNumber(row.best_bid_comparable),bestAskComparable:finiteNumber(row.best_ask_comparable),
      spreadBps:finiteNumber(row.spread_bps),
      bidDepth5QuoteRaw:finiteNumber(row.bid_depth_5_quote_raw),
      askDepth5QuoteRaw:finiteNumber(row.ask_depth_5_quote_raw),
      bidDepth5QuoteComparable:finiteNumber(row.bid_depth_5_quote_comparable),
      askDepth5QuoteComparable:finiteNumber(row.ask_depth_5_quote_comparable),
      quoteConversionFactor:finiteNumber(row.quote_conversion_factor),
      capturedAt:capturedMs?new Date(capturedMs).toISOString():null,
      sampleAgeSeconds:capturedMs===null?null:Math.max(0,Math.round((nowMs-capturedMs)/1000)),
      sourceTimestampAt:sourceMs?new Date(sourceMs).toISOString():null,
      sourceTimestampAgeSeconds:sourceMs===null?null:Math.max(0,Math.round((nowMs-sourceMs)/1000)),
      tradeCount:finiteNumber(row.trade_count),
      latestTradeAt:tradeMs?new Date(tradeMs).toISOString():null,
      latestTradeAgeSeconds:tradeAgeAtResponse===null?null:Math.max(0,Math.round(tradeAgeAtResponse/1000)),
      tradeAgeAtCaptureSeconds:tradeAgeAtCapture===null?null:Math.round(tradeAgeAtCapture/1000),
      recentTradeFreshAtCapture:tradeAgeAtCapture!==null&&tradeAgeAtCapture>=-30_000&&tradeAgeAtCapture<=180_000,
      tradeRequestLatencyMs:finiteNumber(row.trade_request_latency_ms),
      tradeHttpStatus:finiteNumber(row.trade_http_status),
      tradeErrorCode:row.trade_error_code??null,
      requestLatencyMs:finiteNumber(row.request_latency_ms),
      httpStatus:finiteNumber(row.http_status),
      selectionReason:row.selection_reason,
      errorCode:row.error_code??null
    });
  }
  const groups=[...grouped.entries()].map(([market,listings])=>{
    const ready=listings.filter(row=>row.bookStatus==="ready");
    const fresh=ready.filter(row=>row.recentTradeFreshAtCapture);
    return {
      market,
      baseAsset:market.split("/")[0],
      quoteUnit:market.split("/")[1],
      sampledVenueCount:listings.length,
      validBookVenueCount:ready.length,
      freshTradeVenueCount:fresh.length,
      crossVenueBookReady:ready.length>=2,
      crossVenueResearchReady:fresh.length>=2,
      status:fresh.length>=2?"multiple_valid_books_with_fresh_trades":
        ready.length>=2?"multiple_valid_books_but_trade_freshness_incomplete":
        ready.length===1?"one_valid_book":"no_valid_books",
      listings:listings.sort((a,b)=>a.venue.localeCompare(b.venue))
    };
  }).sort((a,b)=>a.quoteUnit.localeCompare(b.quoteUnit)||a.baseAsset.localeCompare(b.baseAsset));
  const historyCoverage=(history??[]).map(row=>({
    venue:row.venue,baseAsset:row.base_asset,quoteUnit:row.quote_unit,
    captureCount:Number(row.capture_count)||0,
    freshTradeCaptureCount:Number(row.fresh_trade_capture_count)||0,
    latestCaptureAt:row.latest_capture_ms?new Date(row.latest_capture_ms).toISOString():null
  }));
  return {
    status:"read_only_cross_venue_book_sampling",
    generatedAt:new Date(nowMs).toISOString(),
    requestedLookbackHours:lookbackHours,
    latestCaptureAt:latestCaptureMs?new Date(latestCaptureMs).toISOString():null,
    latestRun:latestRun?{
      selectedMarketGroups:Number(latestRun.selected_group_count)||0,
      venueRequests:Number(latestRun.venue_request_count)||0,
      validBooks:Number(latestRun.valid_book_count)||0,
      failedBooks:Number(latestRun.failed_book_count)||0,
      tradeTapes:Number(latestRun.trade_tape_count)||0,
      freshTradeTapes:Number(latestRun.fresh_trade_count)||0,
      failedTradeTapes:Number(latestRun.failed_trade_count)||0,
      errorCode:latestRun.error_code??null
    }:null,
    historyCoverage,
    groups,
    summary:{
      sampledMarketGroups:groups.length,
      groupsWithAtLeastTwoValidBooks:groups.filter(group=>group.crossVenueBookReady).length,
      groupsWithAtLeastTwoFreshBooks:groups.filter(group=>group.crossVenueResearchReady).length,
      venueBookSnapshots:groups.reduce((sum,group)=>sum+group.sampledVenueCount,0),
      validVenueBooks:groups.reduce((sum,group)=>sum+group.validBookVenueCount,0),
      capturedTradeTapes:groups.reduce((sum,group)=>sum+group.listings.filter(row=>row.tradeCount!==null).length,0),
      freshTradeTapes:groups.reduce((sum,group)=>sum+group.freshTradeVenueCount,0),
      executionEligibleMarkets:0
    },
    requestBudget:publicSubrequestBudget(),
    limitations:{
      bookDepthIsTopFiveOnly:true,
      fullBookWalkAtConfiguredNotional:false,
      userSpecificFeesVerified:false,
      accountBalancesRead:false,
      recentTradeTapeCaptured:true,
      tradeFreshnessWindowSeconds:180,
      tradeFreshnessAnchor:"book_sample_capture_time",
      sampleAgeReportedSeparately:true,
      queuePositionAndPartialFillModelIncluded:false,
      bestVenueRankingProduced:false,
      liveRoutingAllowed:false,
      note:"Top-five public order-book snapshots plus recent public trade-tape freshness support research only. They are not a synchronized executable-price guarantee or proof of arbitrage."
    },
    safety:{
      publicGetOnly:true,credentialsUsed:false,privateEndpointsUsed:false,
      ordersPlaced:0,cancellationsSent:0,fundsMoved:false
    }
  };
}

async function captureCrossVenueBooksOnce(env,trigger="cron") {
  const startedAtMs=Date.now();
  const lock=await env.DB.prepare(
    "INSERT INTO domestic_exchange_book_sampling_control (singleton_id,last_started_at_ms,last_status) "+
    "VALUES (1,?,'running') ON CONFLICT(singleton_id) DO UPDATE SET "+
    "last_started_at_ms=excluded.last_started_at_ms,last_finished_at_ms=NULL,"+
    "last_status='running',last_error_code=NULL "+
    "WHERE domestic_exchange_book_sampling_control.last_started_at_ms<=?"
  ).bind(startedAtMs,startedAtMs-BOOK_SAMPLER_COOLDOWN_MS).run();
  if(Number(lock.meta?.changes||0)!==1) return {status:"cooldown",trigger,startedAtMs};
  try {
    const latest=await env.DB.prepare(
      "SELECT MAX(captured_at_ms) AS captured_at_ms FROM domestic_exchange_universe_runs"
    ).first();
    const universeCaptureMs=Number(latest?.captured_at_ms)||null;
    if(!universeCaptureMs) {
      await env.DB.prepare(
        "UPDATE domestic_exchange_book_sampling_control SET last_finished_at_ms=?,last_status='no_universe_snapshot',"+
        "last_error_code=NULL WHERE singleton_id=1 AND last_started_at_ms=?"
      ).bind(Date.now(),startedAtMs).run();
      return {status:"no_universe_snapshot",trigger};
    }
    const [universeRows,lastSamples]=await Promise.all([
      env.DB.prepare(
        "SELECT venue,symbol,base_asset,quote_asset,quote_unit,market_status,"+
        "comparable_quote_volume_24h,quote_conversion_factor "+
        "FROM domestic_exchange_universe_snapshots WHERE captured_at_ms=?"
      ).bind(universeCaptureMs).all(),
      env.DB.prepare(
        "SELECT base_asset,quote_unit,MAX(captured_at_ms) AS last_sample_ms "+
        "FROM domestic_exchange_cross_venue_book_snapshots GROUP BY base_asset,quote_unit"
      ).all()
    ]);
    const candidates=selectCrossVenueBookCandidates(
      universeRows.results??[],lastSamples.results??[]
    );
    const tasks=candidates.flatMap(group=>group.listings.map(listing=>({
      ...listing,baseAsset:group.baseAsset,quoteUnit:group.quoteUnit,
      selectionReason:group.selectionReason,universeCaptureMs
    })));
    const fetched=await mapWithConcurrency(tasks,BOOK_SAMPLER_FETCH_CONCURRENCY,async listing=>{
      const bookResult=await fetchPublicJson(crossVenueBookUrl(listing));
      const tradeResult=await fetchPublicJson(crossVenueTradeUrl(listing));
      return {book:bookResult,trades:tradeResult};
    });
    const capturedAtMs=Date.now();
    const rows=tasks.map((listing,index)=>makeCrossVenueBookSnapshot(
      listing,fetched[index],capturedAtMs,universeCaptureMs,listing.selectionReason
    ));
    const validBookCount=rows.filter(row=>row[11]==="ready").length;
    const failedBookCount=rows.length-validBookCount;
    const tradeTapeCount=rows.filter(row=>row[24]!==null).length;
    const freshTradeTapeCount=rows.filter(row=>{
      if(row[25]===null) return false;
      const age=capturedAtMs-row[25];
      return age>=-30_000&&age<=180_000;
    }).length;
    const failedTradeTapeCount=rows.length-tradeTapeCount;
    const statements=[
      env.DB.prepare(BOOK_SAMPLER_RUN_INSERT_SQL).bind(
        capturedAtMs,universeCaptureMs,candidates.length,tasks.length,
        validBookCount,failedBookCount,tradeTapeCount,freshTradeTapeCount,failedTradeTapeCount,null
      ),
      ...rows.map(row=>env.DB.prepare(CROSS_VENUE_BOOK_INSERT_SQL).bind(...row))
    ];
    await env.DB.batch(statements);
    if(new Date(capturedAtMs).getUTCHours()===3&&new Date(capturedAtMs).getUTCMinutes()===0) {
      const cutoff=capturedAtMs-BOOK_SAMPLER_RETENTION_DAYS*86_400_000;
      await env.DB.batch([
        env.DB.prepare("DELETE FROM domestic_exchange_cross_venue_book_snapshots WHERE captured_at_ms<?").bind(cutoff),
        env.DB.prepare("DELETE FROM domestic_exchange_book_sampling_runs WHERE captured_at_ms<?").bind(cutoff)
      ]);
    }
    await env.DB.prepare(
      "UPDATE domestic_exchange_book_sampling_control SET last_finished_at_ms=?,last_status='complete',"+
      "last_error_code=NULL WHERE singleton_id=1 AND last_started_at_ms=?"
    ).bind(Date.now(),startedAtMs).run();
    console.info("DOMESTIC_EXCHANGE_CROSS_VENUE_BOOK_CAPTURE",JSON.stringify({
      trigger,capturedAt:new Date(capturedAtMs).toISOString(),
      universeCaptureAt:new Date(universeCaptureMs).toISOString(),
      selectedMarketGroups:candidates.length,venueRequests:tasks.length,
      validBooks:validBookCount,failedBooks:failedBookCount,
      tradeTapes:tradeTapeCount,freshTradeTapes:freshTradeTapeCount,failedTradeTapes:failedTradeTapeCount,
      subrequestBudget:publicSubrequestBudget(),liveOrders:0
    }));
    return {status:"complete",trigger,capturedAtMs,selectedMarketGroups:candidates.length,
      venueRequests:tasks.length,validBooks:validBookCount,failedBooks:failedBookCount};
  } catch(error) {
    const raw=String(error?.message||"");
    const errorCode=/^[a-z0-9_]+$/i.test(raw)?raw:"book_sampling_failed";
    try {
      await env.DB.prepare(
        "UPDATE domestic_exchange_book_sampling_control SET last_finished_at_ms=?,last_status='error',"+
        "last_error_code=? WHERE singleton_id=1 AND last_started_at_ms=?"
      ).bind(Date.now(),errorCode,startedAtMs).run();
    } catch {}
    console.error("DOMESTIC_EXCHANGE_CROSS_VENUE_BOOK_CAPTURE_FAILED",JSON.stringify({trigger,errorCode,liveOrders:0}));
    return {status:"error",trigger,errorCode};
  }
}

async function readCrossVenueBooks(env,hours=168) {
  const lookbackHours=Math.max(1,Math.min(168,Math.trunc(Number(hours)||168)));
  const cutoff=Date.now()-lookbackHours*3_600_000;
  const latest=await env.DB.prepare(
    "SELECT MAX(captured_at_ms) AS captured_at_ms FROM domestic_exchange_book_sampling_runs"
  ).first();
  const latestCaptureMs=Number(latest?.captured_at_ms)||null;
  if(!latestCaptureMs) return buildCrossVenueBookView({lookbackHours});
  const [latestRun,latestRows,history]=await Promise.all([
    env.DB.prepare(
      "SELECT captured_at_ms,universe_capture_ms,selected_group_count,venue_request_count,"+
      "valid_book_count,failed_book_count,trade_tape_count,fresh_trade_count,failed_trade_count,error_code "+
      "FROM domestic_exchange_book_sampling_runs "+
      "WHERE captured_at_ms=? LIMIT 1"
    ).bind(latestCaptureMs).first(),
    env.DB.prepare(
      "SELECT venue,base_asset,symbol,quote_unit,raw_quote_asset,captured_at_ms,"+
      "universe_capture_ms,source_timestamp_ms,request_latency_ms,http_status,market_status,book_status,"+
      "best_bid_raw,best_ask_raw,best_bid_comparable,best_ask_comparable,spread_bps,"+
      "bid_depth_5_quote_raw,ask_depth_5_quote_raw,bid_depth_5_quote_comparable,"+
      "ask_depth_5_quote_comparable,quote_conversion_factor,selection_reason,error_code,"+
      "trade_count,latest_trade_time_ms,trade_request_latency_ms,trade_http_status,trade_error_code "+
      "FROM domestic_exchange_cross_venue_book_snapshots WHERE captured_at_ms=? ORDER BY quote_unit,base_asset,venue"
    ).bind(latestCaptureMs).all(),
    env.DB.prepare(
      "SELECT venue,base_asset,quote_unit,COUNT(DISTINCT captured_at_ms) AS capture_count,"+
      "SUM(CASE WHEN latest_trade_time_ms IS NOT NULL AND "+
      "latest_trade_time_ms>=captured_at_ms-180000 AND latest_trade_time_ms<=captured_at_ms+30000 "+
      "THEN 1 ELSE 0 END) AS fresh_trade_capture_count,"+
      "MAX(captured_at_ms) AS latest_capture_ms FROM domestic_exchange_cross_venue_book_snapshots "+
      "WHERE captured_at_ms>=? GROUP BY venue,base_asset,quote_unit ORDER BY quote_unit,base_asset,venue"
    ).bind(cutoff).all()
  ]);
  return buildCrossVenueBookView({
    latestRows:latestRows.results??[],history:history.results??[],
    latestRun,latestCaptureMs,lookbackHours
  });
}

function json(data,status=200) {
  return new Response(JSON.stringify(data),{
    status,
    headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",
      "x-content-type-options":"nosniff"}
  });
}

async function readSummary(env,hours=24) {
  const safeHours=Math.max(1,Math.min(168,Math.trunc(Number(hours)||24)));
  const cutoff=Date.now()-safeHours*3_600_000;
  const [rows,last]=await Promise.all([
    env.DB.prepare(
      "SELECT s.venue,s.symbol,s.base_asset,s.quote_asset,s.quote_unit,"+
      "COUNT(*) AS snapshots,"+
      "SUM(CASE WHEN s.book_status='ready' THEN 1 ELSE 0 END) AS valid_books,"+
      "ROUND(100.0*SUM(CASE WHEN s.book_status='ready' THEN 1 ELSE 0 END)/COUNT(*),2) AS valid_book_pct,"+
      "ROUND(AVG(s.spread_bps),2) AS avg_spread_bps,"+
      "ROUND(MIN(s.spread_bps),2) AS min_spread_bps,"+
      "ROUND(AVG(s.bid_depth_5_quote),2) AS avg_bid_depth_5_quote,"+
      "ROUND(AVG(s.ask_depth_5_quote),2) AS avg_ask_depth_5_quote,"+
      "ROUND(AVG(s.latency_ms),2) AS avg_latency_ms,"+
      "MIN(s.captured_at_ms) AS first_capture_ms,"+
      "MAX(s.latest_trade_time_ms) AS latest_trade_time_ms,"+
      "MAX(s.captured_at_ms) AS latest_capture_ms,"+
      "(SELECT latest.market_status FROM domestic_exchange_book_snapshots latest "+
      "WHERE latest.venue=s.venue AND latest.symbol=s.symbol "+
      "ORDER BY latest.captured_at_ms DESC LIMIT 1) AS latest_market_status "+
      "FROM domestic_exchange_book_snapshots s WHERE s.captured_at_ms>=? "+
      "GROUP BY s.venue,s.symbol,s.base_asset,s.quote_asset,s.quote_unit "+
      "ORDER BY s.venue,s.symbol"
    ).bind(cutoff).all(),
    env.DB.prepare(
      "SELECT MAX(captured_at_ms) AS latest_capture_ms,COUNT(*) AS total_rows "+
      "FROM domestic_exchange_book_snapshots"
    ).first()
  ]);
  return {
    status:"read_only_public_market_shadow",
    generatedAt:new Date().toISOString(),
    lookbackHours:safeHours,
    summary:(rows.results??[]).map(row=>{
      const latestTradeMs=Number(row.latest_trade_time_ms)||null;
      return {
        ...row,
        latestTradeAt:latestTradeMs?new Date(latestTradeMs).toISOString():null,
        latestTradeAgeSeconds:latestTradeMs?Math.max(0,Math.round((Date.now()-latestTradeMs)/1000)):null
      };
    }),
    storage:{latestCaptureAt:last?.latest_capture_ms?new Date(last.latest_capture_ms).toISOString():null,
      totalRows:Number(last?.total_rows)||0},
    safety:{publicGetOnly:true,credentialsUsed:false,privateEndpointsUsed:false,
      ordersPlaced:0,cancellationsSent:0,fundsMoved:false}
  };
}

export default {
  async fetch(request,env,ctx) {
    const url=new URL(request.url);
    if (request.method!=="GET") return json({error:"method_not_allowed"},405);
    if (url.pathname==="/collect") {
      ctx.waitUntil(Promise.all([
        captureOnce(env,"http"),
        captureUniverseOnce(env,"http"),
        captureCrossVenueBooksOnce(env,"http")
      ]));
      return json({status:"accepted",mode:"public_market_shadow_only",
        note:"Collection runs asynchronously; the database cooldown prevents duplicate runs.",
        safety:{credentialsUsed:false,ordersPlaced:0,fundsMoved:false}},202);
    }
    if (url.pathname==="/health") {
      const [row,run]=await Promise.all([
        env.DB.prepare(
          "SELECT COUNT(*) AS rows,MAX(captured_at_ms) AS latest_capture_ms "+
          "FROM domestic_exchange_book_snapshots"
        ).first(),
        env.DB.prepare(
          "SELECT last_started_at_ms,last_finished_at_ms,last_status,last_error_code "+
          "FROM domestic_exchange_shadow_control WHERE singleton_id=1"
        ).first()
      ]);
      return json({status:"ok",mode:"public_market_shadow_only",
        snapshots:Number(row?.rows)||0,
        latestCaptureAt:row?.latest_capture_ms?new Date(row.latest_capture_ms).toISOString():null,
        lastRun:run?{startedAt:new Date(run.last_started_at_ms).toISOString(),
          finishedAt:run.last_finished_at_ms?new Date(run.last_finished_at_ms).toISOString():null,
          status:run.last_status,errorCode:run.last_error_code}:null,
        safety:{credentialsUsed:false,ordersPlaced:0,fundsMoved:false}});
    }
    if (url.pathname==="/summary") {
      try { return json(await readSummary(env,url.searchParams.get("hours")??24)); }
      catch { return json({status:"unavailable",error:"summary_read_failed"},503); }
    }
    if (url.pathname==="/comparison") {
      try {
        const summary=await readSummary(env,url.searchParams.get("hours")??168);
        return json(buildVenueComparison(summary));
      } catch {
        return json({status:"unavailable",error:"comparison_read_failed"},503);
      }
    }
    if (url.pathname==="/universe") {
      try { return json(await readUniverse(env,url.searchParams.get("hours")??168)); }
      catch { return json({status:"unavailable",error:"universe_read_failed"},503); }
    }
    if (url.pathname==="/books") {
      try { return json(await readCrossVenueBooks(env,url.searchParams.get("hours")??168)); }
      catch { return json({status:"unavailable",error:"book_sampling_read_failed"},503); }
    }
    return json({error:"not_found"},404);
  },
  async scheduled(_event,env,ctx) {
    ctx.waitUntil(Promise.all([
      captureOnce(env,"cron"),
      captureUniverseOnce(env,"cron"),
      captureCrossVenueBooksOnce(env,"cron")
    ]));
  }
};

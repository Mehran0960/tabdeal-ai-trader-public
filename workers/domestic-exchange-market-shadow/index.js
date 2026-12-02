const REQUEST_TIMEOUT_MS = 7_000;
const RETENTION_DAYS = 30;
const CAPTURE_COOLDOWN_MS = 4 * 60_000;
const MAX_TRADE_ROWS = 100;
const USER_AGENT = "domestic-exchange-market-shadow/1.0";

const ENDPOINTS = Object.freeze({
  exirBook: "https://api.exir.io/v2/orderbook?symbol=btc-usdt",
  exirTrades: "https://api.exir.io/v2/trades?symbol=btc-usdt",
  exirTicker: "https://api.exir.io/v2/ticker?symbol=btc-usdt",
  exirConstants: "https://api.exir.io/v2/constants",

  wallexMarkets: "https://api.wallex.ir/v1/markets",
  wallexBook: "https://api.wallex.ir/v1/depth?symbol=BTCUSDT",
  wallexTrades: "https://api.wallex.ir/v1/trades?symbol=BTCUSDT",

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
  {venue:"EXIR",symbol:"BTCUSDT",base:"BTC",quote:"USDT",unit:"USDT",
    bookKey:"exirBook",tradesKey:"exirTrades",tickerKey:"exirTicker",marketKey:"exirConstants"},
  {venue:"WALLEX",symbol:"BTCUSDT",base:"BTC",quote:"USDT",unit:"USDT",
    bookKey:"wallexBook",tradesKey:"wallexTrades",tickerKey:null,marketKey:"wallexMarkets"},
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
      ctx.waitUntil(captureOnce(env,"http"));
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
    return json({error:"not_found"},404);
  },
  async scheduled(_event,env,ctx) {
    ctx.waitUntil(captureOnce(env,"cron"));
  }
};

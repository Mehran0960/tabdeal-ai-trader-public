const EXIR_BASE = "https://api.exir.io/v2";
const WALLEX_BASE = "https://api.wallex.ir/v1";
const TABDEAL_BASE = "https://api1.tabdeal.org/r/api/v1";
const BITPIN_BASE = "https://api.bitpin.org/api/v1";
const NOBITEX_BASE = "https://apiv2.nobitex.ir";

export const REFERENCE_BTC_QUANTITY = "0.000033";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positive = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
const finite = value => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

function exirBook(payload) {
  const book = payload?.["btc-usdt"];
  if (!isRecord(book)) return null;
  return {bids: book.bids, asks: book.asks, timestamp: book.timestamp ?? null};
}

function wallexBook(payload) {
  const result = payload?.result;
  if (!isRecord(result)) return null;
  return {bids: result.bid, asks: result.ask, timestamp: result.timestamp ?? null};
}

function tabdealBook(payload) {
  if (!isRecord(payload)) return null;
  return {bids: payload.bids, asks: payload.asks, timestamp: payload.timestamp ?? null};
}

function normalizeLevels(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(level => {
    const price = Array.isArray(level) ? positive(level[0]) : positive(level?.price);
    const quantity = Array.isArray(level) ? positive(level[1]) : positive(level?.quantity);
    return price && quantity ? [{price, quantity}] : [];
  }).sort((a, b) => b.price - a.price);
}

export function estimateSellBook(book, baseQuantity = REFERENCE_BTC_QUANTITY, quoteAsset = "USDT") {
  const quantity = positive(baseQuantity);
  const bids = normalizeLevels(book?.bids);
  const asks = normalizeLevels(book?.asks);
  if (!quantity || !bids.length || !asks.length) {
    return {
      status: "unavailable",
      bestBid: bids[0]?.price ?? null,
      bestAsk: asks.length ? Math.min(...asks.map(level => level.price)) : null,
      spreadBps: null,
      referenceQuantityBtc: String(baseQuantity),
      quoteAsset,
      estimatedGrossQuote: null,
      estimatedGrossUsdt: null,
      estimatedGrossToman: null,
      visibleBidQuantityBtc: bids.reduce((sum, level) => sum + level.quantity, 0),
      canFillReferenceQuantity: false,
      estimatedGrossUsdt: null,
      estimatedVwap: null
    };
  }

  const bestBid = bids[0].price;
  const bestAsk = Math.min(...asks.map(level => level.price));
  const bookCrossed = bestAsk < bestBid;
  const spreadBps = !bookCrossed
    ? ((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 10_000
    : null;
  let remaining = quantity;
  let gross = 0;
  let visibleBidQuantity = 0;
  for (const level of bids) {
    visibleBidQuantity += level.quantity;
    if (remaining <= 1e-14) break;
    const used = Math.min(remaining, level.quantity);
    gross += used * level.price;
    remaining -= used;
  }
  const canFill = remaining <= Math.max(1e-14, quantity * 1e-10);
  return {
    status: bookCrossed ? "crossed_book" : canFill ? "visible_depth_covers_reference_quantity" : "visible_depth_insufficient",
    bestBid,
    bestAsk,
    spreadBps,
    referenceQuantityBtc: String(baseQuantity),
    quoteAsset,
    visibleBidQuantityBtc: visibleBidQuantity,
    canFillReferenceQuantity: canFill && !bookCrossed,
    estimatedGrossQuote: canFill ? gross : null,
    estimatedGrossUsdt: canFill && quoteAsset === "USDT" ? gross : null,
    estimatedGrossToman: canFill && (quoteAsset === "TOMAN" || quoteAsset === "IRT")
      ? gross
      : canFill && quoteAsset === "RIAL" ? gross / 10 : null,
    estimatedVwap: canFill ? gross / quantity : null
  };
}

function getFilter(market, name) {
  return Array.isArray(market?.filters)
    ? market.filters.find(item => isRecord(item) && item.filterType === name) ?? null
    : null;
}

function assessExir(payloads, book, trades, referenceQuantityBtc = REFERENCE_BTC_QUANTITY) {
  const pair = payloads.constants?.pairs?.["btc-usdt"] ?? null;
  const ticker = payloads.ticker;
  const tradeRows = trades?.["btc-usdt"];
  const execution = estimateSellBook(exirBook(book), referenceQuantityBtc);
  const minBaseQty = positive(pair?.min_size);
  const step = positive(pair?.increment_size);
  const bestBid = execution.bestBid;
  const estimatedReferenceNotional = bestBid ? bestBid * Number(referenceQuantityBtc) : null;
  const minBaseNotional = minBaseQty && bestBid ? minBaseQty * bestBid : null;
  return {
    provider: "Exir",
    market: "btc-usdt",
    marketListed: Boolean(pair),
    marketActive: typeof pair?.active === "boolean" ? pair.active : null,
    minimumBaseQuantityBtc: minBaseQty,
    baseQuantityIncrementBtc: step,
    minimumBaseQuantityApproxUsdt: minBaseNotional,
    minimumQuoteNotionalUsdt: null,
    minimumRuleSource: pair ? "GET /v2/constants pairs.btc-usdt" : "not returned",
    referenceQuantityEstimatedNotionalUsdt: estimatedReferenceNotional,
    referenceQuantityMeetsKnownMinimum: minBaseQty === null
      ? null
      : Number(referenceQuantityBtc) >= minBaseQty,
    tickSize: positive(pair?.increment_price),
    tickerLast: positive(ticker?.last ?? ticker?.close),
    tickerTimestamp: ticker?.timestamp ?? null,
    recentTradeCount: Array.isArray(tradeRows) ? tradeRows.length : 0,
    book: execution,
    api: {
      health: payloads.health ? "reachable" : "unavailable",
      constants: pair ? "btc-usdt pair metadata present" : "pair metadata missing",
      ticker: positive(ticker?.last ?? ticker?.close) ? "usable" : "missing_or_invalid",
      orderbook: execution.status === "unavailable" ? "missing_or_invalid" : "usable",
      trades: Array.isArray(tradeRows) ? "usable" : "missing_or_invalid"
    },
    documentationCaveat: "The public API docs show a sample min_size/increment_size that appears dated; this live response must be authoritative and should be rechecked before any account migration."
  };
}

function assessWallex(payloads, spotBook, otcBook, referenceQuantityBtc = REFERENCE_BTC_QUANTITY) {
  const spotMarket = payloads.markets?.result?.symbols?.BTCUSDT ?? null;
  const otcMarket = payloads.otcMarkets?.result?.symbols?.BTCUSDT ?? null;
  const spotBookAssessment = estimateSellBook(wallexBook(spotBook), referenceQuantityBtc);
  const otcBookAssessment = otcBook
    ? estimateSellBook(wallexBook(otcBook), referenceQuantityBtc)
    : {status: "not_probed_no_public_otc_quote"};
  const minSpotNotional = positive(spotMarket?.minNotional);
  const minOtcNotional = positive(otcMarket?.minNotional);
  const bestBid = spotBookAssessment.bestBid;
  const referenceNotional = bestBid ? bestBid * Number(referenceQuantityBtc) : null;
  const minQty = positive(spotMarket?.minQty);
  return {
    provider: "Wallex",
    market: "BTCUSDT",
    spot: {
      marketListed: Boolean(spotMarket),
      minimumBaseQuantityBtc: minQty,
      baseQuantityPrecision: finite(spotMarket?.stepSize),
      baseAssetPrecision: finite(spotMarket?.baseAssetPrecision),
      quoteAssetPrecision: finite(spotMarket?.quotePrecision),
      minimumQuoteNotionalUsdt: minSpotNotional,
      referenceQuantityEstimatedNotionalUsdt: referenceNotional,
      referenceQuantityMeetsKnownMinimum: minQty === null || referenceNotional === null
        ? null
        : Number(referenceQuantityBtc) >= minQty && referenceNotional >= minSpotNotional,
      book: spotBookAssessment
    },
    otc: {
      marketListed: Boolean(otcMarket),
      minimumBaseQuantityBtc: positive(otcMarket?.minQty),
      minimumQuoteNotionalUsdt: minOtcNotional,
      sellStatus: otcMarket?.sellStatus ?? null,
      referenceQuantityEstimatedNotionalUsdt: referenceNotional,
      pricingBasis: "BTCUSDT spot best bid; not an OTC execution quote",
      referenceQuantityMeetsKnownMinimum: !otcMarket || minOtcNotional === null || referenceNotional === null
        ? null
        : referenceNotional >= minOtcNotional,
      book: otcBookAssessment
    },
    recentTradeCount: Array.isArray(payloads.trades?.result?.trades)
      ? payloads.trades.result.trades.length
      : Array.isArray(payloads.trades?.result?.latestTrades)
        ? payloads.trades.result.latestTrades.length
        : Array.isArray(payloads.trades?.result?.data)
          ? payloads.trades.result.data.length
          : null,
    api: {
      markets: spotMarket ? "usable" : "missing_or_invalid",
      depth: spotBookAssessment.status === "unavailable" ? "missing_or_invalid" : "usable",
      otcMarkets: otcMarket ? "usable" : "missing_or_invalid",
      trades: payloads.trades ? "reachable" : "unavailable"
    },
    documentationCaveat: "Wallex stepSize and tickSize are decimal precision counts in the documented market schema, not literal increments. Current minNotional values are read from the live public market response."
  };
}

function assessTabdeal(payloads, depth, referenceQuantityBtc = REFERENCE_BTC_QUANTITY) {
  const markets = Array.isArray(payloads.exchangeInfo) ? payloads.exchangeInfo : [];
  const market = markets.find(item =>
    isRecord(item) &&
    String(item.symbol ?? "").toUpperCase() === "BTCUSDT" &&
    item.status === "TRADING" &&
    item.isSpotTradingAllowed === true
  ) ?? null;
  const lot = getFilter(market, "MARKET_LOT_SIZE") ?? getFilter(market, "LOT_SIZE");
  const notional = getFilter(market, "NOTIONAL") ?? getFilter(market, "MIN_NOTIONAL");
  const book = estimateSellBook(tabdealBook(depth), referenceQuantityBtc);
  const minBase = positive(lot?.minQty);
  const minQuote = positive(notional?.minNotional);
  const referenceNotional = book.bestBid ? book.bestBid * Number(referenceQuantityBtc) : null;
  return {
    provider: "Tabdeal",
    market: "BTCUSDT",
    reference: true,
    marketListed: Boolean(market),
    marketActive: market ? true : null,
    minimumBaseQuantityBtc: minBase,
    baseQuantityStepBtc: positive(lot?.stepSize),
    minimumQuoteNotionalUsdt: minQuote,
    referenceQuantityEstimatedNotionalUsdt: referenceNotional,
    referenceQuantityMeetsKnownMinimum: minBase === null || referenceNotional === null
      ? null
      : Number(referenceQuantityBtc) >= minBase &&
        (minQuote === null || referenceNotional >= minQuote),
    book,
    api: {
      exchangeInfo: market ? "usable" : "market_missing_or_not_active",
      depth: book.status === "unavailable" ? "missing_or_invalid" : "usable"
    }
  };
}

function unwrapApiPayload(payload) {
  if (isRecord(payload) && payload.body !== undefined) return payload.body;
  return payload;
}

function payloadRows(payload) {
  const value = unwrapApiPayload(payload);
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.results)) return value.results;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

function bitpinBook(payload) {
  const value = unwrapApiPayload(payload);
  if (!isRecord(value)) return null;
  return {bids:value.bids,asks:value.asks,timestamp:value.timestamp??null};
}

function nobitexBook(payload) {
  const value = unwrapApiPayload(payload);
  if (!isRecord(value) || value.status !== "ok") return null;
  return {bids:value.bids,asks:value.asks,timestamp:value.lastUpdate??null};
}

function assessBitpinPair({symbol,quoteAsset,markets,tickers,book,trades},
  referenceQuantityBtc=REFERENCE_BTC_QUANTITY) {
  const marketRows=payloadRows(markets);
  const tickerRows=payloadRows(tickers);
  const market=marketRows.find(row=>String(row?.symbol??"").toUpperCase()===symbol)??null;
  const ticker=tickerRows.find(row=>String(row?.symbol??"").toUpperCase()===symbol)??null;
  const tradeRows=payloadRows(trades);
  const execution=estimateSellBook(bitpinBook(book),referenceQuantityBtc,quoteAsset);
  const listed=Boolean(market);
  const active=listed&&market.tradable===true&&market.suspended!==true;
  return {
    provider:"Bitpin",
    market:symbol,
    quoteAsset,
    quoteUnit:quoteAsset==="IRT"?"TOMAN":"USDT",
    marketListed:listed,
    marketActive:listed?active:null,
    minimumBaseQuantityBtc:null,
    minimumQuoteNotional:null,
    pricePrecision:finite(market?.price_precision),
    baseAmountPrecision:finite(market?.base_amount_precision),
    quoteAmountPrecision:finite(market?.quote_amount_precision),
    tickerLast:positive(ticker?.price),
    tickerTimestamp:finite(ticker?.timestamp),
    recentTradeCount:tradeRows.length,
    book:execution,
    api:{
      markets:marketRows.length?"usable":"missing_or_invalid",
      tickers:tickerRows.length?"usable":"missing_or_invalid",
      orderbook:execution.status==="unavailable"?"missing_or_invalid":"usable",
      trades:Array.isArray(unwrapApiPayload(trades))?"usable":"missing_or_invalid"
    },
    documentationCaveat:"Bitpin's official public SDK describes these market-data routes as unauthenticated. Public market metadata does not expose a verified minimum notional in the normalized response; do not infer one from precision fields."
  };
}

function assessNobitexPair({symbol,quoteAsset,stats,book,trades},
  referenceQuantityBtc=REFERENCE_BTC_QUANTITY) {
  const statsBody=unwrapApiPayload(stats);
  const statsMap=isRecord(statsBody?.stats)?statsBody.stats:{};
  const statKey=quoteAsset==="RIAL"?"btc-rls":"btc-usdt";
  const market=statsMap[statKey]??null;
  const bookBody=nobitexBook(book);
  const tradeBody=unwrapApiPayload(trades);
  const tradeRows=Array.isArray(tradeBody?.trades)?tradeBody.trades:[];
  const execution=estimateSellBook(bookBody,referenceQuantityBtc,quoteAsset);
  return {
    provider:"Nobitex",
    market:symbol,
    quoteAsset,
    quoteUnit:quoteAsset,
    marketListed:Boolean(market),
    marketActive:market?market.isClosed!==true:null,
    bestBid:positive(bookBody?.bids?.[0]?.[0]),
    bestAsk:positive(bookBody?.asks?.[0]?.[0]),
    tickerLast:positive(market?.latest),
    tickerTimestamp:null,
    baseVolume:positive(market?.volumeSrc),
    quoteVolume:positive(market?.volumeDst),
    recentTradeCount:tradeRows.length,
    book:execution,
    api:{
      stats:market?"usable":"market_missing_or_stats_unavailable",
      orderbook:execution.status==="unavailable"?"missing_or_invalid":"usable",
      trades:Array.isArray(tradeBody?.trades)?"usable":"missing_or_invalid"
    },
    ...(quoteAsset==="RIAL"?{tomanConversion:{numerator:1,denominator:10,unit:"TOMAN"}}:{}),
    documentationCaveat:quoteAsset==="RIAL"
      ?"Nobitex's BTCIRT path and market stats use Rial-denominated prices; divide quote amounts by 10 before comparing with Toman venues."
      :"Nobitex public market-data path is BTCUSDT; quote amounts are USDT."
  };
}

async function getJson(fetchImpl, url, timeoutMs) {
  const started = Date.now();
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {accept: "application/json", "user-agent": "tabdeal-ai-trader-readonly-probe/1.0"},
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs)
    });
    const latencyMs = Math.max(0, Date.now() - started);
    if (!response.ok) {
      return {ok: false, status: response.status, latencyMs, payload: null};
    }
    const payload = await response.json();
    return {ok: true, status: response.status, latencyMs, payload};
  } catch (error) {
    return {
      ok: false,
      status: null,
      latencyMs: Math.max(0, Date.now() - started),
      payload: null,
      error: String(error?.name || "Error").slice(0, 40)
    };
  }
}

function callSummary(results) {
  return Object.fromEntries(Object.entries(results).map(([name, value]) => [
    name,
    {status: value.ok ? "ok" : value.status ?? value.error ?? "failed", latencyMs: value.latencyMs}
  ]));
}

export async function runDomesticExchangeProbe({
  fetchImpl = fetch,
  now = () => new Date(),
  timeoutMs = 10_000,
  referenceQuantityBtc = REFERENCE_BTC_QUANTITY
} = {}) {
  const exirUrls = {
    health: EXIR_BASE + "/health",
    constants: EXIR_BASE + "/constants",
    ticker: EXIR_BASE + "/ticker?symbol=btc-usdt",
    orderbook: EXIR_BASE + "/orderbook?symbol=btc-usdt",
    trades: EXIR_BASE + "/trades?symbol=btc-usdt"
  };
  const wallexUrls = {
    markets: WALLEX_BASE + "/markets",
    depth: WALLEX_BASE + "/depth?symbol=BTCUSDT",
    otcMarkets: WALLEX_BASE + "/otc/markets",
    trades: WALLEX_BASE + "/trades?symbol=BTCUSDT"
  };
  const tabdealUrls = {
    exchangeInfo: TABDEAL_BASE + "/exchangeInfo",
    depth: TABDEAL_BASE + "/depth?symbol=BTCUSDT&limit=5"
  };
  const bitpinUrls = {
    markets: BITPIN_BASE + "/mkt/markets/",
    tickers: BITPIN_BASE + "/mkt/tickers/",
    bookBtcUsdt: BITPIN_BASE + "/mth/orderbook/BTC_USDT/?limit=50",
    tradesBtcUsdt: BITPIN_BASE + "/mth/matches/BTC_USDT/?limit=50",
    bookBtcIrt: BITPIN_BASE + "/mth/orderbook/BTC_IRT/?limit=50",
    tradesBtcIrt: BITPIN_BASE + "/mth/matches/BTC_IRT/?limit=50"
  };
  const nobitexUrls = {
    statsBtcUsdt: NOBITEX_BASE + "/market/stats?srcCurrency=btc&dstCurrency=usdt",
    bookBtcUsdt: NOBITEX_BASE + "/v3/orderbook/BTCUSDT",
    tradesBtcUsdt: NOBITEX_BASE + "/v2/trades/BTCUSDT",
    statsBtcIrt: NOBITEX_BASE + "/market/stats?srcCurrency=btc&dstCurrency=rls",
    bookBtcIrt: NOBITEX_BASE + "/v3/orderbook/BTCIRT",
    tradesBtcIrt: NOBITEX_BASE + "/v2/trades/BTCIRT"
  };

  const [exirResults, wallexResults, tabdealResults, bitpinResults, nobitexResults] = await Promise.all([
    Promise.all(Object.entries(exirUrls).map(async ([name, url]) => [name, await getJson(fetchImpl, url, timeoutMs)]))
      .then(rows => Object.fromEntries(rows)),
    Promise.all(Object.entries(wallexUrls).map(async ([name, url]) => [name, await getJson(fetchImpl, url, timeoutMs)]))
      .then(rows => Object.fromEntries(rows)),
    Promise.all(Object.entries(tabdealUrls).map(async ([name, url]) => [name, await getJson(fetchImpl, url, timeoutMs)]))
      .then(rows => Object.fromEntries(rows)),
    Promise.all(Object.entries(bitpinUrls).map(async ([name, url]) => [name, await getJson(fetchImpl, url, timeoutMs)]))
      .then(rows => Object.fromEntries(rows)),
    Promise.all(Object.entries(nobitexUrls).map(async ([name, url]) => [name, await getJson(fetchImpl, url, timeoutMs)]))
      .then(rows => Object.fromEntries(rows))
  ]);

  const exir = assessExir({
    health: exirResults.health.ok ? exirResults.health.payload : null,
    constants: exirResults.constants.ok ? exirResults.constants.payload : null,
    ticker: exirResults.ticker.ok ? exirResults.ticker.payload : null
  }, exirResults.orderbook.ok ? exirResults.orderbook.payload : null,
  exirResults.trades.ok ? exirResults.trades.payload : null, referenceQuantityBtc);

  const wallex = assessWallex({
    markets: wallexResults.markets.ok ? wallexResults.markets.payload : null,
    otcMarkets: wallexResults.otcMarkets.ok ? wallexResults.otcMarkets.payload : null,
    trades: wallexResults.trades.ok ? wallexResults.trades.payload : null
  }, wallexResults.depth.ok ? wallexResults.depth.payload : null, null, referenceQuantityBtc);

  const tabdeal = assessTabdeal({
    exchangeInfo: tabdealResults.exchangeInfo.ok ? tabdealResults.exchangeInfo.payload : null
  }, tabdealResults.depth.ok ? tabdealResults.depth.payload : null, referenceQuantityBtc);

  const bitpinMarkets = [
    assessBitpinPair({
      symbol:"BTC_USDT",quoteAsset:"USDT",
      markets:bitpinResults.markets.ok?bitpinResults.markets.payload:null,
      tickers:bitpinResults.tickers.ok?bitpinResults.tickers.payload:null,
      book:bitpinResults.bookBtcUsdt.ok?bitpinResults.bookBtcUsdt.payload:null,
      trades:bitpinResults.tradesBtcUsdt.ok?bitpinResults.tradesBtcUsdt.payload:null
    },referenceQuantityBtc),
    assessBitpinPair({
      symbol:"BTC_IRT",quoteAsset:"IRT",
      markets:bitpinResults.markets.ok?bitpinResults.markets.payload:null,
      tickers:bitpinResults.tickers.ok?bitpinResults.tickers.payload:null,
      book:bitpinResults.bookBtcIrt.ok?bitpinResults.bookBtcIrt.payload:null,
      trades:bitpinResults.tradesBtcIrt.ok?bitpinResults.tradesBtcIrt.payload:null
    },referenceQuantityBtc)
  ];
  const nobitexMarkets = [
    assessNobitexPair({
      symbol:"BTCUSDT",quoteAsset:"USDT",
      stats:nobitexResults.statsBtcUsdt.ok?nobitexResults.statsBtcUsdt.payload:null,
      book:nobitexResults.bookBtcUsdt.ok?nobitexResults.bookBtcUsdt.payload:null,
      trades:nobitexResults.tradesBtcUsdt.ok?nobitexResults.tradesBtcUsdt.payload:null
    },referenceQuantityBtc),
    assessNobitexPair({
      symbol:"BTCIRT",quoteAsset:"RIAL",
      stats:nobitexResults.statsBtcIrt.ok?nobitexResults.statsBtcIrt.payload:null,
      book:nobitexResults.bookBtcIrt.ok?nobitexResults.bookBtcIrt.payload:null,
      trades:nobitexResults.tradesBtcIrt.ok?nobitexResults.tradesBtcIrt.payload:null
    },referenceQuantityBtc)
  ];

  const providers = [
    { ...exir, endpointChecks: callSummary(exirResults) },
    { ...wallex, endpointChecks: callSummary(wallexResults) },
    { ...tabdeal, endpointChecks: callSummary(tabdealResults) },
    ...bitpinMarkets.map((market,index)=>({
      ...market,
      endpointChecks:index===0?callSummary(bitpinResults):{
        orderbook:callSummary({orderbook:bitpinResults.bookBtcIrt}).orderbook,
        trades:callSummary({trades:bitpinResults.tradesBtcIrt}).trades,
        markets:callSummary({markets:bitpinResults.markets}).markets,
        tickers:callSummary({tickers:bitpinResults.tickers}).tickers
      }
    })),
    ...nobitexMarkets.map((market,index)=>({
      ...market,
      endpointChecks:index===0?callSummary(nobitexResults):{
        stats:callSummary({stats:nobitexResults.statsBtcIrt}).stats,
        orderbook:callSummary({orderbook:nobitexResults.bookBtcIrt}).orderbook,
        trades:callSummary({trades:nobitexResults.tradesBtcIrt}).trades
      }
    }))
  ];

  return {
    capturedAt: now().toISOString(),
    mode: "unauthenticated_public_GET_only",
    comparisonQuantityBtc: String(referenceQuantityBtc),
    comparisonQuantitySource: "previous Tabdeal read-only sell preflight; illustrative only, not a current account read",
    providers,
    safety: {
      privateEndpointsCalled: false,
      apiKeysUsed: false,
      authenticatedRequestsMade: false,
      ordersSubmitted: false,
      exchangeOrdersPlaced: 0,
      cancellationsSent: false,
      fundsMoved: false,
      withdrawalsRequested: false
    },
    interpretation: "Public API reachability and market metadata are indicative only. This report does not verify account access, KYC eligibility, private API permissions, exact fees, reliability under load, or order execution. Recheck live limits immediately before any account migration."
  };
}

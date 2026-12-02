const FAPI_BASE = "https://api1.tabdeal.org/r/fapi/v1";
const DEFAULT_DEPTH_LIMIT = 20;
const DEFAULT_QUOTE_SAMPLES = Object.freeze([2, 4, 10, 20]);
const DEFAULT_CORE_SYMBOLS = Object.freeze([
  "BTC_USDT", "ETH_USDT", "XRP_USDT", "SOL_USDT",
  "BNB_USDT", "DOGE_USDT", "ADA_USDT", "TRX_USDT"
]);

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positive = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
const finite = value => value !== null && value !== undefined &&
  value !== "" && Number.isFinite(Number(value));

function normalizeLevels(input, side) {
  if (!Array.isArray(input)) return [];
  const levels = input.flatMap(level => {
    if (!Array.isArray(level) || level.length < 2) return [];
    const price = positive(level[0]);
    const quantity = positive(level[1]);
    return price && quantity ? [{price, quantity}] : [];
  });
  return levels.sort((a, b) => side === "bid" ? b.price - a.price : a.price - b.price);
}

function quoteDepth(levels, count) {
  return levels.slice(0, count).reduce((sum, level) =>
    sum + level.price * level.quantity, 0);
}

function walkQuoteNotional(levels, quoteNotional, side, midPrice) {
  const targetQuote = positive(quoteNotional);
  if (!targetQuote || !positive(midPrice) || !levels.length) {
    return {status: "unavailable", targetQuoteNotional: targetQuote, vwap: null, slippageBps: null};
  }

  let quoteUsed = 0;
  let baseFilled = 0;
  if (side === "BUY") {
    let remainingQuote = targetQuote;
    for (const level of levels) {
      if (remainingQuote <= 1e-10) break;
      const availableQuote = level.price * level.quantity;
      const usedQuote = Math.min(availableQuote, remainingQuote);
      quoteUsed += usedQuote;
      baseFilled += usedQuote / level.price;
      remainingQuote -= usedQuote;
    }
  } else {
    let remainingBase = targetQuote / midPrice;
    for (const level of levels) {
      if (remainingBase <= 1e-14) break;
      const usedBase = Math.min(level.quantity, remainingBase);
      quoteUsed += usedBase * level.price;
      baseFilled += usedBase;
      remainingBase -= usedBase;
    }
  }

  const filled = side === "BUY"
    ? quoteUsed >= targetQuote - Math.max(1e-8, targetQuote * 1e-10)
    : baseFilled >= targetQuote / midPrice - Math.max(1e-14, targetQuote / midPrice * 1e-10);
  const vwap = baseFilled > 0 ? quoteUsed / baseFilled : null;
  const slippageBps = vwap === null ? null :
    (side === "BUY" ? (vwap - midPrice) : (midPrice - vwap)) / midPrice * 10_000;

  return {
    status: filled ? "visible_depth_covers_reference_notional" : "visible_depth_insufficient",
    targetQuoteNotional: targetQuote,
    actualQuoteNotional: quoteUsed,
    baseQuantity: baseFilled,
    vwap,
    slippageBps: Number.isFinite(slippageBps) ? slippageBps : null
  };
}

export function analyzeTabdealFapiBook(payload, {
  symbol = null,
  quoteNotionals = DEFAULT_QUOTE_SAMPLES
} = {}) {
  const bids = normalizeLevels(payload?.bids, "bid");
  const asks = normalizeLevels(payload?.asks, "ask");
  if (!bids.length || !asks.length) {
    const unavailableWalks = {};
    for (const item of quoteNotionals) {
      const notional = positive(item);
      if (notional) unavailableWalks[String(notional)] = {
        buy: {status: "unavailable", targetQuoteNotional: notional, vwap: null, slippageBps: null},
        sell: {status: "unavailable", targetQuoteNotional: notional, vwap: null, slippageBps: null}
      };
    }
    return {
      symbol,
      status: "unavailable",
      bestBid: bids[0]?.price ?? null,
      bestAsk: asks[0]?.price ?? null,
      spreadBps: null,
      bidTop5Quote: null,
      askTop5Quote: null,
      bidTop20Quote: null,
      askTop20Quote: null,
      depthImbalance: null,
      quoteNotionalWalks: unavailableWalks,
      exchangeTimestamp: finite(payload?.E) && Number(payload.E) > 0 ? Number(payload.E) : null,
      lastUpdateId: finite(payload?.lastUpdateId) ? Number(payload.lastUpdateId) : null,
      bidLevels: bids.slice(0, 20).map(level => [level.price, level.quantity]),
      askLevels: asks.slice(0, 20).map(level => [level.price, level.quantity])
    };
  }

  const bestBid = bids[0].price;
  const bestAsk = asks[0].price;
  const midPrice = (bestBid + bestAsk) / 2;
  const crossed = bestBid >= bestAsk;
  const bidTop5Quote = quoteDepth(bids, 5);
  const askTop5Quote = quoteDepth(asks, 5);
  const bidTop20Quote = quoteDepth(bids, 20);
  const askTop20Quote = quoteDepth(asks, 20);
  const combinedDepth = bidTop20Quote + askTop20Quote;
  const quoteNotionalWalks = {};

  for (const item of quoteNotionals) {
    const notional = positive(item);
    if (!notional) continue;
    quoteNotionalWalks[String(notional)] = {
      buy: walkQuoteNotional(asks, notional, "BUY", midPrice),
      sell: walkQuoteNotional(bids, notional, "SELL", midPrice)
    };
  }

  return {
    symbol,
    status: crossed ? "crossed_book" : "valid",
    bestBid,
    bestAsk,
    midPrice,
    spreadBps: crossed ? null : ((bestAsk - bestBid) / midPrice) * 10_000,
    bidTop5Quote,
    askTop5Quote,
    bidTop20Quote,
    askTop20Quote,
    depthImbalance: combinedDepth > 0 ? bidTop20Quote / combinedDepth : null,
    quoteNotionalWalks,
    exchangeTimestamp: finite(payload?.E) && Number(payload.E) > 0 ? Number(payload.E) : null,
    lastUpdateId: finite(payload?.lastUpdateId) ? Number(payload.lastUpdateId) : null,
    bidLevels: bids.slice(0, 20).map(level => [level.price, level.quantity]),
    askLevels: asks.slice(0, 20).map(level => [level.price, level.quantity]),
    timestampCaveat: "FAPI depth response did not expose a usable exchange event timestamp in the inspected snapshot."
  };
}

export function selectTabdealFapiMarkets(markets, {
  maxDepthMarkets = 44,
  rotationSlot = 0,
  coreSymbols = DEFAULT_CORE_SYMBOLS
} = {}) {
  const active = (Array.isArray(markets) ? markets : [])
    .filter(row => isRecord(row) && String(row.status ?? "").toUpperCase() === "TRADING" &&
      typeof row.symbol === "string" && row.symbol.trim())
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const cap = Math.max(1, Math.min(active.length || 1, Math.floor(Number(maxDepthMarkets) || 44)));
  const bySymbol = new Map(active.map(row => [row.symbol, row]));
  const core = coreSymbols.map(symbol => bySymbol.get(symbol)).filter(Boolean);
  const selectedCore = core.slice(0, cap);
  const coreSet = new Set(selectedCore.map(row => row.symbol));
  const remaining = active.filter(row => !coreSet.has(row.symbol));
  const slots = Math.max(0, cap - selectedCore.length);

  if (slots === 0 || remaining.length === 0) {
    return {
      selected: selectedCore,
      activeMarketCount: active.length,
      depthMarketCap: cap,
      rotationSlot: 0,
      rotationGroupCount: remaining.length ? Math.ceil(remaining.length / Math.max(1, slots)) : 1,
      marketsPerGroup: slots,
      fullUniverseCycles: 1
    };
  }

  const groupCount = Math.max(1, Math.ceil(remaining.length / slots));
  const normalizedSlot = ((Math.floor(Number(rotationSlot) || 0) % groupCount) + groupCount) % groupCount;
  const start = normalizedSlot * slots;
  const rotating = remaining.slice(start, start + slots);
  return {
    selected: [...selectedCore, ...rotating],
    activeMarketCount: active.length,
    depthMarketCap: cap,
    rotationSlot: normalizedSlot,
    rotationGroupCount: groupCount,
    marketsPerGroup: slots,
    fullUniverseCycles: groupCount
  };
}

async function requestJson(fetchImpl, url, timeoutMs) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {
      accept: "application/json",
      "user-agent": "tabdeal-fapi-public-research/1.0"
    },
    signal: globalThis.AbortSignal?.timeout
      ? globalThis.AbortSignal.timeout(timeoutMs)
      : undefined
  });
  if (!response?.ok) {
    throw new Error("http_" + (response?.status ?? "unknown"));
  }
  return response.json();
}

async function mapWithConcurrency(items, concurrency, callback) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({length: Math.min(concurrency, items.length)}, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await callback(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function runTabdealFapiPublicProbe({
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  timeoutMs = 10_000,
  maxDepthMarkets = 44,
  rotationIntervalMinutes = 15,
  rotationSlot = Math.floor(Date.now() / (Math.max(1, Number(rotationIntervalMinutes) || 15) * 60 * 1000)),
  depthLimit = DEFAULT_DEPTH_LIMIT,
  quoteNotionals = DEFAULT_QUOTE_SAMPLES,
  concurrency = 6
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("fetch_impl_required");
  }
  const capturedAt = now().toISOString();
  const base = FAPI_BASE;
  const [pingResult, exchangeInfoResult] = await Promise.all([
    requestJson(fetchImpl, base + "/ping", timeoutMs).then(data => ({ok: true, data}))
      .catch(error => ({ok: false, error: String(error?.message ?? error)})),
    requestJson(fetchImpl, base + "/exchangeInfo", timeoutMs).then(data => ({ok: true, data}))
      .catch(error => ({ok: false, error: String(error?.message ?? error)}))
  ]);

  const marketRows = exchangeInfoResult.ok && Array.isArray(exchangeInfoResult.data?.symbols)
    ? exchangeInfoResult.data.symbols : [];
  const selection = selectTabdealFapiMarkets(marketRows, {maxDepthMarkets, rotationSlot});
  const books = await mapWithConcurrency(selection.selected, Math.max(1, Math.min(12, concurrency)),
    async market => {
      const symbol = market.symbol;
      const url = base + "/depth?symbol=" + encodeURIComponent(symbol) +
        "&limit=" + encodeURIComponent(String(Math.max(5, Math.min(100, depthLimit))));
      const requestStartedAt = Date.now();
      try {
        const payload = await requestJson(fetchImpl, url, timeoutMs);
        const requestLatencyMs = Math.max(0, Date.now() - requestStartedAt);
        const metrics = analyzeTabdealFapiBook(payload, {symbol, quoteNotionals});
        return {
          symbol,
          marketStatus: market.status,
          baseAsset: market.baseAsset ?? null,
          quoteAsset: market.quoteAsset ?? null,
          pricePrecision: finite(market.pricePrecision) ? Number(market.pricePrecision) : null,
          quantityPrecision: finite(market.quantityPrecision) ? Number(market.quantityPrecision) : null,
          quotePrecision: finite(market.quotePrecision) ? Number(market.quotePrecision) : null,
          minimumQuantity: null,
          minimumNotional: null,
          minimumRuleStatus: "not_returned_by_fapi_exchange_info",
          feeStatus: "account_specific_fapi_fee_unverified",
          requestLatencyMs,
          ...metrics
        };
      } catch (error) {
        return {
          symbol,
          marketStatus: market.status,
          baseAsset: market.baseAsset ?? null,
          quoteAsset: market.quoteAsset ?? null,
          status: "unavailable",
          requestLatencyMs: Math.max(0, Date.now() - requestStartedAt),
          error: String(error?.message ?? error),
          spreadBps: null,
          minimumQuantity: null,
          minimumNotional: null,
          minimumRuleStatus: "not_returned_by_fapi_exchange_info",
          feeStatus: "account_specific_fapi_fee_unverified"
        };
      }
    });

  const validBooks = books.filter(row => row.status === "valid");
  const spreads = validBooks.map(row => row.spreadBps).filter(Number.isFinite).sort((a, b) => a - b);
  const medianSpreadBps = spreads.length
    ? spreads.length % 2
      ? spreads[(spreads.length - 1) / 2]
      : (spreads[spreads.length / 2 - 1] + spreads[spreads.length / 2]) / 2
    : null;
  const quoteAssets = [...new Set(marketRows.map(row => String(row.quoteAsset ?? "").toUpperCase()).filter(Boolean))];

  return {
    schemaVersion: 1,
    capturedAt,
    venue: "Tabdeal",
    marketType: "FAPI_PROFESSIONAL_LEVERAGE",
    mode: "PUBLIC_READ_ONLY",
    status: !exchangeInfoResult.ok ? "unavailable" :
      validBooks.length === books.length ? "snapshot_complete_for_sampled_markets" :
        validBooks.length ? "snapshot_partial" : "no_valid_books",
    serverPing: pingResult.ok ? "reachable" : "unavailable",
    marketUniverse: {
      activeMarketCount: selection.activeMarketCount,
      activeMarketCountByStatus: marketRows.reduce((acc, row) => {
        const key = String(row.status ?? "UNKNOWN").toUpperCase();
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {}),
      quoteAssets,
      selectedForDepth: books.length,
      omittedFromThisSnapshot: Math.max(0, selection.activeMarketCount - books.length),
      rotationSlot: selection.rotationSlot,
      rotationGroupCount: selection.rotationGroupCount,
      marketsPerRotationGroup: selection.marketsPerGroup,
      rotationIntervalMinutes: Math.max(1, Number(rotationIntervalMinutes) || 15),
      approximateMinutesForFullUniverse: selection.rotationGroupCount *
        Math.max(1, Number(rotationIntervalMinutes) || 15),
      symbols: marketRows.map(row => ({
        symbol: row.symbol,
        status: row.status,
        baseAsset: row.baseAsset ?? null,
        quoteAsset: row.quoteAsset ?? null,
        pricePrecision: finite(row.pricePrecision) ? Number(row.pricePrecision) : null,
        quantityPrecision: finite(row.quantityPrecision) ? Number(row.quantityPrecision) : null,
        quotePrecision: finite(row.quotePrecision) ? Number(row.quotePrecision) : null
      }))
    },
    bookSummary: {
      validBooks: validBooks.length,
      unavailableOrInvalidBooks: books.length - validBooks.length,
      medianSpreadBps,
      lowestObservedSpreads: [...validBooks].sort((a, b) => a.spreadBps - b.spreadBps)
        .slice(0, 10).map(row => ({symbol: row.symbol, spreadBps: row.spreadBps}))
    },
    minimumOrderAndCosts: {
      minimumQuantityVerified: false,
      minimumNotionalVerified: false,
      accountSpecificMakerTakerFeeVerified: false,
      financingOrBorrowingCostVerified: false,
      liquidationMaintenanceScheduleVerified: false,
      note: "FAPI exchangeInfo exposed precision fields but no minimum quantity/notional filters in the inspected response. Precision is not a minimum order. Spot commissions must not be substituted for FAPI commissions."
    },
    accountReadiness: {
      privateAccountEndpointCalled: false,
      userFapiPermissionVerified: false,
      fapiAvailableBalanceVerified: false,
      leverageLimitVerified: false,
      marginModeVerified: false
    },
    execution: {
      ordersSubmitted: false,
      ordersCancelled: false,
      leverageChanged: false,
      transfersMade: false,
      fundsMoved: false,
      liveTradingApproved: false
    },
    safety: {
      publicUnauthenticatedGetOnly: true,
      apiKeysUsed: false,
      privateEndpointsCalled: false,
      orderEndpointsCalled: false,
      accountBalancesRead: false,
      transfersOrWithdrawalsCalled: false
    },
    errors: {
      ping: pingResult.ok ? null : pingResult.error,
      exchangeInfo: exchangeInfoResult.ok ? null : exchangeInfoResult.error
    },
    books
  };
}

export const TABDEAL_FAPI_PUBLIC_BASE = FAPI_BASE;

const MINUTE_MS = 60_000;

export const TABDEAL_FAPI_OPPORTUNITY_POLICY = Object.freeze({
  version: "fapi-opportunity-discovery-v1",
  marketType: "FAPI_PROFESSIONAL_LEVERAGE",
  bookImbalanceLong: 0.58,
  bookImbalanceShort: 0.42,
  momentum5mBps: 8,
  momentum15mBps: 15,
  minimumMomentumGapMs: 3 * MINUTE_MS,
  maximumMomentum5mGapMs: 8 * MINUTE_MS,
  minimumMomentum15mGapMs: 12 * MINUTE_MS,
  maximumMomentum15mGapMs: 25 * MINUTE_MS,
  maximumCachedBookAgeMs: 20 * MINUTE_MS,
  maximumBookHistoryPerSymbol: 4,
  maximumCandidates: 500,
  discoveryOnly: true,
  paperExecutionAllowed: false,
  liveExecutionAllowed: false
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function normalizedBook(book, capturedAtMs) {
  if (!isRecord(book) || book.status !== "valid") return null;
  const midPrice = Number(book.midPrice);
  const bestBid = Number(book.bestBid);
  const bestAsk = Number(book.bestAsk);
  const spreadBps = Number(book.spreadBps);
  const depthImbalance = Number(book.depthImbalance);
  if (!positive(midPrice) || !positive(bestBid) || !positive(bestAsk) ||
      bestBid >= bestAsk || !finite(spreadBps) || spreadBps < 0 ||
      !finite(depthImbalance) || depthImbalance < 0 || depthImbalance > 1 ||
      !Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0) return null;
  return {
    capturedAt: new Date(capturedAtMs).toISOString(),
    capturedAtMs,
    midPrice,
    bestBid,
    bestAsk,
    spreadBps,
    depthImbalance,
    bidTop5Quote: finite(book.bidTop5Quote) ? Number(book.bidTop5Quote) : null,
    askTop5Quote: finite(book.askTop5Quote) ? Number(book.askTop5Quote) : null
  };
}

function safeHistoryRow(row) {
  if (!isRecord(row)) return null;
  const capturedAtMs = Date.parse(String(row.capturedAt ?? ""));
  const midPrice = Number(row.midPrice);
  const depthImbalance = Number(row.depthImbalance);
  const spreadBps = Number(row.spreadBps);
  if (!Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0 ||
      !positive(midPrice) || !finite(depthImbalance) ||
      depthImbalance < 0 || depthImbalance > 1 ||
      !finite(spreadBps) || spreadBps < 0) return null;
  return {
    capturedAt: new Date(capturedAtMs).toISOString(),
    capturedAtMs,
    midPrice,
    depthImbalance,
    spreadBps,
    bidTop5Quote: finite(row.bidTop5Quote) ? Number(row.bidTop5Quote) : null,
    askTop5Quote: finite(row.askTop5Quote) ? Number(row.askTop5Quote) : null,
    bestBid: positive(row.bestBid) ? Number(row.bestBid) : midPrice - midPrice * spreadBps / 20_000,
    bestAsk: positive(row.bestAsk) ? Number(row.bestAsk) : midPrice + midPrice * spreadBps / 20_000
  };
}

function flowBySymbol(tradeFlow) {
  const rows = Array.isArray(tradeFlow?.markets) ? tradeFlow.markets : [];
  return new Map(rows.filter(isRecord).map(row => [String(row.symbol ?? ""), row]));
}

function makeCandidate({symbol, side, family, strengthBps, book, prior, tape, capturedAt, observationAgeMs = 0}) {
  const tapeDirection = tape?.eligible === true ? tape.direction : "NEUTRAL";
  const tapeMatches = (side === "LONG" && tapeDirection === "BUY") ||
    (side === "SHORT" && tapeDirection === "SELL");
  const tapeOpposes = (side === "LONG" && tapeDirection === "SELL") ||
    (side === "SHORT" && tapeDirection === "BUY");
  const blockers = [
    "discovery_signal_not_a_trade_instruction",
    "account_specific_fapi_fees_unverified",
    "funding_and_financing_costs_unverified",
    "minimum_order_and_contract_rules_unverified",
    "private_account_balance_and_permissions_unverified",
    "exchange_and_account_leverage_limits_unverified",
    "margin_mode_and_liquidation_buffer_unverified",
    "server_side_protective_stop_unverified",
    "independent_out_of_sample_strategy_validation_missing"
  ];
  if (observationAgeMs > 0) blockers.push("cached_book_observation_not_current");
  if (observationAgeMs > 5 * MINUTE_MS) blockers.push("cached_book_older_than_five_minutes");
  if (!tapeMatches) blockers.push("same_symbol_directional_trade_tape_confirmation_missing");
  if (tapeOpposes) blockers.push("sampled_trade_tape_opposes_order_book_candidate");
  if (book.spreadBps > 25) blockers.push("spread_above_discovery_quality_reference");
  if (book.bidTop5Quote === null || book.askTop5Quote === null) {
    blockers.push("two_sided_top5_depth_unavailable");
  }
  const spreadQuality = clamp(1 - book.spreadBps / 50, 0, 1);
  const imbalanceStrength = Math.abs(book.depthImbalance - 0.5) * 2;
  const momentumStrength = Math.min(1, Math.abs(strengthBps) / 40);
  const rankScore = Number((100 * (0.45 * imbalanceStrength +
    0.35 * momentumStrength + 0.20 * spreadQuality)).toFixed(2));
  return {
    id: [symbol, family, capturedAt].join(":"),
    symbol,
    venue: "Tabdeal",
    marketType: TABDEAL_FAPI_OPPORTUNITY_POLICY.marketType,
    direction: side,
    strategyFamily: family,
    generatedAt: capturedAt,
    observedAt: book.capturedAt,
    observationFreshness: observationAgeMs > 0 ? "CACHED_RECENT" : "CURRENT",
    observationAgeMs,
    referenceMidPrice: book.midPrice,
    bestBid: book.bestBid,
    bestAsk: book.bestAsk,
    spreadBps: book.spreadBps,
    depthImbalance: book.depthImbalance,
    momentumBps: prior ? Number(strengthBps.toFixed(3)) : null,
    lookbackAt: prior?.capturedAt ?? null,
    tapeConfirmation: tapeMatches ? "SAMPLED_DIRECTIONAL_CONFIRMATION" :
      tapeOpposes ? "SAMPLED_TAPE_OPPOSES" : "NOT_CONFIRMED",
    rankScore,
    rankScoreMeaning: "discovery_priority_heuristic_not_win_probability",
    estimatedGrossEdgeBps: null,
    estimatedNetEdgeBps: null,
    entryZone: null,
    invalidationPrice: null,
    targetPrice: null,
    expectedHoldingPeriod: null,
    quality: blockers.length === 9 ? "WATCH" : "LOW_OR_BLOCKED",
    executionStatus: "BLOCKED",
    paperEligible: false,
    liveExecutionAllowed: false,
    blockers
  };
}

/**
 * Broadly discovers candidate observations from the public FAPI Professional
 * market universe. It deliberately does not infer a forecast or authorize an
 * entry: funding, private account constraints, contract rules and fees are
 * separate, currently unverified gates.
 */
export function buildTabdealFapiOpportunityDiscovery({
  capturedAt,
  markets = [],
  books = [],
  previousBookHistoryBySymbol = {},
  tradeFlow = null
} = {}) {
  const capturedAtMs = Date.parse(String(capturedAt ?? ""));
  if (!Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0 ||
      !Array.isArray(markets) || !Array.isArray(books) ||
      !isRecord(previousBookHistoryBySymbol)) {
    throw new Error("fapi_opportunity_discovery_input_invalid");
  }

  const currentBooks = new Map(books.filter(isRecord).map(book => [String(book.symbol ?? ""), book]));
  const flow = flowBySymbol(tradeFlow);
  const historyBySymbol = {};
  const marketEvaluations = [];
  const candidates = [];

  for (const market of markets) {
    if (!isRecord(market) || typeof market.symbol !== "string") continue;
    const symbol = market.symbol;
    const currentBook = normalizedBook(currentBooks.get(symbol), capturedAtMs);
    const previousRows = Array.isArray(previousBookHistoryBySymbol[symbol])
      ? previousBookHistoryBySymbol[symbol].map(safeHistoryRow).filter(Boolean).slice(-TABDEAL_FAPI_OPPORTUNITY_POLICY.maximumBookHistoryPerSymbol)
      : [];
    const history = [...previousRows];
    if (currentBook && (!history.length || history.at(-1).capturedAtMs < capturedAtMs)) {
      history.push(currentBook);
    }
    historyBySymbol[symbol] = history.slice(-TABDEAL_FAPI_OPPORTUNITY_POLICY.maximumBookHistoryPerSymbol)
      .map(({capturedAt, midPrice, depthImbalance, spreadBps, bidTop5Quote, askTop5Quote, bestBid, bestAsk}) => ({
        capturedAt, midPrice, depthImbalance, spreadBps, bidTop5Quote, askTop5Quote, bestBid, bestAsk
      }));

    const latestHistory = history.at(-1) ?? null;
    const observationAgeMs = currentBook ? 0 : latestHistory ? capturedAtMs - latestHistory.capturedAtMs : Infinity;
    const cachedBookUsable = !currentBook && latestHistory && observationAgeMs >= 0 &&
      observationAgeMs <= TABDEAL_FAPI_OPPORTUNITY_POLICY.maximumCachedBookAgeMs;
    const book = currentBook ?? (cachedBookUsable ? latestHistory : null);

    if (!book) {
      marketEvaluations.push({
        symbol, marketStatus: market.status ?? "UNKNOWN",
        observationStatus: "NOT_SAMPLED_OR_BOOK_UNAVAILABLE",
        candidateCount: 0,
        blockers: ["current_valid_fapi_order_book_missing"]
      });
      continue;
    }

    const marketCandidates = [];
    const tape = flow.get(symbol) ?? null;
    if (book.depthImbalance >= TABDEAL_FAPI_OPPORTUNITY_POLICY.bookImbalanceLong) {
      marketCandidates.push(makeCandidate({symbol, side:"LONG", family:"BOOK_IMBALANCE",
        strengthBps:0, book, prior:null, tape, capturedAt, observationAgeMs}));
    } else if (book.depthImbalance <= TABDEAL_FAPI_OPPORTUNITY_POLICY.bookImbalanceShort) {
      marketCandidates.push(makeCandidate({symbol, side:"SHORT", family:"BOOK_IMBALANCE",
        strengthBps:0, book, prior:null, tape, capturedAt, observationAgeMs}));
    }

    const priorRows = history.slice(0, -1);
    const prior5m = [...priorRows].reverse().find(row => {
      const gap = book.capturedAtMs - row.capturedAtMs;
      return gap >= TABDEAL_FAPI_OPPORTUNITY_POLICY.minimumMomentumGapMs &&
        gap <= TABDEAL_FAPI_OPPORTUNITY_POLICY.maximumMomentum5mGapMs;
    });
    const prior15m = [...priorRows].reverse().find(row => {
      const gap = book.capturedAtMs - row.capturedAtMs;
      return gap >= TABDEAL_FAPI_OPPORTUNITY_POLICY.minimumMomentum15mGapMs &&
        gap <= TABDEAL_FAPI_OPPORTUNITY_POLICY.maximumMomentum15mGapMs;
    });

    for (const [label, prior, threshold] of [
      ["MOMENTUM_5M", prior5m, TABDEAL_FAPI_OPPORTUNITY_POLICY.momentum5mBps],
      ["MOMENTUM_15M", prior15m, TABDEAL_FAPI_OPPORTUNITY_POLICY.momentum15mBps]
    ]) {
      if (!prior) continue;
      const momentumBps = (book.midPrice / prior.midPrice - 1) * 10_000;
      if (momentumBps >= threshold) {
        marketCandidates.push(makeCandidate({symbol, side:"LONG", family:label,
          strengthBps:momentumBps, book, prior, tape, capturedAt, observationAgeMs}));
      } else if (momentumBps <= -threshold) {
        marketCandidates.push(makeCandidate({symbol, side:"SHORT", family:label,
          strengthBps:momentumBps, book, prior, tape, capturedAt, observationAgeMs}));
      }
    }

    if (prior5m) {
      const momentumBps = (book.midPrice / prior5m.midPrice - 1) * 10_000;
      if ((momentumBps >= TABDEAL_FAPI_OPPORTUNITY_POLICY.momentum5mBps &&
           book.depthImbalance >= TABDEAL_FAPI_OPPORTUNITY_POLICY.bookImbalanceLong) ||
          (momentumBps <= -TABDEAL_FAPI_OPPORTUNITY_POLICY.momentum5mBps &&
           book.depthImbalance <= TABDEAL_FAPI_OPPORTUNITY_POLICY.bookImbalanceShort)) {
        marketCandidates.push(makeCandidate({symbol,
          side:momentumBps > 0 ? "LONG" : "SHORT",
          family:"MOMENTUM_PLUS_BOOK_IMBALANCE",
          strengthBps:momentumBps, book, prior:prior5m, tape, capturedAt, observationAgeMs}));
      }
    }

    candidates.push(...marketCandidates);
    marketEvaluations.push({
      symbol,
      marketStatus: market.status ?? "UNKNOWN",
      observationStatus: currentBook ? "CURRENT_BOOK_EVALUATED" : "CACHED_RECENT_BOOK_EVALUATED",
      observationAgeMs,
      spreadBps: book.spreadBps,
      depthImbalance: book.depthImbalance,
      momentum5mAvailable: Boolean(prior5m),
      momentum15mAvailable: Boolean(prior15m),
      candidateCount: marketCandidates.length,
      blockers: [
        ...(book.spreadBps > 25 ? ["spread_above_discovery_quality_reference"] : []),
        ...(!tape?.eligible ? ["trade_tape_not_eligible_for_this_symbol"] : [])
      ]
    });
  }

  candidates.sort((a, b) => b.rankScore - a.rankScore ||
    a.symbol.localeCompare(b.symbol) || a.strategyFamily.localeCompare(b.strategyFamily));
  const retainedCandidates = candidates.slice(0, TABDEAL_FAPI_OPPORTUNITY_POLICY.maximumCandidates);
  const countsByDirection = {
    LONG: retainedCandidates.filter(row => row.direction === "LONG").length,
    SHORT: retainedCandidates.filter(row => row.direction === "SHORT").length
  };
  return {
    schemaVersion: 1,
    engine: "TABDEAL_FAPI_BROAD_OPPORTUNITY_DISCOVERY",
    policyVersion: TABDEAL_FAPI_OPPORTUNITY_POLICY.version,
    generatedAt: new Date(capturedAtMs).toISOString(),
    venue: "Tabdeal",
    marketType: TABDEAL_FAPI_OPPORTUNITY_POLICY.marketType,
    status: marketEvaluations.some(row => row.observationStatus !== "NOT_SAMPLED_OR_BOOK_UNAVAILABLE")
      ? "DISCOVERY_ACTIVE" : "DISCOVERY_WAITING_FOR_BOOKS",
    universe: {
      activeMarkets: markets.length,
      marketsWithCurrentBooks: marketEvaluations.filter(row => row.observationStatus === "CURRENT_BOOK_EVALUATED").length,
      marketsWithCachedRecentBooks: marketEvaluations.filter(row => row.observationStatus === "CACHED_RECENT_BOOK_EVALUATED").length,
      marketsWithoutRecentBooks: marketEvaluations.filter(row => row.observationStatus === "NOT_SAMPLED_OR_BOOK_UNAVAILABLE").length,
      marketsWithoutCurrentBooks: marketEvaluations.filter(row => row.observationStatus !== "CURRENT_BOOK_EVALUATED").length,
      marketsWithCandidates: marketEvaluations.filter(row => row.candidateCount > 0).length,
      evaluatedMarketCount: marketEvaluations.length
    },
    candidateSummary: {
      generated: candidates.length,
      retained: retainedCandidates.length,
      long: countsByDirection.LONG,
      short: countsByDirection.SHORT,
      executionEligible: 0,
      paperEligible: 0
    },
    candidates: retainedCandidates,
    marketEvaluations,
    bookHistoryBySymbol: historyBySymbol,
    policy: {
      broadDiscoveryBeforeExecutionFiltering: true,
      candidateRankIsNotProbability: true,
      expectedReturnsNotInferredFromBookSnapshots: true,
      tapeIsSampledAndNotContinuous: true,
      cachedBooksAreDiscoveryOnlyAndNeverExecutionEligible: true,
      paperExecutionAllowed: false,
      liveExecutionAllowed: false
    },
    safety: {
      publicUnauthenticatedDataOnly: true,
      privateEndpointsUsed: false,
      ordersSubmitted: false,
      fundsMoved: false,
      leverageChanged: false,
      liveTradingEnabled: false
    }
  };
}

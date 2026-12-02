const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const timestamp = value => {
  const parsed = typeof value === "number" ? value : Date.parse(String(value ?? ""));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};
const finite = value => value !== null && value !== undefined &&
  value !== "" && Number.isFinite(Number(value));

export const TABDEAL_PORTFOLIO_AUTHORITY_POLICY = Object.freeze({
  primaryPortfolioId: "tabdeal-dual-market-paper-v1",
  quoteUnits: Object.freeze({USDT: "USDT", IRT: "TOMAN"}),
  maxPrimaryStateAgeMs: 5 * 60 * 1000,
  legacyEntryEnginesEnabled: false
});

function legacyPositionSummary(ledger, quoteUnit, updatedAt) {
  const position = record(ledger?.position) ? ledger.position :
    record(ledger?.state?.position) ? ledger.state.position : null;
  return {
    role: "legacy_monitor_only",
    portfolioId: typeof ledger?.portfolioId === "string" ? ledger.portfolioId : null,
    status: typeof ledger?.status === "string" ? ledger.status : "unavailable",
    quoteUnit,
    updatedAt: timestamp(updatedAt) === null ? null : new Date(timestamp(updatedAt)).toISOString(),
    newEntriesEnabled: false,
    openPositionSymbol: typeof position?.symbol === "string" ? position.symbol : null,
    positionManagementRequired: Boolean(position),
    halted: ledger?.halted === true || ledger?.state?.halted === true,
    executionBlockedReason: typeof ledger?.executionBlockedReason === "string"
      ? ledger.executionBlockedReason
      : typeof ledger?.state?.executionBlockedReason === "string"
        ? ledger.state.executionBlockedReason : null
  };
}

export function buildTabdealUnifiedPortfolioAuthorityReport({
  nowMs = Date.now(), dualMarket = null, legacyUsdt = null, legacyIrt = null
} = {}) {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    throw new Error("tabdeal_unified_portfolio_clock_invalid");
  }
  const stateAt = timestamp(dualMarket?.updatedAt);
  const ageMs = stateAt === null ? null : nowMs - stateAt;
  const quoteUnits = record(dualMarket?.quoteUnits) ? dualMarket.quoteUnits : {};
  const execution = record(dualMarket?.execution) ? dualMarket.execution : {};
  const primaryValid = dualMarket?.portfolioId === TABDEAL_PORTFOLIO_AUTHORITY_POLICY.primaryPortfolioId &&
    dualMarket?.status === "running" &&
    dualMarket?.virtualCapital === true &&
    stateAt !== null && ageMs !== null && ageMs >= 0 &&
    ageMs <= TABDEAL_PORTFOLIO_AUTHORITY_POLICY.maxPrimaryStateAgeMs &&
    quoteUnits.USDT === "USDT" && quoteUnits.IRT === "TOMAN" &&
    dualMarket?.halted === false && dualMarket?.executionBlockedReason == null &&
    execution.paperOnly === true && execution.liveTradingEnabled === false &&
    execution.exchangeOrdersCreated === 0 && execution.fundsMoved === false;

  const stale = stateAt === null || ageMs === null || ageMs < 0 ||
    ageMs > TABDEAL_PORTFOLIO_AUTHORITY_POLICY.maxPrimaryStateAgeMs;
  const status = primaryValid ? "active" :
    dualMarket?.status === "halted" ? "halted" :
      stale ? "stale_or_missing" : "blocked";

  const primaryPosition = record(dualMarket?.position) ? dualMarket.position : null;
  const performance = record(dualMarket?.performance) ? dualMarket.performance : {};
  const capital = record(dualMarket?.initialCashByQuoteAsset)
    ? dualMarket.initialCashByQuoteAsset : {};
  const cash = record(dualMarket?.cashByQuoteAsset) ? dualMarket.cashByQuoteAsset : {};

  return {
    schemaVersion: 1,
    generatedAt: new Date(nowMs).toISOString(),
    status: primaryValid ? "operational_paper_portfolio" : "paper_portfolio_blocked",
    mode: "shadow_and_paper_only",
    authority: {
      status,
      primaryPortfolioId: TABDEAL_PORTFOLIO_AUTHORITY_POLICY.primaryPortfolioId,
      reason: primaryValid ? "single_authoritative_dual_market_paper_ledger" :
        dualMarket?.executionBlockedReason || (stale
          ? "primary_dual_market_paper_state_missing_or_stale"
          : "primary_dual_market_paper_state_failed_identity_units_or_safety_checks"),
      quoteUnits: {USDT: "USDT", IRT: "TOMAN"},
      legacyLedgersAreNotMerged: true,
      legacyEntryEnginesEnabled: false
    },
    primaryPortfolio: {
      portfolioId: TABDEAL_PORTFOLIO_AUTHORITY_POLICY.primaryPortfolioId,
      role: "authoritative_dual_market_paper",
      status: typeof dualMarket?.status === "string" ? dualMarket.status : "unavailable",
      updatedAt: stateAt === null ? null : new Date(stateAt).toISOString(),
      ageMs,
      virtualCapital: dualMarket?.virtualCapital === true,
      quoteUnits: {USDT: "USDT", IRT: "TOMAN"},
      initialCashByQuoteAsset: {
        USDT: finite(capital.USDT) ? Number(capital.USDT) : null,
        IRT: finite(capital.IRT) ? Number(capital.IRT) : null
      },
      cashByQuoteAsset: {
        USDT: finite(cash.USDT) ? Number(cash.USDT) : null,
        IRT: finite(cash.IRT) ? Number(cash.IRT) : null
      },
      equityUsdtEquivalent: finite(dualMarket?.equityUsdtEquivalent)
        ? Number(dualMarket.equityUsdtEquivalent) : null,
      realizedPnlUsdtEquivalent: finite(dualMarket?.realizedPnlUsdtEquivalent)
        ? Number(dualMarket.realizedPnlUsdtEquivalent) : null,
      unrealizedPnlUsdtEquivalent: finite(dualMarket?.unrealizedPnlUsdtEquivalent)
        ? Number(dualMarket.unrealizedPnlUsdtEquivalent) : null,
      maxDrawdownPct: finite(dualMarket?.maxDrawdownPct) ? Number(dualMarket.maxDrawdownPct) : null,
      dailyLossPct: finite(dualMarket?.dailyLossPct) ? Number(dualMarket.dailyLossPct) : null,
      performance: {
        completedTrades: finite(performance.completedTrades) ? Number(performance.completedTrades) : 0,
        wins: finite(performance.wins) ? Number(performance.wins) : 0,
        losses: finite(performance.losses) ? Number(performance.losses) : 0,
        winRatePct: finite(performance.winRatePct) ? Number(performance.winRatePct) : null,
        profitFactor: finite(performance.profitFactor) ? Number(performance.profitFactor) : null
      },
      position: primaryPosition ? {
        symbol: primaryPosition.symbol,
        quoteAsset: primaryPosition.quoteAsset,
        quoteUnit: primaryPosition.quoteUnit,
        strategyFamily: primaryPosition.strategyFamily,
        timeframe: primaryPosition.timeframe,
        entryAt: primaryPosition.entryAt,
        entryPrice: Number(primaryPosition.entryPrice),
        remainingQuantity: Number(primaryPosition.remainingQuantity),
        stopPrice: Number(primaryPosition.stopPrice),
        lastMarkPrice: Number(primaryPosition.lastMarkPrice)
      } : null,
      halted: dualMarket?.halted === true,
      haltReason: dualMarket?.haltReason ?? null,
      executionBlockedReason: dualMarket?.executionBlockedReason ?? null,
      lastDecision: dualMarket?.lastDecision ?? null
    },
    legacyLedgers: {
      usdt: legacyPositionSummary(legacyUsdt, "USDT", legacyUsdt?.updatedAt),
      irt: legacyPositionSummary(legacyIrt, "TOMAN", legacyIrt?.updatedAt)
    },
    accounting: {
      capitalType: "virtual_only",
      actualExchangeBalancesRead: false,
      aggregateEquity: null,
      aggregateRealizedPnl: null,
      policy: "USDT and Toman wallets stay separate; legacy ledgers are not added to the primary Paper portfolio."
    },
    execution: {
      paperOnly: true,
      liveTradingEnabled: false,
      automaticLiveTradingEnabled: false,
      exchangeOrdersCreated: 0,
      fundsMoved: false
    }
  };
}

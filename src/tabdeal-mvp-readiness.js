const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value));

export const TABDEAL_MVP_READINESS_POLICY = Object.freeze({
  strategyEvidenceMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
  dualMarketPaperMaxAgeMs: 5 * 60 * 1000,
  localFourHourMaxAgeMs: 12 * 60 * 60 * 1000,
  slowTrendRequiredBars: 1_200
});

function timestamp(value) {
  const parsed = typeof value === "number" ? value : Date.parse(String(value ?? ""));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function gate(status, reason, evidence = {}) {
  return {status, reason, evidence};
}

/**
 * Produce a sanitized, read-only readiness report. This function never enables
 * execution; even a fully satisfied report requires a separate reviewed release.
 */
export function buildTabdealMvpReadinessReport(input = {}) {
  const nowMs = Number(input.generatedAtMs ?? Date.now());
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    throw new Error("tabdeal_mvp_readiness_clock_invalid");
  }

  const strategy = record(input.strategyQualification) ? input.strategyQualification : {};
  const strategyAt = timestamp(strategy.observedAtMs ?? strategy.observedAt);
  const strategyAgeMs = strategyAt === null ? null : nowMs - strategyAt;
  const strategyEvidenceFresh = strategyAgeMs !== null && strategyAgeMs >= 0 &&
    strategyAgeMs <= TABDEAL_MVP_READINESS_POLICY.strategyEvidenceMaxAgeMs;
  const qualifiedFamilies = Number(strategy.qualifiedFamilies ?? 0);
  const strategyPassed = strategy.status === "passed" &&
    Number.isSafeInteger(qualifiedFamilies) && qualifiedFamilies > 0 &&
    strategyEvidenceFresh;

  const usdtPaper = record(input.paper?.usdtLedger) ? input.paper.usdtLedger : {};
  const usdtUpdatedAt = timestamp(usdtPaper.updatedAt);
  const usdtPaperOperational = usdtPaper.status === "running" &&
    usdtUpdatedAt !== null && nowMs >= usdtUpdatedAt;

  const irtPaper = record(input.paper?.irtLedger) ? input.paper.irtLedger : {};
  const irtLifecycleVerified = irtPaper.lifecycleVerified === true;

  const dualPaper = record(input.paper?.dualMarketLedger) ? input.paper.dualMarketLedger : {};
  const dualUpdatedAt = timestamp(dualPaper.updatedAt);
  const dualAgeMs = dualUpdatedAt === null ? null : nowMs - dualUpdatedAt;
  const dualQuoteUnits = record(dualPaper.quoteUnits) ? dualPaper.quoteUnits : {};
  const dualExecution = record(dualPaper.execution) ? dualPaper.execution : {};
  const dualPaperOperational = dualPaper.portfolioId === "tabdeal-dual-market-paper-v1" &&
    dualPaper.status === "running" &&
    dualUpdatedAt !== null && dualAgeMs !== null && dualAgeMs >= 0 &&
    dualAgeMs <= TABDEAL_MVP_READINESS_POLICY.dualMarketPaperMaxAgeMs &&
    dualPaper.virtualCapital === true &&
    dualQuoteUnits.USDT === "USDT" && dualQuoteUnits.IRT === "TOMAN" &&
    dualPaper.halted === false && dualPaper.executionBlockedReason == null &&
    dualExecution.paperOnly === true && dualExecution.liveTradingEnabled === false &&
    dualExecution.exchangeOrdersCreated === 0 && dualExecution.fundsMoved === false;

  const history = record(input.localHistory) ? input.localHistory : {};
  const historyAge = Number(history.latestAgeMs);
  const historyFresh = history.fresh === true && finite(historyAge) &&
    historyAge >= 0 && historyAge <= TABDEAL_MVP_READINESS_POLICY.localFourHourMaxAgeMs;
  const consecutiveBars = Number(history.consecutiveBars ?? 0);
  const slowTrendHistoryReady = historyFresh &&
    history.slowTrendReady === true &&
    Number.isSafeInteger(consecutiveBars) &&
    consecutiveBars >= TABDEAL_MVP_READINESS_POLICY.slowTrendRequiredBars;
  const slowTrendRequired = input.requiresSlowTrendHistory === true;

  const execution = record(input.execution) ? input.execution : {};
  const orderBookSemanticsVerified = execution.orderBookSemanticsVerified === true;
  const durableOrderLifecycleVerified = execution.durableOrderLifecycleVerified === true;
  const accountFreeBalanceVerified = execution.accountFreeBalanceVerified === true;

  const gates = {
    strategyQualification: gate(
      strategyPassed ? "passed" : "blocked",
      strategyPassed ? "at_least_one_fresh_qualified_strategy" :
        !strategyEvidenceFresh ? "strategy_evidence_missing_or_stale" :
          strategy.status === "failed" ? "latest_research_screen_has_no_qualified_strategy" :
            "no_fresh_qualified_strategy_evidence",
      {
        status: strategy.status ?? "unknown",
        qualifiedFamilies: Number.isSafeInteger(qualifiedFamilies) ? qualifiedFamilies : 0,
        testedHypotheses: finite(strategy.testedHypotheses) ? Number(strategy.testedHypotheses) : null,
        observedAt: strategyAt === null ? null : new Date(strategyAt).toISOString(),
        ageMs: strategyAgeMs,
        source: typeof strategy.source === "string" ? strategy.source : null
      }
    ),
    usdtPaperLedger: gate(
      usdtPaperOperational ? "passed" : "blocked",
      usdtPaperOperational ? "persistent_usdt_paper_state_available" :
        usdtPaper.status === "halted" ? "usdt_paper_ledger_halted" :
          "usdt_paper_ledger_missing_or_stale",
      {
        status: usdtPaper.status ?? "unavailable",
        updatedAt: usdtUpdatedAt === null ? null : new Date(usdtUpdatedAt).toISOString(),
        tradeEvents: finite(usdtPaper.tradeEvents) ? Number(usdtPaper.tradeEvents) : null,
        hasOpenPosition: usdtPaper.hasOpenPosition === true,
        haltReason: typeof usdtPaper.haltReason === "string" ? usdtPaper.haltReason : null
      }
    ),
    irtPaperLedger: gate(
      irtLifecycleVerified ? "passed" : "blocked",
      irtLifecycleVerified ? "independent_toman_paper_portfolio_verified" :
        "irt_signal_markouts_exist_but_position_ledger_lifecycle_is_missing",
      {
        status: irtPaper.status ?? "signal_markout_only",
        lifecycleVerified: irtLifecycleVerified,
        symbols: Array.isArray(irtPaper.symbols) ? irtPaper.symbols : []
      }
    ),
    dualMarketPaperLedger: gate(
      dualPaperOperational ? "passed" : "blocked",
      dualPaperOperational ? "fresh_dual_market_virtual_paper_ledger_available" :
        dualPaper.status === "halted" ? "dual_market_paper_ledger_halted" :
          dualAgeMs === null || dualAgeMs < 0 ||
          dualAgeMs > TABDEAL_MVP_READINESS_POLICY.dualMarketPaperMaxAgeMs
            ? "dual_market_paper_ledger_missing_or_stale" :
              "dual_market_paper_ledger_identity_units_or_paper_safety_invalid",
      {
        portfolioId: typeof dualPaper.portfolioId === "string" ? dualPaper.portfolioId : null,
        status: dualPaper.status ?? "unavailable",
        updatedAt: dualUpdatedAt === null ? null : new Date(dualUpdatedAt).toISOString(),
        ageMs: dualAgeMs,
        maximumAgeMs: TABDEAL_MVP_READINESS_POLICY.dualMarketPaperMaxAgeMs,
        virtualCapital: dualPaper.virtualCapital === true,
        quoteUnits: {
          USDT: typeof dualQuoteUnits.USDT === "string" ? dualQuoteUnits.USDT : null,
          IRT: typeof dualQuoteUnits.IRT === "string" ? dualQuoteUnits.IRT : null
        },
        completedTrades: finite(dualPaper.performance?.completedTrades)
          ? Number(dualPaper.performance.completedTrades) : null,
        hasOpenPosition: record(dualPaper.position),
        halted: dualPaper.halted === true,
        executionBlockedReason: typeof dualPaper.executionBlockedReason === "string"
          ? dualPaper.executionBlockedReason : null
      }
    ),
    slowTrendLocalHistory: gate(
      !slowTrendRequired ? "not_required" : slowTrendHistoryReady ? "passed" : "blocked",
      !slowTrendRequired ? "not_required_for_selected_strategy" :
        slowTrendHistoryReady ? "fresh_contiguous_local_four_hour_history_ready" :
          "slow_trend_requires_1200_fresh_contiguous_local_four_hour_bars",
      {
        candleCount: finite(history.candleCount) ? Number(history.candleCount) : 0,
        consecutiveBars: Number.isSafeInteger(consecutiveBars) ? consecutiveBars : 0,
        requiredBars: TABDEAL_MVP_READINESS_POLICY.slowTrendRequiredBars,
        fresh: historyFresh,
        latestAgeMs: finite(historyAge) ? historyAge : null,
        latestClosedAt: typeof history.latestClosedAt === "string" ? history.latestClosedAt : null
      }
    ),
    orderBookSemantics: gate(
      orderBookSemanticsVerified ? "passed" : "blocked",
      orderBookSemanticsVerified ? "order_book_snapshot_delta_and_recovery_verified" :
        "order_book_sync_and_recovery_semantics_not_execution_grade"
    ),
    durableOrderLifecycle: gate(
      durableOrderLifecycleVerified ? "passed" : "blocked",
      durableOrderLifecycleVerified ? "durable_order_reconciliation_and_restart_recovery_verified" :
        "durable_submit_partial_fill_cancel_replace_and_restart_recovery_not_verified"
    ),
    accountFreeBalance: gate(
      accountFreeBalanceVerified ? "passed" : "blocked",
      accountFreeBalanceVerified ? "free_quote_balance_read_only_verified" :
        "free_quote_balance_not_verified_for_allocation"
    )
  };

  const blockers = Object.entries(gates)
    .filter(([, value]) => value.status === "blocked")
    .map(([name, value]) => ({gate: name, reason: value.reason}));

  return {
    schemaVersion: 1,
    generatedAt: new Date(nowMs).toISOString(),
    overallStatus: blockers.length ? "blocked" : "ready_for_manual_activation_review",
    mode: "shadow_paper_only",
    decision: "WAIT",
    gates,
    blockers,
    portfolios: {
      USDT: {
        quoteUnit: "USDT",
        status: usdtPaper.status ?? "unavailable",
        tradeEvents: finite(usdtPaper.tradeEvents) ? Number(usdtPaper.tradeEvents) : null,
        hasOpenPosition: usdtPaper.hasOpenPosition === true
      },
      IRT: {
        quoteUnit: "TOMAN",
        status: irtPaper.status ?? "signal_markout_only",
        lifecycleVerified: irtLifecycleVerified
      },
      DUAL_MARKET: {
        portfolioId: typeof dualPaper.portfolioId === "string" ? dualPaper.portfolioId : null,
        status: dualPaper.status ?? "unavailable",
        virtualCapital: dualPaper.virtualCapital === true,
        quoteUnits: {
          USDT: typeof dualQuoteUnits.USDT === "string" ? dualQuoteUnits.USDT : null,
          IRT: typeof dualQuoteUnits.IRT === "string" ? dualQuoteUnits.IRT : null
        },
        completedTrades: finite(dualPaper.performance?.completedTrades)
          ? Number(dualPaper.performance.completedTrades) : null,
        hasOpenPosition: record(dualPaper.position)
      }
    },
    execution: {
      automaticLiveTradingEnabled: false,
      exchangeOrdersAllowed: false,
      accountApiWritesAllowed: false,
      transfersAllowed: false,
      requiresSeparateReviewedRelease: true
    }
  };
}

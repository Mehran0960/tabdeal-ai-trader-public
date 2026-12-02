import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTabdealMvpReadinessReport,
  TABDEAL_MVP_READINESS_POLICY
} from "../src/tabdeal-mvp-readiness.js";

const nowMs = Date.parse("2026-12-01T04:00:00.000Z");

function completeEvidence() {
  return {
    generatedAtMs: nowMs,
    strategyQualification: {
      status: "passed", qualifiedFamilies: 1, testedHypotheses: 18,
      observedAtMs: nowMs - 60_000, source: "test-fixture"
    },
    paper: {
      usdtLedger: {
        status: "running", updatedAt: new Date(nowMs - 30_000).toISOString(),
        tradeEvents: 24, hasOpenPosition: false
      },
      irtLedger: {status: "running", lifecycleVerified: true, symbols: ["BTCIRT"]},
      dualMarketLedger: {
        portfolioId: "tabdeal-dual-market-paper-v1",
        status: "running",
        updatedAt: new Date(nowMs - 30_000).toISOString(),
        virtualCapital: true,
        quoteUnits: {USDT: "USDT", IRT: "TOMAN"},
        position: null,
        halted: false,
        executionBlockedReason: null,
        performance: {completedTrades: 3, wins: 1, losses: 2},
        execution: {
          paperOnly: true, liveTradingEnabled: false,
          exchangeOrdersCreated: 0, fundsMoved: false
        }
      }
    },
    localHistory: {
      candleCount: 1_200, consecutiveBars: 1_200, fresh: true,
      latestAgeMs: 60_000, latestClosedAt: new Date(nowMs - 60_000).toISOString(),
      slowTrendReady: true
    },
    requiresSlowTrendHistory: true,
    execution: {
      orderBookSemanticsVerified: true,
      durableOrderLifecycleVerified: true,
      accountFreeBalanceVerified: true
    }
  };
}

test("fails closed when evidence is missing or strategy qualification failed", () => {
  const report = buildTabdealMvpReadinessReport({
    generatedAtMs: nowMs,
    strategyQualification: {
      status: "failed", qualifiedFamilies: 0, testedHypotheses: 18,
      observedAtMs: nowMs - 60_000
    },
    paper: {usdtLedger: {status: "not_started"}, irtLedger: {status: "signal_markout_only"}},
    execution: {}
  });
  assert.equal(report.overallStatus, "blocked");
  assert.equal(report.decision, "WAIT");
  assert.equal(report.execution.automaticLiveTradingEnabled, false);
  assert.ok(report.blockers.some(row => row.gate === "strategyQualification"));
  assert.ok(report.blockers.some(row => row.gate === "irtPaperLedger"));
  assert.ok(report.blockers.some(row => row.gate === "dualMarketPaperLedger"));
  assert.ok(report.blockers.some(row => row.gate === "durableOrderLifecycle"));
});

test("reports readiness for review but never enables order submission", () => {
  const report = buildTabdealMvpReadinessReport(completeEvidence());
  assert.equal(report.overallStatus, "ready_for_manual_activation_review");
  assert.equal(report.blockers.length, 0);
  assert.equal(report.decision, "WAIT");
  assert.equal(report.execution.automaticLiveTradingEnabled, false);
  assert.equal(report.execution.exchangeOrdersAllowed, false);
  assert.equal(report.execution.requiresSeparateReviewedRelease, true);
  assert.equal(report.gates.dualMarketPaperLedger.status, "passed");
});

test("stale strategy evidence and slow local history remain blocked", () => {
  const input = completeEvidence();
  input.strategyQualification.observedAtMs =
    nowMs - TABDEAL_MVP_READINESS_POLICY.strategyEvidenceMaxAgeMs - 1;
  input.localHistory.consecutiveBars = 1_199;
  const report = buildTabdealMvpReadinessReport(input);
  assert.equal(report.gates.strategyQualification.status, "blocked");
  assert.equal(report.gates.slowTrendLocalHistory.status, "blocked");
  assert.equal(report.overallStatus, "blocked");
});

test("keeps USDT and native-Toman IRT portfolio evidence separate", () => {
  const report = buildTabdealMvpReadinessReport(completeEvidence());
  assert.equal(report.portfolios.USDT.quoteUnit, "USDT");
  assert.equal(report.portfolios.IRT.quoteUnit, "TOMAN");
  assert.equal(report.portfolios.USDT.tradeEvents, 24);
  assert.equal(report.portfolios.IRT.lifecycleVerified, true);
  assert.equal(report.portfolios.DUAL_MARKET.status, "running");
  assert.equal(report.portfolios.DUAL_MARKET.quoteUnits.USDT, "USDT");
  assert.equal(report.portfolios.DUAL_MARKET.quoteUnits.IRT, "TOMAN");
  assert.equal("balance" in report.portfolios.USDT, false);
  assert.equal("balance" in report.portfolios.IRT, false);
});

test("blocks a stale, halted, or non-Paper dual-market ledger", () => {
  const stale = completeEvidence();
  stale.paper.dualMarketLedger.updatedAt =
    new Date(nowMs - TABDEAL_MVP_READINESS_POLICY.dualMarketPaperMaxAgeMs - 1).toISOString();
  let report = buildTabdealMvpReadinessReport(stale);
  assert.equal(report.gates.dualMarketPaperLedger.status, "blocked");
  assert.equal(report.gates.dualMarketPaperLedger.reason, "dual_market_paper_ledger_missing_or_stale");

  const halted = completeEvidence();
  halted.paper.dualMarketLedger.halted = true;
  halted.paper.dualMarketLedger.status = "halted";
  report = buildTabdealMvpReadinessReport(halted);
  assert.equal(report.gates.dualMarketPaperLedger.status, "blocked");
  assert.equal(report.gates.dualMarketPaperLedger.reason, "dual_market_paper_ledger_halted");

  const unsafe = completeEvidence();
  unsafe.paper.dualMarketLedger.execution.liveTradingEnabled = true;
  report = buildTabdealMvpReadinessReport(unsafe);
  assert.equal(report.gates.dualMarketPaperLedger.status, "blocked");
  assert.equal(report.gates.dualMarketPaperLedger.reason,
    "dual_market_paper_ledger_identity_units_or_paper_safety_invalid");
});

test("rejects an invalid readiness clock", () => {
  assert.throws(() => buildTabdealMvpReadinessReport({generatedAtMs: Number.NaN}),
    /tabdeal_mvp_readiness_clock_invalid/);
});

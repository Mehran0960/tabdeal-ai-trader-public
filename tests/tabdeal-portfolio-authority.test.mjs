import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTabdealUnifiedPortfolioAuthorityReport,
  TABDEAL_PORTFOLIO_AUTHORITY_POLICY as POLICY
} from "../src/tabdeal-portfolio-authority.js";

const NOW = Date.parse("2026-12-02T15:00:00.000Z");

function validInput() {
  return {
    nowMs: NOW,
    dualMarket: {
      portfolioId: POLICY.primaryPortfolioId,
      status: "running",
      updatedAt: new Date(NOW - 30_000).toISOString(),
      virtualCapital: true,
      quoteUnits: {USDT: "USDT", IRT: "TOMAN"},
      initialCashByQuoteAsset: {USDT: 100, IRT: 30_000_000},
      cashByQuoteAsset: {USDT: 99, IRT: 30_000_000},
      equityUsdtEquivalent: 199,
      realizedPnlUsdtEquivalent: -1,
      unrealizedPnlUsdtEquivalent: 0,
      maxDrawdownPct: 0.5,
      dailyLossPct: 0.1,
      position: null,
      performance: {completedTrades: 1, wins: 0, losses: 1, winRatePct: 0, profitFactor: 0},
      halted: false,
      haltReason: null,
      executionBlockedReason: null,
      execution: {
        paperOnly: true, liveTradingEnabled: false,
        exchangeOrdersCreated: 0, fundsMoved: false
      }
    },
    legacyUsdt: {
      portfolioId: "tabdeal-forward-paper-v1",
      status: "running",
      updatedAt: new Date(NOW - 30_000).toISOString(),
      state: {position: null, halted: false}
    },
    legacyIrt: {
      portfolioId: "tabdeal-irt-toman-paper-v1",
      status: "running",
      quoteUnit: "TOMAN",
      updatedAt: new Date(NOW - 30_000).toISOString(),
      position: null,
      halted: false
    }
  };
}

test("reports one fresh dual-market source of truth and keeps legacy ledgers separate", () => {
  const report = buildTabdealUnifiedPortfolioAuthorityReport(validInput());
  assert.equal(report.status, "operational_paper_portfolio");
  assert.equal(report.authority.status, "active");
  assert.equal(report.authority.primaryPortfolioId, POLICY.primaryPortfolioId);
  assert.equal(report.primaryPortfolio.role, "authoritative_dual_market_paper");
  assert.equal(report.primaryPortfolio.quoteUnits.USDT, "USDT");
  assert.equal(report.primaryPortfolio.quoteUnits.IRT, "TOMAN");
  assert.equal(report.primaryPortfolio.equityUsdtEquivalent, 199);
  assert.equal(report.legacyLedgers.usdt.role, "legacy_monitor_only");
  assert.equal(report.legacyLedgers.irt.role, "legacy_monitor_only");
  assert.equal(report.legacyLedgers.usdt.newEntriesEnabled, false);
  assert.equal(report.legacyLedgers.irt.newEntriesEnabled, false);
  assert.equal(report.accounting.actualExchangeBalancesRead, false);
  assert.equal(report.accounting.aggregateEquity, null);
  assert.equal(report.execution.liveTradingEnabled, false);
});

test("blocks a stale or future-dated primary ledger", () => {
  const stale = validInput();
  stale.dualMarket.updatedAt =
    new Date(NOW - POLICY.maxPrimaryStateAgeMs - 1).toISOString();
  let report = buildTabdealUnifiedPortfolioAuthorityReport(stale);
  assert.equal(report.authority.status, "stale_or_missing");

  const future = validInput();
  future.dualMarket.updatedAt = new Date(NOW + 1).toISOString();
  report = buildTabdealUnifiedPortfolioAuthorityReport(future);
  assert.equal(report.authority.status, "stale_or_missing");
});

test("blocks wrong quote units, halted, or unsafe execution metadata", () => {
  const wrongUnit = validInput();
  wrongUnit.dualMarket.quoteUnits.IRT = "RIAL";
  let report = buildTabdealUnifiedPortfolioAuthorityReport(wrongUnit);
  assert.equal(report.authority.status, "blocked");

  const halted = validInput();
  halted.dualMarket.status = "halted";
  halted.dualMarket.halted = true;
  report = buildTabdealUnifiedPortfolioAuthorityReport(halted);
  assert.equal(report.authority.status, "halted");

  const unsafe = validInput();
  unsafe.dualMarket.execution.exchangeOrdersCreated = 1;
  report = buildTabdealUnifiedPortfolioAuthorityReport(unsafe);
  assert.equal(report.authority.status, "blocked");
});

test("flags a legacy position as still requiring management", () => {
  const input = validInput();
  input.legacyUsdt.state.position = {symbol: "BTCUSDT"};
  input.legacyIrt.position = {symbol: "ETHIRT"};
  const report = buildTabdealUnifiedPortfolioAuthorityReport(input);
  assert.equal(report.legacyLedgers.usdt.openPositionSymbol, "BTCUSDT");
  assert.equal(report.legacyLedgers.usdt.positionManagementRequired, true);
  assert.equal(report.legacyLedgers.irt.openPositionSymbol, "ETHIRT");
  assert.equal(report.legacyLedgers.irt.positionManagementRequired, true);
});

test("does not invent balances when primary or legacy sources are missing", () => {
  const report = buildTabdealUnifiedPortfolioAuthorityReport({nowMs: NOW});
  assert.equal(report.authority.status, "stale_or_missing");
  assert.equal(report.primaryPortfolio.initialCashByQuoteAsset.USDT, null);
  assert.equal(report.legacyLedgers.usdt.status, "unavailable");
  assert.equal(report.accounting.aggregateEquity, null);
});

test("rejects an invalid reporting clock", () => {
  assert.throws(() => buildTabdealUnifiedPortfolioAuthorityReport({nowMs: 0}),
    /tabdeal_unified_portfolio_clock_invalid/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {buildTabdealFapiOpportunityDiscovery} from "../src/tabdeal-fapi-opportunity-discovery.js";

const at = "2026-12-11T12:05:00.000Z";
const markets = [
  {symbol:"BTC_USDT",status:"TRADING"},
  {symbol:"ETH_USDT",status:"TRADING"},
  {symbol:"ALT_USDT",status:"TRADING"}
];
const book = (symbol, overrides={}) => ({
  symbol,status:"valid",bestBid:99.9,bestAsk:100.1,midPrice:100,
  spreadBps:20,depthImbalance:0.7,bidTop5Quote:500,askTop5Quote:450,
  ...overrides
});

test("discovers book-imbalance candidates broadly but never authorizes paper or live execution",()=>{
  const report=buildTabdealFapiOpportunityDiscovery({
    capturedAt:at,markets,books:[book("BTC_USDT"),book("ETH_USDT")]
  });
  assert.equal(report.marketType,"FAPI_PROFESSIONAL_LEVERAGE");
  assert.equal(report.universe.activeMarkets,3);
  assert.equal(report.universe.marketsWithCurrentBooks,2);
  assert.equal(report.universe.marketsWithoutCurrentBooks,1);
  assert.equal(report.candidateSummary.generated,2);
  assert.equal(report.candidates[0].direction,"LONG");
  assert.equal(report.candidates[0].strategyFamily,"BOOK_IMBALANCE");
  assert.equal(report.candidates[0].estimatedNetEdgeBps,null);
  assert.equal(report.candidates[0].paperEligible,false);
  assert.equal(report.candidates[0].liveExecutionAllowed,false);
  assert.equal(report.candidateSummary.executionEligible,0);
  assert.ok(report.candidates[0].blockers.includes("funding_and_financing_costs_unverified"));
});

test("discovers 5-minute momentum and aligned order-book confirmation",()=>{
  const previousAt="2026-12-11T12:00:00.000Z";
  const report=buildTabdealFapiOpportunityDiscovery({
    capturedAt:at,
    markets:[markets[0]],
    books:[book("BTC_USDT",{midPrice:101,depthImbalance:0.68})],
    previousBookHistoryBySymbol:{
      BTC_USDT:[{capturedAt:previousAt,midPrice:100,depthImbalance:0.61,spreadBps:18,
        bidTop5Quote:300,askTop5Quote:250}]
    }
  });
  const families=report.candidates.map(row=>row.strategyFamily);
  assert.ok(families.includes("MOMENTUM_5M"));
  assert.ok(families.includes("MOMENTUM_PLUS_BOOK_IMBALANCE"));
  assert.ok(report.candidates.every(row=>row.direction==="LONG"));
});

test("does not invent momentum across stale or excessively wide observation gaps",()=>{
  const report=buildTabdealFapiOpportunityDiscovery({
    capturedAt:at,
    markets:[markets[0]],
    books:[book("BTC_USDT",{midPrice:101})],
    previousBookHistoryBySymbol:{
      BTC_USDT:[{capturedAt:"2026-12-11T11:39:00.000Z",midPrice:100,
        depthImbalance:0.6,spreadBps:15}]
    }
  });
  assert.deepEqual(report.candidates.map(row=>row.strategyFamily),["BOOK_IMBALANCE"]);
  assert.equal(report.marketEvaluations[0].momentum5mAvailable,false);
  assert.equal(report.marketEvaluations[0].momentum15mAvailable,false);
});

test("sampled trade tape can confirm direction but cannot bypass execution blockers",()=>{
  const report=buildTabdealFapiOpportunityDiscovery({
    capturedAt:at,
    markets:[markets[0]],
    books:[book("BTC_USDT")],
    tradeFlow:{markets:[{symbol:"BTC_USDT",eligible:true,direction:"BUY"}]}
  });
  assert.equal(report.candidates[0].tapeConfirmation,"SAMPLED_DIRECTIONAL_CONFIRMATION");
  assert.equal(report.candidates[0].executionStatus,"BLOCKED");
  assert.equal(report.candidates[0].paperEligible,false);
});

test("uses a recent cached book for broad discovery while marking it non-current and blocked",()=>{
  const report=buildTabdealFapiOpportunityDiscovery({
    capturedAt:at,
    markets:[markets[0]],
    books:[],
    previousBookHistoryBySymbol:{
      BTC_USDT:[{capturedAt:"2026-12-11T12:00:00.000Z",midPrice:100,
        bestBid:99.9,bestAsk:100.1,depthImbalance:0.7,spreadBps:20,
        bidTop5Quote:500,askTop5Quote:450}]
    }
  });
  assert.equal(report.universe.marketsWithCurrentBooks,0);
  assert.equal(report.universe.marketsWithCachedRecentBooks,1);
  assert.equal(report.universe.marketsWithoutRecentBooks,0);
  assert.equal(report.candidateSummary.generated,1);
  assert.equal(report.candidates[0].observationFreshness,"CACHED_RECENT");
  assert.equal(report.candidates[0].observationAgeMs,5*60_000);
  assert.equal(report.candidates[0].observedAt,"2026-12-11T12:00:00.000Z");
  assert.equal(report.candidates[0].executionStatus,"BLOCKED");
  assert.ok(report.candidates[0].blockers.includes("cached_book_observation_not_current"));
});

test("rejects cached order books older than the full-universe rotation window",()=>{
  const report=buildTabdealFapiOpportunityDiscovery({
    capturedAt:at,
    markets:[markets[0]],
    books:[],
    previousBookHistoryBySymbol:{
      BTC_USDT:[{capturedAt:"2026-12-11T11:44:00.000Z",midPrice:100,
        depthImbalance:0.7,spreadBps:20}]
    }
  });
  assert.equal(report.universe.marketsWithCachedRecentBooks,0);
  assert.equal(report.universe.marketsWithoutRecentBooks,1);
  assert.equal(report.candidateSummary.generated,0);
  assert.equal(report.marketEvaluations[0].observationStatus,"NOT_SAMPLED_OR_BOOK_UNAVAILABLE");
});

test("records every market even when no usable book is sampled",()=>{
  const report=buildTabdealFapiOpportunityDiscovery({capturedAt:at,markets,books:[]});
  assert.equal(report.marketEvaluations.length,3);
  assert.equal(report.candidateSummary.generated,0);
  assert.equal(report.status,"DISCOVERY_WAITING_FOR_BOOKS");
  assert.ok(report.marketEvaluations.every(row=>
    row.blockers.includes("current_valid_fapi_order_book_missing")));
});

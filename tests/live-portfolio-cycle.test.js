import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTabdealSpotExitPlan,
  runTabdealAutonomousPortfolioCycle
} from "../src/live-portfolio-cycle.js";

const NOW=Date.parse("2026-11-29T04:30:00.000Z");
const mandate={
  authorization:{status:"granted",scope:["BUY","SELL"],perOrderConfirmationRequired:false},
  execution:{venueAllowlist:["tabdeal"],accountType:"SPOT",sizingMode:"dynamic_portfolio_risk_budget",projectWideFixedPerOrderQuoteNotionalCap:null},
  activation:{automaticLiveTradingEnabled:true}
};
const basePosition={id:"pos-001",symbol:"ETHUSDT",baseAsset:"ETH",quoteAsset:"USDT",
  quantity:"0.1",freeQuantity:"0.1",entryPrice:100,status:"OPEN"};
const portfolio=overrides=>({
  equityUsdt:1000,freeQuoteUsdt:1000,currentGrossExposureUsdt:10,
  maxOrderNotionalQuote:200,balanceObservedAtMs:NOW-500,
  dailyLossFraction:0,drawdownFraction:0,openPositions:[{...basePosition}],
  openOrders:[],...overrides
});
function exitCandidate(overrides={}) {
  return {
    venue:"tabdeal",productType:"spot",side:"SELL",symbol:"ETHUSDT",
    baseAsset:"ETH",quoteAsset:"USDT",marketStatus:"TRADING",spotTradingAllowed:true,
    exitTriggered:true,exitReason:"STRATEGY_EXIT",strategyQualified:true,
    forwardPaperQualified:true,signalFresh:true,signalAgeMs:20_000,
    dataQualityGood:true,pointInTimeUniverseConfirmed:true,sourceRightsVerified:true,
    quoteUnitVerified:true,marketRulesVerified:true,localBookVerified:true,
    bookSequenceSemanticsVerified:true,bookAgeMs:200,
    bestBid:99.9,bestAsk:100,limitPrice:99.85,spreadBps:10,
    maximumSpreadBps:35,maxExitSlippageBps:50,
    minQty:"0.001",maxQty:"1000",stepSize:"0.001",minNotional:"5",tickSize:"0.01",
    feeBpsPerSide:40,clientOrderId:"exit-eth-001",...overrides
  };
}

test("plans a position-backed SELL without exceeding free base balance",()=>{
  const result=buildTabdealSpotExitPlan({
    mandate,portfolio:portfolio(),position:basePosition,exitCandidate:exitCandidate(),nowMs:NOW
  });
  assert.equal(result.status,"exit_plan_ready");
  assert.equal(result.plan.quantity,"0.1");
  assert.ok(Number(result.plan.quantity)<=Number(basePosition.freeQuantity));
  assert.equal(result.plan.riskPlan.riskReducingExit,true);
  assert.equal(result.plan.riskPlan.assumptions.shorting,false);
  assert.equal(result.exchangeOrderSubmitted,false);
  assert.equal(result.perOrderConfirmationRequired,false);
});

test("supports a partial exit when the dynamic per-order notional ceiling is lower than the full position",()=>{
  const result=buildTabdealSpotExitPlan({
    mandate,portfolio:portfolio({maxOrderNotionalQuote:6}),
    position:basePosition,exitCandidate:exitCandidate(),nowMs:NOW
  });
  assert.equal(result.status,"exit_plan_ready");
  assert.ok(Number(result.plan.quantity)<Number(basePosition.freeQuantity));
  assert.ok(result.plan.quoteNotionalUsdt<=6+1e-9);
});

test("does not round quantity up below the exchange minimum notional",()=>{
  const result=buildTabdealSpotExitPlan({
    mandate,portfolio:portfolio({maxOrderNotionalQuote:6}),
    position:{...basePosition,freeQuantity:"0.01",quantity:"0.01"},
    exitCandidate:exitCandidate(),nowMs:NOW
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.reason,"exit_notional_below_exchange_minimum");
});

test("blocks short exposure, stale balances/books, invalid sequence semantics and open orders",()=>{
  const cases=[
    {portfolio:portfolio({balanceObservedAtMs:NOW-20_000}),exit:exitCandidate()},
    {portfolio:portfolio({openOrders:[{symbol:"ETHUSDT",status:"NEW"}]}),exit:exitCandidate()},
    {portfolio:portfolio(),exit:exitCandidate({bookAgeMs:9_000})},
    {portfolio:portfolio(),exit:exitCandidate({bookSequenceSemanticsVerified:false})},
    {portfolio:portfolio(),exit:exitCandidate({requestedQuantity:"0.2"})}
  ];
  for(const item of cases) {
    const result=buildTabdealSpotExitPlan({
      mandate,portfolio:item.portfolio,position:item.portfolio.openPositions[0]??basePosition,
      exitCandidate:item.exit,nowMs:NOW
    });
    assert.equal(result.status,"blocked");
  }
});

test("emergency portfolio kill-switch exit can be prepared without a strategy signal but still needs a fresh verified book",()=>{
  const result=buildTabdealSpotExitPlan({
    mandate,portfolio:portfolio({dailyLossFraction:0.02}),
    position:basePosition,
    exitCandidate:exitCandidate({
      exitReason:"PORTFOLIO_KILL_SWITCH",strategyQualified:false,
      forwardPaperQualified:false,signalFresh:false,signalAgeMs:999_999
    }),
    nowMs:NOW,killSwitch:true
  });
  assert.equal(result.status,"exit_plan_ready");
  assert.equal(result.plan.exitReason,"PORTFOLIO_KILL_SWITCH");
});

test("risk-reducing SELL remains permitted when new automated entries are deactivated",()=>{
  const inactiveMandate={...mandate,activation:{automaticLiveTradingEnabled:false}};
  const result=buildTabdealSpotExitPlan({
    mandate:inactiveMandate,portfolio:portfolio(),position:basePosition,
    exitCandidate:exitCandidate(),nowMs:NOW,killSwitch:false
  });
  assert.equal(result.status,"exit_plan_ready");
  assert.equal(result.plan.riskPlan.riskReducingExit,true);
});

test("blocks position exits unless the canonical standing SELL authorization is granted",()=>{
  const noSell={...mandate,authorization:{...mandate.authorization,scope:["BUY"]}};
  const result=buildTabdealSpotExitPlan({
    mandate:noSell,portfolio:portfolio(),position:basePosition,
    exitCandidate:exitCandidate(),nowMs:NOW
  });
  assert.equal(result.reason,"standing_sell_authorization_missing");
});

test("kill switch with no fresh exit book does not silently hold the position",async()=>{
  const result=await runTabdealAutonomousPortfolioCycle({
    mandate,portfolio:portfolio({dailyLossFraction:0.02}),
    liveTradingEnabled:true,killSwitch:true,nowMs:NOW
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.reason,"portfolio_kill_switch_exit_market_data_unavailable");
  assert.equal(result.requiresFreshExitBook,true);
});

test("does not buy while holding a position and waits for SELL fill reconciliation before rotation BUY",async()=>{
  let calls=0;
  const result=await runTabdealAutonomousPortfolioCycle({
    mandate,portfolio:portfolio(),buyCandidates:[{symbol:"BTCUSDT"}],
    executionClient:{submitLimitOrder:async()=>{calls++;return {status:"accepted"};}},
    liveTradingEnabled:true,killSwitch:false,decisionId:"buy-btc-1",nowMs:NOW
  });
  assert.equal(result.status,"holding_existing_position");
  assert.equal(calls,0);
});

test("does not call the executor if live trading has not been enabled",async()=>{
  let calls=0;
  const result=await runTabdealAutonomousPortfolioCycle({
    mandate,portfolio:portfolio({openPositions:[]}),buyCandidates:[],
    executionClient:{submitLimitOrder:async()=>{calls++;return {status:"accepted"};}},
    liveTradingEnabled:false,killSwitch:false,decisionId:"buy-btc-2",nowMs:NOW
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.reason,"no_candidate_passed_all_entry_gates");
  assert.equal(calls,0);
});

test("submits a qualified BUY once without per-order approval when the mandate and live switch permit it",async()=>{
  const portfolioState=portfolio({openPositions:[],currentGrossExposureUsdt:0,
    equityUsdt:10_000,freeQuoteUsdt:10_000,maxOrderNotionalQuote:2_000});
  const candidate={
    symbol:"ETHUSDT",clientOrderId:"entry-eth-001",venue:"tabdeal",productType:"spot",
    side:"BUY",quoteAsset:"USDT",marketStatus:"TRADING",spotTradingAllowed:true,
    strategyQualified:true,forwardPaperQualified:true,signalFresh:true,dataQualityGood:true,
    pointInTimeUniverseConfirmed:true,sourceRightsVerified:true,quoteUnitVerified:true,
    marketRulesVerified:true,localBookVerified:true,bookSequenceSemanticsVerified:true,
    bookAgeMs:250,signalAgeMs:15_000,expectedGrossEdgeBps:400,
    bestBid:99.9,bestAsk:100,limitPrice:100.05,stopPrice:98,
    minQty:"0.001",maxQty:"1000000",stepSize:"0.001",minNotional:"5",tickSize:"0.01",
    feeBpsPerSide:40,entrySlippageBps:5,exitSlippageBps:5,spreadBps:10,
    maximumSpreadBps:35
  };
  let submitted=null;
  const result=await runTabdealAutonomousPortfolioCycle({
    mandate,portfolio:portfolioState,buyCandidates:[candidate],decisionId:"entry-eth-001",
    liveTradingEnabled:true,killSwitch:false,nowMs:NOW,
    executionClient:{submitLimitOrder:async intent=>{submitted=intent;return {status:"accepted",order:{orderId:"111"}};}}
  });
  assert.equal(result.status,"buy_execution_result");
  assert.equal(result.perOrderConfirmationRequired,false);
  assert.equal(submitted.side,"BUY");
  assert.equal(submitted.clientOrderId,"entry-eth-001");
  assert.equal(submitted.riskPlan.assumptions.leverage,false);
  assert.equal(result.execution.status,"accepted");
});

test("submits a position-backed SELL during kill switch and never adds new exposure",async()=>{
  let submitted=null;
  const result=await runTabdealAutonomousPortfolioCycle({
    mandate,portfolio:portfolio({dailyLossFraction:0.02}),exitCandidate:exitCandidate({
      exitReason:"PORTFOLIO_KILL_SWITCH",strategyQualified:false,forwardPaperQualified:false,
      signalFresh:false,signalAgeMs:999_999
    }),
    liveTradingEnabled:true,killSwitch:true,nowMs:NOW,
    executionClient:{submitLimitOrder:async intent=>{submitted=intent;return {status:"accepted"};}}
  });
  assert.equal(result.status,"exit_execution_result");
  assert.equal(submitted.side,"SELL");
  assert.equal(submitted.riskPlan.riskReducingExit,true);
  assert.equal(submitted.riskPlan.assumptions.noNewExposure,true);
  assert.equal(result.exchangeOrderSubmitted,true);
});

test("never retries an uncertain execution and requires a fresh portfolio snapshot on the next cycle",async()=>{
  let calls=0;
  const result=await runTabdealAutonomousPortfolioCycle({
    mandate,portfolio:portfolio({dailyLossFraction:0.02}),exitCandidate:exitCandidate({
      exitReason:"PORTFOLIO_KILL_SWITCH",strategyQualified:false,forwardPaperQualified:false,
      signalFresh:false,signalAgeMs:999_999
    }),
    liveTradingEnabled:true,killSwitch:true,nowMs:NOW,
    executionClient:{submitLimitOrder:async()=>{calls++;return {status:"unknown_submission_state_halt",automaticRetry:false};}}
  });
  assert.equal(calls,1);
  assert.equal(result.execution.status,"unknown_submission_state_halt");
  assert.equal(result.requiresFreshPortfolioReconciliation,true);
});

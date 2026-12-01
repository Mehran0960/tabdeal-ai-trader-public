import test from "node:test";
import assert from "node:assert/strict";
import {
  createDualMarketPaperPortfolioState,
  advanceDualMarketPaperPortfolio,
  DUAL_MARKET_PAPER_PORTFOLIO_POLICY as POLICY
} from "../src/dual-market-paper-portfolio.js";

const NOW=Date.parse("2026-12-01T04:00:00.000Z");
const FX={usable:true,midIrtPerUsdt:300_000};
function book(options={}){
  if(Array.isArray(options.bids)&&Array.isArray(options.asks))
    return {bids:options.bids,asks:options.asks};
  const bid=Number(options.bid??99.9);
  const ask=Number(options.ask??100);
  const quantity=String(options.quantity??"100");
  return {
    bids:Array.from({length:10},(_,i)=>[(bid-i*0.01).toFixed(4),quantity]),
    asks:Array.from({length:10},(_,i)=>[(ask+i*0.01).toFixed(4),quantity])
  };
}
function bars({count=60,start=100,changeBps=0,epoch=0}={}){
  const rows=[];
  let price=start;
  for(let i=0;i<count;i++){
    const minuteOpenMs=NOW-count*60_000+i*60_000;
    const next=price*(1+changeBps/10_000);
    rows.push({
      minuteOpenMs,open:price,high:Math.max(price,next)*1.001,
      low:Math.min(price,next)*0.999,close:next,
      quoteVolume:1000,baseVolume:10,tradeCount:10,
      continuityEpoch:epoch,coverageStatus:"complete"
    });
    price=next;
  }
  return rows;
}
function makeCandidate(overrides={}){
  return {
    symbol:"BTCUSDT",baseAsset:"BTC",quoteAsset:"USDT",quoteUnit:"USDT",
    family:"scalp_momentum",timeframe:"1m",signalAtMs:NOW,
    observedMoveBps:100,rankScore:80,paperEligible:true,
    atr14Bps:100,
    marketRules:{minQty:"0.001",maxQty:"1000000",stepSize:"0.001",minNotional:"1"},
    bookQuality:{bestBid:99.9,bestAsk:100,spreadBps:10},
    ...overrides
  };
}
function openPaper(candidate=makeCandidate(),bookValue=book(),historyBars=bars()){
  return advanceDualMarketPaperPortfolio(
    createDualMarketPaperPortfolioState(NOW,300_000),
    {
      historiesBySymbol:{[candidate.symbol]:{status:"ready",bars:historyBars}},
      booksBySymbol:{[candidate.symbol]:bookValue},
      fxBridge:FX,candidate,nowMs:NOW
    }
  );
}
function bar(minuteOpenMs,overrides={}){
  return {
    minuteOpenMs,open:100,high:100.1,low:99.9,close:100,
    quoteVolume:1000,baseVolume:10,tradeCount:10,
    continuityEpoch:0,coverageStatus:"complete",...overrides
  };
}

test("refuses to seed cross-quote equity from an implicit or guessed FX rate",()=>{
  assert.throws(()=>createDualMarketPaperPortfolioState(NOW),/dual_market_paper_initial_state_invalid/);
});

test("initializes separate virtual USDT and Toman wallets; no exchange balance is read",()=>{
  const state=createDualMarketPaperPortfolioState(NOW,300_000);
  assert.equal(state.cashByQuoteAsset.USDT,100);
  assert.equal(state.cashByQuoteAsset.IRT,30_000_000);
  assert.equal(state.quoteUnits.IRT,"TOMAN");
  assert.equal(state.initialEquityUsdtEquivalent,200);
  assert.equal(state.position,null);
});

test("opens one risk-sized virtual position via ask-side depth walk and records a simulated BUY",()=>{
  const result=openPaper();
  assert.equal(result.status,"entry_opened");
  assert.equal(result.events.length,1);
  assert.equal(result.events[0].side,"BUY");
  assert.equal(result.events[0].reason,"paper_depth_walk_fill");
  assert.equal(result.state.position.symbol,"BTCUSDT");
  assert.ok(result.state.position.remainingQuantity>0);
  assert.ok(result.state.cashByQuoteAsset.USDT<100);
  assert.ok(result.state.cashByQuoteAsset.IRT===30_000_000);
  assert.ok(result.state.position.entryNotionalQuote<40);
  assert.equal(result.exchangeOrderSubmitted,false);
  assert.equal(result.fundsMoved,false);
});

test("uses a single shared position limit across USDT and IRT markets",()=>{
  const opened=openPaper();
  const next=advanceDualMarketPaperPortfolio(opened.state,{
    historiesBySymbol:{
      BTCUSDT:{status:"ready",bars:bars()},
      ETHIRT:{status:"ready",bars:bars({start:30_000_000})}
    },
    booksBySymbol:{BTCUSDT:book(),ETHIRT:book()},
    fxBridge:FX,
    candidate:makeCandidate({symbol:"ETHIRT",quoteAsset:"IRT",quoteUnit:"TOMAN"}),
    nowMs:NOW+60_000
  });
  assert.equal(next.status,"entry_rejected");
  assert.equal(next.reason,"single_position_limit");
  assert.equal(next.state.position.symbol,"BTCUSDT");
  assert.equal(next.events.length,0);
});

test("stop loss closes the position, books quote-denominated fees and updates realized PnL",()=>{
  const opened=openPaper();
  const position=opened.state.position;
  const stopped=advanceDualMarketPaperPortfolio(opened.state,{
    historiesBySymbol:{
      BTCUSDT:{status:"ready",bars:[
        bar(NOW,{open:100,high:100.1,low:Number(position.stopPrice)-0.1,close:Number(position.stopPrice)-0.05})
      ]}
    },
    booksBySymbol:{BTCUSDT:book()},
    fxBridge:FX,candidate:null,nowMs:NOW+5*60_000
  });
  assert.equal(stopped.state.position,null);
  assert.equal(stopped.events[0].eventAtMs,NOW+60_000);
  assert.equal(stopped.state.completedTrades,1);
  assert.equal(stopped.state.losses,1);
  assert.equal(stopped.events.length,1);
  assert.equal(stopped.events[0].side,"SELL");
  assert.equal(stopped.events[0].reason,"stop_loss");
  assert.equal(stopped.events[0].metadata.exitSpreadReserveBps,POLICY.exitSpreadReserveBps);
  assert.equal(stopped.events[0].metadata.exitTotalExecutionReserveBps,
    POLICY.exitSpreadReserveBps+POLICY.slippageReserveBpsPerSide);
  const expectedExitPrice=Number(position.stopPrice)*
    (1-(POLICY.exitSpreadReserveBps+POLICY.slippageReserveBpsPerSide)/10_000);
  assert.ok(Math.abs(stopped.events[0].averagePrice-expectedExitPrice)<1e-6);
  assert.ok(stopped.events[0].realizedPnlQuote<0);
  assert.ok(stopped.state.cashByQuoteAsset.USDT<100);
  assert.ok(stopped.state.realizedPnlUsdtEquivalent<0);
});

test("TP1 books 40 percent and moves the remaining stop above entry costs",()=>{
  const opened=openPaper();
  const position=opened.state.position;
  const target=Number(position.entryPrice)+Number(position.initialRiskPerUnit);
  const updated=advanceDualMarketPaperPortfolio(opened.state,{
    historiesBySymbol:{BTCUSDT:{status:"ready",bars:[
      bar(NOW,{open:100,high:target+0.1,low:99.8,close:target})
    ]}},
    booksBySymbol:{BTCUSDT:book()},fxBridge:FX,candidate:null,nowMs:NOW+60_000
  });
  assert.ok(updated.state.position);
  assert.deepEqual(updated.state.position.targetsHit,["TP1"]);
  assert.ok(updated.state.position.remainingQuantity<updated.state.position.initialQuantity);
  assert.ok(updated.state.position.stopPrice>updated.state.position.entryPrice);
  assert.equal(updated.events.length,1);
  assert.equal(updated.events[0].reason,"TP1");
});

test("no-trade carry-forward candles advance the cursor but cannot trigger simulated fills",()=>{
  const opened=openPaper();
  const position=opened.state.position;
  const quiet=bar(NOW,{
    open:Number(position.stopPrice)-1,
    high:Number(position.stopPrice)-1,
    low:Number(position.stopPrice)-1,
    close:Number(position.stopPrice)-1,
    quoteVolume:0,baseVolume:0,tradeCount:0,coverageStatus:"no_trade"
  });
  const result=advanceDualMarketPaperPortfolio(opened.state,{
    historiesBySymbol:{BTCUSDT:{status:"ready",bars:[quiet]}},
    booksBySymbol:{BTCUSDT:book()},fxBridge:FX,nowMs:NOW+60_000
  });
  assert.ok(result.state.position);
  assert.equal(result.events.length,0);
  assert.equal(result.state.position.lastProcessedCandleOpenMs,NOW);
});

test("a missing minute blocks position management without inventing a fill",()=>{
  const opened=openPaper();
  const result=advanceDualMarketPaperPortfolio(opened.state,{
    historiesBySymbol:{BTCUSDT:{status:"ready",bars:[bar(NOW+60_000)]}},
    booksBySymbol:{BTCUSDT:book()},fxBridge:FX,nowMs:NOW+120_000
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.reason,"paper_position_candle_gap_or_epoch_change");
  assert.ok(result.state.position);
  assert.equal(result.events.length,0);
});

test("IRT candidate sizes only against the Toman wallet and fresh FX bridge",()=>{
  const candidate=makeCandidate({
    symbol:"BTCIRT",baseAsset:"BTC",quoteAsset:"IRT",quoteUnit:"TOMAN",
    bookQuality:{bestBid:30_000_000,bestAsk:30_010_000,spreadBps:3.3},
    marketRules:{minQty:"0.000001",maxQty:"1000000",stepSize:"0.000001",minNotional:"1000"},
    atr14Bps:80
  });
  const result=openPaper(candidate,book({
    bids:Array.from({length:10},(_,i)=>[(30_000_000-i*1000).toFixed(2),"100"]),
    asks:Array.from({length:10},(_,i)=>[(30_010_000+i*1000).toFixed(2),"100"])
  }),bars({start:30_000_000}));
  assert.equal(result.status,"entry_opened");
  assert.equal(result.state.position.quoteUnit,"TOMAN");
  assert.ok(result.state.cashByQuoteAsset.IRT<30_000_000);
  assert.equal(result.state.cashByQuoteAsset.USDT,100);
  assert.equal(result.events[0].quoteUnit,"TOMAN");
});

test("an open IRT position remains valued and can exit using the last verified FX when the bridge is stale",()=>{
  const candidate=makeCandidate({
    symbol:"BTCIRT",baseAsset:"BTC",quoteAsset:"IRT",quoteUnit:"TOMAN",
    bookQuality:{bestBid:30_000_000,bestAsk:30_010_000,spreadBps:3.3},
    marketRules:{minQty:"0.000001",maxQty:"1000000",stepSize:"0.000001",minNotional:"1000"},
    atr14Bps:80
  });
  const opened=openPaper(candidate,book({
    bids:Array.from({length:10},(_,i)=>[(30_000_000-i*1000).toFixed(2),"100"]),
    asks:Array.from({length:10},(_,i)=>[(30_010_000+i*1000).toFixed(2),"100"])
  }),bars({start:30_000_000}));
  const position=opened.state.position;
  const stopped=advanceDualMarketPaperPortfolio(opened.state,{
    historiesBySymbol:{BTCIRT:{status:"ready",bars:[
      bar(NOW,{open:30_000_000,high:30_010_000,
        low:Number(position.stopPrice)-100,close:Number(position.stopPrice)-50})
    ]}},
    booksBySymbol:{BTCIRT:book()},
    fxBridge:{usable:false,reason:"bridge_stale"},
    candidate:null,nowMs:NOW+60_000
  });
  assert.equal(stopped.state.position,null);
  assert.equal(stopped.state.completedTrades,1);
  assert.ok(Number.isFinite(stopped.state.realizedPnlUsdtEquivalent));
  assert.ok(stopped.state.realizedPnlUsdtEquivalent<0);
});

test("kill switch, daily loss and drawdown prevent new entries",()=>{
  const state=createDualMarketPaperPortfolioState(NOW,300_000);
  const common={
    historiesBySymbol:{BTCUSDT:{status:"ready",bars:bars()}},
    booksBySymbol:{BTCUSDT:book()},fxBridge:FX,
    candidate:makeCandidate(),nowMs:NOW
  };
  const kill=advanceDualMarketPaperPortfolio(state,{...common,killSwitch:true});
  assert.equal(kill.status,"blocked");
  const dailyState={...state,cashByQuoteAsset:{USDT:95,IRT:30_000_000},
    dayStartEquityUsdtEquivalent:200};
  const daily=advanceDualMarketPaperPortfolio(dailyState,common);
  assert.equal(daily.status,"entry_rejected");
  const drawdownState={...state,peakEquityUsdtEquivalent:250};
  const drawdown=advanceDualMarketPaperPortfolio(drawdownState,common);
  assert.equal(drawdown.status,"entry_rejected");
});

test("paper policy remains conservative and simulation-only",()=>{
  assert.equal(POLICY.feeBpsPerSide,40);
  assert.equal(POLICY.maxEntrySlippageBps,20);
  assert.equal(POLICY.exitSpreadReserveBps,30);
  assert.equal(POLICY.lossStreakCooldownMs,6*60*60_000);
});

test("when TP1 is hit but the same candle breaches its raised stop, paper exits conservatively before TP2",()=>{
  const opened=openPaper();
  const position=opened.state.position;
  const entry=Number(position.entryPrice);
  const initialStop=Number(position.stopPrice);
  const raisedStop=entry*(1+(2*POLICY.feeBpsPerSide+
    2*POLICY.slippageReserveBpsPerSide+POLICY.exitSpreadReserveBps)/10_000);
  const target2=entry+Number(position.initialRiskPerUnit)*2;
  const low=(initialStop+raisedStop)/2;
  assert.ok(low>initialStop&&low<raisedStop);
  const result=advanceDualMarketPaperPortfolio(opened.state,{
    historiesBySymbol:{BTCUSDT:{status:"ready",bars:[bar(NOW,{
      open:raisedStop+0.1,high:target2+0.1,low,close:target2
    })]}},
    booksBySymbol:{BTCUSDT:book()},fxBridge:FX,candidate:null,nowMs:NOW+60_000
  });
  assert.equal(result.state.position,null);
  assert.equal(result.state.completedTrades,1);
  assert.equal(result.events.length,2);
  assert.equal(result.events[0].reason,"TP1");
  assert.equal(result.events[1].reason,"post_target_stop_same_candle");
  assert.equal(result.state.lastClosedTrade.exitReason,"post_target_stop_same_candle");
  assert.equal(result.events.some(event=>event.reason==="TP2"),false);
});

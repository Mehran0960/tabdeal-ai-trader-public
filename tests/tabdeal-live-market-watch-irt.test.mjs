import test from "node:test";
import assert from "node:assert/strict";
import {
  discoverTabdealSpotUniverse,
  evaluateTabdealRelativeWatch,
  createTabdealLiveWatchState,
  updateTabdealLiveMinuteBar
} from "../src/tabdeal-live-market-watch.js";

const NOW=Date.parse("2026-11-27T18:00:00.000Z");
const INTERVAL=60_000;
const market=(symbol,base,quote)=>({
  symbol,baseAsset:base,quoteAsset:quote,marketRulesReady:true,
  quoteUnitVerified:true,minNotional:"50000"
});

function makeScenario({fxMode="fresh"}={}) {
  const assets=[
    ["BTCUSDT","BTC","USDT",50_000],
    ["ETHUSDT","ETH","USDT",2_500],
    ["SOLUSDT","SOL","USDT",100],
    ["XRPUSDT","XRP","USDT",0.5],
    ["DOGEUSDT","DOGE","USDT",0.1],
    ["BTCIRT","BTC","IRT",18_000_000_000],
    ["ETHIRT","ETH","IRT",75_000_000],
    ["SOLIRT","SOL","IRT",3_000_000],
    ["XRPIRT","XRP","IRT",15_000],
    ["DOGEIRT","DOGE","IRT",3_000]
  ];
  const markets=assets.map(([symbol,base,quote])=>market(symbol,base,quote));
  markets.push(market("USDTIRT","USDT","IRT"));
  const state=createTabdealLiveWatchState(null,{nowMs:NOW});
  for(const [symbol,base,quote,start] of assets){
    for(let i=0;i<20;i++){
      let close=start*(1+0.0004*i);
      if(base==="ETH"){
        if(i<=14)close=start*(1-0.0012*i);
        else close=start*(1-0.0012*14)*(1+0.001*(i-14));
      }
      const time=NOW-19*INTERVAL+i*INTERVAL;
      updateTabdealLiveMinuteBar(state,{
        symbol,quoteAsset:quote,eventTimeMs:time+30_000,receivedAtMs:NOW-500,
        eventLagMs:0,midPrice:close,bestBid:close*0.9995,bestAsk:close*1.0005,
        spreadBps:10,
        bidDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
        askDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
        imbalance:0,bidLevelCount:5,askLevelCount:5,sequenceFields:["U","u"],
        bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
      });
    }
    const last=state.barsBySymbol[symbol].at(-1);
    state.latestBooks[symbol]={
      receivedAtMs:NOW-500,eventTimeMs:NOW-1000,
      bestBid:last.close*0.9995,bestAsk:last.close*1.0005,
      midPrice:last.close,spreadBps:10,
      bidDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
      askDepthTop5Quote:quote==="IRT"?500_000_000:50_000,
      imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:0,
      bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
    };
  }
  if(fxMode==="fresh"){
    state.latestBooks.USDTIRT={
      receivedAtMs:NOW-500,eventTimeMs:NOW-1000,midPrice:300_000,
      bestBid:299_950,bestAsk:300_050,spreadBps:3.333,
      bidDepthTop5Quote:3_000_000_000,askDepthTop5Quote:3_000_000_000,
      imbalance:0,bidLevelCount:5,askLevelCount:5,eventLagMs:0
    };
  } else if(fxMode==="stale"){
    state.latestBooks.USDTIRT={
      receivedAtMs:NOW-20_000,eventTimeMs:NOW-21_000,midPrice:300_000,
      bestBid:299_950,bestAsk:300_050,spreadBps:3.333,
      bidDepthTop5Quote:3_000_000_000,askDepthTop5Quote:3_000_000_000
    };
  }
  return {markets,state};
}

test("recognizes Tabdeal IRT as a verified Toman quote asset in the Spot universe",()=>{
  const filters=[
    {filterType:"LOT_SIZE",minQty:"0.001",stepSize:"0.001"},
    {filterType:"MIN_NOTIONAL",minNotional:"50000"},
    {filterType:"PRICE_FILTER",tickSize:"1"}
  ];
  const discovered=discoverTabdealSpotUniverse([
    {symbol:"BTCIRT",baseAsset:"BTC",quoteAsset:"IRT",status:"TRADING",
      isSpotTradingAllowed:true,permissions:["SPOT"],filters},
    {symbol:"USDTIRT",baseAsset:"USDT",quoteAsset:"IRT",status:"TRADING",
      isSpotTradingAllowed:true,permissions:["SPOT"],filters}
  ]);
  assert.equal(discovered.universe.quoteAssetCounts.IRT,2);
  assert.deepEqual(discovered.universe.unverifiedQuoteAssets,[]);
  assert.equal(discovered.markets.find(row=>row.symbol==="BTCIRT").quoteUnitVerified,true);
  assert.equal(discovered.markets.find(row=>row.symbol==="BTCIRT").minNotional,"50000");
});

test("scans IRT and USDT as separate quote groups and gates IRT depth through fresh USDTIRT",()=>{
  const {markets,state}=makeScenario();
  const result=evaluateTabdealRelativeWatch({state,markets,nowMs:NOW});
  assert.equal(result.status,"provisional_relative_value_watch_candidate");
  assert.deepEqual(new Set(result.candidates.map(row=>row.quoteUnit)),new Set(["USDT","IRT"]));
  assert.equal(result.candidate.tradeAuthorized,false);

  const irt=result.candidates.find(row=>row.quoteUnit==="IRT");
  assert.ok(irt);
  assert.equal(irt.targetAsset,"ETH");
  assert.equal(irt.quoteUnitVerified,true);
  assert.equal(irt.classification,"verified_quote_watch_candidate");
  assert.equal(irt.tradeAuthorized,false);

  const irtEth=result.assets.find(row=>row.symbol==="ETHIRT");
  assert.ok(irtEth);
  assert.equal(irtEth.quoteToUsdtRate,300_000);
  assert.equal(irtEth.minimumDepthTop5Quote,150_000_000);
  assert.equal(irtEth.bidDepthEquivalentUsdt,500_000_000/300_000);
  assert.equal(irtEth.fxBridgeBookAgeMs,500);
  assert.ok(result.statusLimitations.some(row=>row.includes("Iranian Toman")));
  assert.ok(result.statusLimitations.some(row=>row.includes("never reads or publishes account balances")));
  assert.ok(result.statusLimitations.some(row=>row.includes("40 bps per side")));
  const stableBridge=result.marketEvaluations.find(row=>row.symbol==="USDTIRT");
  assert.ok(stableBridge);
  assert.equal(stableBridge.asset,"USDT");
  assert.equal(stableBridge.status,"awaiting_market_history");
  assert.equal(result.tradeAuthorized,false);
});

test("stale or missing USDTIRT bridge blocks IRT liquidity qualification but leaves USDT discovery available",()=>{
  for(const fxMode of ["missing","stale"]){
    const {markets,state}=makeScenario({fxMode});
    const result=evaluateTabdealRelativeWatch({state,markets,nowMs:NOW});
    assert.ok(result.candidates.length>0);
    assert.ok(result.candidates.every(row=>row.quoteUnit==="USDT"));
    assert.equal(result.assets.some(row=>row.quoteUnit==="IRT"),false);
    assert.equal(result.tradeAuthorized,false);
  }
});

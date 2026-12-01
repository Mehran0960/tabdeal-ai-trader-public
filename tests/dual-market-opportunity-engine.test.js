import test from "node:test";
import assert from "node:assert/strict";
import {normalizeDualMarketInstrument,evaluateDualMarketOpportunity,rankDualMarketOpportunities} from "../src/dual-market-opportunity-engine.js";
const nowMs=Date.UTC(2026,11,1,8,0,0);
function candles(interval,count=80,trend=1){return Array.from({length:count},(_,i)=>{const close=100+i*trend*.12;return {openTimeMs:nowMs-count*interval+i*interval,open:close-.05,high:close+.4,low:close-.4,close,volume:100+i*2,isClosed:true};});}
function candidate(quoteAsset="USDT"){const unit=quoteAsset==="IRT"?"TOMAN":"USDT";return {nowMs,instrument:{venue:"tabdeal",productType:"spot",status:"TRADING",spotTradingAllowed:true,symbol:quoteAsset==="IRT"?"BTCIRT":"BTCUSDT",baseAsset:"BTC",quoteAsset,priceUnit:unit},candlesByTimeframe:{"1m":candles(60000),"5m":candles(300000),"15m":candles(900000)},book:{observedAtMs:nowMs-500,bids:[[111,100],[110,100]],asks:[[111.1,100],[112,100]]},portfolio:{equity:1000,dailyLossFraction:0,drawdownFraction:0}};}
test("normalizes USDT and IRT as distinct quote units",()=>{assert.equal(normalizeDualMarketInstrument(candidate().instrument).quoteUnit,"USDT");assert.equal(normalizeDualMarketInstrument(candidate("IRT").instrument).quoteUnit,"TOMAN");assert.throws(()=>normalizeDualMarketInstrument({...candidate("IRT").instrument,priceUnit:"RIAL"}),/quote_unit_mismatch/);});
test("rejects unsupported quote assets and non-spot instruments",()=>{assert.throws(()=>normalizeDualMarketInstrument({venue:"tabdeal",symbol:"BTCUSD",baseAsset:"BTC",quoteAsset:"USD"}));assert.throws(()=>normalizeDualMarketInstrument({...candidate().instrument,productType:"futures"}));});
test("evaluates and sizes candidates in native quote units without mixing ledgers",()=>{const u=evaluateDualMarketOpportunity(candidate()),t=evaluateDualMarketOpportunity(candidate("IRT"));assert.equal(u.status,"candidate");assert.equal(t.status,"candidate");assert.equal(u.sizing.quoteUnit,"USDT");assert.equal(t.sizing.quoteUnit,"TOMAN");assert.equal(u.liveEligible,false);assert.equal(u.signals.probabilityOfProfit,null);assert.ok(u.economics.estimatedFrictionBps>80);});
test("blocks stale book and loss circuit breakers",()=>{const s=candidate();s.book.observedAtMs=nowMs-20000;assert.equal(evaluateDualMarketOpportunity(s).reason,"order_book_stale");const d=candidate();d.portfolio.dailyLossFraction=.02;assert.equal(evaluateDualMarketOpportunity(d).reason,"daily_loss_circuit_breaker");const dd=candidate();dd.portfolio.drawdownFraction=.1;assert.equal(evaluateDualMarketOpportunity(dd).reason,"drawdown_circuit_breaker");});
test("blocks candle gaps and insufficient depth",()=>{const g=candidate();g.candlesByTimeframe["5m"][20].openTimeMs+=300000;assert.ok(evaluateDualMarketOpportunity(g).timeframeResults.some(x=>x.reason==="candle_invalid_or_timeframe_gap"));const b=candidate();b.book.asks=[[111.1,.001]];assert.equal(evaluateDualMarketOpportunity(b).reason,"insufficient_book_depth");});
test("ranks candidates while preserving quote-specific ledgers",()=>{const rows=rankDualMarketOpportunities([candidate(),candidate("IRT")]);assert.equal(rows.length,2);assert.ok(rows.every(x=>x.sizing.quoteAsset===x.instrument.quoteAsset));});

test("enforces portfolio-wide exposure and concurrent-position caps",()=>{
  const full=candidate();full.portfolio.grossExposure=200;full.portfolio.marketExposure=0;
  assert.equal(evaluateDualMarketOpportunity(full).reason,"portfolio_exposure_limit_reached");
  const crowded=candidate();crowded.portfolio.openPositionCount=2;
  assert.equal(evaluateDualMarketOpportunity(crowded).reason,"max_concurrent_positions_reached");
});

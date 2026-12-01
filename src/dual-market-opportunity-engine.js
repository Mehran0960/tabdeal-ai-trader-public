/**
 * Independent dual-quote opportunity discovery core.
 * Pure deterministic functions: no network, persistence, secrets or exchange orders.
 * USDT and IRT/Toman remain separate accounting domains.
 */
export const DUAL_MARKET_POLICY = Object.freeze({
  version: "dual-market-opportunity-v1",
  timeframes: Object.freeze(["1m","5m","15m","1h","4h","1d"]),
  feeBpsPerSide: 40, latencyBpsPerSide: 5,
  riskPerTradeFraction: 0.0025, maxExposureFraction: 0.20,
  reserveCashFraction: 0.20, maxDailyLossFraction: 0.02,
  maxDrawdownFraction: 0.10, maxConcurrentPositions: 2,
  maxPerMarketExposureFraction: 0.20, maxSpreadBps: 35,
  minNetEdgeBps: 20, minStopAtrMultiple: 1.5, targetAtrMultiple: 2.5
});
const finite = v => Number.isFinite(Number(v));
const positive = v => finite(v) && Number(v) > 0;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const clamp = (v,lo,hi) => Math.min(hi,Math.max(lo,v));

export function normalizeDualMarketInstrument(input={}) {
  const symbol=String(input.symbol||"").trim().toUpperCase();
  const quoteAsset=String(input.quoteAsset||"").trim().toUpperCase();
  const baseAsset=String(input.baseAsset||"").trim().toUpperCase();
  const quoteUnit=quoteAsset==="USDT"?"USDT":quoteAsset==="IRT"?"TOMAN":"UNVERIFIED";
  if(!/^[A-Z0-9]{2,20}$/.test(baseAsset)||!/^[A-Z0-9]{4,24}$/.test(symbol)||
    !["USDT","IRT"].includes(quoteAsset)||!symbol.endsWith(quoteAsset)||
    symbol.slice(0,-quoteAsset.length)!==baseAsset||
    String(input.venue||"").toLowerCase()!=="tabdeal"||
    String(input.productType||"spot").toLowerCase()!=="spot"||
    String(input.status||"TRADING").toUpperCase()!=="TRADING"||
    input.spotTradingAllowed===false) throw new Error("dual_market_instrument_invalid_or_not_spot");
  if(input.priceUnit&&String(input.priceUnit).toUpperCase()!==quoteUnit)
    throw new Error("dual_market_quote_unit_mismatch");
  return Object.freeze({venue:"tabdeal",productType:"spot",symbol,baseAsset,quoteAsset,quoteUnit,priceUnit:quoteUnit});
}
function ema(values,period){
  if(values.length<period)return null;
  const alpha=2/(period+1);
  let result=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  for(const value of values.slice(period))result=value*alpha+result*(1-alpha);
  return result;
}
function rsi(values,period=14){
  if(values.length<=period)return null;
  let gains=0,losses=0;
  for(let i=1;i<=period;i++){const d=values[i]-values[i-1];if(d>0)gains+=d;else losses-=d;}
  let ag=gains/period,al=losses/period;
  for(let i=period+1;i<values.length;i++){const d=values[i]-values[i-1];ag=(ag*(period-1)+Math.max(0,d))/period;al=(al*(period-1)+Math.max(0,-d))/period;}
  return al===0?100:100-100/(1+ag/al);
}
function atrPct(candles,period=14){
  if(candles.length<=period)return null;
  const ranges=[];
  for(let i=1;i<candles.length;i++){const c=candles[i],p=candles[i-1];ranges.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)));}
  return ranges.slice(-period).reduce((a,b)=>a+b,0)/period/candles.at(-1).close;
}
function normalizeCandles(rows,timeframe,nowMs){
  if(!Array.isArray(rows)||rows.length<30)return {ok:false,reason:"insufficient_closed_candles"};
  const interval=({"1m":60000,"5m":300000,"15m":900000,"1h":3600000,"4h":14400000,"1d":86400000})[timeframe];
  const candles=rows.map(r=>({openTimeMs:Number(r.openTimeMs??r.open_time_ms),open:Number(r.open),high:Number(r.high),low:Number(r.low),close:Number(r.close),volume:Number(r.volume??0),isClosed:r.isClosed===true||r.is_closed===1}));
  for(let i=0;i<candles.length;i++){const c=candles[i];
    if(!Number.isSafeInteger(c.openTimeMs)||![c.open,c.high,c.low,c.close,c.volume].every(finite)||
      ![c.open,c.high,c.low,c.close].every(positive)||c.volume<0||
      c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high)||
      !c.isClosed||(i&&c.openTimeMs-candles[i-1].openTimeMs!==interval))
      return {ok:false,reason:"candle_invalid_or_timeframe_gap"};
  }
  const closedAt=candles.at(-1).openTimeMs+interval;
  if(closedAt>nowMs+5000||nowMs-closedAt>Math.max(interval*2,120000))
    return {ok:false,reason:"latest_candle_stale_or_not_closed"};
  return {ok:true,candles,latestCloseMs:closedAt};
}
function evaluateStrategies(candles){
  const closes=candles.map(c=>c.close),last=candles.at(-1),atr=atrPct(candles);
  if(!positive(atr)||atr<0.0015||atr>0.08)return {atrPct:atr,votes:[],reason:"atr_outside_tradeable_band"};
  const votes=[],fast=ema(closes,9),slow=ema(closes,21);
  if(positive(fast)&&positive(slow)&&fast>slow&&last.close>fast)
    votes.push({strategy:"momentum",direction:"LONG",strength:clamp((fast/slow-1)*1000,0,1)});
  const currentRsi=rsi(closes,14);
  if(finite(currentRsi)&&currentRsi<=28&&last.close>last.open)
    votes.push({strategy:"mean_reversion",direction:"LONG",strength:clamp((28-currentRsi)/28,0,1)});
  const prior=candles.slice(-21,-1);
  if(prior.length===20){const high=Math.max(...prior.map(c=>c.high)),avg=prior.reduce((a,c)=>a+c.volume,0)/20;
    if(last.close>high&&avg>0&&last.volume>=avg*1.5)votes.push({strategy:"breakout",direction:"LONG",strength:clamp(last.volume/avg/3,0,1)});
  }
  return {atrPct:atr,rsi:currentRsi,votes,reason:votes.length?"signals_found":"no_strategy_vote"};
}
function walkBook(levels,quoteNotional){
  let remaining=quoteNotional,qty=0,spent=0;
  for(const [p,q] of levels){const available=p*q,take=Math.min(remaining,available);qty+=take/p;spent+=take;remaining-=take;if(remaining<=quoteNotional*1e-10)break;}
  return remaining>quoteNotional*1e-8||qty<=0?null:{averagePrice:spent/qty,baseQty:qty,quoteNotional:spent};
}
function assessBook(book,nowMs,notional,policy){
  if(!record(book)||!Array.isArray(book.bids)||!Array.isArray(book.asks))return {ok:false,reason:"order_book_missing"};
  const age=nowMs-Number(book.observedAtMs);
  if(!Number.isFinite(age)||age<0||age>8000)return {ok:false,reason:"order_book_stale"};
  const bids=book.bids.map(x=>[Number(x[0]),Number(x[1])]).filter(x=>positive(x[0])&&positive(x[1])).sort((a,b)=>b[0]-a[0]);
  const asks=book.asks.map(x=>[Number(x[0]),Number(x[1])]).filter(x=>positive(x[0])&&positive(x[1])).sort((a,b)=>a[0]-b[0]);
  if(!bids.length||!asks.length||asks[0][0]<=bids[0][0])return {ok:false,reason:"order_book_invalid_or_crossed"};
  const mid=(bids[0][0]+asks[0][0])/2,spread=(asks[0][0]-bids[0][0])/mid*10000;
  if(spread>policy.maxSpreadBps)return {ok:false,reason:"spread_gate_failed",spreadBps:spread};
  const buy=walkBook(asks,notional),sell=walkBook(bids,notional);
  if(!buy||!sell)return {ok:false,reason:"insufficient_book_depth",spreadBps:spread};
  const friction=((buy.averagePrice/mid-1)+(1-sell.averagePrice/mid))*10000+
    2*policy.feeBpsPerSide+2*policy.latencyBpsPerSide;
  return {ok:true,ageMs:age,mid,spreadBps:spread,buy,sell,frictionBps:friction};
}
export function evaluateDualMarketOpportunity(input={},options={}){
  const policy={...DUAL_MARKET_POLICY,...options.policy},now=Number(input.nowMs??Date.now());
  const reject=(reason,extra={})=>({status:"rejected",reason,liveEligible:false,paperEligible:false,...extra});
  let instrument;try{instrument=normalizeDualMarketInstrument(input.instrument);}catch(e){return reject(e.message);}
  if(!Number.isSafeInteger(now)||now<=0)return reject("clock_invalid");
  if(!record(input.candlesByTimeframe))return reject("timeframe_data_missing");
  const timeframeResults=[];
  for(const tf of policy.timeframes){const rows=input.candlesByTimeframe[tf];if(!Array.isArray(rows))continue;
    const normalized=normalizeCandles(rows,tf,now);
    if(!normalized.ok){timeframeResults.push({timeframe:tf,status:"blocked",reason:normalized.reason});continue;}
    const evaluated=evaluateStrategies(normalized.candles);
    timeframeResults.push({timeframe:tf,status:"evaluated",atrPct:evaluated.atrPct,rsi:evaluated.rsi??null,votes:evaluated.votes,reason:evaluated.reason,latestClosedAtMs:normalized.latestCloseMs});
  }
  const votes=timeframeResults.flatMap(x=>x.votes||[]),longVotes=votes.filter(x=>x.direction==="LONG");
  if(!longVotes.length)return reject("no_confirmed_strategy_votes",{instrument,timeframeResults});
  const strategies=[...new Set(longVotes.map(x=>x.strategy))],timeframes=[...new Set(timeframeResults.filter(x=>(x.votes||[]).length).map(x=>x.timeframe))];
  const atrs=timeframeResults.filter(x=>positive(x.atrPct)).map(x=>x.atrPct),atr=atrs.length?Math.max(...atrs):null;
  if(!positive(atr))return reject("atr_unavailable",{instrument,timeframeResults});
  const stopDistance=atr*policy.minStopAtrMultiple,grossEdge=atr*policy.targetAtrMultiple*10000;
  const portfolio=input.portfolio||{},equity=Number(portfolio.equity),dailyLoss=Number(portfolio.dailyLossFraction??0),drawdown=Number(portfolio.drawdownFraction??0);
  if(!positive(equity))return reject("quote_asset_equity_unavailable",{instrument,timeframeResults});
  if(dailyLoss>=policy.maxDailyLossFraction)return reject("daily_loss_circuit_breaker",{instrument,timeframeResults});
  if(drawdown>=policy.maxDrawdownFraction)return reject("drawdown_circuit_breaker",{instrument,timeframeResults});
  const openPositionCount=Number(portfolio.openPositionCount??0);
  const grossExposure=Number(portfolio.grossExposure??0);
  const marketExposure=Number(portfolio.marketExposure??0);
  if(!Number.isSafeInteger(openPositionCount)||openPositionCount<0||
    ![grossExposure,marketExposure].every(v=>Number.isFinite(v)&&v>=0))
    return reject("portfolio_exposure_snapshot_invalid",{instrument,timeframeResults});
  if(openPositionCount>=policy.maxConcurrentPositions)
    return reject("max_concurrent_positions_reached",{instrument,timeframeResults});
  const portfolioHeadroom=Math.max(0,equity*policy.maxExposureFraction-grossExposure);
  const marketHeadroom=Math.max(0,equity*policy.maxPerMarketExposureFraction-marketExposure);
  const requested=Math.min(equity*(1-policy.reserveCashFraction)*policy.maxPerMarketExposureFraction,
    portfolioHeadroom,marketHeadroom);
  if(!positive(requested))return reject("portfolio_exposure_limit_reached",{instrument,timeframeResults});
  const initialBook=assessBook(input.book,now,requested,policy);
  if(!initialBook.ok)return reject(initialBook.reason,{instrument,timeframeResults,book:initialBook});
  if(grossEdge-initialBook.frictionBps<policy.minNetEdgeBps)return reject("net_edge_below_minimum",{instrument,timeframeResults,book:initialBook,grossEdgeBps:grossEdge,netEdgeBps:grossEdge-initialBook.frictionBps});
  const riskBudget=equity*policy.riskPerTradeFraction;
  const notional=Math.min(requested,riskBudget/stopDistance,equity*policy.maxPerMarketExposureFraction);
  if(!positive(notional))return reject("risk_sizing_zero",{instrument,timeframeResults});
  const book=assessBook(input.book,now,notional,policy);
  if(!book.ok)return reject(book.reason,{instrument,timeframeResults,book});
  const netEdge=grossEdge-book.frictionBps;
  if(netEdge<policy.minNetEdgeBps)return reject("net_edge_below_minimum",{instrument,timeframeResults,book,grossEdgeBps:grossEdge,netEdgeBps:netEdge});
  const confidence=clamp(longVotes.length/Math.max(1,timeframeResults.filter(x=>x.status==="evaluated").length)*0.6+strategies.length/3*0.4,0,1);
  return {status:"candidate",instrument,timeframeResults,
    signals:{strategyFamilies:strategies,timeframes,voteCount:longVotes.length,confidenceScore:confidence,probabilityOfProfit:null,probabilityCalibration:"not_calibrated"},
    economics:{expectedGrossEdgeBps:grossEdge,estimatedFrictionBps:book.frictionBps,estimatedNetEdgeBps:netEdge,feeBpsPerSide:policy.feeBpsPerSide,latencyBpsPerSide:policy.latencyBpsPerSide,quoteUnit:instrument.quoteUnit},
    sizing:{quoteNotional:notional,quoteAsset:instrument.quoteAsset,quoteUnit:instrument.quoteUnit,riskBudget,riskAtStop:notional*stopDistance,stopDistanceFraction:stopDistance,reservedCashFraction:policy.reserveCashFraction},
    market:{spreadBps:book.spreadBps,bookAgeMs:book.ageMs,estimatedBuyAveragePrice:book.buy.averagePrice,estimatedSellAveragePrice:book.sell.averagePrice},
    rankingScore:netEdge*confidence/(1+stopDistance*100),paperEligible:true,liveEligible:false,executionMode:"PAPER_ONLY",
    blockers:["strategy_out_of_sample_and_forward_qualification_not_proven","live_order_lifecycle_and_order_book_sequence_recovery_not_proven"]};
}
export function rankDualMarketOpportunities(inputs=[],options={}){
  return inputs.map(x=>evaluateDualMarketOpportunity(x,options)).sort((a,b)=>(b.rankingScore??-Infinity)-(a.rankingScore??-Infinity));
}

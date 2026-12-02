import test from "node:test";
import assert from "node:assert/strict";
import {
  TABDEAL_FAPI_BOOK_PAPER_POLICY,
  normalizeTabdealFapiBookHistory,
  runTabdealFapiBookPaperResearch
} from "../src/tabdeal-fapi-book-paper.js";

const start=Date.parse("2026-12-03T00:00:00.000Z");
const symbols=["BTC_USDT","ETH_USDT"];

function snapshot(symbol,index,{
  mid=60_000+index*20,
  imbalance=0.72,
  spreadBps=1,
  capturedAtMs=start+index*5*60_000
}={}){
  const bestBid=mid*(1-spreadBps/20_000);
  const bestAsk=mid*(1+spreadBps/20_000);
  const buyVwap=bestAsk*(1+0.1/10_000);
  const sellVwap=bestBid*(1-0.1/10_000);
  return {
    capturedAt:new Date(capturedAtMs).toISOString(),
    book:{
      symbol,status:"valid",bestBid,bestAsk,midPrice:mid,spreadBps,depthImbalance:imbalance,
      bidTop5Quote:100_000,askTop5Quote:90_000,
      quoteNotionalWalks:{
        "2":{
          buy:{status:"visible_depth_covers_reference_notional",vwap:buyVwap,slippageBps:0.1},
          sell:{status:"visible_depth_covers_reference_notional",vwap:sellVwap,slippageBps:0.1}
        }
      }
    }
  };
}

function history({symbol="BTC_USDT",count=12,midFn=i=>60_000+i*20,imbalanceFn=()=>0.72,gapAt=null}={}){
  return Array.from({length:count},(_,i)=>snapshot(symbol,i,{
    mid:midFn(i),imbalance:imbalanceFn(i),
    capturedAtMs:start+i*5*60_000+(gapAt!==null&&i>=gapAt?5*60_000:0)
  }));
}

test("normalizes public FAPI snapshot rows while rejecting broken books and future records",()=>{
  const rows=history({count:5});
  const bad={...rows[2],book:{...rows[2].book,bestAsk:rows[2].book.bestBid}};
  const future=snapshot("BTC_USDT",9,{capturedAtMs:start+90*60_000});
  const result=normalizeTabdealFapiBookHistory({
    BTC_USDT:[...rows.slice(0,2),bad,...rows.slice(3),future],
    ETH_USDT:[]
  },{symbols,nowMs:start+75*60_000});
  assert.equal(result.status,"ready");
  assert.equal(result.symbols.BTC_USDT.length,4);
  assert.equal(result.symbols.ETH_USDT.length,0);
  assert.equal(result.quality.invalidRows,1);
  assert.equal(result.quality.futureRows,1);
  assert.equal(result.quality.continuity,"observed_snapshots_only_no_interpolation");
});

test("rejects duplicated timestamps rather than silently selecting a book",()=>{
  const rows=history({count:5});
  const dup={...rows[3]};
  const result=normalizeTabdealFapiBookHistory({
    BTC_USDT:[...rows.slice(0,4),dup,...rows.slice(4)],
    ETH_USDT:[]
  },{symbols,nowMs:start+100*60_000});
  assert.equal(result.quality.invalidRows,1);
  assert.equal(result.symbols.BTC_USDT.length,5);
});

test("builds non-overlapping Paper candidates and executable bid/ask markouts",()=>{
  const rows=history({count:12,midFn:i=>60_000+i*20,imbalanceFn:()=>0.72});
  const normalized=normalizeTabdealFapiBookHistory({
    BTC_USDT:rows,ETH_USDT:[]
  },{symbols,nowMs:start+12*5*60_000});
  const report=runTabdealFapiBookPaperResearch(normalized,{
    generatedAtMs:start+12*5*60_000
  });
  const combined=report.strategies.find(x=>x.family==="IMBALANCE_PLUS_MOMENTUM");
  assert.ok(combined.candidateCount>0);
  assert.ok(combined.completed5m>0);
  assert.ok(combined.completed15m>0);
  assert.equal(combined.latestCandidates[0].side,"LONG");
  assert.equal(combined.latestCandidates[0].referenceNotional,2);
  assert.equal(combined.latestCandidates[0].markouts["5m"].positiveBeforeFees,true);
  assert.equal(combined.latestCandidates[0].markouts["5m"].breakEvenRoundTripFeeBps,
    combined.latestCandidates[0].markouts["5m"].grossAfterVisibleBookWalkBps);
  assert.equal(report.promotionGate.liveExecutionAllowed,false);
  assert.equal(report.safety.ordersSubmitted,false);
});

test("requires momentum and order-book imbalance to agree for the combined family",()=>{
  const positive=history({count:9,midFn:i=>60_000+i*20,imbalanceFn:()=>0.72});
  const falling=history({symbol:"ETH_USDT",count:9,midFn:i=>60_200-i*20,imbalanceFn:()=>0.72});
  const normalized=normalizeTabdealFapiBookHistory({
    BTC_USDT:positive,ETH_USDT:falling
  },{symbols,nowMs:start+9*5*60_000});
  const report=runTabdealFapiBookPaperResearch(normalized,{
    generatedAtMs:start+9*5*60_000
  });
  const combined=report.strategies.find(x=>x.family==="IMBALANCE_PLUS_MOMENTUM");
  assert.ok(combined.latestCandidates.every(x=>x.side==="LONG"));
  assert.equal(combined.latestCandidates.some(x=>x.symbol==="ETH_USDT"),false);
});

test("does not bridge data gaps or interpolate future markouts",()=>{
  const gap=history({count:10,gapAt:6});
  const normalized=normalizeTabdealFapiBookHistory({
    BTC_USDT:gap,ETH_USDT:[]
  },{symbols,nowMs:start+70*60_000});
  const report=runTabdealFapiBookPaperResearch(normalized,{
    generatedAtMs:start+70*60_000
  });
  const all=report.strategies.flatMap(x=>x.latestCandidates);
  assert.ok(all.every(x=>x.entryAt));
  assert.equal(all.some(x=>x.markouts["15m"]?.exitCapturedAt&&
    Date.parse(x.markouts["15m"].exitCapturedAt)>start+60*60_000&&
    Date.parse(x.markouts["15m"].entryCapturedAt)<start+30*60_000),false);
  assert.ok(all.every(x=>x.markouts["15m"]===null||
    Date.parse(x.markouts["15m"].exitCapturedAt)-Date.parse(x.entryAt)<=20*60_000));
});

test("stale public history never unlocks the research promotion or live execution gate",()=>{
  const rows=history({count:9});
  const normalized=normalizeTabdealFapiBookHistory({
    BTC_USDT:rows,ETH_USDT:[]
  },{symbols,nowMs:start+9*5*60_000});
  const report=runTabdealFapiBookPaperResearch(normalized,{
    generatedAtMs:start+9*5*60_000+30*60_000
  });
  assert.equal(report.dataset.latestDataStale,true);
  assert.ok(report.promotionGate.blockers.includes("latest_book_history_stale"));
  assert.equal(report.promotionGate.liveExecutionAllowed,false);
  assert.equal(report.safety.liveTradingEnabled,false);
});

test("policy keeps explicit fee, funding, exchange minimum and stop verification false",()=>{
  assert.equal(TABDEAL_FAPI_BOOK_PAPER_POLICY.feeScheduleVerified,false);
  assert.equal(TABDEAL_FAPI_BOOK_PAPER_POLICY.fundingScheduleVerified,false);
  assert.equal(TABDEAL_FAPI_BOOK_PAPER_POLICY.minimumOrderVerified,false);
  assert.equal(TABDEAL_FAPI_BOOK_PAPER_POLICY.serverSideStopVerified,false);
});

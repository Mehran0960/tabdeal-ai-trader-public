const isRecord=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const finite=value=>Number.isFinite(Number(value));
const positive=value=>finite(value)&&Number(value)>0;

export const TABDEAL_TOURNAMENT_SELECTION_POLICY=Object.freeze({
  maximumSymbols:20,
  minimumHistoryBars:2_000,
  maximumBookAgeMs:12*60*60*1000,
  minimumBookSnapshots:2,
  minimumBookSpanMs:2*60*60*1000,
  maximumMedianSpreadBps:35,
  minimumMedianDepthPerSideUsdt:1_000
});

function median(values){
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  if(!sorted.length)return null;
  const mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
}

function normalizeBook(row,nowMs){
  if(!isRecord(row)||row.recordType!=="tabdeal_book"||
     String(row.quoteUnit||"").toUpperCase()!=="USDT"||row.status!=="ok")return null;
  const capturedAtMs=Number(row.capturedAtMs);
  const bestBid=Number(row.bestBid),bestAsk=Number(row.bestAsk);
  const reportedSpreadBps=Number(row.spreadBps);
  const spreadBps=positive(bestBid)&&positive(bestAsk)&&bestAsk>bestBid
    ?(bestAsk-bestBid)/((bestAsk+bestBid)/2)*10_000:null;
  const bidDepth=Number(row.bidDepthTop5Quote),askDepth=Number(row.askDepthTop5Quote);
  if(!Number.isSafeInteger(capturedAtMs)||capturedAtMs<=0||capturedAtMs>nowMs||
     nowMs-capturedAtMs>TABDEAL_TOURNAMENT_SELECTION_POLICY.maximumBookAgeMs||
     !positive(bestBid)||!positive(bestAsk)||bestAsk<=bestBid||
     !finite(reportedSpreadBps)||reportedSpreadBps<0||
     !finite(spreadBps)||Math.abs(reportedSpreadBps-spreadBps)>Math.max(1,spreadBps*0.02)||
     !finite(bidDepth)||bidDepth<0||!finite(askDepth)||askDepth<0)return null;
  return {
    symbol:String(row.symbol||"").toUpperCase(),
    capturedAtMs,
    spreadBps,
    bidDepth,
    askDepth,
    bottleneckDepth:Math.min(bidDepth,askDepth),
    depthBalanceRatio:Math.max(bidDepth,askDepth)>0
      ?Math.min(bidDepth,askDepth)/Math.max(bidDepth,askDepth):0
  };
}

function historyCounts(candleRows,nowMs){
  const bySymbol=new Map();
  const invalidSymbols=new Set();
  for(const row of candleRows||[]){
    if(!isRecord(row)||row.recordType!=="candle"||row.provider!=="binance_spot"||
       row.interval!=="4h"||String(row.quoteAsset||"").toUpperCase()!=="USDT"||
       String(row.quoteUnit||"").toUpperCase()!=="USDT")continue;
    const symbol=String(row.symbol||"").toUpperCase();
    if(!/^[A-Z0-9]{2,20}USDT$/.test(symbol))continue;
    const baseAsset=String(row.baseAsset||"").toUpperCase();
    if(symbol!==baseAsset+"USDT"){
      invalidSymbols.add(symbol);continue;
    }
    const open=Number(row.openTimeMs),closeTime=Number(row.closeTimeMs);
    if(!Number.isSafeInteger(open)||open<=0||open%14_400_000!==0){
      invalidSymbols.add(symbol);continue;
    }
    const expectedClose=open+14_400_000-1;
    if(!Number.isSafeInteger(closeTime)||closeTime<open||closeTime>expectedClose){
      invalidSymbols.add(symbol);continue;
    }
    const openPrice=Number(row.open),high=Number(row.high),low=Number(row.low),close=Number(row.close);
    const baseVolume=Number(row.baseVolume),tradeCount=Number(row.tradeCount);
    if(![openPrice,high,low,close].every(positive)||
       !finite(baseVolume)||baseVolume<0||
       !Number.isSafeInteger(tradeCount)||tradeCount<0||
       high<Math.max(openPrice,close,low)||low>Math.min(openPrice,close,high)){
      invalidSymbols.add(symbol);continue;
    }
    // A provider may expose an early-closed interval during a listing transition.
    // It is incomplete history, not a malformed candle; preserve the gap.
    if(closeTime<expectedClose||closeTime>=nowMs)continue;
    if(!bySymbol.has(symbol))bySymbol.set(symbol,new Map());
    const series=bySymbol.get(symbol);
    const signature=[openPrice,high,low,close,baseVolume,tradeCount].join("|");
    const prior=series.get(open);
    if(prior!==undefined&&prior!==signature){
      invalidSymbols.add(symbol);
      continue;
    }
    series.set(open,signature);
  }
  for(const symbol of invalidSymbols)bySymbol.delete(symbol);
  return new Map([...bySymbol].map(([symbol,rows])=>[symbol,rows.size]));
}

/**
 * Selects current Tabdeal Spot candidates using only local order-book history,
 * market-rule readiness and the availability of closed historical candles.
 * Binance turnover/volume is deliberately not a ranking input.
 */
export function selectTabdealTournamentUniverse({
  markets,
  candleRows,
  bookSnapshots,
  nowMs=Date.now(),
  maximumSymbols=TABDEAL_TOURNAMENT_SELECTION_POLICY.maximumSymbols
}={}){
  if(!Array.isArray(markets)||!Array.isArray(candleRows)||!Array.isArray(bookSnapshots)||
     !Number.isSafeInteger(nowMs)||nowMs<=0||
     !Number.isSafeInteger(maximumSymbols)||maximumSymbols<1||
     maximumSymbols>TABDEAL_TOURNAMENT_SELECTION_POLICY.maximumSymbols){
    throw new Error("tabdeal_tournament_selection_input_invalid");
  }
  const counts=historyCounts(candleRows,nowMs);
  const marketBySymbol=new Map();
  for(const market of markets){
    if(!isRecord(market))continue;
    const symbol=String(market.symbol||"").toUpperCase();
    if(/^[A-Z0-9]{2,30}$/.test(symbol)&&!marketBySymbol.has(symbol))marketBySymbol.set(symbol,market);
  }
  const booksBySymbol=new Map();
  const seen=new Set();
  for(const row of bookSnapshots){
    const normalized=normalizeBook(row,nowMs);
    if(!normalized||!marketBySymbol.has(normalized.symbol))continue;
    const key=normalized.symbol+":"+normalized.capturedAtMs;
    if(seen.has(key))continue;
    seen.add(key);
    if(!booksBySymbol.has(normalized.symbol))booksBySymbol.set(normalized.symbol,[]);
    booksBySymbol.get(normalized.symbol).push(normalized);
  }

  const excluded={
    historyBelowMinimum:0,
    orderRulesNotReady:0,
    insufficientFreshBookSnapshots:0,
    spreadTooWide:0,
    depthTooThin:0
  };
  const ranked=[];
  const historyOnlyCandidates=[];
  // Keep a row for every symbol in the supplied manifest, including assets
  // without enough history or usable books. Selection limits below affect
  // only the synchronized tournament shortlist, never this evaluation ledger.
  const marketEvaluations=[];
  for(const [symbol,market] of marketBySymbol){
    const baseAsset=String(market.baseAsset||symbol.replace(/USDT$/,"")).toUpperCase();
    const quoteAsset=String(market.quoteAsset||"USDT").toUpperCase();
    const historyBars=counts.get(symbol)||0;
    const marketRulesReady=market.marketRulesReady===true||market.marketRules?.ready===true;
    const allValidSamples=(booksBySymbol.get(symbol)||[]).sort((a,b)=>a.capturedAtMs-b.capturedAtMs);
    const latestAnyBook=allValidSamples.at(-1);
    const sampleSpanMs=allValidSamples.length
      ?allValidSamples.at(-1).capturedAtMs-allValidSamples[0].capturedAtMs:0;
    const evaluation={
      symbol,baseAsset,quoteAsset,
      evaluationIncluded:true,
      historyBars,
      requiredHistoryBars:TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumHistoryBars,
      historyStatus:historyBars>=TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumHistoryBars
        ?"sufficient":historyBars>0?"warming_up":"unavailable_or_invalid",
      marketRulesReady,
      localBookSnapshotCount:allValidSamples.length,
      localBookSnapshotSpanMs:sampleSpanMs,
      latestLocalBookAgeMs:latestAnyBook?nowMs-latestAnyBook.capturedAtMs:null,
      localBookStatus:allValidSamples.length?"observed":"missing",
      localLiquidityStatus:"not_qualified",
      evaluationStatus:null,
      blockers:[]
    };
    if(historyBars<TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumHistoryBars){
      excluded.historyBelowMinimum++;
      evaluation.blockers.push(historyBars>0
        ?"history_below_minimum":"historical_data_missing_or_invalid");
      evaluation.evaluationStatus="awaiting_history";
      marketEvaluations.push(evaluation);
      continue;
    }
    historyOnlyCandidates.push({
      symbol,baseAsset,historyBars,marketRulesReady,
      localBookSnapshotCount:allValidSamples.length,
      localBookSnapshotSpanMs:sampleSpanMs,
      latestLocalBookAgeMs:latestAnyBook?nowMs-latestAnyBook.capturedAtMs:null,
      localLiquidityQualified:false
    });
    if(!marketRulesReady){
      excluded.orderRulesNotReady++;
      evaluation.localLiquidityStatus="blocked_market_rules";
      evaluation.blockers.push("market_rules_not_ready");
      evaluation.evaluationStatus="blocked_market_rules";
      marketEvaluations.push(evaluation);
      continue;
    }
    const samples=allValidSamples;
    const latest=samples.at(-1);
    const spanMs=samples.length?samples.at(-1).capturedAtMs-samples[0].capturedAtMs:0;
    if(samples.length<TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumBookSnapshots||
       spanMs<TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumBookSpanMs||
       !latest||nowMs-latest.capturedAtMs>TABDEAL_TOURNAMENT_SELECTION_POLICY.maximumBookAgeMs){
      excluded.insufficientFreshBookSnapshots++;
      evaluation.localBookStatus=samples.length?"insufficient_or_stale":"missing";
      evaluation.localLiquidityStatus="awaiting_local_book";
      evaluation.blockers.push("insufficient_fresh_local_book_snapshots");
      evaluation.evaluationStatus="awaiting_local_book";
      marketEvaluations.push(evaluation);
      continue;
    }
    const medianSpreadBps=median(samples.map(row=>row.spreadBps));
    const medianBidDepthUsdt=median(samples.map(row=>row.bidDepth));
    const medianAskDepthUsdt=median(samples.map(row=>row.askDepth));
    const medianBottleneckDepthUsdt=median(samples.map(row=>row.bottleneckDepth));
    const medianDepthBalanceRatio=median(samples.map(row=>row.depthBalanceRatio));
    Object.assign(evaluation,{
      localBookStatus:"fresh",
      medianSpreadBps,medianBidDepthUsdt,medianAskDepthUsdt,
      medianBottleneckDepthUsdt,medianDepthBalanceRatio
    });
    if(medianSpreadBps>TABDEAL_TOURNAMENT_SELECTION_POLICY.maximumMedianSpreadBps){
      excluded.spreadTooWide++;
      evaluation.localLiquidityStatus="blocked_wide_spread";
      evaluation.blockers.push("median_spread_above_tournament_limit");
      evaluation.evaluationStatus="blocked_wide_spread";
      marketEvaluations.push(evaluation);
      continue;
    }
    if(medianBottleneckDepthUsdt<TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumMedianDepthPerSideUsdt){
      excluded.depthTooThin++;
      evaluation.localLiquidityStatus="blocked_thin_depth";
      evaluation.blockers.push("median_two_sided_depth_below_tournament_limit");
      evaluation.evaluationStatus="blocked_thin_depth";
      marketEvaluations.push(evaluation);
      continue;
    }
    const latestBookAgeMs=nowMs-latest.capturedAtMs;
    const liquidityScore=medianBottleneckDepthUsdt*medianDepthBalanceRatio/(1+medianSpreadBps);
    evaluation.localLiquidityStatus="qualified";
    evaluation.evaluationStatus="qualified_for_tournament_selection";
    evaluation.liquidityScore=liquidityScore;
    marketEvaluations.push(evaluation);
    ranked.push({
      symbol,baseAsset,historyBars,marketRulesReady:true,
      bookSnapshotCount:samples.length,bookSnapshotSpanMs:spanMs,latestBookAgeMs,
      medianSpreadBps,medianBidDepthUsdt,medianAskDepthUsdt,
      medianBottleneckDepthUsdt,medianDepthBalanceRatio,liquidityScore
    });
  }
  ranked.sort((a,b)=>b.liquidityScore-a.liquidityScore||
    b.medianBottleneckDepthUsdt-a.medianBottleneckDepthUsdt||
    a.medianSpreadBps-b.medianSpreadBps||
    b.bookSnapshotCount-a.bookSnapshotCount||
    a.symbol.localeCompare(b.symbol));
  historyOnlyCandidates.sort((a,b)=>b.historyBars-a.historyBars||a.symbol.localeCompare(b.symbol));
  const historyCoverageSelected=historyOnlyCandidates.slice(0,maximumSymbols);
  const historyCoverageSelectedSymbols=historyCoverageSelected.map(row=>row.symbol);

  const localSelected=ranked.slice(0,maximumSymbols);
  const localLiquiditySelectionReady=localSelected.length>=3;
  const fallbackUsed=!localLiquiditySelectionReady;
  const selected=fallbackUsed
    ?historyCoverageSelected
    :localSelected;
  const selectedSymbols=selected.map(row=>row.symbol);
  const tournamentReady=selectedSymbols.length>=3;
  const method=fallbackUsed
    ?"history_coverage_fallback_no_local_liquidity"
    :"tabdeal_recent_local_orderbook_liquidity";
  const status=fallbackUsed
    ?tournamentReady?"degraded_history_only":"insufficient_history_symbols"
    : "ready";
  return {
    schemaVersion:1,
    method,
    generatedAt:new Date(nowMs).toISOString(),
    status,
    maximumSymbols,
    minimumHistoryBars:TABDEAL_TOURNAMENT_SELECTION_POLICY.minimumHistoryBars,
    candidateCountBeforeCap:fallbackUsed?historyOnlyCandidates.length:ranked.length,
    localLiquidityCandidateCount:ranked.length,
    historyCoverageCandidateCount:historyOnlyCandidates.length,
    historyCoverageSelectedCount:historyCoverageSelected.length,
    historyCoverageSelectedSymbols,
    historyCoverageSelected,
    marketEvaluationCount:marketEvaluations.length,
    marketEvaluationCoverage:{
      scope:"every_market_in_supplied_manifest",
      totalMarkets:marketEvaluations.length,
      statusCounts:marketEvaluations.reduce((counts,row)=>{
        counts[row.evaluationStatus]=(counts[row.evaluationStatus]||0)+1;
        return counts;
      },{}),
      marketsWithSufficientHistory:marketEvaluations.filter(row=>row.historyStatus==="sufficient").length,
      marketsAwaitingHistory:marketEvaluations.filter(row=>row.historyStatus!=="sufficient").length,
      marketsWithFreshLocalBook:marketEvaluations.filter(row=>row.localBookStatus==="fresh").length,
      marketsQualifiedForTournamentSelection:marketEvaluations.filter(
        row=>row.evaluationStatus==="qualified_for_tournament_selection").length,
      shortlistCap:maximumSymbols,
      note:"Every manifest market is represented here; history/book blockers and the tournament shortlist do not erase its evaluation row."
    },
    marketEvaluations,
    selectedCount:selected.length,
    selectedSymbols,
    selected,
    excluded,
    localLiquiditySelectionReady,
    localLiquidityQualifiedCount:ranked.length,
    fallbackUsed,
    localBooksReady:localLiquiditySelectionReady,
    tournamentReady,
    retrospectiveSelectionBias:true,
    paperReviewReady:false,
    selectionBiasWarning:fallbackUsed
      ?"Local liquidity evidence was insufficient, so historical research continues using the best-covered eligible Tabdeal symbols. This fallback is research-only and cannot qualify a strategy for Paper."
      :"Current 12-hour Tabdeal book liquidity is used to choose symbols for a historical backtest. This is a survivor-conditioned shortlist, not a point-in-time historical universe; it must not be used by itself to promote a strategy to Paper.",
    rankingInputs:fallbackUsed
      ?["closed 4h history coverage","active Tabdeal Spot symbol manifest; no local liquidity qualification"]
      :["Tabdeal median two-sided top-five depth","Tabdeal median spread","Tabdeal market-rule readiness","closed 4h history availability"],
    excludedRankingInputs:["Binance quote volume","Binance trade count","Binance ranking","external venue liquidity"],
    policy:TABDEAL_TOURNAMENT_SELECTION_POLICY
  };
}

export const tabdealTournamentSelectionInternals=Object.freeze({median,historyCounts,normalizeBook});

const MINUTE_MS=60_000;
const FIVE_MINUTES_MS=5*MINUTE_MS;

export const TABDEAL_FAPI_BOOK_PAPER_POLICY=Object.freeze({
  version:"tabdeal-fapi-book-paper-v1",
  quoteAsset:"USDT",
  quoteNotional:2,
  lookbackSnapshots:3,
  expectedSnapshotIntervalMs:FIVE_MINUTES_MS,
  minimumSnapshotGapMs:3*MINUTE_MS,
  maximumSnapshotGapMs:8*MINUTE_MS,
  maximumSpreadBps:5,
  buyImbalanceThreshold:0.65,
  sellImbalanceThreshold:0.35,
  momentumThresholdBps:8,
  markoutHorizonsMinutes:Object.freeze([5,15]),
  maximumMarkoutDelayMs:2*MINUTE_MS,
  maximumOverlappingEntryMs:15*MINUTE_MS,
  minimumIndependentOosTrades:100,
  targetTpFirstLower95:0.70,
  feeScheduleVerified:false,
  fundingScheduleVerified:false,
  minimumOrderVerified:false,
  serverSideStopVerified:false,
  liveExecutionAllowed:false
});

const CORE_SYMBOLS=Object.freeze([
  "BTC_USDT","ETH_USDT","XRP_USDT","BNB_USDT",
  "SOL_USDT","TRX_USDT","ADA_USDT","DOGE_USDT"
]);

const isRecord=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const finite=value=>value!==null&&value!==undefined&&value!==""&&Number.isFinite(Number(value));
const positive=value=>finite(value)&&Number(value)>0;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

function fail(code){throw new Error(code);}

function normalizeBookRow(symbol,row){
  if(!isRecord(row))return null;
  const capturedAt=String(row.capturedAt??row.captured_at??"");
  const capturedAtMs=Date.parse(capturedAt);
  const book=isRecord(row.book)?row.book:row;
  const bestBid=Number(book.bestBid);
  const bestAsk=Number(book.bestAsk);
  const midPrice=Number(book.midPrice??((bestBid+bestAsk)/2));
  const spreadBps=Number(book.spreadBps);
  const depthImbalance=Number(book.depthImbalance);
  const walk=book.quoteNotionalWalks?.[String(TABDEAL_FAPI_BOOK_PAPER_POLICY.quoteNotional)];
  const buy=walk?.buy;
  const sell=walk?.sell;
  if(!Number.isFinite(capturedAtMs)||capturedAtMs<=0||
     !positive(bestBid)||!positive(bestAsk)||bestBid>=bestAsk||
     !positive(midPrice)||!finite(spreadBps)||spreadBps<0||
     !finite(depthImbalance)||depthImbalance<0||depthImbalance>1||
     buy?.status!=="visible_depth_covers_reference_notional"||
     sell?.status!=="visible_depth_covers_reference_notional"||
     !positive(buy.vwap)||!positive(sell.vwap)||
     !finite(buy.slippageBps)||Number(buy.slippageBps)<0||
     !finite(sell.slippageBps)||Number(sell.slippageBps)<0){
    return null;
  }
  return {
    symbol,
    capturedAt:new Date(capturedAtMs).toISOString(),
    capturedAtMs,
    bestBid,bestAsk,midPrice,spreadBps,depthImbalance,
    bidTop5Quote:finite(book.bidTop5Quote)?Number(book.bidTop5Quote):null,
    askTop5Quote:finite(book.askTop5Quote)?Number(book.askTop5Quote):null,
    buyVwap:Number(buy.vwap),
    sellVwap:Number(sell.vwap),
    buyWalkBps:Number(buy.slippageBps),
    sellWalkBps:Number(sell.slippageBps)
  };
}

export function normalizeTabdealFapiBookHistory(input,{
  symbols=CORE_SYMBOLS,
  nowMs=Date.now(),
  maximumRowsPerSymbol=20_000
}={}){
  if(!Array.isArray(symbols)||symbols.length<1||symbols.some(s=>!CORE_SYMBOLS.includes(s))||
     new Set(symbols).size!==symbols.length||
     !Number.isSafeInteger(nowMs)||nowMs<=0||
     !Number.isSafeInteger(maximumRowsPerSymbol)||maximumRowsPerSymbol<1||maximumRowsPerSymbol>50_000){
    return {status:"blocked",reason:"fapi_book_history_input_invalid",symbols:{}};
  }
  const normalized={};
  let inputRows=0,invalidRows=0,futureRows=0;
  for(const symbol of symbols){
    const rawRows=input?.[symbol];
    if(!Array.isArray(rawRows)||rawRows.length>maximumRowsPerSymbol){
      normalized[symbol]=[];
      invalidRows++;
      continue;
    }
    inputRows+=rawRows.length;
    const valid=[];
    for(const row of rawRows){
      const book=normalizeBookRow(symbol,row);
      if(!book){invalidRows++;continue;}
      if(book.capturedAtMs>nowMs){futureRows++;continue;}
      valid.push(book);
    }
    valid.sort((a,b)=>a.capturedAtMs-b.capturedAtMs);
    const deduped=[];
    for(const row of valid){
      if(deduped.length&&deduped.at(-1).capturedAtMs===row.capturedAtMs){
        invalidRows++;
        continue;
      }
      deduped.push(row);
    }
    normalized[symbol]=deduped;
  }
  const validRows=Object.values(normalized).reduce((sum,rows)=>sum+rows.length,0);
  return {
    status:validRows?"ready":"warming_up",
    symbols:normalized,
    quality:{
      inputRows,validRows,invalidRows,futureRows,
      symbolCount:symbols.length,
      symbolsWithData:symbols.filter(s=>normalized[s].length>0).length,
      earliestCaptureAt:validRows?new Date(Math.min(...Object.values(normalized).flat().map(x=>x.capturedAtMs))).toISOString():null,
      latestCaptureAt:validRows?new Date(Math.max(...Object.values(normalized).flat().map(x=>x.capturedAtMs))).toISOString():null,
      expectedIntervalMs:FIVE_MINUTES_MS,
      continuity:"observed_snapshots_only_no_interpolation"
    }
  };
}

function contiguousLookback(rows,index){
  const count=TABDEAL_FAPI_BOOK_PAPER_POLICY.lookbackSnapshots;
  if(index<count)return null;
  const window=rows.slice(index-count,index+1);
  if(window.length!==count+1)return null;
  for(let i=1;i<window.length;i++){
    const gap=window[i].capturedAtMs-window[i-1].capturedAtMs;
    if(gap<TABDEAL_FAPI_BOOK_PAPER_POLICY.minimumSnapshotGapMs||
       gap>TABDEAL_FAPI_BOOK_PAPER_POLICY.maximumSnapshotGapMs)return null;
  }
  return window;
}

function directionForFamily(family,current,lookback){
  const momentumBps=(current.midPrice/lookback.midPrice-1)*10_000;
  const imbalance=current.depthImbalance;
  if(family==="BOOK_IMBALANCE"){
    if(imbalance>=TABDEAL_FAPI_BOOK_PAPER_POLICY.buyImbalanceThreshold)return {side:"LONG",momentumBps};
    if(imbalance<=TABDEAL_FAPI_BOOK_PAPER_POLICY.sellImbalanceThreshold)return {side:"SHORT",momentumBps};
  }else if(family==="PRICE_MOMENTUM"){
    if(momentumBps>=TABDEAL_FAPI_BOOK_PAPER_POLICY.momentumThresholdBps)return {side:"LONG",momentumBps};
    if(momentumBps<=-TABDEAL_FAPI_BOOK_PAPER_POLICY.momentumThresholdBps)return {side:"SHORT",momentumBps};
  }else if(family==="IMBALANCE_PLUS_MOMENTUM"){
    if(imbalance>=TABDEAL_FAPI_BOOK_PAPER_POLICY.buyImbalanceThreshold&&
       momentumBps>=TABDEAL_FAPI_BOOK_PAPER_POLICY.momentumThresholdBps)return {side:"LONG",momentumBps};
    if(imbalance<=TABDEAL_FAPI_BOOK_PAPER_POLICY.sellImbalanceThreshold&&
       momentumBps<=-TABDEAL_FAPI_BOOK_PAPER_POLICY.momentumThresholdBps)return {side:"SHORT",momentumBps};
  }
  return null;
}

function targetSnapshot(rows,entryIndex,horizonMinutes){
  const entry=rows[entryIndex];
  const targetAt=entry.capturedAtMs+horizonMinutes*MINUTE_MS;
  for(let i=entryIndex+1;i<rows.length;i++){
    const row=rows[i];
    if(row.capturedAtMs<targetAt)continue;
    if(row.capturedAtMs-targetAt>TABDEAL_FAPI_BOOK_PAPER_POLICY.maximumMarkoutDelayMs)return null;
    return row;
  }
  return null;
}

function markout(entry,exit,side){
  const entryPrice=side==="LONG"?entry.buyVwap:entry.sellVwap;
  const exitPrice=side==="LONG"?exit.sellVwap:exit.buyVwap;
  if(!positive(entryPrice)||!positive(exitPrice))return null;
  const grossBps=side==="LONG"
    ?(exitPrice/entryPrice-1)*10_000
    :(entryPrice/exitPrice-1)*10_000;
  const entryWalk=side==="LONG"?entry.buyWalkBps:entry.sellWalkBps;
  const exitWalk=side==="LONG"?exit.sellWalkBps:exit.buyWalkBps;
  // The executable VWAP already embeds the observed book walk. Keep the
  // gross return as the post-book-walk result and expose observed walk costs
  // separately so callers can audit the calculation without double charging.
  return {
    grossAfterVisibleBookWalkBps:Number(grossBps.toFixed(4)),
    entryWalkBps:Number(entryWalk.toFixed(4)),
    exitWalkBps:Number(exitWalk.toFixed(4)),
    breakEvenRoundTripFeeBps:Number(grossBps.toFixed(4)),
    maximumSymmetricFeePerSideBps:Number((grossBps/2).toFixed(4)),
    positiveBeforeFees:grossBps>0,
    entryReferenceVwap:entryPrice,
    exitReferenceVwap:exitPrice,
    entryCapturedAt:entry.capturedAt,
    exitCapturedAt:exit.capturedAt
  };
}

function summarizeOutcomes(outcomes){
  if(!outcomes.length)return {
    count:0,wins:0,losses:0,winRate:null,meanAfterBookWalkBps:null,
    medianAfterBookWalkBps:null,meanBreakEvenRoundTripFeeBps:null,
    profitableBeforeFees:0
  };
  const values=outcomes.map(row=>row.grossAfterVisibleBookWalkBps).sort((a,b)=>a-b);
  const mean=values.reduce((sum,value)=>sum+value,0)/values.length;
  const median=values.length%2
    ?values[(values.length-1)/2]
    :(values[values.length/2-1]+values[values.length/2])/2;
  const wins=outcomes.filter(row=>row.grossAfterVisibleBookWalkBps>0).length;
  return {
    count:outcomes.length,
    wins,
    losses:outcomes.length-wins,
    winRate:Number((wins/outcomes.length*100).toFixed(2)),
    meanAfterBookWalkBps:Number(mean.toFixed(4)),
    medianAfterBookWalkBps:Number(median.toFixed(4)),
    meanBreakEvenRoundTripFeeBps:Number(mean.toFixed(4)),
    profitableBeforeFees:wins
  };
}

function calculateFamily(rowsBySymbol,family){
  const candidates=[];
  const lastEntryAt=new Map();
  for(const [symbol,rows] of Object.entries(rowsBySymbol)){
    for(let i=TABDEAL_FAPI_BOOK_PAPER_POLICY.lookbackSnapshots;i<rows.length;i++){
      const window=contiguousLookback(rows,i);
      if(!window)continue;
      const current=window.at(-1);
      if(current.spreadBps>TABDEAL_FAPI_BOOK_PAPER_POLICY.maximumSpreadBps)continue;
      const initial=window[0];
      const decision=directionForFamily(family,current,initial);
      if(!decision)continue;
      const key=symbol;
      const previousEntry=lastEntryAt.get(key)??0;
      if(current.capturedAtMs-previousEntry<TABDEAL_FAPI_BOOK_PAPER_POLICY.maximumOverlappingEntryMs)continue;
      lastEntryAt.set(key,current.capturedAtMs);

      const markouts={};
      for(const horizon of TABDEAL_FAPI_BOOK_PAPER_POLICY.markoutHorizonsMinutes){
        const exit=targetSnapshot(rows,i,horizon);
        markouts[horizon+"m"]=exit?markout(current,exit,decision.side):null;
      }
      candidates.push({
        symbol,family,side:decision.side,
        entryAt:current.capturedAt,
        entryMidPrice:current.midPrice,
        spreadBps:Number(current.spreadBps.toFixed(4)),
        depthImbalance:Number(current.depthImbalance.toFixed(4)),
        momentum15mBps:Number(decision.momentumBps.toFixed(4)),
        referenceNotional: TABDEAL_FAPI_BOOK_PAPER_POLICY.quoteNotional,
        markouts,
        methodology:"five_minute_public_depth_snapshots_forward_markout_only"
      });
    }
  }
  const markout5=candidates.flatMap(row=>row.markouts["5m"]?[row.markouts["5m"]]:[]);
  const markout15=candidates.flatMap(row=>row.markouts["15m"]?[row.markouts["15m"]]:[]);
  return {
    family,
    candidateCount:candidates.length,
    completed5m:markout5.length,
    completed15m:markout15.length,
    outcomes5m:summarizeOutcomes(markout5),
    outcomes15m:summarizeOutcomes(markout15),
    latestCandidates:candidates.slice(-100)
  };
}

export function runTabdealFapiBookPaperResearch(normalizedHistory,{
  generatedAtMs=Date.now()
}={}){
  if(!isRecord(normalizedHistory)||!isRecord(normalizedHistory.symbols)||
     !Number.isSafeInteger(generatedAtMs)||generatedAtMs<=0){
    throw new Error("tabdeal_fapi_paper_research_input_invalid");
  }
  const symbols=Object.keys(normalizedHistory.symbols);
  if(symbols.some(symbol=>!CORE_SYMBOLS.includes(symbol))){
    throw new Error("tabdeal_fapi_paper_research_symbol_invalid");
  }
  const valid=Object.fromEntries(symbols.map(symbol=>[
    symbol,
    Array.isArray(normalizedHistory.symbols[symbol])
      ?normalizedHistory.symbols[symbol].filter(row=>row&&Number.isSafeInteger(row.capturedAtMs))
      :[]
  ]));
  const families=["BOOK_IMBALANCE","PRICE_MOMENTUM","IMBALANCE_PLUS_MOMENTUM"];
  const results=families.map(family=>calculateFamily(valid,family));
  const totalSnapshots=Object.values(valid).reduce((sum,rows)=>sum+rows.length,0);
  const captureTimes=Object.values(valid).flat().map(row=>row.capturedAtMs);
  const earliestCaptureMs=captureTimes.length?captureTimes.reduce((a,b)=>Math.min(a,b)):null;
  const latestCaptureMs=captureTimes.length?captureTimes.reduce((a,b)=>Math.max(a,b)):null;
  const stale=latestCaptureMs===null||generatedAtMs-latestCaptureMs>20*MINUTE_MS;
  return {
    schemaVersion:1,
    engine:"TABDEAL_FAPI_BOOK_PAPER_RESEARCH",
    status:totalSnapshots<4?"WARMING_UP":"RESEARCH_ONLY",
    generatedAt:new Date(generatedAtMs).toISOString(),
    policy:TABDEAL_FAPI_BOOK_PAPER_POLICY,
    dataset:{
      source:"public_tabdeal_fapi_depth_worker",
      collectionMode:"read_only",
      symbolCount:symbols.length,
      totalSnapshots,
      snapshotsBySymbol:Object.fromEntries(symbols.map(symbol=>[symbol,valid[symbol].length])),
      earliestCaptureAt:earliestCaptureMs?new Date(earliestCaptureMs).toISOString():null,
      latestCaptureAt:latestCaptureMs?new Date(latestCaptureMs).toISOString():null,
      latestDataStale:stale,
      continuity:"observed_5m_snapshots_only_no_interpolation"
    },
    strategies:results,
    promotionGate:{
      minimumIndependentOutOfSampleTrades:100,
      independentOutOfSampleTradesVerified:false,
      probabilityCalibrationVerified:false,
      accountFeeScheduleVerified:false,
      fundingScheduleVerified:false,
      exchangeMinimumOrderVerified:false,
      accountCollateralVerified:false,
      apiOrderPermissionVerified:false,
      serverSideStopVerified:false,
      liquidationMaintenanceScheduleVerified:false,
      allCostPositiveExpectancyVerified:false,
      liveExecutionAllowed:false,
      blockers:[
        ...(stale?["latest_book_history_stale"]:[]),
        "sample_is_short_and_not_a_walk_forward_holdout",
        "five_minute_snapshots_are_not_a_continuous_trade_tape",
        "account_fapi_usdt_collateral_not_verified",
        "account_specific_fapi_fee_schedule_not_verified",
        "funding_cost_and_schedule_not_verified",
        "exchange_minimum_order_not_verified",
        "private_symbol_leverage_not_verified_for_all_core_markets",
        "server_side_stop_and_liquidation_buffer_not_verified",
        "paper_markouts_are_not_actual_fills_or_realized_pnl"
      ]
    },
    safety:{
      publicDataOnly:true,
      privateEndpointsUsed:false,
      ordersSubmitted:false,
      ordersCancelled:false,
      leverageChanged:false,
      stopsChanged:false,
      fundsMoved:false,
      liveTradingEnabled:false
    }
  };
}

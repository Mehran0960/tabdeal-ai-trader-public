export const TABDEAL_LIVE_WATCH_POLICY = Object.freeze({
  apiBase: "https://api1.tabdeal.org/r/api/v1",
  websocketUrl: "wss://api1.tabdeal.org/stream/",
  allowedQuoteAssets: Object.freeze(["USDT", "BTC", "IRT"]),
  // Discovery evaluates all returned quote assets; this list only defines the
  // quote units with a known native scale for any later execution qualification.
  // Tabdeal IRT markets are quoted in Iranian Toman; see the verified USDTIRT bridge policy below.
  unverifiedQuoteAssets: Object.freeze([]),
  excludedBaseAssets: Object.freeze([]),
  maximumMarkets: 5000,
  subscriptionBatchSize: 25,
  maximumBookAgeMs: 8_000,
  maximumEventLagMs: 10_000,
  barIntervalMs: 60_000,
  retainedBars: 120,
  minimumMultiHorizonBars: 60,
  maximumDiscoveryCandidates: 100,
  minimumMicroMomentum1mBps: 3,
  minimumMicroMomentum5mBps: 8,
  minimumEarlyRecovery5mBps: 15,
  minimumSoftMomentum15mBps: 20,
  minimumMomentum15mBps: 60,
  minimumTrend60mBps: 120,
  minimumBreakoutBps: 5,
  minimumVolatilityExpansionRatio: 1.5,
  minimumBarsForCandidate: 16,
  maximumLatestBarAgeMs: 120_000,
  relativeLookbackMinutes: 15,
  reversalLookbackMinutes: 5,
  minimumRelativeUnderperformanceBps: 75,
  minimumRelativeZScore: 1.5,
  maximumSpreadBps: 50,
  minimumTopFiveDepthUsdt: 500,
  provisionalFeeBpsPerOrder: 40,
  provisionalSlippageBpsPerOrder: 10,
  stateSchemaVersion: 1
});

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const nonNegative = value => finite(value) && Number(value) >= 0;

function fail(code) {
  throw new Error(code);
}
function median(values) {
  const clean=values.filter(Number.isFinite).sort((a,b)=>a-b);
  if(!clean.length)return null;
  const mid=Math.floor(clean.length/2);
  return clean.length%2?clean[mid]:(clean[mid-1]+clean[mid])/2;
}
function mad(values,centre=median(values)) {
  if(!finite(centre))return null;
  return median(values.filter(Number.isFinite).map(value=>Math.abs(value-centre)));
}
function realizedVolatilityBps(priceRows) {
  if(!Array.isArray(priceRows)||priceRows.length<2)return null;
  let squaredReturns=0;
  for(let i=1;i<priceRows.length;i++){
    const prior=Number(priceRows[i-1]?.price);
    const current=Number(priceRows[i]?.price);
    if(!positive(prior)||!positive(current))return null;
    const value=Math.log(current/prior)*10_000;
    squaredReturns+=value*value;
  }
  return Number.isFinite(squaredReturns)?Math.sqrt(squaredReturns):null;
}
function parseLevels(rows,descending) {
  if(!Array.isArray(rows)||rows.length>100)return null;
  const levels=[];
  for(const row of rows){
    if(!Array.isArray(row)||row.length<2)return null;
    const price=Number(row[0]),quantity=Number(row[1]);
    if(!positive(price)||!nonNegative(quantity))return null;
    if(quantity>0)levels.push([price,quantity]);
  }
  levels.sort((a,b)=>descending?b[0]-a[0]:a[0]-b[0]);
  return levels;
}

export function discoverTabdealSpotUniverse(payload,{
  maxMarkets=TABDEAL_LIVE_WATCH_POLICY.maximumMarkets
}={}) {
  if(!Array.isArray(payload))fail("tabdeal_live_exchange_info_invalid");
  if(!Number.isSafeInteger(maxMarkets)||maxMarkets<1||maxMarkets>TABDEAL_LIVE_WATCH_POLICY.maximumMarkets){
    fail("tabdeal_live_market_cap_invalid");
  }
  const evaluationMarkets=[];
  const excluded={inactive:0,nonSpot:0,unsupportedQuote:0,excludedAsset:0,duplicateSymbolMetadata:0,invalid:0};
  const seen=new Map();
  const invalidRecords=[];
  for(let index=0;index<payload.length;index++){
    const market=payload[index];
    const rawSymbol=isRecord(market)&&typeof market.symbol==="string"
      ?market.symbol.trim().toUpperCase():"";
    const rawBase=isRecord(market)&&typeof market.baseAsset==="string"
      ?market.baseAsset.trim().toUpperCase():"";
    const rawQuote=isRecord(market)&&typeof market.quoteAsset==="string"
      ?market.quoteAsset.trim().toUpperCase():"";
    const identityValid=/^[A-Z0-9]{3,30}$/.test(rawSymbol)&&
      /^[A-Z0-9]{1,20}$/.test(rawBase)&&/^[A-Z0-9]{1,20}$/.test(rawQuote);
    if(!identityValid){
      excluded.invalid++;
      const placeholder={
        symbol:rawSymbol||"UNKNOWN_MARKET_"+index,
        baseAsset:rawBase||null,quoteAsset:rawQuote||null,
        status:typeof market?.status==="string"?market.status:"UNKNOWN",
        isSpotTradingAllowed:false,spotPermission:false,active:false,
        quoteUnitVerified:false,quoteUnitKnown:false,
        minQty:null,maxQty:null,stepSize:null,marketMinQty:null,marketMaxQty:null,
        marketStepSize:null,minNotional:null,minNotionalApplyToMarket:null,tickSize:null,
        marketRulesReady:false,marketOrderRulesReady:false,
        duplicateSymbolMetadata:false,watchEligible:false,evaluationIncluded:true,
        evaluationBlockers:["market_identity_fields_invalid"]
      };
      evaluationMarkets.push(placeholder);
      invalidRecords.push({index,symbol:rawSymbol||null,reason:"market_identity_fields_invalid"});
      continue;
    }
    const symbol=rawSymbol;
    const baseAsset=rawBase;
    const quoteAsset=rawQuote;
    const duplicateSymbolMetadata=seen.has(symbol);
    if(duplicateSymbolMetadata){excluded.duplicateSymbolMetadata++;excluded.invalid++;}
    const spotPermission=market.isSpotTradingAllowed===true&&
      Array.isArray(market.permissions)&&market.permissions.includes("SPOT");
    const active=market.status==="TRADING";
    const quoteUnitVerified=TABDEAL_LIVE_WATCH_POLICY.allowedQuoteAssets.includes(quoteAsset);
    if(!active)excluded.inactive++;
    if(!spotPermission)excluded.nonSpot++;
    if(!quoteUnitVerified)excluded.unsupportedQuote++;
    const filters=Array.isArray(market.filters)?market.filters:[];
    const filter=type=>filters.find(row=>isRecord(row)&&row.filterType===type)||null;
    const lot=filter("LOT_SIZE");
    const marketLot=filter("MARKET_LOT_SIZE");
    const notional=filter("MIN_NOTIONAL")||filter("NOTIONAL");
    const price=filter("PRICE_FILTER");
    const evaluationBlockers=[];
    if(!active)evaluationBlockers.push("market_not_trading");
    if(!spotPermission)evaluationBlockers.push("spot_trading_not_allowed");
    if(!quoteUnitVerified)evaluationBlockers.push("quote_unit_not_verified_for_execution");
    if(duplicateSymbolMetadata)evaluationBlockers.push("duplicate_symbol_metadata");
    const metadata={
      symbol,baseAsset,quoteAsset,
      status:typeof market.status==="string"?market.status:"UNKNOWN",
      isSpotTradingAllowed:market.isSpotTradingAllowed===true,
      spotPermission,
      active,
      quoteUnitVerified,
      quoteUnitKnown:quoteUnitVerified,
      minQty:lot?.minQty??null,
      maxQty:lot?.maxQty??null,
      stepSize:lot?.stepSize??null,
      marketMinQty:marketLot?.minQty??null,
      marketMaxQty:marketLot?.maxQty??null,
      marketStepSize:marketLot?.stepSize??null,
      minNotional:notional?.minNotional??null,
      minNotionalApplyToMarket:notional?.applyToMarket??null,
      tickSize:price?.tickSize??null,
      marketRulesReady:Boolean(positive(lot?.minQty)&&positive(lot?.stepSize)&&
        positive(notional?.minNotional)&&positive(price?.tickSize)),
      marketOrderRulesReady:Boolean(positive(marketLot?.stepSize)&&
        positive(marketLot?.minQty)&&positive(price?.tickSize)),
      duplicateSymbolMetadata,
      watchEligible:active&&spotPermission&&!duplicateSymbolMetadata,
      evaluationIncluded:true,
      evaluationBlockers
    };
    if(duplicateSymbolMetadata){
      const prior=seen.get(symbol);
      if(prior&&!prior.evaluationBlockers.includes("duplicate_symbol_metadata")){
        prior.duplicateSymbolMetadata=true;
        prior.watchEligible=false;
        prior.evaluationBlockers.push("duplicate_symbol_metadata");
      }
    }else{
      seen.set(symbol,metadata);
    }
    evaluationMarkets.push(metadata);
  }
  const sortMarkets=(a,b)=>
    (a.quoteAsset==="USDT"?0:a.quoteAsset==="IRT"?1:a.quoteAsset==="BTC"?2:3)-
      (b.quoteAsset==="USDT"?0:b.quoteAsset==="IRT"?1:b.quoteAsset==="BTC"?2:3)||
    String(a.baseAsset??"").localeCompare(String(b.baseAsset??""))||
    String(a.symbol??"").localeCompare(String(b.symbol??""));
  evaluationMarkets.sort(sortMarkets);
  const allActiveSpot=evaluationMarkets.filter(row=>row.watchEligible);
  const watchMarkets=allActiveSpot.slice(0,maxMarkets);
  const watchSymbols=new Set(watchMarkets.map(row=>row.symbol));
  for(const row of evaluationMarkets){
    if(row.active&&row.spotPermission&&!watchSymbols.has(row.symbol)&&
       !row.evaluationBlockers.includes("subscription_capacity_not_selected")){
      row.watchEligible=false;
      row.evaluationBlockers.push("subscription_capacity_not_selected");
    }
  }
  const distinctBaseAssets=[...new Set(evaluationMarkets.map(row=>row.baseAsset)
    .filter(value=>typeof value==="string"&&value))].sort();
  const distinctQuoteAssets=[...new Set(evaluationMarkets.map(row=>row.quoteAsset)
    .filter(value=>typeof value==="string"&&value))].sort();
  const currencies=[...new Set(evaluationMarkets.flatMap(row=>[row.baseAsset,row.quoteAsset])
    .filter(value=>typeof value==="string"&&value))].sort();
  return {
    markets:watchMarkets,
    watchMarkets,
    evaluationMarkets,
    invalidRecords,
    universe:{
      totalExchangeInfoMarkets:payload.length,
      totalEvaluationMarkets:evaluationMarkets.length,
      distinctBaseAssetCount:distinctBaseAssets.length,
      distinctQuoteAssetCount:distinctQuoteAssets.length,
      distinctCurrencyCount:currencies.length,
      currencies,
      allBaseAssets:distinctBaseAssets,
      allQuoteAssets:distinctQuoteAssets,
      activeSupportedSpotMarkets:allActiveSpot.length,
      activeSpotMarkets:allActiveSpot.length,
      selectedMarketCount:watchMarkets.length,
      omittedBySafetyCap:Math.max(0,allActiveSpot.length-watchMarkets.length),
      marketsNotActiveSpot:evaluationMarkets.length-allActiveSpot.length,
      quoteAssets:[...new Set(watchMarkets.map(row=>row.quoteAsset))].sort(),
      unverifiedQuoteAssets:[...new Set(evaluationMarkets.map(row=>row.quoteAsset)
        .filter(asset=>!TABDEAL_LIVE_WATCH_POLICY.allowedQuoteAssets.includes(asset)))].sort(),
      assets:currencies,
      marketRulesReadyCount:evaluationMarkets.filter(row=>row.marketRulesReady).length,
      marketOrderRulesReadyCount:evaluationMarkets.filter(row=>row.marketOrderRulesReady).length,
      quoteAssetCounts:evaluationMarkets.reduce((counts,row)=>{
        counts[row.quoteAsset]=(counts[row.quoteAsset]||0)+1;return counts;
      },{}),
      excluded:{
        ...excluded,
        // These are diagnostic counts only: the rows remain in evaluationMarkets.
        notEvaluatedMarkets:Math.max(0,payload.length-evaluationMarkets.length),
        notSubscribedByCapacity:Math.max(0,allActiveSpot.length-watchMarkets.length)
      }
    }
  };
}

export function resolveTabdealSocketAckWaiters(waiters,socket,reason="websocket_disconnected"){
  if(!(waiters instanceof Map)||!socket)return 0;
  let resolved=0;
  for(const [id,waiter] of [...waiters.entries()]){
    if(waiter?.ws!==socket||typeof waiter.resolve!=="function")continue;
    waiter.resolve({ok:false,error:{id,code:String(reason)}});
    resolved++;
  }
  return resolved;
}

export function buildTabdealSubscriptionBatches(symbols,{
  batchSize=TABDEAL_LIVE_WATCH_POLICY.subscriptionBatchSize,
  firstId=1
}={}) {
  if(!Array.isArray(symbols)||symbols.length<1||symbols.length>TABDEAL_LIVE_WATCH_POLICY.maximumMarkets||
     !Number.isSafeInteger(batchSize)||batchSize<1||batchSize>100||
     !Number.isSafeInteger(firstId)||firstId<1){
    fail("tabdeal_live_subscription_batch_input_invalid");
  }
  const normalized=symbols.map(value=>String(value).trim().toUpperCase());
  if(normalized.some(value=>! /^[A-Z0-9]{3,30}$/.test(value))||
     new Set(normalized).size!==normalized.length){
    fail("tabdeal_live_subscription_symbols_invalid");
  }
  const batches=[];
  for(let offset=0;offset<normalized.length;offset+=batchSize){
    const items=normalized.slice(offset,offset+batchSize);
    const id=firstId+batches.length;
    batches.push({
      id,symbols:items,
      message:{method:"SUBSCRIBE",id,params:items.map(symbol=>symbol.toLowerCase()+"@depth@2000ms")}
    });
  }
  return batches;
}

export function normalizeTabdealLiveDepthMessage(input,{
  expectedSymbol=null,receivedAtMs=Date.now(),quoteAsset=null
}={}) {
  if(!isRecord(input)||!Number.isSafeInteger(receivedAtMs))return null;
  const message=isRecord(input.data)?input.data:input;
  const stream=String(input.stream||"").toLowerCase();
  const symbol=String(expectedSymbol||message.s||stream.split("@")[0]||"").toUpperCase();
  if(!/^[A-Z0-9]{3,30}$/.test(symbol)||String(message.s||"").toUpperCase()!==symbol||
     message.e!=="depthUpdate")return null;
  const eventTimeMs=Number(message.E);
  if(!Number.isSafeInteger(eventTimeMs)||eventTimeMs<=0)return null;
  const bids=parseLevels(message.b,true),asks=parseLevels(message.a,false);
  if(!bids?.length||!asks?.length)return null;
  const bestBid=bids[0][0],bestAsk=asks[0][0];
  if(bestAsk<=bestBid)return null;
  const midPrice=(bestBid+bestAsk)/2;
  const spreadBps=(bestAsk-bestBid)/midPrice*10_000;
  const bidDepthTop5Quote=bids.slice(0,5).reduce((sum,[price,qty])=>sum+price*qty,0);
  const askDepthTop5Quote=asks.slice(0,5).reduce((sum,[price,qty])=>sum+price*qty,0);
  const totalDepth=bidDepthTop5Quote+askDepthTop5Quote;
  const imbalance=totalDepth>0?(bidDepthTop5Quote-askDepthTop5Quote)/totalDepth:0;
  if(![midPrice,spreadBps,bidDepthTop5Quote,askDepthTop5Quote,imbalance].every(Number.isFinite))return null;
  const eventLagMs=receivedAtMs-eventTimeMs;
  const sequenceFields=["U","u","lastUpdateId","firstUpdateId","finalUpdateId"]
    .filter(key=>Object.hasOwn(message,key));
  return {
    symbol,quoteAsset:String(quoteAsset||"").toUpperCase(),
    eventTimeMs,receivedAtMs,eventLagMs,
    bestBid,bestAsk,midPrice,spreadBps,
    bidDepthTop5Quote,askDepthTop5Quote,imbalance,
    bidLevelCount:bids.length,askLevelCount:asks.length,
    sequenceFields,
    bookSemantics:"snapshot_vs_delta_not_confirmed_by_exchange"
  };
}

export function createTabdealLiveWatchState(input=null,{nowMs=Date.now()}={}) {
  if(!Number.isSafeInteger(nowMs))fail("tabdeal_live_state_clock_invalid");
  const source=isRecord(input)&&input.schemaVersion===TABDEAL_LIVE_WATCH_POLICY.stateSchemaVersion?input:{};
  const barsBySymbol={};
  if(isRecord(source.barsBySymbol)){
    for(const [symbol,rawBars] of Object.entries(source.barsBySymbol)){
      if(!Array.isArray(rawBars))continue;
      const clean=rawBars.filter(row=>isRecord(row)&&Number.isSafeInteger(Number(row.time))&&
        Number(row.time)>=nowMs-2*60*60*1000&&Number(row.time)<=nowMs+60_000&&
        [row.open,row.high,row.low,row.close].every(positive)&&
        Number(row.high)>=Math.max(Number(row.open),Number(row.close),Number(row.low))&&
        Number(row.low)<=Math.min(Number(row.open),Number(row.close),Number(row.high)))
        .map(row=>({time:Number(row.time),open:Number(row.open),high:Number(row.high),
          low:Number(row.low),close:Number(row.close),updateCount:Number(row.updateCount)||0}))
        .sort((a,b)=>a.time-b.time)
        .slice(-TABDEAL_LIVE_WATCH_POLICY.retainedBars);
      if(clean.length)barsBySymbol[String(symbol).toUpperCase()]=clean;
    }
  }
  return {
    schemaVersion:TABDEAL_LIVE_WATCH_POLICY.stateSchemaVersion,
    updatedAt:new Date(nowMs).toISOString(),
    barsBySymbol,
    latestBooks:{},
    historyRestoredSymbols:Object.keys(barsBySymbol).length
  };
}

export function updateTabdealLiveMinuteBar(state,message) {
  if(!isRecord(state)||state.schemaVersion!==TABDEAL_LIVE_WATCH_POLICY.stateSchemaVersion||
     !isRecord(message)||!positive(message.midPrice)||!Number.isSafeInteger(message.eventTimeMs)){
    return {accepted:false,reason:"live_minute_bar_input_invalid"};
  }
  const symbol=String(message.symbol||"").toUpperCase();
  if(!/^[A-Z0-9]{3,30}$/.test(symbol))return {accepted:false,reason:"live_minute_bar_symbol_invalid"};
  const time=Math.floor(message.eventTimeMs/TABDEAL_LIVE_WATCH_POLICY.barIntervalMs)*
    TABDEAL_LIVE_WATCH_POLICY.barIntervalMs;
  if(!state.barsBySymbol[symbol])state.barsBySymbol[symbol]=[];
  const bars=state.barsBySymbol[symbol];
  const last=bars.at(-1);
  if(last&&time<last.time)return {accepted:false,reason:"live_minute_bar_out_of_order"};
  if(last&&time===last.time){
    last.high=Math.max(last.high,Number(message.midPrice));
    last.low=Math.min(last.low,Number(message.midPrice));
    last.close=Number(message.midPrice);
    last.updateCount=(Number(last.updateCount)||0)+1;
  }else{
    bars.push({time,open:Number(message.midPrice),high:Number(message.midPrice),
      low:Number(message.midPrice),close:Number(message.midPrice),updateCount:1});
    while(bars.length>TABDEAL_LIVE_WATCH_POLICY.retainedBars)bars.shift();
  }
  state.latestBooks[symbol]={
    receivedAtMs:Number(message.receivedAtMs),
    eventTimeMs:Number(message.eventTimeMs),
    bestBid:Number(message.bestBid),bestAsk:Number(message.bestAsk),
    midPrice:Number(message.midPrice),spreadBps:Number(message.spreadBps),
    bidDepthTop5Quote:Number(message.bidDepthTop5Quote),
    askDepthTop5Quote:Number(message.askDepthTop5Quote),
    imbalance:Number(message.imbalance),
    bidLevelCount:Number(message.bidLevelCount),
    askLevelCount:Number(message.askLevelCount),
    eventLagMs:Number(message.eventLagMs),
    bookSemantics:message.bookSemantics
  };
  return {accepted:true,symbol,time};
}

function trailingContiguousMinuteBarCount(rows) {
  if(!Array.isArray(rows)||!rows.length)return 0;
  let count=1;
  for(let index=rows.length-1;index>0;index--){
    if(Number(rows[index].time)-Number(rows[index-1].time)!==
       TABDEAL_LIVE_WATCH_POLICY.barIntervalMs)break;
    count++;
  }
  return count;
}

function buildHistoryReadiness({markets,state,nowMs}) {
  const groups=new Map();
  const books=state.latestBooks||{};
  const fxBook=books.USDTIRT;
  const fxAge=nowMs-Number(fxBook?.receivedAtMs);
  const fxSpread=Number(fxBook?.spreadBps);
  const fxBridgeReady=Boolean(fxBook&&positive(fxBook.midPrice)&&
    fxAge>=0&&fxAge<=TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs&&
    Number.isFinite(fxSpread)&&fxSpread<=TABDEAL_LIVE_WATCH_POLICY.maximumSpreadBps);

  // Every valid market row gets a quote group, including unverified quote
  // units and inactive/non-Spot rows. Those conditions are blockers, not filters.
  for(const market of markets){
    const quote=String(market.quoteAsset||"UNKNOWN").toUpperCase();
    if(!groups.has(quote))groups.set(quote,[]);
    groups.get(quote).push(market);
  }

  const byQuoteAsset={};
  for(const [quote,rows] of groups){
    const counters={
      symbolsWithAnyHistory:0,
      symbolsWith16OrMoreBars:0,
      symbolsWith16ContiguousBars:0,
      symbolsWith61ContiguousBars:0,
      symbolsWithFreshMinuteBar:0,
      symbolsWithFreshBook:0,
      symbolsWithMarketRulesReady:0,
      symbolsWithVerifiedQuoteUnit:0,
      symbolsReadyFor15mWatch:0,
      symbolsReadyFor60mFamilies:0,
      symbolsReadyFor15mLiquidityQualification:0,
      symbolsReadyFor60mLiquidityQualification:0,
      symbolsReadyFor15mExecutionQualification:0,
      symbolsReadyFor60mExecutionQualification:0
    };
    const blockers={
      missingMinuteHistory:0,
      fewerThan16ContiguousBars:0,
      fewerThan61ContiguousBars:0,
      staleMinuteBar:0,
      staleOrMissingBook:0,
      marketRulesUnavailable:0,
      quoteUnitUnverified:0,
      staleOrWideUsdtIrtBridge:0,
      marketNotActiveSpot:0,
      duplicateSymbolMetadata:0,
      notSubscribedByCapacity:0
    };
    for(const market of rows){
      const symbol=String(market.symbol).toUpperCase();
      const bars=state.barsBySymbol?.[symbol]||[];
      const contiguous=trailingContiguousMinuteBarCount(bars);
      const last=bars.at(-1);
      const latestBarAge=last
        ?nowMs-(Number(last.time)+TABDEAL_LIVE_WATCH_POLICY.barIntervalMs)
        :null;
      const latestBarFresh=Number.isFinite(latestBarAge)&&
        latestBarAge>=-TABDEAL_LIVE_WATCH_POLICY.barIntervalMs&&
        latestBarAge<=TABDEAL_LIVE_WATCH_POLICY.maximumLatestBarAgeMs;
      const book=books[symbol];
      const bookAge=nowMs-Number(book?.receivedAtMs);
      const bookFresh=Boolean(book&&Number.isFinite(bookAge)&&bookAge>=0&&
        bookAge<=TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs);
      const rulesReady=market.marketRulesReady===true&&positive(market.minNotional);
      const quoteVerified=market.quoteUnitVerified===true;
      const marketEligible=(market.active===true&&market.spotPermission!==false||
        (market.active===undefined&&(market.status===undefined||market.status==="TRADING")&&
         market.isSpotTradingAllowed!==false&&
         (!Array.isArray(market.permissions)||market.permissions.includes("SPOT"))))&&
        market.duplicateSymbolMetadata!==true;
      const bridgeReady=quote!=="IRT"||fxBridgeReady;
      // Watch readiness reflects the availability of market history only.
      // Book, rules, quote verification and FX bridge are separate execution gates.
      const ready15=contiguous>=TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes+1&&latestBarFresh;
      const ready60=contiguous>=TABDEAL_LIVE_WATCH_POLICY.minimumMultiHorizonBars+1&&latestBarFresh;
      const ready15Execution=ready15&&bookFresh&&rulesReady&&quoteVerified&&marketEligible;
      const ready60Execution=ready60&&bookFresh&&rulesReady&&quoteVerified&&marketEligible;
      const ready15Liquidity=ready15Execution&&bridgeReady;
      const ready60Liquidity=ready60Execution&&bridgeReady;

      if(bars.length)counters.symbolsWithAnyHistory++;
      if(bars.length>=TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes+1)
        counters.symbolsWith16OrMoreBars++;
      if(contiguous>=TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes+1)
        counters.symbolsWith16ContiguousBars++;
      if(contiguous>=TABDEAL_LIVE_WATCH_POLICY.minimumMultiHorizonBars+1)
        counters.symbolsWith61ContiguousBars++;
      if(latestBarFresh)counters.symbolsWithFreshMinuteBar++;
      if(bookFresh)counters.symbolsWithFreshBook++;
      if(rulesReady)counters.symbolsWithMarketRulesReady++;
      if(quoteVerified)counters.symbolsWithVerifiedQuoteUnit++;
      if(ready15)counters.symbolsReadyFor15mWatch++;
      if(ready60)counters.symbolsReadyFor60mFamilies++;
      if(ready15Liquidity)counters.symbolsReadyFor15mLiquidityQualification++;
      if(ready60Liquidity)counters.symbolsReadyFor60mLiquidityQualification++;
      if(ready15Execution)counters.symbolsReadyFor15mExecutionQualification++;
      if(ready60Execution)counters.symbolsReadyFor60mExecutionQualification++;

      if(!bars.length)blockers.missingMinuteHistory++;
      if(contiguous<TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes+1)
        blockers.fewerThan16ContiguousBars++;
      if(contiguous<TABDEAL_LIVE_WATCH_POLICY.minimumMultiHorizonBars+1)
        blockers.fewerThan61ContiguousBars++;
      if(!latestBarFresh)blockers.staleMinuteBar++;
      if(!bookFresh)blockers.staleOrMissingBook++;
      if(!rulesReady)blockers.marketRulesUnavailable++;
      if(!quoteVerified)blockers.quoteUnitUnverified++;
      if(quote==="IRT"&&!bridgeReady)blockers.staleOrWideUsdtIrtBridge++;
      if(!marketEligible)blockers.marketNotActiveSpot++;
      if(market.duplicateSymbolMetadata===true)blockers.duplicateSymbolMetadata++;
      if(market.evaluationBlockers?.includes("subscription_capacity_not_selected"))
        blockers.notSubscribedByCapacity++;
    }
    byQuoteAsset[quote]={
      quoteAsset:quote,symbolCount:rows.length,...counters,blockers
    };
  }
  return {
    minimumBarsFor15mWatch:TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes+1,
    minimumBarsFor60mFamilies:TABDEAL_LIVE_WATCH_POLICY.minimumMultiHorizonBars+1,
    historyReadinessIsNotAnExecutionGate:true,
    usdtIrtBridge:{ready:fxBridgeReady,ageMs:Number.isFinite(fxAge)?fxAge:null,
      spreadBps:Number.isFinite(fxSpread)?fxSpread:null},
    byQuoteAsset
  };
}

function alignedPriceRows(symbol,market,barsBySymbol,btcUsdtBars) {
  const direct=barsBySymbol[symbol]||[];
  const quote=String(market.quoteAsset||"UNKNOWN").toUpperCase();
  if(quote==="BTC"){
    const btcByTime=new Map((btcUsdtBars||[]).map(row=>[row.time,row.close]));
    const converted=direct.flatMap(row=>{
      const btc=btcByTime.get(row.time);
      return positive(btc)?[{time:row.time,price:row.close*btc}]:[];
    });
    // If BTCUSDT context is not ready, still evaluate native BTC-quoted price
    // action inside the BTC group rather than dropping the asset.
    return converted.length>=2
      ?{comparisonQuoteAsset:"USDT",priceRows:converted}
      :{comparisonQuoteAsset:"BTC",priceRows:direct.map(row=>({time:row.time,price:row.close}))};
  }
  return {
    comparisonQuoteAsset:quote,
    priceRows:direct.map(row=>({time:row.time,price:row.close}))
  };
}

/**
 * Allocate the global discovery-candidate budget fairly across quote groups.
 * A noisy/high-count USDT group must not crowd every IRT candidate out of the
 * bounded rolling snapshot. Spare slots are filled by the global rank.
 */
export function allocateTabdealDiscoveryCandidatesByQuoteAsset(candidates,{
  maximumCandidates=TABDEAL_LIVE_WATCH_POLICY.maximumDiscoveryCandidates
}={}) {
  if(!Array.isArray(candidates)||!Number.isSafeInteger(maximumCandidates)||
     maximumCandidates<1||maximumCandidates>1000)fail("tabdeal_discovery_candidate_allocation_invalid");
  const ranked=[...candidates].filter(row=>isRecord(row)&&typeof row.quoteUnit==="string"&&row.quoteUnit.trim())
    .sort((a,b)=>
      Number(b.recentMoveToCostRatioHistoricalOnly)-Number(a.recentMoveToCostRatioHistoricalOnly)||
      String(a.symbol||"").localeCompare(String(b.symbol||""))||
      String(a.family||"").localeCompare(String(b.family||""))
    );
  const groups=new Map();
  for(const row of ranked){
    const quote=row.quoteUnit.trim().toUpperCase();
    if(!groups.has(quote))groups.set(quote,[]);
    groups.get(quote).push(row);
  }
  if(!groups.size)return [];
  const perQuoteBudget=Math.max(1,Math.floor(maximumCandidates/groups.size));
  const selected=[];
  const selectedRows=new Set();
  for(const quote of [...groups.keys()].sort()){
    for(const row of groups.get(quote).slice(0,perQuoteBudget)){
      if(selected.length>=maximumCandidates)break;
      selected.push(row);
      selectedRows.add(row);
    }
  }
  if(selected.length<maximumCandidates){
    for(const row of ranked){
      if(selected.length>=maximumCandidates)break;
      if(selectedRows.has(row))continue;
      selected.push(row);
      selectedRows.add(row);
    }
  }
  return selected.sort((a,b)=>
    Number(b.recentMoveToCostRatioHistoricalOnly)-Number(a.recentMoveToCostRatioHistoricalOnly)||
    String(a.symbol||"").localeCompare(String(b.symbol||""))||
    String(a.family||"").localeCompare(String(b.family||""))
  );
}

function buildPermissiveMarketEvaluations({
  markets,state,nowMs,feeBpsPerOrder,slippageBpsPerOrder
}) {
  const books=state.latestBooks||{};
  const btcBars=state.barsBySymbol?.BTCUSDT||[];
  const fxBook=books.USDTIRT;
  const fxAge=nowMs-Number(fxBook?.receivedAtMs);
  const fxSpread=Number(fxBook?.spreadBps);
  const fxBridgeReady=Boolean(fxBook&&positive(fxBook.midPrice)&&
    fxAge>=0&&fxAge<=TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs&&
    Number.isFinite(fxSpread)&&fxSpread<=TABDEAL_LIVE_WATCH_POLICY.maximumSpreadBps);
  const evaluations=[];
  const verifiedCandidates=[];
  const observationOnlyCandidates=[];
  for(const market of markets) {
    const symbol=String(market.symbol||"").toUpperCase();
    const base=String(market.baseAsset||"").toUpperCase();
    const quote=String(market.quoteAsset||"UNKNOWN").toUpperCase();
    const bars=state.barsBySymbol?.[symbol]||[];
    const aligned=alignedPriceRows(symbol,market,state.barsBySymbol||{},btcBars);
    const priceRows=aligned.priceRows;
    const contiguous=trailingContiguousMinuteBarCount(priceRows);
    const lastIndex=priceRows.length-1;
    const last=priceRows.at(-1)||null;
    const returnFor=minutes=>{
      if(!last||contiguous<minutes+1||lastIndex<minutes)return null;
      const prior=priceRows[lastIndex-minutes];
      if(!prior||last.time-prior.time!==minutes*TABDEAL_LIVE_WATCH_POLICY.barIntervalMs)return null;
      for(let index=lastIndex-minutes+1;index<=lastIndex;index++){
        if(priceRows[index].time-priceRows[index-1].time!==TABDEAL_LIVE_WATCH_POLICY.barIntervalMs)return null;
      }
      return (Number(last.price)/Number(prior.price)-1)*10_000;
    };
    const oneMinuteReturnBps=returnFor(1);
    const fiveMinuteReturnBps=returnFor(5);
    const fifteenMinuteReturnBps=returnFor(15);
    const thirtyMinuteReturnBps=returnFor(30);
    const sixtyMinuteReturnBps=returnFor(60);
    const lastBar=bars.at(-1)||null;
    const latestBarAgeMs=lastBar
      ?nowMs-(Number(lastBar.time)+TABDEAL_LIVE_WATCH_POLICY.barIntervalMs):null;
    const latestBarFresh=Number.isFinite(latestBarAgeMs)&&
      latestBarAgeMs>=-TABDEAL_LIVE_WATCH_POLICY.barIntervalMs&&
      latestBarAgeMs<=TABDEAL_LIVE_WATCH_POLICY.maximumLatestBarAgeMs;
    const book=books[symbol]||null;
    const bookAgeMs=book?nowMs-Number(book.receivedAtMs):null;
    const freshBook=Boolean(book&&Number.isFinite(bookAgeMs)&&bookAgeMs>=0&&
      bookAgeMs<=TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs);
    const marketRulesReady=market.marketRulesReady===true&&positive(market.minNotional);
    const marketOrderRulesReady=market.marketOrderRulesReady===true;
    const quoteUnitVerified=market.quoteUnitVerified===true;
    const activeSpot=(market.active===true&&market.spotPermission!==false)||
      (market.active===undefined&&(market.status===undefined||market.status==="TRADING")&&
       market.isSpotTradingAllowed!==false&&
       (!Array.isArray(market.permissions)||market.permissions.includes("SPOT")));
    const duplicateSymbol=market.duplicateSymbolMetadata===true;
    let quoteToUsdtRate=quote==="USDT"?1:null;
    let quoteBridgeReady=quote==="USDT";
    let quoteBridgeSpreadBps=null,quoteBridgeAgeMs=null;
    if(quote==="IRT"){
      quoteToUsdtRate=fxBridgeReady?Number(fxBook.midPrice):null;
      quoteBridgeReady=fxBridgeReady;
      quoteBridgeSpreadBps=Number.isFinite(fxSpread)?fxSpread:null;
      quoteBridgeAgeMs=Number.isFinite(fxAge)?fxAge:null;
    }else if(quote==="BTC"){
      const btcBook=books.BTCUSDT;
      const btcAge=nowMs-Number(btcBook?.receivedAtMs);
      quoteToUsdtRate=btcBook&&positive(btcBook.midPrice)&&btcAge>=0&&
        btcAge<=TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs?Number(btcBook.midPrice):null;
      quoteBridgeReady=positive(quoteToUsdtRate);
      quoteBridgeAgeMs=Number.isFinite(btcAge)?btcAge:null;
      quoteBridgeSpreadBps=Number.isFinite(Number(btcBook?.spreadBps))?Number(btcBook.spreadBps):null;
    }else if(quote!=="USDT"){
      quoteBridgeReady=false;
    }
    const spreadBps=book&&Number.isFinite(Number(book.spreadBps))?Number(book.spreadBps):null;
    const bidDepth=book&&positive(book.bidDepthTop5Quote)?Number(book.bidDepthTop5Quote):null;
    const askDepth=book&&positive(book.askDepthTop5Quote)?Number(book.askDepthTop5Quote):null;
    const minimumDepthQuote=positive(quoteToUsdtRate)
      ?TABDEAL_LIVE_WATCH_POLICY.minimumTopFiveDepthUsdt/quoteToUsdtRate:null;
    const spreadGatePassed=freshBook&&spreadBps!==null&&
      spreadBps<=TABDEAL_LIVE_WATCH_POLICY.maximumSpreadBps;
    const bidDepthGatePassed=freshBook&&minimumDepthQuote!==null&&
      bidDepth!==null&&bidDepth>=minimumDepthQuote;
    const askDepthGatePassed=freshBook&&minimumDepthQuote!==null&&
      askDepth!==null&&askDepth>=minimumDepthQuote;
    const quoteBridgeGatePassed=quoteBridgeReady;
    const bookQualityGatePassed=freshBook&&spreadGatePassed&&bidDepthGatePassed&&
      askDepthGatePassed&&quoteBridgeGatePassed&&quoteUnitVerified;
    const blockers=[];
    for(const blocker of Array.isArray(market.evaluationBlockers)?market.evaluationBlockers:[]){
      if(!blockers.includes(blocker))blockers.push(blocker);
    }
    if(!activeSpot&&!blockers.includes("market_not_active_spot"))blockers.push("market_not_active_spot");
    if(duplicateSymbol&&!blockers.includes("duplicate_symbol_metadata"))blockers.push("duplicate_symbol_metadata");
    if(!market.watchEligible&&market.evaluationBlockers?.includes("subscription_capacity_not_selected"))
      blockers.push("subscription_capacity_not_selected");
    if(!bars.length)blockers.push("minute_history_missing");
    else if(contiguous<2)blockers.push("insufficient_contiguous_history");
    if(!latestBarFresh)blockers.push("latest_minute_bar_stale_or_missing");
    if(!freshBook)blockers.push(book?"order_book_stale":"order_book_missing");
    if(!marketRulesReady)blockers.push("market_rules_unavailable");
    // MARKET_LOT_SIZE is an execution prerequisite, not a discovery filter.
    if(!quoteUnitVerified)blockers.push("quote_unit_unverified");
    if(!quoteBridgeGatePassed)blockers.push(quote==="IRT"
      ?"usdt_irt_bridge_unavailable_or_stale":quote==="BTC"
        ?"btc_usdt_bridge_unavailable_or_stale":"quote_unit_conversion_unavailable");
    if(!spreadGatePassed)blockers.push(spreadBps===null?"spread_unavailable":"spread_above_discovery_gate");
    if(!bidDepthGatePassed)blockers.push("bid_depth_below_discovery_gate");
    if(!askDepthGatePassed)blockers.push("ask_depth_below_discovery_gate");
    const volatility5mBps=contiguous>=6
      ?realizedVolatilityBps(priceRows.slice(-6).map(row=>({price:row.price}))):null;
    const baseline25mBps=contiguous>=31
      ?realizedVolatilityBps(priceRows.slice(-31,-5).map(row=>({price:row.price}))):null;
    const breakoutReference=contiguous>=6
      ?Math.max(...priceRows.slice(-6,-1).map(row=>Number(row.price))):null;
    const fiveMinuteBreakoutBps=positive(breakoutReference)&&last
      ?(Number(last.price)/breakoutReference-1)*10_000:null;
    const volatilityExpansionRatio=positive(baseline25mBps)&&positive(volatility5mBps)
      ?volatility5mBps/(baseline25mBps*Math.sqrt(5/25)):null;
    const signalDetails=[];
    const addSignal=(family,strength)=>{
      if(!Number.isFinite(Number(strength))||signalDetails.some(row=>row.family===family))return;
      signalDetails.push({family,signalStrengthBps:Number(strength)});
    };
    // These are intentionally permissive observation triggers, not execution
    // thresholds. A small or early move must remain visible for ranking.
    if(Number.isFinite(oneMinuteReturnBps)&&Number.isFinite(fiveMinuteReturnBps)&&
       oneMinuteReturnBps>=TABDEAL_LIVE_WATCH_POLICY.minimumMicroMomentum1mBps&&
       fiveMinuteReturnBps>=TABDEAL_LIVE_WATCH_POLICY.minimumMicroMomentum5mBps){
      addSignal("micro_momentum_1m_5m",Math.max(oneMinuteReturnBps,fiveMinuteReturnBps));
    }
    if(Number.isFinite(oneMinuteReturnBps)&&Number.isFinite(fiveMinuteReturnBps)&&
       oneMinuteReturnBps>0&&fiveMinuteReturnBps>=TABDEAL_LIVE_WATCH_POLICY.minimumEarlyRecovery5mBps&&
       (fifteenMinuteReturnBps===null||fifteenMinuteReturnBps>=-100)){
      addSignal("early_recovery_1m_5m",Math.max(oneMinuteReturnBps,fiveMinuteReturnBps));
    }
    if(Number.isFinite(oneMinuteReturnBps)&&Number.isFinite(fiveMinuteBreakoutBps)&&
       oneMinuteReturnBps>0&&fiveMinuteBreakoutBps>=5){
      addSignal("micro_breakout_5m",fiveMinuteBreakoutBps);
    }
    if(Number.isFinite(oneMinuteReturnBps)&&Number.isFinite(fiveMinuteReturnBps)&&
       Number.isFinite(fifteenMinuteReturnBps)&&oneMinuteReturnBps>0&&
       fiveMinuteReturnBps>0&&fifteenMinuteReturnBps>=TABDEAL_LIVE_WATCH_POLICY.minimumSoftMomentum15mBps){
      addSignal("soft_momentum_15m",fifteenMinuteReturnBps);
    }
    const metrics={oneMinuteReturnBps,fiveMinuteReturnBps,fifteenMinuteReturnBps,
      thirtyMinuteReturnBps,sixtyMinuteReturnBps,fiveMinuteBreakoutBps,
      volatility5mBps,baseline25mBps,volatilityExpansionRatio};
    const roundTripFrictionBps=spreadBps===null
      ?2*(Number(feeBpsPerOrder)+Number(slippageBpsPerOrder))
      :2*(Number(feeBpsPerOrder)+Number(slippageBpsPerOrder))+spreadBps;
    const executionReadiness={
      activeSpot,duplicateSymbolMetadata:duplicateSymbol,
      freshBook,latestBarFresh,marketRulesReady,marketOrderRulesReady,
      quoteUnitVerified,quoteBridgeReady:quoteBridgeGatePassed,
      spreadGatePassed,bidDepthGatePassed,askDepthGatePassed,
      bookQualityGatePassed,blockedReasons:[...new Set(blockers)]
    };
    const evaluation={
      symbol,asset:base,baseAsset:base,quoteAsset:quote,
      quoteUnit:aligned.comparisonQuoteAsset||quote,
      quoteUnitVerified,
      status:signalDetails.length?"signal_detected":
        (Number.isFinite(oneMinuteReturnBps)||Number.isFinite(fiveMinuteReturnBps)||
         Number.isFinite(fifteenMinuteReturnBps)?"evaluated_no_signal":
         (bars.length?"history_warming_up":"awaiting_market_history")),
      evaluationIncluded:true,
      watchEligible:market.watchEligible===true,
      marketStatus:market.status??"UNKNOWN",
      activeSpot,
      duplicateSymbolMetadata:duplicateSymbol,
      historyBarCount:bars.length,
      alignedBarCount:priceRows.length,
      contiguousAlignedBars:contiguous,
      latestPrice:last?.price??null,
      latestBarAgeMs:Number.isFinite(latestBarAgeMs)?latestBarAgeMs:null,
      bookAgeMs:Number.isFinite(bookAgeMs)?bookAgeMs:null,
      spreadBps,bidDepthTop5Quote:bidDepth,askDepthTop5Quote:askDepth,
      minimumDepthTop5Quote:minimumDepthQuote,
      quoteToUsdtRate,quoteBridgeReady,quoteBridgeAgeMs,quoteBridgeSpreadBps,
      marketRulesReady,marketOrderRulesReady,
      metrics,signalFamilies:signalDetails.map(row=>row.family),signalDetails,
      marketQualityStatus:bookQualityGatePassed?"book_quality_passed":"blocked_book_quality",
      executionReadiness,blockers:[...new Set(blockers)],
      signalBasis:"tabdeal_orderbook_mid_price_1m",
      requiresActualTradeTapeConfirmation:signalDetails.length>0,
      tradeAuthorized:false
    };
    evaluations.push(evaluation);
    for(const signal of signalDetails){
      const candidate={
        family:signal.family,symbol,asset:base,quoteUnit:evaluation.quoteUnit,
        quoteUnitVerified,classification:quoteUnitVerified
          ?"provisional_multi_family_watch_candidate":"observation_only_unverified_quote_unit",
        marketQualityStatus:evaluation.marketQualityStatus,
        executionReadiness,
        signalStrengthBps:signal.signalStrengthBps,
        recentMoveToCostRatioHistoricalOnly:signal.signalStrengthBps/Math.max(1,roundTripFrictionBps),
        estimatedRoundTripFrictionBps:roundTripFrictionBps,
        spreadBps,oneMinuteReturnBps,fiveMinuteReturnBps,fifteenMinuteReturnBps,
        thirtyMinuteReturnBps,sixtyMinuteReturnBps,breakoutAbove15mHighBps:fiveMinuteBreakoutBps,
        volatilityExpansionRatio,
        signalBasis:"tabdeal_orderbook_mid_price_1m",
        requiresActualTradeTapeConfirmation:true,tradeAuthorized:false,
        blockedReasons:evaluation.blockers
      };
      if(quoteUnitVerified)verifiedCandidates.push(candidate);
      else observationOnlyCandidates.push(candidate);
    }
  }
  evaluations.sort((a,b)=>
    a.quoteAsset.localeCompare(b.quoteAsset)||a.asset.localeCompare(b.asset)||
    a.symbol.localeCompare(b.symbol)
  );
  return {evaluations,verifiedCandidates,observationOnlyCandidates};
}

export function evaluateTabdealRelativeWatch({
  state,markets,nowMs=Date.now(),feeBpsPerOrder=TABDEAL_LIVE_WATCH_POLICY.provisionalFeeBpsPerOrder,
  slippageBpsPerOrder=TABDEAL_LIVE_WATCH_POLICY.provisionalSlippageBpsPerOrder
}={}) {
  if(!isRecord(state)||!Array.isArray(markets)||!Number.isSafeInteger(nowMs)||
     !nonNegative(feeBpsPerOrder)||!nonNegative(slippageBpsPerOrder)){
    fail("tabdeal_live_watch_evaluation_input_invalid");
  }
  const historyReadiness=buildHistoryReadiness({markets,state,nowMs});
  const marketEvaluationResult=buildPermissiveMarketEvaluations({
    markets,state,nowMs,feeBpsPerOrder,slippageBpsPerOrder
  });
  const marketEvaluations=marketEvaluationResult.evaluations;
  const marketBySymbol=new Map(markets.map(row=>[String(row.symbol).toUpperCase(),row]));
  const btcMarket=marketBySymbol.get("BTCUSDT");
  const btcBars=state.barsBySymbol?.BTCUSDT||[];
  const assets=new Map();
  const currentBooks=state.latestBooks||{};
  for(const market of markets){
    const symbol=String(market.symbol).toUpperCase();
    const base=String(market.baseAsset).toUpperCase();
    // Stablecoins and bridge assets remain in the comparison universe too.
    // They may be poor trade targets, but they are not removed from evaluation.
    if(TABDEAL_LIVE_WATCH_POLICY.excludedBaseAssets.includes(base))continue;
    const bars=state.barsBySymbol?.[symbol]||[];
    if(bars.length<TABDEAL_LIVE_WATCH_POLICY.minimumBarsForCandidate)continue;
    const aligned=alignedPriceRows(symbol,market,state.barsBySymbol,btcBars);
    const comparisonQuoteAsset=aligned.comparisonQuoteAsset;
    const priceRows=aligned.priceRows;
    if(!comparisonQuoteAsset||priceRows.length<TABDEAL_LIVE_WATCH_POLICY.minimumBarsForCandidate)continue;
    const key=comparisonQuoteAsset+":"+base;
    const selected=assets.get(key);
    // Compare each base asset only inside the same quote-unit group. Prefer
    // direct USDT over BTC-converted for a USDT-equivalent comparison.
    if(!selected||(comparisonQuoteAsset==="USDT"&&market.quoteAsset==="USDT"&&selected.quoteAsset==="BTC")){
      const book=currentBooks[symbol];
      assets.set(key,{
        available:true,asset:base,symbol,quoteAsset:market.quoteAsset,
        comparisonQuoteAsset,priceRows,book,
        marketRulesReady:market.marketRulesReady===true,
        quoteUnitVerified:market.quoteUnitVerified===true,
        minNotional:Number(market.minNotional),
        latestPrice:priceRows.at(-1)?.price??null
      });
    }
  }

  const latestRows=[];
  for(const item of assets.values()){
    const lastIndex=item.priceRows.length-1;
    const last=item.priceRows[lastIndex],at15=item.priceRows[lastIndex-TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes],
      at5=item.priceRows[lastIndex-TABDEAL_LIVE_WATCH_POLICY.reversalLookbackMinutes],at1=item.priceRows[lastIndex-1],
      at30=lastIndex>=30?item.priceRows[lastIndex-30]:null,
      at60=lastIndex>=TABDEAL_LIVE_WATCH_POLICY.minimumMultiHorizonBars
        ?item.priceRows[lastIndex-TABDEAL_LIVE_WATCH_POLICY.minimumMultiHorizonBars]:null;
    if(!last||!at15||!at5||!at1||
       item.priceRows.slice(lastIndex-TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes,lastIndex+1)
         .some((row,index,rows)=>index>0&&row.time-rows[index-1].time!==TABDEAL_LIVE_WATCH_POLICY.barIntervalMs)||
       last.time-at15.time!==TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes*TABDEAL_LIVE_WATCH_POLICY.barIntervalMs||
       last.time-at5.time!==TABDEAL_LIVE_WATCH_POLICY.reversalLookbackMinutes*TABDEAL_LIVE_WATCH_POLICY.barIntervalMs||
       last.time-at1.time!==TABDEAL_LIVE_WATCH_POLICY.barIntervalMs)continue;
    const latestBook=item.book;
    const bookAge=nowMs-Number(latestBook?.receivedAtMs);
    const latestBarAge=nowMs-(Number(last.time)+TABDEAL_LIVE_WATCH_POLICY.barIntervalMs);
    if(!latestBook||bookAge<0||bookAge>TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs||
       latestBarAge< -TABDEAL_LIVE_WATCH_POLICY.barIntervalMs||
       latestBarAge>TABDEAL_LIVE_WATCH_POLICY.maximumLatestBarAgeMs||
       item.marketRulesReady!==true||!positive(item.minNotional))continue;
    let quoteScale=1;
    if(item.quoteAsset==="BTC"){
      const btcBook=currentBooks.BTCUSDT;
      const btcBookAge=nowMs-Number(btcBook?.receivedAtMs);
      quoteScale=Number(btcBook?.midPrice);
      if(!btcMarket||!positive(quoteScale)||btcBookAge<0||
         btcBookAge>TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs)continue;
    }
    const spreadBps=Number(latestBook.spreadBps);
    const bidDepth=Number(latestBook.bidDepthTop5Quote)*quoteScale;
    const askDepth=Number(latestBook.askDepthTop5Quote)*quoteScale;
    const minNotional=item.minNotional*quoteScale;
    const minimumDepthUsdt=TABDEAL_LIVE_WATCH_POLICY.minimumTopFiveDepthUsdt;
    let quoteToUsdtRate=1;
    let fxBridgeBookAgeMs=null;
    let fxBridgeSpreadBps=null;
    let quoteBridgeReady=true;
    if(item.comparisonQuoteAsset==="IRT"){
      // Tabdeal IRT order-book prices and quote notional are in Toman.
      // Convert only the liquidity threshold via the live USDTIRT midpoint;
      // never rescale IRT prices or compare IRT returns with USDT returns.
      const fxBook=currentBooks.USDTIRT;
      fxBridgeBookAgeMs=nowMs-Number(fxBook?.receivedAtMs);
      fxBridgeSpreadBps=Number(fxBook?.spreadBps);
      const bridgeMid=Number(fxBook?.midPrice);
      quoteBridgeReady=Boolean(fxBook&&positive(bridgeMid)&&Number.isFinite(fxBridgeBookAgeMs)&&
         fxBridgeBookAgeMs>=0&&fxBridgeBookAgeMs<=TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs&&
         Number.isFinite(fxBridgeSpreadBps)&&
         fxBridgeSpreadBps<=TABDEAL_LIVE_WATCH_POLICY.maximumSpreadBps);
      quoteToUsdtRate=quoteBridgeReady?bridgeMid:null;
    }
    // A missing FX bridge must block IRT liquidity qualification, not erase
    // price-action discovery: relative returns are computed entirely in IRT.
    const bidDepthEquivalentUsdt=positive(quoteToUsdtRate)?bidDepth/quoteToUsdtRate:null;
    const askDepthEquivalentUsdt=positive(quoteToUsdtRate)?askDepth/quoteToUsdtRate:null;
    const minimumDepthTop5Quote=positive(quoteToUsdtRate)
      ?minimumDepthUsdt*quoteToUsdtRate:null;
    const oneMinuteReturnBps=(last.price/at1.price-1)*10_000;
    const fiveMinuteReturnBps=(last.price/at5.price-1)*10_000;
    const fifteenMinuteReturnBps=(last.price/at15.price-1)*10_000;
    const thirtyMinuteReturnBps=at30?(last.price/at30.price-1)*10_000:null;
    const sixtyMinuteReturnBps=at60?(last.price/at60.price-1)*10_000:null;
    const prior15=item.priceRows.slice(lastIndex-15,lastIndex);
    const prior15High=prior15.length===15?Math.max(...prior15.map(row=>Number(row.price))):null;
    const breakoutAbove15mHighBps=positive(prior15High)
      ?(last.price/prior15High-1)*10_000:null;
    const volatility5mBps=realizedVolatilityBps(item.priceRows.slice(lastIndex-5,lastIndex+1));
    const baseline25mBps=lastIndex>=30
      ?realizedVolatilityBps(item.priceRows.slice(lastIndex-30,lastIndex-5+1)):null;
    const volatilityExpansionRatio=positive(baseline25mBps)
      ?volatility5mBps/(baseline25mBps*Math.sqrt(5/25)):null;
    if(![spreadBps,bidDepth,askDepth,minNotional,oneMinuteReturnBps,
      fiveMinuteReturnBps,fifteenMinuteReturnBps].every(Number.isFinite))continue;
    latestRows.push({
      asset:item.asset,symbol:item.symbol,quoteAsset:item.quoteAsset,
      comparisonQuoteAsset:item.comparisonQuoteAsset,
      quoteUnitVerified:item.quoteUnitVerified,
      latestPrice:last.price,bookAgeMs:bookAge,latestBarAgeMs:latestBarAge,
      marketRulesReady:item.marketRulesReady,spreadBps,
      bidDepthTop5Quote:bidDepth,askDepthTop5Quote:askDepth,
      bidDepthEquivalentUsdt,askDepthEquivalentUsdt,
      minimumDepthTop5Quote,quoteBridgeReady,
      quoteToUsdtRate,fxBridgeBookAgeMs,fxBridgeSpreadBps,
      oneMinuteReturnBps,fiveMinuteReturnBps,fifteenMinuteReturnBps,
      thirtyMinuteReturnBps,sixtyMinuteReturnBps,
      breakoutAbove15mHighBps,volatility5mBps,baseline25mBps,volatilityExpansionRatio
    });
  }

  const grouped=new Map();
  for(const row of latestRows){
    const group=row.comparisonQuoteAsset;
    if(!grouped.has(group))grouped.set(group,[]);
    grouped.get(group).push(row);
  }
  const groupResults=[];
  const candidates=[];
  const observationOnlyCandidates=[];
  const discoveryCandidates=[...marketEvaluationResult.verifiedCandidates];
  const observationOnlyDiscoveryCandidates=[...marketEvaluationResult.observationOnlyCandidates];
  const warmingGroups=[];
  for(const [quoteUnit,rows] of grouped){
    if(rows.length<5){
      warmingGroups.push({quoteUnit,availableAssets:rows.length,requiredAssets:5,
        status:"warming_up",reason:"insufficient_fresh_aligned_minute_history"});
      continue;
    }
    const crossMedian=median(rows.map(row=>row.fifteenMinuteReturnBps));
    const crossMad=mad(rows.map(row=>row.fifteenMinuteReturnBps),crossMedian);
    const robustScale=Math.max(1,1.4826*(crossMad||0));
    for(const row of rows){
      row.relativeUnderperformanceBps=row.fifteenMinuteReturnBps-crossMedian;
      row.relativeZScore=row.relativeUnderperformanceBps/robustScale;
    }
    const liquidRows=rows.filter(row=>
      row.quoteBridgeReady!==false&&Number.isFinite(row.minimumDepthTop5Quote)&&
      row.spreadBps<=TABDEAL_LIVE_WATCH_POLICY.maximumSpreadBps&&
      row.bidDepthTop5Quote>=row.minimumDepthTop5Quote&&
      row.askDepthTop5Quote>=row.minimumDepthTop5Quote
    );
    const addDiscoveryCandidate=(row,family,signalStrengthBps)=>{
      const estimatedRoundTripFrictionBps=
        2*(Number(feeBpsPerOrder)+Number(slippageBpsPerOrder))+Number(row.spreadBps);
      const spreadGatePassed=row.spreadBps<=TABDEAL_LIVE_WATCH_POLICY.maximumSpreadBps;
      const bidDepthGatePassed=Number.isFinite(row.minimumDepthTop5Quote)&&
        row.bidDepthTop5Quote>=row.minimumDepthTop5Quote;
      const askDepthGatePassed=Number.isFinite(row.minimumDepthTop5Quote)&&
        row.askDepthTop5Quote>=row.minimumDepthTop5Quote;
      const quoteBridgeGatePassed=row.quoteBridgeReady!==false;
      const bookQualityGatePassed=quoteBridgeGatePassed&&spreadGatePassed&&bidDepthGatePassed&&askDepthGatePassed;
      const blockedReasons=[];
      if(!quoteBridgeGatePassed)blockedReasons.push("usdt_irt_bridge_unavailable_or_stale");
      if(!spreadGatePassed)blockedReasons.push("spread_above_discovery_gate");
      if(!bidDepthGatePassed)blockedReasons.push("bid_depth_below_discovery_gate");
      if(!askDepthGatePassed)blockedReasons.push("ask_depth_below_discovery_gate");
      const candidate={
        family,symbol:row.symbol,asset:row.asset,quoteUnit,
        quoteUnitVerified:row.quoteUnitVerified,
        classification:row.quoteUnitVerified
          ?"provisional_multi_family_watch_candidate":"observation_only_unverified_quote_unit",
        marketQualityStatus:bookQualityGatePassed?"book_quality_passed":"blocked_book_quality",
        executionReadiness:{
          freshBook:true,
          marketRulesReady:row.marketRulesReady===true,
          quoteBridgeReady:row.quoteBridgeReady!==false,
          spreadGatePassed,
          bidDepthGatePassed,
          askDepthGatePassed,
          bookQualityGatePassed,
          blockedReasons
        },
        signalStrengthBps:Number(signalStrengthBps),
        recentMoveToCostRatioHistoricalOnly:Number(signalStrengthBps)/Math.max(1,estimatedRoundTripFrictionBps),
        estimatedRoundTripFrictionBps,
        spreadBps:row.spreadBps,
        bidDepthTopFiveQuote:row.bidDepthTop5Quote,
        askDepthTopFiveQuote:row.askDepthTop5Quote,
        minimumDepthTopFiveQuote:row.minimumDepthTop5Quote,
        bidDepthTopFiveUsdtEquivalent:row.bidDepthEquivalentUsdt,
        askDepthTopFiveUsdtEquivalent:row.askDepthEquivalentUsdt,
        minimumDepthTopFiveUsdtEquivalent:TABDEAL_LIVE_WATCH_POLICY.minimumTopFiveDepthUsdt,
        oneMinuteReturnBps:row.oneMinuteReturnBps,
        fiveMinuteReturnBps:row.fiveMinuteReturnBps,
        fifteenMinuteReturnBps:row.fifteenMinuteReturnBps,
        thirtyMinuteReturnBps:row.thirtyMinuteReturnBps,
        sixtyMinuteReturnBps:row.sixtyMinuteReturnBps,
        breakoutAbove15mHighBps:row.breakoutAbove15mHighBps,
        volatilityExpansionRatio:row.volatilityExpansionRatio,
        signalBasis:"tabdeal_orderbook_mid_price_1m",
        requiresActualTradeTapeConfirmation:true,
        tradeAuthorized:false
      };
      if(row.quoteUnitVerified)discoveryCandidates.push(candidate);
      else observationOnlyDiscoveryCandidates.push(candidate);
    };
    // Discovery is deliberately broader than execution qualification. Keep
    // raw opportunities visible even when spread or top-five depth currently
    // blocks an entry; the candidate carries explicit blocker flags below.
    for(const row of rows){
      if(row.fifteenMinuteReturnBps>=TABDEAL_LIVE_WATCH_POLICY.minimumMomentum15mBps&&
         row.relativeZScore>=TABDEAL_LIVE_WATCH_POLICY.minimumRelativeZScore&&
         row.fiveMinuteReturnBps>0&&row.oneMinuteReturnBps>0){
        addDiscoveryCandidate(row,"cross_sectional_momentum",row.fifteenMinuteReturnBps);
      }
      if(Number.isFinite(row.sixtyMinuteReturnBps)&&
         row.sixtyMinuteReturnBps>=TABDEAL_LIVE_WATCH_POLICY.minimumTrend60mBps&&
         row.fifteenMinuteReturnBps>0&&row.fiveMinuteReturnBps>0){
        addDiscoveryCandidate(row,"multi_horizon_trend_continuation",row.sixtyMinuteReturnBps);
      }
      if(Number.isFinite(row.breakoutAbove15mHighBps)&&
         row.breakoutAbove15mHighBps>=TABDEAL_LIVE_WATCH_POLICY.minimumBreakoutBps&&
         row.fiveMinuteReturnBps>0&&row.fifteenMinuteReturnBps>0){
        addDiscoveryCandidate(row,"15m_midprice_breakout",row.breakoutAbove15mHighBps);
      }
      if(Number.isFinite(row.volatilityExpansionRatio)&&
         row.volatilityExpansionRatio>=TABDEAL_LIVE_WATCH_POLICY.minimumVolatilityExpansionRatio&&
         row.fiveMinuteReturnBps>0&&row.fifteenMinuteReturnBps>0){
        addDiscoveryCandidate(row,"volatility_expansion_momentum",row.volatility5mBps);
      }
    }
    if(liquidRows.length<2){
      groupResults.push({quoteUnit,availableAssets:rows.length,liquidAssets:liquidRows.length,
        crossSectionMedianReturnBps:crossMedian,candidate:null,
        status:"no_liquid_source_and_target_pair"});
      continue;
    }
    const strongest=[...liquidRows].sort((a,b)=>b.fifteenMinuteReturnBps-a.fifteenMinuteReturnBps)[0];
    const targets=liquidRows.filter(row=>
      row.asset!==strongest.asset&&
      row.relativeUnderperformanceBps<=-TABDEAL_LIVE_WATCH_POLICY.minimumRelativeUnderperformanceBps&&
      row.relativeZScore<=-TABDEAL_LIVE_WATCH_POLICY.minimumRelativeZScore&&
      row.oneMinuteReturnBps>0&&row.fiveMinuteReturnBps>0
    ).sort((a,b)=>a.relativeUnderperformanceBps-b.relativeUnderperformanceBps);
    const targetCandidates=targets.map(target=>{
      const costBps=2*(Number(feeBpsPerOrder)+Number(slippageBpsPerOrder))+
        Number(strongest.spreadBps)/2+Number(target.spreadBps)/2;
      return {
        sourceAsset:strongest.asset,sourceSymbol:strongest.symbol,
        targetAsset:target.asset,targetSymbol:target.symbol,
        quoteUnit,quoteUnitVerified:strongest.quoteUnitVerified&&target.quoteUnitVerified,
        classification:strongest.quoteUnitVerified&&target.quoteUnitVerified
          ?"verified_quote_watch_candidate":"observation_only_unverified_quote_unit",
        tradeAuthorized:false,
        relativeUnderperformanceBps:target.relativeUnderperformanceBps,
        relativeZScore:target.relativeZScore,
        oneMinuteReturnBps:target.oneMinuteReturnBps,
        fiveMinuteReturnBps:target.fiveMinuteReturnBps,
        fifteenMinuteReturnBps:target.fifteenMinuteReturnBps,
        estimatedSwitchFrictionBps:costBps,
        recentReturnGapBps:Number(strongest.fifteenMinuteReturnBps)-Number(target.fifteenMinuteReturnBps),
        recentRelativeGapIsHistoricalOnly:true,
        spreadBps:{source:strongest.spreadBps,target:target.spreadBps},
        topFiveDepth:{
          quoteUnit,
          sourceBid:strongest.bidDepthTop5Quote,sourceAsk:strongest.askDepthTop5Quote,
          targetBid:target.bidDepthTop5Quote,targetAsk:target.askDepthTop5Quote,
          minimumPerSide:Math.max(strongest.minimumDepthTop5Quote,target.minimumDepthTop5Quote)
        }
      };
    });
    const target=targetCandidates[0]||null;
    const groupSummary={
      quoteUnit,availableAssets:rows.length,liquidAssets:liquidRows.length,
      crossSectionMedianReturnBps:crossMedian,
      strongestIllustrativeSource:strongest.asset,
      status:targetCandidates.length
        ?(strongest.quoteUnitVerified&&targetCandidates.some(row=>row.quoteUnitVerified)
          ?"provisional_relative_value_watch_candidate":"observation_only_unverified_quote_unit")
        :"no_provisional_relative_value_candidate",
      candidate:target,
      candidates:targetCandidates
    };
    for(const candidate of targetCandidates){
      if(candidate.quoteUnitVerified)candidates.push(candidate);
      else observationOnlyCandidates.push(candidate);
    }
    groupResults.push(groupSummary);
  }
  candidates.sort((a,b)=>a.relativeUnderperformanceBps-b.relativeUnderperformanceBps);
  discoveryCandidates.sort((a,b)=>
    b.recentMoveToCostRatioHistoricalOnly-a.recentMoveToCostRatioHistoricalOnly||
    a.symbol.localeCompare(b.symbol)||a.family.localeCompare(b.family)
  );
  observationOnlyDiscoveryCandidates.sort((a,b)=>
    b.recentMoveToCostRatioHistoricalOnly-a.recentMoveToCostRatioHistoricalOnly||
    a.symbol.localeCompare(b.symbol)||a.family.localeCompare(b.family)
  );
  const boundedDiscovery=allocateTabdealDiscoveryCandidatesByQuoteAsset(
    discoveryCandidates,{maximumCandidates:TABDEAL_LIVE_WATCH_POLICY.maximumDiscoveryCandidates});
  const boundedObservationOnlyDiscovery=allocateTabdealDiscoveryCandidatesByQuoteAsset(
    observationOnlyDiscoveryCandidates,{maximumCandidates:TABDEAL_LIVE_WATCH_POLICY.maximumDiscoveryCandidates});
  const discoveryCandidateQuoteCounts=boundedDiscovery.reduce((counts,row)=>{
    const quote=String(row.quoteUnit||"UNKNOWN").toUpperCase();
    counts[quote]=(counts[quote]||0)+1;
    return counts;
  },{});
  const discoveryCandidateMarketQualityCounts={
    bookQualityPassed:boundedDiscovery.filter(row=>row.executionReadiness?.bookQualityGatePassed===true).length,
    blockedByBookQuality:boundedDiscovery.filter(row=>row.executionReadiness?.bookQualityGatePassed!==true).length
  };
  const primary=candidates[0]||null;
  const anyWarm=groupResults.length>0;
  return {
    status:primary?"provisional_relative_value_watch_candidate":
      boundedDiscovery.length?"provisional_multi_family_watch_candidates":
      observationOnlyCandidates.length||boundedObservationOnlyDiscovery.length?"observation_only_candidates":
      anyWarm?"no_provisional_relative_value_candidate":"warming_up",
    availableAssets:latestRows.length,
    evaluatedMarketCount:marketEvaluations.length,
    marketsWithUsablePriceAction:marketEvaluations.filter(row=>Number.isFinite(row.metrics?.oneMinuteReturnBps)).length,
    marketsWithSignalCandidates:marketEvaluations.filter(row=>row.signalFamilies.length>0).length,
    marketsAwaitingHistory:marketEvaluations.filter(row=>row.status==="awaiting_market_history"||row.status==="history_warming_up").length,
    marketsWithBlockedQuality:marketEvaluations.filter(row=>row.marketQualityStatus!=="book_quality_passed").length,
    requiredAssetsPerQuoteGroup:5,
    crossSectionMedianReturnBps:groupResults.length===1?groupResults[0].crossSectionMedianReturnBps:null,
    strongestIllustrativeSource:primary?.sourceAsset??null,
    candidate:primary,
    candidates,
    observationOnlyCandidates,
    discoveryCandidateCount:boundedDiscovery.length,
    discoveryCandidateQuoteCounts,
    discoveryCandidateMarketQualityCounts,
    observationOnlyDiscoveryCandidateCount:boundedObservationOnlyDiscovery.length,
    discoveryCandidates:boundedDiscovery,
    observationOnlyDiscoveryCandidates:boundedObservationOnlyDiscovery,
    quoteGroups:groupResults.concat(warmingGroups),
    historyReadiness,
    // Keep every fresh, market-rule-ready asset in the watch report. A top-N
    // summary can be derived by consumers, but must not hide valid candidates.
    assets:latestRows.sort((a,b)=>
      a.comparisonQuoteAsset.localeCompare(b.comparisonQuoteAsset)||
      a.relativeUnderperformanceBps-b.relativeUnderperformanceBps
    ),
    marketEvaluations,
    evaluationCoverage:{
      inputMarketCount:markets.length,
      evaluatedMarketCount:marketEvaluations.length,
      complete:marketEvaluations.length===markets.length,
      marketsWithSignals:marketEvaluations.filter(row=>row.signalFamilies.length>0).length,
      marketsWaitingForHistory:marketEvaluations.filter(row=>row.status==="awaiting_market_history"||row.status==="history_warming_up").length,
      marketsWithStaleOrMissingBooks:marketEvaluations.filter(row=>row.executionReadiness.freshBook!==true).length,
      marketsWithIncompleteRules:marketEvaluations.filter(row=>row.executionReadiness.marketRulesReady!==true).length,
      observationOnlyUnverifiedQuoteMarkets:marketEvaluations.filter(row=>row.quoteUnitVerified!==true).length
    },
    feeAssumptionBpsPerOrder:Number(feeBpsPerOrder),
    slippageAssumptionBpsPerOrder:Number(slippageBpsPerOrder),
    tradeAuthorized:false,
    statusLimitations:[
      "This is a watch candidate, not an expected-profit forecast.",
      "Relative performance is compared only within a common quote-asset group; IRT is never joined to USDT or BTC prices.",
      "Tabdeal IRT quote prices are Iranian Toman; the live USDTIRT midpoint is used only to normalize IRT order-book depth to USDT-equivalent liquidity.",
      "Public market discovery never reads or publishes account balances. The owner has confirmed successful real BUY and SELL on the previously used Spot order path; available IRT funding and pair-specific order filters remain separate checks.",
      "The configured commission assumption is 40 bps per side; symbol-specific fee overrides, spread, partial fills and slippage remain additional costs that must be measured.",
      "The Spot depth stream snapshot/delta semantics have not been independently confirmed by Tabdeal; therefore streamed books are discovery evidence, not execution-grade order books.",
      "The deployed Worker Paper ledger is still USDT-only. IRT candidates must remain out of that ledger until an independent Toman-denominated Paper ledger and execution-grade capture path are deployed.",
      "Multi-family candidates are based on one-minute order-book midpoint bars, not executed trades; their move-to-cost ratios are historical window diagnostics, not expected returns.",
      "Each multi-family candidate requires a fresh Tabdeal trade-tape confirmation and execution-grade local book reconciliation before any Paper or live qualification.",
      "Every valid exchangeInfo market row is retained in marketEvaluations, including inactive/non-Spot, unknown-quote, warming, stale-book and incomplete-rule rows; blockers annotate rather than erase the market.",
      "Permissive micro-momentum and early-recovery triggers are watch-only signals. They are intentionally more sensitive than trade qualification and must be confirmed by executed trades and actual costs.",
      "Wide spreads, thin two-sided depth and a missing/stale USDTIRT bridge are retained as explicit discovery blockers; they prevent execution qualification and never authorize an order.",
      "The 60-minute and breakout families require sufficient uninterrupted rolling history; they remain unavailable during warm-up.",
      "A live switch requires a separate two-leg execution preflight and order reconciliation."
    ]
  };
}

export function buildTabdealPointInTimeMarketSnapshot({
  universe,markets,stats,state,evaluation=null,nowMs=Date.now(),captureId,
  maxBookAgeMs=8_000
}={}) {
  if(!isRecord(universe)||!Array.isArray(markets)||!isRecord(stats)||!isRecord(state)||
     !Number.isSafeInteger(nowMs)||nowMs<=0||
     typeof captureId!=="string"||!captureId.trim()||captureId.length>200||
     !Number.isSafeInteger(maxBookAgeMs)||maxBookAgeMs<1) {
    fail("tabdeal_point_in_time_snapshot_input_invalid");
  }
  const bySymbol=stats.bySymbol||{};
  const finiteOrNull=value=>value!==null&&value!==undefined&&value!==""&&Number.isFinite(Number(value))
    ?Number(value):null;
  const snapshotMarkets=markets.map(market=>{
    if(!isRecord(market)||typeof market.symbol!=="string")fail("tabdeal_point_in_time_market_invalid");
    const symbol=market.symbol.toUpperCase();
    const book=state.latestBooks?.[symbol]||null;
    const observed=finiteOrNull(book?.receivedAtMs);
    const ageMs=observed!==null?nowMs-observed:null;
    const bookFresh=book!==null&&Number.isFinite(ageMs)&&ageMs>=0&&ageMs<=maxBookAgeMs;
    const symbolStats=bySymbol[symbol]||{};
    const sequenceFields=[...new Set(Array.isArray(symbolStats.sequenceFields)?symbolStats.sequenceFields:[])].sort();
    return {
      symbol,baseAsset:market.baseAsset,quoteAsset:market.quoteAsset,
      marketStatus:market.status,
      isSpotTradingAllowed:market.isSpotTradingAllowed===true,
      spotPermission:market.spotPermission===true,
      active:market.active===true,
      quoteUnitVerified:market.quoteUnitVerified===true,
      minQty:market.minQty??null,maxQty:market.maxQty??null,
      stepSize:market.stepSize??null,minNotional:market.minNotional??null,
      tickSize:market.tickSize??null,
      marketRulesReady:market.marketRulesReady===true,
      marketOrderRulesReady:market.marketOrderRulesReady===true,
      duplicateSymbolMetadata:market.duplicateSymbolMetadata===true,
      evaluationIncluded:true,
      evaluationBlockers:Array.isArray(market.evaluationBlockers)?market.evaluationBlockers:[],
      selectedForWatch:market.watchEligible===true,
      bookEvidence:book?{
        eventTimeMs:book.eventTimeMs!==null&&book.eventTimeMs!==undefined&&Number.isSafeInteger(Number(book.eventTimeMs))?Number(book.eventTimeMs):null,
        receivedAtMs:book.receivedAtMs!==null&&book.receivedAtMs!==undefined&&Number.isSafeInteger(Number(book.receivedAtMs))?Number(book.receivedAtMs):null,
        ageMs,bookFresh,
        bestBid:finiteOrNull(book.bestBid),
        bestAsk:finiteOrNull(book.bestAsk),
        midPrice:finiteOrNull(book.midPrice),
        spreadBps:finiteOrNull(book.spreadBps),
        bidDepthTop5Quote:finiteOrNull(book.bidDepthTop5Quote),
        askDepthTop5Quote:finiteOrNull(book.askDepthTop5Quote),
        bidLevelCount:Number.isSafeInteger(Number(book.bidLevelCount))?Number(book.bidLevelCount):null,
        askLevelCount:Number.isSafeInteger(Number(book.askLevelCount))?Number(book.askLevelCount):null,
        eventLagMs:finiteOrNull(book.eventLagMs),
        sequenceFieldsObserved:sequenceFields,
        sequenceSemanticsVerified:false,
        executionGrade:false
      }:null,
      updatesObserved:Number(symbolStats.updateCount)||0,
      lastEventAtMs:symbolStats.lastEventAtMs!==null&&symbolStats.lastEventAtMs!==undefined&&Number.isSafeInteger(Number(symbolStats.lastEventAtMs))?Number(symbolStats.lastEventAtMs):null
    };
  });
  const cleanCandidate=row=>({
    sourceSymbol:row.sourceSymbol??null,sourceAsset:row.sourceAsset??null,
    targetSymbol:row.targetSymbol??null,targetAsset:row.targetAsset??null,
    quoteUnit:row.quoteUnit??null,quoteUnitVerified:row.quoteUnitVerified===true,
    classification:row.classification??null,tradeAuthorized:false,
    relativeUnderperformanceBps:finite(row.relativeUnderperformanceBps)?Number(row.relativeUnderperformanceBps):null,
    relativeZScore:finite(row.relativeZScore)?Number(row.relativeZScore):null,
    estimatedSwitchFrictionBps:finite(row.estimatedSwitchFrictionBps)?Number(row.estimatedSwitchFrictionBps):null,
    spreadBps:row.spreadBps??null,topFiveDepth:row.topFiveDepth??null
  });
  const cleanMarketEvaluation=row=>({
    symbol:row.symbol??null,asset:row.asset??null,baseAsset:row.baseAsset??null,
    quoteAsset:row.quoteAsset??null,quoteUnit:row.quoteUnit??null,
    quoteUnitVerified:row.quoteUnitVerified===true,
    status:row.status??"unknown",evaluationIncluded:row.evaluationIncluded===true,
    watchEligible:row.watchEligible===true,marketStatus:row.marketStatus??null,
    activeSpot:row.activeSpot===true,duplicateSymbolMetadata:row.duplicateSymbolMetadata===true,
    historyBarCount:Number(row.historyBarCount)||0,alignedBarCount:Number(row.alignedBarCount)||0,
    contiguousAlignedBars:Number(row.contiguousAlignedBars)||0,
    latestPrice:finiteOrNull(row.latestPrice),latestBarAgeMs:finiteOrNull(row.latestBarAgeMs),
    bookAgeMs:finiteOrNull(row.bookAgeMs),spreadBps:finiteOrNull(row.spreadBps),
    bidDepthTop5Quote:finiteOrNull(row.bidDepthTop5Quote),
    askDepthTop5Quote:finiteOrNull(row.askDepthTop5Quote),
    minimumDepthTop5Quote:finiteOrNull(row.minimumDepthTop5Quote),
    marketRulesReady:row.marketRulesReady===true,marketOrderRulesReady:row.marketOrderRulesReady===true,
    metrics:isRecord(row.metrics)?{
      oneMinuteReturnBps:finiteOrNull(row.metrics.oneMinuteReturnBps),
      fiveMinuteReturnBps:finiteOrNull(row.metrics.fiveMinuteReturnBps),
      fifteenMinuteReturnBps:finiteOrNull(row.metrics.fifteenMinuteReturnBps),
      thirtyMinuteReturnBps:finiteOrNull(row.metrics.thirtyMinuteReturnBps),
      sixtyMinuteReturnBps:finiteOrNull(row.metrics.sixtyMinuteReturnBps),
      fiveMinuteBreakoutBps:finiteOrNull(row.metrics.fiveMinuteBreakoutBps),
      volatilityExpansionRatio:finiteOrNull(row.metrics.volatilityExpansionRatio)
    }:null,
    signalFamilies:Array.isArray(row.signalFamilies)?row.signalFamilies:[],
    blockers:Array.isArray(row.blockers)?row.blockers:[],
    marketQualityStatus:row.marketQualityStatus??null,
    tradeAuthorized:false
  });
  const cleanDiscoveryCandidate=row=>({
    family:row.family??null,symbol:row.symbol??null,asset:row.asset??null,
    quoteUnit:row.quoteUnit??null,quoteUnitVerified:row.quoteUnitVerified===true,
    classification:row.classification??null,
    marketQualityStatus:row.marketQualityStatus??null,
    executionReadiness:isRecord(row.executionReadiness)?{
      freshBook:row.executionReadiness.freshBook===true,
      marketRulesReady:row.executionReadiness.marketRulesReady===true,
      quoteBridgeReady:row.executionReadiness.quoteBridgeReady===true,
      spreadGatePassed:row.executionReadiness.spreadGatePassed===true,
      bidDepthGatePassed:row.executionReadiness.bidDepthGatePassed===true,
      askDepthGatePassed:row.executionReadiness.askDepthGatePassed===true,
      bookQualityGatePassed:row.executionReadiness.bookQualityGatePassed===true,
      blockedReasons:Array.isArray(row.executionReadiness.blockedReasons)
        ?row.executionReadiness.blockedReasons.slice(0,8):[]
    }:null,
    signalStrengthBps:finiteOrNull(row.signalStrengthBps),
    recentMoveToCostRatioHistoricalOnly:finiteOrNull(row.recentMoveToCostRatioHistoricalOnly),
    estimatedRoundTripFrictionBps:finiteOrNull(row.estimatedRoundTripFrictionBps),
    oneMinuteReturnBps:finiteOrNull(row.oneMinuteReturnBps),
    fiveMinuteReturnBps:finiteOrNull(row.fiveMinuteReturnBps),
    fifteenMinuteReturnBps:finiteOrNull(row.fifteenMinuteReturnBps),
    thirtyMinuteReturnBps:finiteOrNull(row.thirtyMinuteReturnBps),
    sixtyMinuteReturnBps:finiteOrNull(row.sixtyMinuteReturnBps),
    breakoutAbove15mHighBps:finiteOrNull(row.breakoutAbove15mHighBps),
    volatilityExpansionRatio:finiteOrNull(row.volatilityExpansionRatio),
    signalBasis:"tabdeal_orderbook_mid_price_1m",
    requiresActualTradeTapeConfirmation:true,
    tradeAuthorized:false
  });
  return {
    schemaVersion:1,
    snapshotType:"TABDEAL_POINT_IN_TIME_SPOT_UNIVERSE",
    captureId,
    capturedAt:new Date(nowMs).toISOString(),
    source:{
      venue:"tabdeal",endpoint:"/r/api/v1/exchangeInfo",
      bookStream:TABDEAL_LIVE_WATCH_POLICY.websocketUrl,
      bookTopic:"symbol@depth@2000ms",
      sourceTermsReviewRequiredForReuse:true,
      orderBookSequenceSemanticsVerified:false
    },
    coverage:{
      totalExchangeInfoMarkets:Number(universe.totalExchangeInfoMarkets)||0,
      totalEvaluationMarkets:Number(universe.totalEvaluationMarkets)||markets.length,
      distinctBaseAssetCount:Number(universe.distinctBaseAssetCount)||0,
      distinctQuoteAssetCount:Number(universe.distinctQuoteAssetCount)||0,
      distinctCurrencyCount:Number(universe.distinctCurrencyCount)||0,
      activeSupportedSpotMarkets:Number(universe.activeSupportedSpotMarkets)||0,
      selectedMarketCount:Number(universe.selectedMarketCount)||0,
      omittedBySafetyCap:Number(universe.omittedBySafetyCap)||0,
      completeSelectedUniverse:Number(universe.omittedBySafetyCap||0)===0&&
        Number(universe.selectedMarketCount)===Number(universe.activeSupportedSpotMarkets),
      evaluationMarketCount:markets.length,
      completeEvaluationUniverse:markets.length===Number(universe.totalEvaluationMarkets),
      currencies:Array.isArray(universe.currencies)?universe.currencies:[],
      quoteAssets:Array.isArray(universe.quoteAssets)?universe.quoteAssets:[],
      unverifiedQuoteAssets:Array.isArray(universe.unverifiedQuoteAssets)?universe.unverifiedQuoteAssets:[],
      excluded:universe.excluded??{}
    },
        evaluation:evaluation?{
      status:evaluation.status??"unknown",
      availableAssets:Number(evaluation.availableAssets)||0,
      evaluatedMarketCount:Number(evaluation.evaluatedMarketCount)||0,
      evaluationCoverage:evaluation.evaluationCoverage??null,
      marketEvaluationCount:Array.isArray(evaluation.marketEvaluations)?evaluation.marketEvaluations.length:0,
      marketEvaluations:Array.isArray(evaluation.marketEvaluations)
        ?evaluation.marketEvaluations.map(cleanMarketEvaluation):[],
      candidateCount:Array.isArray(evaluation.candidates)?evaluation.candidates.length:0,
      observationOnlyCandidateCount:Array.isArray(evaluation.observationOnlyCandidates)
        ?evaluation.observationOnlyCandidates.length:0,
      candidates:Array.isArray(evaluation.candidates)?evaluation.candidates.map(cleanCandidate):[],
      observationOnlyCandidates:Array.isArray(evaluation.observationOnlyCandidates)
        ?evaluation.observationOnlyCandidates.map(cleanCandidate):[],
      discoveryCandidateCount:Array.isArray(evaluation.discoveryCandidates)
        ?evaluation.discoveryCandidates.length:0,
      observationOnlyDiscoveryCandidateCount:Array.isArray(evaluation.observationOnlyDiscoveryCandidates)
        ?evaluation.observationOnlyDiscoveryCandidates.length:0,
      discoveryCandidates:Array.isArray(evaluation.discoveryCandidates)
        ?evaluation.discoveryCandidates.map(cleanDiscoveryCandidate):[],
      discoveryCandidateQuoteCounts:isRecord(evaluation.discoveryCandidateQuoteCounts)
        ?evaluation.discoveryCandidateQuoteCounts:{},
      discoveryCandidateMarketQualityCounts:isRecord(evaluation.discoveryCandidateMarketQualityCounts)
        ?evaluation.discoveryCandidateMarketQualityCounts:{},
      observationOnlyDiscoveryCandidates:Array.isArray(evaluation.observationOnlyDiscoveryCandidates)
        ?evaluation.observationOnlyDiscoveryCandidates.map(cleanDiscoveryCandidate):[],
      historyReadiness:evaluation.historyReadiness??null,
      tradeAuthorized:false
    }:null,
    marketCount:snapshotMarkets.length,
    markets:snapshotMarkets
  };
}

export function summarizeTabdealLiveWatch({
  universe,stats,state,nowMs=Date.now(),durationMs=0,mode="probe"
}={}) {
  if(!isRecord(universe)||!isRecord(stats)||!isRecord(state)||!Number.isSafeInteger(nowMs)) {
    fail("tabdeal_live_watch_summary_input_invalid");
  }
  const symbolStats=universe.markets.map(market=>{
    const row=stats.bySymbol?.[market.symbol]||{};
    const book=state.latestBooks?.[market.symbol]||null;
    return {
      symbol:market.symbol,baseAsset:market.baseAsset,quoteAsset:market.quoteAsset,
      updateCount:Number(row.updateCount)||0,
      lastEventAt:row.lastEventAtMs?new Date(row.lastEventAtMs).toISOString():null,
      meanEventLagMs:Number(row.eventLagMsCount)?Number(row.eventLagMsSum)/Number(row.eventLagMsCount):null,
      latestSpreadBps:book?.spreadBps??null,
      latestBidDepthTop5Quote:book?.bidDepthTop5Quote??null,
      latestAskDepthTop5Quote:book?.askDepthTop5Quote??null,
      sequenceFieldsObserved:[...new Set(row.sequenceFields||[])].sort()
    };
  });
  const active=symbolStats.filter(row=>row.updateCount>0);
  return {
    schemaVersion:1,reportType:"TABDEAL_CONTINUOUS_SPOT_MARKET_WATCH",
    mode,generatedAt:new Date(nowMs).toISOString(),durationMs,
    source:{websocketUrl:TABDEAL_LIVE_WATCH_POLICY.websocketUrl,
      topic:"symbol@depth@2000ms",updateCadenceMs:2000,
      quoteAssets:TABDEAL_LIVE_WATCH_POLICY.allowedQuoteAssets,
      bookSemantics:"unverified_snapshot_or_delta"},
    universe:universe.universe,
    connectionStats:{
      connectionsOpened:Number(stats.connectionsOpened)||0,
      reconnects:Number(stats.reconnects)||0,
      subscriptionAcks:Number(stats.subscriptionAcks)||0,
      subscriptionAcceptedSymbols:Number(stats.subscriptionAcceptedSymbols)||0,
      subscriptionRejectedSymbols:Number(stats.subscriptionRejectedSymbols)||0,
      subscriptionRejections:Number(stats.subscriptionRejections)||0,
      receivedMessages:Number(stats.receivedMessages)||0,
      invalidMessages:Number(stats.invalidMessages)||0,
      ignoredMessages:Number(stats.ignoredMessages)||0,
      distinctSymbolsWithUpdates:active.length,
      symbolsWithoutUpdates:symbolStats.filter(row=>row.updateCount===0).map(row=>row.symbol),
      averageEventLagMs:Number(stats.eventLagCount)?Number(stats.eventLagSum)/Number(stats.eventLagCount):null,
      maxAbsoluteEventLagMs:Number(stats.maxAbsoluteEventLagMs)||0
    },
    symbolStats,
    history:{
      retainedBarsPerSymbol:TABDEAL_LIVE_WATCH_POLICY.retainedBars,
      symbolsWithMinuteHistory:Object.keys(state.barsBySymbol||{}).length,
      restoredSymbols:Number(state.historyRestoredSymbols)||0,
      readiness:buildHistoryReadiness({markets:universe.evaluationMarkets||universe.markets,state,nowMs})
    },
    safety:{publicWebsocketOnly:true,privateCredentialsUsed:false,accountDataRead:false,
      privateEndpointsUsed:false,exchangeOrdersPlaced:0,fundsMoved:false,
      liveTradingEnabled:false,leverageUsed:false,shortSellingUsed:false}
  };
}

export const tabdealLiveWatchInternals=Object.freeze({
  median,mad,parseLevels
});

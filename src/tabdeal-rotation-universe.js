export const TABDEAL_ROTATION_UNIVERSE_POLICY = Object.freeze({
  quoteAsset: "USDT",
  maximumObservationMarkets: 1200,
  maximumHistoryMarkets: 400,
  excludedBaseAssets: Object.freeze([
    "USDT", "USDC", "BUSD", "FDUSD", "TUSD", "USDP", "DAI", "USDE",
    "USDD", "UST", "USTC", "EUR", "TRY", "BRL", "GBP", "AUD"
  ]),
  leveragedSuffixes: Object.freeze([
    "UP", "DOWN", "BULL", "BEAR", "2L", "2S", "3L", "3S", "5L", "5S"
  ])
});

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;

function hasSpotPermission(market) {
  const sets = market?.permissionSets;
  if (Array.isArray(sets) && sets.length > 0) {
    // Each permission set is an AND requirement; permissions within a set
    // are OR alternatives. For public Spot market-data eligibility, the symbol
    // must have a set that includes SPOT. Any additional account-group set is
    // an account-order restriction, not evidence that the instrument is non-Spot.
    return sets.some(group => Array.isArray(group) && group.includes("SPOT"));
  }
  return Array.isArray(market?.permissions) && market.permissions.includes("SPOT");
}

function indexMarkets(rows, provider) {
  if (!Array.isArray(rows)) throw new Error("rotation_universe_" + provider + "_markets_invalid");
  const bySymbol = new Map();
  const duplicates = new Set();
  for (const row of rows) {
    if (!record(row) || typeof row.symbol !== "string") continue;
    const symbol = row.symbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,30}$/.test(symbol)) continue;
    if (bySymbol.has(symbol)) duplicates.add(symbol);
    else bySymbol.set(symbol, row);
  }
  return { bySymbol, duplicates };
}

function filterByType(market, type) {
  return Array.isArray(market.filters)
    ? market.filters.find(row => record(row) && row.filterType === type) || null
    : null;
}

function marketRules(market) {
  const lot = filterByType(market, "LOT_SIZE");
  const notional = filterByType(market, "MIN_NOTIONAL") || filterByType(market, "NOTIONAL");
  const price = filterByType(market, "PRICE_FILTER");
  const rules = {
    minQty: lot?.minQty ?? null,
    maxQty: lot?.maxQty ?? null,
    stepSize: lot?.stepSize ?? null,
    minNotional: notional?.minNotional ?? null,
    tickSize: price?.tickSize ?? null
  };
  return {
    ...rules,
    ready: positive(rules.minQty) && positive(rules.stepSize) &&
      positive(rules.minNotional) && positive(rules.tickSize)
  };
}

function isLeveragedOrExcludedBase(baseAsset) {
  const base = String(baseAsset || "").toUpperCase();
  if (TABDEAL_ROTATION_UNIVERSE_POLICY.excludedBaseAssets.includes(base)) return true;
  return TABDEAL_ROTATION_UNIVERSE_POLICY.leveragedSuffixes.some(suffix => base.endsWith(suffix));
}

/**
 * Tabdeal is authoritative for local market coverage. Binance is optional
 * historical-candle enrichment only; it never gates or ranks local markets.
 */
export function buildTabdealRotationUniverse({tabdealExchangeInfo,binanceExchangeInfo=null,
  binanceTickers24h=null,maximumMarkets=TABDEAL_ROTATION_UNIVERSE_POLICY.maximumObservationMarkets}={}) {
  if(!Number.isSafeInteger(maximumMarkets)||maximumMarkets<1||
     maximumMarkets>TABDEAL_ROTATION_UNIVERSE_POLICY.maximumObservationMarkets)
    throw new Error("rotation_universe_policy_invalid");
  const tabdeal=indexMarkets(tabdealExchangeInfo,"tabdeal");
  const binanceRows=record(binanceExchangeInfo)&&Array.isArray(binanceExchangeInfo.symbols)?binanceExchangeInfo.symbols:[];
  const binance=indexMarkets(binanceRows,"binance"),tickers=new Map();
  if(Array.isArray(binanceTickers24h))for(const t of binanceTickers24h){
    if(record(t)&&typeof t.symbol==="string"&&!tickers.has(t.symbol.trim().toUpperCase()))
      tickers.set(t.symbol.trim().toUpperCase(),t);
  }
  const excluded={inactiveOrNonSpot:0,unsupportedQuote:0,excludedBaseAsset:0,invalidMarketRules:0,duplicateMetadata:0,incompleteMarketRules:0};
  const eligible=[];
  for(const symbol of [...tabdeal.bySymbol.keys()].sort()){
    const local=tabdeal.bySymbol.get(symbol);
    if(local.status!=="TRADING"||local.isSpotTradingAllowed!==true||!hasSpotPermission(local)){excluded.inactiveOrNonSpot++;continue;}
    const quoteAsset=String(local.quoteAsset||"").toUpperCase();
    if(quoteAsset!==TABDEAL_ROTATION_UNIVERSE_POLICY.quoteAsset){excluded.unsupportedQuote++;continue;}
    if(tabdeal.duplicates.has(symbol)){excluded.duplicateMetadata++;continue;}
    const baseAsset=String(local.baseAsset||"").toUpperCase();
    if(!/^[A-Z0-9]{2,20}$/.test(baseAsset)||isLeveragedOrExcludedBase(baseAsset)){excluded.excludedBaseAsset++;continue;}
    const rules=marketRules(local);
    // Incomplete order filters disqualify an instrument from order planning,
    // not from public observation. Preserve it in the local market universe.
    if(!rules.ready)excluded.incompleteMarketRules++;
    const remote=binance.bySymbol.get(symbol);
    const binanceHistoryAvailable=Boolean(remote&&remote.status==="TRADING"&&remote.isSpotTradingAllowed===true&&
      hasSpotPermission(remote)&&String(remote.quoteAsset||"").toUpperCase()===quoteAsset&&
      String(remote.baseAsset||"").toUpperCase()===baseAsset);
    const ticker=tickers.get(symbol);
    eligible.push({symbol,baseAsset,quoteAsset,quoteUnit:quoteAsset,marketRules:rules,
      marketRulesReady:rules.ready,marketDataEligible:true,
      tabdealMarketStatus:local.status,binanceHistoryAvailable,
      binanceQuoteVolumeUsdt:positive(ticker?.quoteVolume)?Number(ticker.quoteVolume):null,
      binanceTradeCount24h:Number.isSafeInteger(Number(ticker?.count))?Number(ticker.count):null});
  }
  eligible.sort((a,b)=>a.symbol.localeCompare(b.symbol));
  const coverageComplete=eligible.length<=maximumMarkets,selected=eligible.slice(0,maximumMarkets);
  return {schemaVersion:3,generatedAt:new Date().toISOString(),status:coverageComplete?"complete":"capacity_exceeded",
    quoteAsset:TABDEAL_ROTATION_UNIVERSE_POLICY.quoteAsset,maximumMarkets,
    eligibleBeforeCap:eligible.length,selectedMarketCount:selected.length,
    omittedBySafetyCap:Math.max(0,eligible.length-selected.length),coverageComplete,
    marketRulesReadyCount:selected.filter(x=>x.marketRulesReady).length,
    marketRulesIncompleteCount:selected.filter(x=>!x.marketRulesReady).length,
    binanceHistoryEligibleCount:selected.filter(x=>x.binanceHistoryAvailable).length,
    tradeAuthorized:false,markets:selected,excluded,
    limitations:["Tabdeal active Spot USDT metadata determines observation-universe membership. Incomplete order filters remain visible for research but are not order-ready.",
      "Binance is optional historical candle enrichment; its listing or turnover never determines local eligibility or ranking.",
      "All executable prices and order-book evidence must come from Tabdeal.",
      "IRT and other non-USDT quotes remain separate; IRT is observation-only until its denomination and settlement semantics are verified.",
      "Markets beyond the safety cap are omitted and coverageComplete is false."],
    safety:{publicMarketMetadataOnly:true,privateCredentialsUsed:false,accountDataRead:false,ordersPlaced:0,fundsMoved:false,liveTradingEnabled:false}};
}

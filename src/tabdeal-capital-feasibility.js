const finiteNumber = value => value !== null && value !== undefined &&
  value !== "" && Number.isFinite(Number(value));
const positiveNumber = value => finiteNumber(value) && Number(value) > 0;
const round = value => Number(Number(value).toFixed(8));

export const TABDEAL_MICROCAPITAL_FEASIBILITY_POLICY = Object.freeze({
  maxGrossExposurePctEquity: 20,
  assumedFeeBpsPerSide: 40,
  referenceNotionalIrt: 75_000,
  maximumTicketIrt: 93_750,
  quoteAssets: Object.freeze(["USDT", "IRT"])
});

function minimumSpotNotional(exchangeInfo, quoteAsset) {
  if (!Array.isArray(exchangeInfo)) return null;
  const rows = [];
  for (const market of exchangeInfo) {
    if (!market || typeof market !== "object" || Array.isArray(market)) continue;
    if (String(market.quoteAsset ?? "").trim().toUpperCase() !== quoteAsset) continue;
    if (String(market.status ?? "").trim().toUpperCase() !== "TRADING" ||
        market.isSpotTradingAllowed !== true ||
        !Array.isArray(market.permissions) || !market.permissions.includes("SPOT") ||
        !Array.isArray(market.filters)) continue;
    const filter = market.filters.find(item =>
      item && typeof item === "object" &&
      ["MIN_NOTIONAL", "NOTIONAL"].includes(String(item.filterType ?? "").toUpperCase()) &&
      positiveNumber(item.minNotional)
    );
    if (!filter) continue;
    rows.push({symbol:String(market.symbol ?? "").trim().toUpperCase(),
      minNotional:Number(filter.minNotional)});
  }
  rows.sort((a,b)=>a.minNotional-b.minNotional || a.symbol.localeCompare(b.symbol));
  if (!rows.length) return null;
  const minimum = rows[0].minNotional;
  return {
    minNotional:minimum,
    sampleSymbols:rows.filter(row=>row.minNotional===minimum).slice(0,5).map(row=>row.symbol),
    eligibleSpotMarketCount:rows.length
  };
}

/**
 * Capital-only feasibility diagnostic. It does not assess strategy edge,
 * order-book quality, account permissions, open orders, or live readiness.
 * Only authenticated Spot free quote balance is used; Funding is never added.
 */
export function assessTabdealMicroCapitalFeasibility({
  spotBalances,
  exchangeInfo,
  nowMs = Date.now(),
  policy = TABDEAL_MICROCAPITAL_FEASIBILITY_POLICY
} = {}) {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0 ||
      !spotBalances || typeof spotBalances !== "object" ||
      !Array.isArray(exchangeInfo)) {
    return {
      status:"unavailable",
      reason:"capital_feasibility_inputs_missing_or_invalid",
      execution:{capitalOnlyCheck:true,tradeApproved:false,ordersSubmitted:false,fundsMoved:false}
    };
  }
  const assets = {};
  const feeRate = Number(policy.assumedFeeBpsPerSide) / 10_000;
  const exposureRate = Number(policy.maxGrossExposurePctEquity) / 100;
  if (!positiveNumber(feeRate) || !positiveNumber(exposureRate) || exposureRate > 1) {
    return {status:"unavailable",reason:"capital_feasibility_policy_invalid",
      execution:{capitalOnlyCheck:true,tradeApproved:false,ordersSubmitted:false,fundsMoved:false}};
  }
  for (const quoteAsset of policy.quoteAssets) {
    const quoteUnit = quoteAsset === "IRT" ? "TOMAN" : "USDT";
    const balance = spotBalances[quoteAsset];
    const marketMinimum = minimumSpotNotional(exchangeInfo, quoteAsset);
    if (!balance || balance.status !== "verified" || !finiteNumber(balance.free) ||
        Number(balance.free) < 0 || !marketMinimum) {
      assets[quoteAsset] = {
        status:"unavailable",
        quoteUnit,
        balanceStatus:balance?.status ?? "missing",
        marketMinimumAvailable:Boolean(marketMinimum),
        reason:!marketMinimum ? "no_active_spot_market_minimum_verified" :
          "spot_free_quote_balance_not_verified",
        tradeApproved:false
      };
      continue;
    }
    const freeQuote = Number(balance.free);
    const maximumGrossExposure = freeQuote * exposureRate;
    const maximumAffordableNotional = freeQuote / (1 + feeRate);
    const maximumPermittedNotional = Math.min(maximumGrossExposure, maximumAffordableNotional);
    const minimumOrderFee = marketMinimum.minNotional * feeRate;
    const minimumOrderCashRequired = marketMinimum.minNotional + minimumOrderFee;
    const minimumEquityForExchangeMinimum = marketMinimum.minNotional / exposureRate;
    const minimumEquityRequired = Math.max(
      minimumEquityForExchangeMinimum,
      minimumOrderCashRequired
    );
    const feasible = maximumPermittedNotional + 1e-10 >= marketMinimum.minNotional;
    const result = {
      status:"checked",
      quoteUnit,
      equityBasis:"authenticated_spot_free_quote_only_conservative_proxy",
      spotFreeQuote:round(freeQuote),
      maximumGrossExposure:round(maximumGrossExposure),
      maximumAffordableNotionalAfterEntryFee:round(maximumAffordableNotional),
      maximumPermittedNotional:round(maximumPermittedNotional),
      maximumGrossExposurePctEquity:Number(policy.maxGrossExposurePctEquity),
      assumedFeeBpsPerSide:Number(policy.assumedFeeBpsPerSide),
      lowestActiveSpotMinNotionalFilter: {
        notional:round(marketMinimum.minNotional),
        estimatedEntryFee:round(minimumOrderFee),
        estimatedCashRequired:round(minimumOrderCashRequired),
        sampleSymbols:marketMinimum.sampleSymbols,
        eligibleSpotMarketCount:marketMinimum.eligibleSpotMarketCount
      },
      minimumEquityRequiredAtCurrentExposureLimit:round(minimumEquityRequired),
      additionalQuoteEquityRequired:round(Math.max(0,minimumEquityRequired-freeQuote)),
      capitalFeasibleForExchangeMinimum:feasible,
      reason:feasible ? "minimum_exchange_order_fits_capital_only" :
        "gross_exposure_cap_below_exchange_minimum",
      tradeApproved:false
    };
    if (quoteAsset === "IRT") {
      const referenceNotional = Number(policy.referenceNotionalIrt);
      const maximumTicket = Number(policy.maximumTicketIrt);
      result.referencePaperTicket = {
        notionalToman:referenceNotional,
        maximumTicketToman:maximumTicket,
        minimumEquityForReferenceTicketAtCurrentExposureLimit:round(referenceNotional/exposureRate),
        additionalEquityForReferenceTicket:round(Math.max(0,referenceNotional/exposureRate-freeQuote)),
        fitsCurrentGrossExposure:maximumGrossExposure+1e-10>=referenceNotional
      };
    }
    assets[quoteAsset] = result;
  }
  const availableCount = Object.values(assets).filter(row=>row.status==="checked").length;
  return {
    status:availableCount===policy.quoteAssets.length ? "capital_feasibility_checked" : "partially_available",
    checkedAt:new Date(nowMs).toISOString(),
    methodology:{
      scope:"capital_and_min_notional_filter_lower_bound_only",
      balanceSource:"signed_spot_account_free_quote",
      fundingBalancesAdded:false,
      quoteAssetsKeptSeparate:true,
      assumedFeeBpsPerSide:Number(policy.assumedFeeBpsPerSide),
      maxGrossExposurePctEquity:Number(policy.maxGrossExposurePctEquity),
      note:"MIN_NOTIONAL is only a lower bound; LOT_SIZE at the live price may raise the effective minimum. Passing this check is not strategy, liquidity, order-book, permission, or live-execution approval."
    },
    assets,
    execution:{capitalOnlyCheck:true,tradeApproved:false,ordersSubmitted:false,fundsMoved:false}
  };
}

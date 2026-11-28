export const SPOT_TAKE_PROFIT_TARGETS = Object.freeze([
  Object.freeze({name: "TP1", riskMultiple: 1, fraction: 0.4}),
  Object.freeze({name: "TP2", riskMultiple: 2, fraction: 0.3}),
  Object.freeze({name: "TP3", riskMultiple: 3, fraction: 0.3})
]);

const finitePositive = value => Number.isFinite(Number(value)) && Number(value) > 0;
const finiteNonNegative = value => Number.isFinite(Number(value)) && Number(value) >= 0;

function decimalPlaces(value) {
  const text = String(value).toLowerCase();
  if (text.includes("e-")) return Math.min(12, Number(text.split("e-")[1]) || 0);
  return Math.min(12, (text.split(".")[1] || "").length);
}

function floorToStep(value, step) {
  if (!finitePositive(value) || !finitePositive(step)) return 0;
  const precision = Math.max(decimalPlaces(value), decimalPlaces(step));
  return Number((Math.floor(Number(value) / Number(step) + 1e-10) * Number(step)).toFixed(precision));
}

function ceilToStep(value, step) {
  if (!finitePositive(value) || !finitePositive(step)) return 0;
  const precision = Math.max(decimalPlaces(value), decimalPlaces(step));
  return Number((Math.ceil(Number(value) / Number(step) - 1e-10) * Number(step)).toFixed(precision));
}

/**
 * Builds a Spot-only ladder of independent OCO SELL tranches.
 * Each tranche sells a portion of the acquired base asset for the quote asset.
 * This is a pure planner: it never submits exchange orders.
 */
export function buildSpotTakeProfitLadder({
  symbol,
  quantity,
  entryPrice,
  stopPrice,
  quantityStep,
  minQuantity,
  maxQuantity,
  minNotional,
  priceTick,
  stopLimitOffsetBps = 50,
  targets = SPOT_TAKE_PROFIT_TARGETS
} = {}) {
  const pair = String(symbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{2,20}USDT$/.test(pair)) {
    return {ok: false, reason: "spot_exit_symbol_must_be_usdt_pair"};
  }
  if (![quantity, entryPrice, stopPrice, quantityStep, minQuantity, minNotional, priceTick]
    .every(finitePositive) || (maxQuantity !== undefined && maxQuantity !== null &&
      !finitePositive(maxQuantity))) {
    return {ok: false, reason: "spot_exit_market_rules_or_prices_invalid"};
  }
  if (!finiteNonNegative(stopLimitOffsetBps) || Number(stopLimitOffsetBps) <= 0 ||
      Number(stopLimitOffsetBps) > 500) {
    return {ok: false, reason: "spot_exit_stop_limit_offset_invalid"};
  }
  if (!Array.isArray(targets) || targets.length < 1 ||
      targets.some(row => !row || typeof row.name !== "string" ||
        !finitePositive(row.riskMultiple) || !finitePositive(row.fraction))) {
    return {ok: false, reason: "spot_exit_targets_invalid"};
  }

  const fractionTotal = targets.reduce((sum, row) => sum + Number(row.fraction), 0);
  if (Math.abs(fractionTotal - 1) > 1e-8) {
    return {ok: false, reason: "spot_exit_target_fractions_must_sum_to_one"};
  }
  for (let index = 1; index < targets.length; index++) {
    if (Number(targets[index].riskMultiple) <= Number(targets[index - 1].riskMultiple)) {
      return {ok: false, reason: "spot_exit_targets_must_be_strictly_increasing"};
    }
  }

  const totalQuantity = Number(quantity);
  const step = Number(quantityStep);
  const minimumQuantity = Number(minQuantity);
  const maximumQuantity = maxQuantity === undefined || maxQuantity === null
    ? Number.POSITIVE_INFINITY : Number(maxQuantity);
  const minQuoteNotional = Number(minNotional);
  const roundedStop = floorToStep(Number(stopPrice), Number(priceTick));
  if (roundedStop <= 0 || roundedStop >= Number(entryPrice)) {
    return {ok: false, reason: "spot_exit_stop_must_be_below_entry"};
  }
  const stopLimitPrice = floorToStep(
    roundedStop * (1 - Number(stopLimitOffsetBps) / 10_000),
    Number(priceTick)
  );
  if (stopLimitPrice <= 0 || stopLimitPrice >= roundedStop) {
    return {ok: false, reason: "spot_exit_stop_limit_price_invalid"};
  }

  const riskPerUnit = Number(entryPrice) - roundedStop;
  const allocated = [];
  let assigned = 0;
  for (let index = 0; index < targets.length; index++) {
    const row = targets[index];
    const trancheQuantity = index === targets.length - 1
      ? floorToStep(totalQuantity - assigned, step)
      : floorToStep(totalQuantity * Number(row.fraction), step);
    allocated.push(trancheQuantity);
    assigned += trancheQuantity;
  }
  const unallocated = totalQuantity - assigned;
  if (Math.abs(unallocated) > Math.max(1e-12, step * 1e-7)) {
    return {ok: false, reason: "spot_exit_quantity_cannot_be_split_on_step"};
  }

  const ladder = targets.map((row, index) => {
    const targetPrice = ceilToStep(
      Number(entryPrice) + Number(row.riskMultiple) * riskPerUnit,
      Number(priceTick)
    );
    const trancheQuantity = allocated[index];
    return {
      name: row.name,
      riskMultiple: Number(row.riskMultiple),
      fraction: Number(row.fraction),
      quantity: trancheQuantity,
      targetPrice,
      stopTriggerPrice: roundedStop,
      stopLimitPrice,
      targetNotional: trancheQuantity * targetPrice,
      stopNotional: trancheQuantity * stopLimitPrice,
      orderType: "OCO_SELL",
      baseAssetSoldFor: "USDT"
    };
  });

  for (const tranche of ladder) {
    if (!finitePositive(tranche.quantity) || tranche.quantity < minimumQuantity ||
        tranche.quantity > maximumQuantity) {
      return {ok: false, reason: "spot_exit_tranche_quantity_outside_market_filters", ladder};
    }
    // Both child SELL orders in an OCO must be valid; the lower stop-limit
    // price is the conservative notional check.
    if (tranche.stopNotional + 1e-10 < minQuoteNotional) {
      return {ok: false, reason: "spot_exit_tranche_below_minimum_notional", ladder};
    }
  }

  return {
    ok: true,
    reason: "spot_three_stage_oco_ladder_ready",
    symbol: pair,
    quoteAsset: "USDT",
    baseQuantity: totalQuantity,
    entryPrice: Number(entryPrice),
    stopPrice: roundedStop,
    stopLimitOffsetBps: Number(stopLimitOffsetBps),
    totalExitQuantity: ladder.reduce((sum, row) => sum + row.quantity, 0),
    ladder
  };
}

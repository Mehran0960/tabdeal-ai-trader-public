const finite = value => value !== null && value !== undefined &&
  value !== "" && Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;
const safe = value => finite(value) ? Number(value) : null;

export const LEVERAGED_RISK_GATE_DEFAULTS = Object.freeze({
  maxPlannedLossPerEntryPctEquity: 0.25,
  maxGrossExposurePctEquity: 20,
  minTpFirstProbabilityLower95: 70,
  minProbabilityEdgeAboveBreakevenPctPoints: 10,
  minIndependentOosTrades: 100,
  minLiquidationBufferBpsBeyondStop: 100,
  collateralReserveMultiplier: 1.1
});

/**
 * Risk-first leveraged position sizing.
 * Leverage is not used to increase risk-sized notional. There is deliberately
 * no hard-coded software leverage ceiling: the exchange and account limits
 * are the only leverage ceilings supplied to this function.
 * This function can mark a setup Paper-eligible only; it never submits orders.
 */
export function evaluateLeveragedPaperSetup(input = {}, policy = LEVERAGED_RISK_GATE_DEFAULTS) {
  const blockers = [];
  const add = code => { if (!blockers.includes(code)) blockers.push(code); };

  const equity = Number(input.equityQuote);
  const stopBps = Number(input.stopDistanceBps);
  const targetBps = Number(input.targetDistanceBps);
  const costsBps = Number(input.allInRoundTripCostsBps);
  const probability = Number(input.tpFirstProbabilityLower95Pct);
  const tradeCount = Number(input.independentOutOfSampleTradeCount);
  const requestedLeverage = Number(input.requestedLeverage);
  const exchangeMaxLeverage = Number(input.exchangeMaxLeverage);
  const accountMaxLeverage = Number(input.accountMaxLeverage);
  const minNotional = Number(input.verifiedMinimumNotionalQuote);
  const availableCollateral = Number(input.verifiedAvailableCollateralQuote);
  const liquidationBuffer = Number(input.liquidationBufferBeyondStopBps);

  if (!positive(equity)) add("equity_not_verified_or_invalid");
  if (!positive(stopBps)) add("stop_distance_not_verified");
  if (!positive(targetBps)) add("target_distance_not_verified");
  if (!finite(costsBps) || costsBps < 0 || input.allInCostsVerified !== true) {
    add("all_in_round_trip_costs_not_verified");
  }
  if (!positive(requestedLeverage)) add("requested_leverage_invalid");
  if (!positive(exchangeMaxLeverage) || !positive(accountMaxLeverage)) {
    add("exchange_or_account_leverage_limit_not_verified");
  }
  if (!positive(minNotional) || input.minimumNotionalVerified !== true) {
    add("minimum_order_not_verified");
  }
  if (!finite(availableCollateral) || availableCollateral < 0 ||
      input.availableCollateralVerified !== true) {
    add("available_collateral_not_verified");
  }
  if (input.marketActive !== true) add("market_not_verified_active");
  if (input.fapiTradeEnabled !== true) add("fapi_trade_permission_not_verified");
  if (input.marginModeVerified !== true) add("margin_mode_not_verified");
  if (input.serverSideStopVerified !== true) add("server_side_stop_not_verified");
  if (input.liquidationBufferVerified !== true || !finite(liquidationBuffer)) {
    add("liquidation_buffer_not_verified");
  }
  if (input.outOfSampleValidated !== true) add("untouched_out_of_sample_validation_missing");
  if (input.probabilityCalibrated !== true) add("tp_probability_not_calibrated");
  if (input.noLookaheadBiasVerified !== true) add("no_lookahead_bias_not_verified");
  if (!finite(probability) || probability < 0 || probability > 100) {
    add("tp_first_probability_lower_bound_missing");
  }
  if (!finite(tradeCount) || tradeCount < Number(policy.minIndependentOosTrades)) {
    add("insufficient_independent_out_of_sample_trades");
  }

  const riskBudget = positive(equity)
    ? equity * Number(policy.maxPlannedLossPerEntryPctEquity) / 100 : null;
  const maxGrossExposure = positive(equity)
    ? equity * Number(policy.maxGrossExposurePctEquity) / 100 : null;
  const worstLossBps = positive(stopBps) && finite(costsBps) && costsBps >= 0
    ? stopBps + costsBps : null;
  const netTargetBps = positive(targetBps) && finite(costsBps) && costsBps >= 0
    ? targetBps - costsBps : null;
  const riskLimitedNotional = riskBudget !== null && positive(worstLossBps)
    ? riskBudget * 10_000 / worstLossBps : null;
  const riskSizedNotional = riskLimitedNotional !== null && maxGrossExposure !== null
    ? Math.min(riskLimitedNotional, maxGrossExposure) : null;
  const lossAtStopQuote = riskSizedNotional !== null && worstLossBps !== null
    ? riskSizedNotional * worstLossBps / 10_000 : null;
  const netLossBps = worstLossBps;
  const breakEvenProbabilityPct = positive(netTargetBps) && positive(netLossBps)
    ? netLossBps / (netTargetBps + netLossBps) * 100 : null;
  const expectancyBps = finite(probability) && positive(netTargetBps) && positive(netLossBps)
    ? (probability / 100) * netTargetBps -
      (1 - probability / 100) * netLossBps : null;
  const requiredProbabilityPct = breakEvenProbabilityPct === null ? null :
    Math.max(
      Number(policy.minTpFirstProbabilityLower95),
      breakEvenProbabilityPct + Number(policy.minProbabilityEdgeAboveBreakevenPctPoints)
    );

  if (netTargetBps !== null && netTargetBps <= 0) add("target_does_not_cover_round_trip_costs");
  if (breakEvenProbabilityPct === null) add("break_even_probability_unavailable");
  if (requiredProbabilityPct !== null &&
      (!finite(probability) || probability < requiredProbabilityPct)) {
    add("tp_first_probability_below_high_confidence_threshold");
  }
  if (expectancyBps !== null && expectancyBps <= 0) add("net_expectancy_not_positive");

  if (positive(exchangeMaxLeverage) && positive(accountMaxLeverage) &&
      positive(requestedLeverage) &&
      requestedLeverage > Math.min(exchangeMaxLeverage, accountMaxLeverage)) {
    add("requested_leverage_exceeds_exchange_or_account_limit");
  }
  if (finite(liquidationBuffer) &&
      liquidationBuffer < Number(policy.minLiquidationBufferBpsBeyondStop)) {
    add("liquidation_price_too_close_to_stop");
  }

  const marginRequired = riskSizedNotional !== null && positive(requestedLeverage)
    ? riskSizedNotional / requestedLeverage : null;
  const marginWithReserve = marginRequired === null ? null :
    marginRequired * Number(policy.collateralReserveMultiplier);

  if (riskSizedNotional !== null && positive(minNotional) &&
      riskSizedNotional + 1e-12 < minNotional) {
    add("risk_sized_notional_below_verified_exchange_minimum");
  }
  if (marginWithReserve !== null && finite(availableCollateral) &&
      marginWithReserve > availableCollateral + 1e-12) {
    add("insufficient_verified_collateral_after_reserve");
  }
  if (positive(requestedLeverage) &&
      (!positive(exchangeMaxLeverage) || !positive(accountMaxLeverage))) {
    add("maximum_permitted_leverage_unknown");
  }

  return {
    status: blockers.length === 0 ? "paper_eligible_only" : "blocked",
    paperEligible: blockers.length === 0,
    liveExecutionAllowed: false,
    ordersSubmitted: false,
    leverageChanged: false,
    fundsMoved: false,
    sizing: {
      equityQuote: safe(equity),
      riskBudgetQuote: safe(riskBudget),
      maxPlannedLossPerEntryPctEquity: Number(policy.maxPlannedLossPerEntryPctEquity),
      maxGrossExposureQuote: safe(maxGrossExposure),
      maxGrossExposurePctEquity: Number(policy.maxGrossExposurePctEquity),
      worstCaseStopPlusAllInCostsBps: safe(worstLossBps),
      riskLimitedNotionalQuote: safe(riskLimitedNotional),
      riskSizedNotionalQuote: safe(riskSizedNotional),
      modeledLossAtStopQuote: safe(lossAtStopQuote),
      exchangeMinimumNotionalQuote: safe(minNotional),
      requestedLeverage: safe(requestedLeverage),
      exchangeMaxLeverage: safe(exchangeMaxLeverage),
      accountMaxLeverage: safe(accountMaxLeverage),
      initialMarginRequiredQuote: safe(marginRequired),
      marginRequiredWithReserveQuote: safe(marginWithReserve),
      availableCollateralQuote: safe(availableCollateral)
    },
    expectancy: {
      grossTargetDistanceBps: safe(targetBps),
      allInRoundTripCostsBps: safe(costsBps),
      netTargetBps: safe(netTargetBps),
      netStopLossBps: safe(netLossBps),
      breakEvenTpFirstProbabilityPct: safe(breakEvenProbabilityPct),
      requiredTpFirstProbabilityLower95Pct: safe(requiredProbabilityPct),
      observedTpFirstProbabilityLower95Pct: safe(probability),
      estimatedNetExpectancyBps: safe(expectancyBps),
      independentOutOfSampleTrades: safe(tradeCount),
      minIndependentOutOfSampleTrades: Number(policy.minIndependentOosTrades)
    },
    policy: {
      noFixedSoftwareLeverageCap: true,
      leverageConstrainedByExchangeAndAccount: true,
      leverageDoesNotIncreaseRiskSizedNotional: true,
      liquidationBufferRequiredBps: Number(policy.minLiquidationBufferBpsBeyondStop),
      collateralReserveMultiplier: Number(policy.collateralReserveMultiplier)
    },
    blockers
  };
}

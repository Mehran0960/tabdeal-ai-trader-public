import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSpotTakeProfitLadder,
  SPOT_TAKE_PROFIT_TARGETS
} from "../src/spot-take-profit-ladder.js";

const base = {
  symbol: "BTCUSDT",
  quantity: "0.00036",
  entryPrice: "60000",
  stopPrice: "59800",
  quantityStep: "0.00001",
  minQuantity: "0.00001",
  maxQuantity: "100",
  minNotional: "1",
  priceTick: "0.01"
};

test("builds three Spot OCO SELL tranches with 40/30/30 sizing", () => {
  const result = buildSpotTakeProfitLadder(base);
  assert.equal(result.ok, true);
  assert.equal(result.quoteAsset, "USDT");
  assert.equal(result.ladder.length, 3);
  assert.deepEqual(result.ladder.map(row => row.name), ["TP1", "TP2", "TP3"]);
  assert.deepEqual(result.ladder.map(row => row.quantity), [0.00014, 0.0001, 0.00012]);
  assert.ok(Math.abs(result.totalExitQuantity - Number(base.quantity)) < 1e-12);
  assert.ok(result.ladder[0].targetPrice < result.ladder[1].targetPrice);
  assert.ok(result.ladder[1].targetPrice < result.ladder[2].targetPrice);
  assert.ok(result.ladder.every(row =>
    row.orderType === "OCO_SELL" &&
    row.baseAssetSoldFor === "USDT" &&
    row.stopLimitPrice < row.stopTriggerPrice &&
    row.stopNotional >= 1
  ));
});

test("rejects a position too small to keep every TP and stop tranche above exchange minimums", () => {
  const result = buildSpotTakeProfitLadder({...base, quantity: "0.00002"});
  assert.equal(result.ok, false);
  assert.match(result.reason, /tranche_quantity|minimum_notional/);
});

test("rejects non-USDT symbols, missing tick filters and invalid stop placement", () => {
  assert.equal(buildSpotTakeProfitLadder({...base, symbol: "BTCIRT"}).reason,
    "spot_exit_symbol_must_be_usdt_pair");
  assert.equal(buildSpotTakeProfitLadder({...base, priceTick: undefined}).reason,
    "spot_exit_market_rules_or_prices_invalid");
  assert.equal(buildSpotTakeProfitLadder({...base, stopPrice: "60000"}).reason,
    "spot_exit_stop_must_be_below_entry");
});

test("rounds stop trigger down and take-profit limit prices up to the exchange tick", () => {
  const result = buildSpotTakeProfitLadder({
    ...base, entryPrice: "60000.03", stopPrice: "59800.019", priceTick: "0.05"
  });
  assert.equal(result.ok, true);
  assert.equal(result.stopPrice, 59800);
  assert.ok(result.ladder.every(row => Math.abs(row.targetPrice / 0.05 -
    Math.round(row.targetPrice / 0.05)) < 1e-8));
  assert.ok(result.ladder.every(row => row.stopLimitPrice < row.stopTriggerPrice));
});

test("requires target fractions to sum to one and targets to rise in order", () => {
  assert.equal(buildSpotTakeProfitLadder({
    ...base, targets: [{name:"TP1",riskMultiple:1,fraction:0.5}]
  }).reason, "spot_exit_target_fractions_must_sum_to_one");
  assert.equal(buildSpotTakeProfitLadder({
    ...base, targets: [
      {name:"TP1",riskMultiple:2,fraction:0.5},
      {name:"TP2",riskMultiple:1,fraction:0.5}
    ]
  }).reason, "spot_exit_targets_must_be_strictly_increasing");
  assert.equal(SPOT_TAKE_PROFIT_TARGETS.reduce((sum,row)=>sum+row.fraction,0), 1);
});

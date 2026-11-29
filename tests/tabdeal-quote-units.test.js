import test from "node:test";
import assert from "node:assert/strict";
import {getTabdealQuoteUnit,getTabdealQuoteUnitFromSymbol} from "../src/tabdeal-quote-units.js";

test("maps Tabdeal IRT quote asset to Toman, never Rial",()=>{
  assert.equal(getTabdealQuoteUnit("IRT"),"TOMAN");
  assert.notEqual(getTabdealQuoteUnit("IRT"),"RIAL");
});

test("keeps USDT, BTC and IRT quote units distinct",()=>{
  assert.equal(getTabdealQuoteUnit("USDT"),"USDT");
  assert.equal(getTabdealQuoteUnit("BTC"),"BTC");
  assert.equal(getTabdealQuoteUnit("IRT"),"TOMAN");
  assert.equal(getTabdealQuoteUnit("IRR"),"UNVERIFIED");
});

test("resolves quote unit from Tabdeal pair suffix without scaling",()=>{
  assert.equal(getTabdealQuoteUnitFromSymbol("BTCIRT"),"TOMAN");
  assert.equal(getTabdealQuoteUnitFromSymbol("USDTIRT"),"TOMAN");
  assert.equal(getTabdealQuoteUnitFromSymbol("BTCUSDT"),"USDT");
  assert.equal(getTabdealQuoteUnitFromSymbol("ETHBTC"),"BTC");
  assert.equal(getTabdealQuoteUnitFromSymbol("UNKNOWN"),"UNVERIFIED");
});

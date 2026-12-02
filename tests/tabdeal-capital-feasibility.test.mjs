import test from "node:test";
import assert from "node:assert/strict";
import {
  assessTabdealMicroCapitalFeasibility,
  TABDEAL_MICROCAPITAL_FEASIBILITY_POLICY
} from "../src/tabdeal-capital-feasibility.js";

const market = (symbol, quoteAsset, minNotional, {
  status="TRADING",spot=true,permissions=["SPOT"]
}={}) => ({
  symbol,quoteAsset,status,isSpotTradingAllowed:spot,permissions,
  filters:[{filterType:"MIN_NOTIONAL",minNotional:String(minNotional)}]
});

test("USDT microcapital cannot meet the one-dollar minimum under the 20% exposure cap",()=>{
  const result=assessTabdealMicroCapitalFeasibility({
    nowMs:Date.parse("2026-12-02T01:00:00Z"),
    spotBalances:{USDT:{status:"verified",free:"1.98752008"}},
    exchangeInfo:[market("BTCUSDT","USDT","1"),market("ETHUSDT","USDT","1")]
  });
  assert.equal(result.status,"partially_available");
  const usdt=result.assets.USDT;
  assert.equal(usdt.status,"checked");
  assert.equal(usdt.spotFreeQuote,1.98752008);
  assert.equal(usdt.maximumGrossExposure,0.39750402);
  assert.equal(usdt.lowestActiveSpotMinNotionalFilter.notional,1);
  assert.equal(usdt.capitalFeasibleForExchangeMinimum,false);
  assert.equal(usdt.minimumEquityRequiredAtCurrentExposureLimit,5);
  assert.equal(usdt.additionalQuoteEquityRequired,3.01247992);
  assert.equal(usdt.reason,"gross_exposure_cap_below_exchange_minimum");
  assert.equal(usdt.tradeApproved,false);
  assert.equal(result.assets.IRT.status,"unavailable");
  assert.equal(result.execution.ordersSubmitted,false);
});

test("IRT is kept in Toman and the 50,000 minimum exceeds the 20% exposure cap",()=>{
  const result=assessTabdealMicroCapitalFeasibility({
    nowMs:Date.parse("2026-12-02T01:00:00Z"),
    spotBalances:{IRT:{status:"verified",free:"99985.51947251"}},
    exchangeInfo:[market("BTCIRT","IRT","50000"),market("ETHIRT","IRT","50000")]
  });
  const irt=result.assets.IRT;
  assert.equal(irt.quoteUnit,"TOMAN");
  assert.equal(irt.spotFreeQuote,99985.51947251);
  assert.equal(irt.maximumGrossExposure,19997.1038945);
  assert.equal(irt.lowestActiveSpotMinNotionalFilter.notional,50000);
  assert.equal(irt.lowestActiveSpotMinNotionalFilter.sampleSymbols.length,2);
  assert.equal(irt.capitalFeasibleForExchangeMinimum,false);
  assert.equal(irt.minimumEquityRequiredAtCurrentExposureLimit,250000);
  assert.equal(irt.additionalQuoteEquityRequired,150014.48052749);
  assert.equal(irt.referencePaperTicket.notionalToman,75000);
  assert.equal(irt.referencePaperTicket.maximumTicketToman,93750);
  assert.equal(irt.referencePaperTicket.minimumEquityForReferenceTicketAtCurrentExposureLimit,375000);
  assert.equal(irt.referencePaperTicket.fitsCurrentGrossExposure,false);
});

test("ignores inactive and non-Spot markets when determining exchange minimum",()=>{
  const result=assessTabdealMicroCapitalFeasibility({
    nowMs:Date.parse("2026-12-02T01:00:00Z"),
    spotBalances:{USDT:{status:"verified",free:"10"}},
    exchangeInfo:[
      market("DEADUSDT","USDT","0.1",{status:"BREAK"}),
      market("MARGINUSDT","USDT","0.2",{permissions:["MARGIN"]}),
      market("DISABLEDUSDT","USDT","0.3",{spot:false}),
      market("BTCUSDT","USDT","1")
    ]
  });
  assert.equal(result.assets.USDT.lowestActiveSpotMinNotionalFilter.notional,1);
  assert.deepEqual(result.assets.USDT.lowestActiveSpotMinNotionalFilter.sampleSymbols,["BTCUSDT"]);
  assert.equal(result.assets.USDT.capitalFeasibleForExchangeMinimum,true);
  assert.equal(result.assets.USDT.reason,"minimum_exchange_order_fits_capital_only");
  assert.equal(result.assets.USDT.tradeApproved,false);
});

test("fails closed when balance or exchange minimum evidence is unavailable",()=>{
  const missingBalance=assessTabdealMicroCapitalFeasibility({
    nowMs:Date.parse("2026-12-02T01:00:00Z"),
    spotBalances:{USDT:{status:"ambiguous_nonzero_rows",free:null}},
    exchangeInfo:[market("BTCUSDT","USDT","1")]
  });
  assert.equal(missingBalance.assets.USDT.status,"unavailable");
  assert.equal(missingBalance.assets.USDT.reason,"spot_free_quote_balance_not_verified");

  const missingMarket=assessTabdealMicroCapitalFeasibility({
    nowMs:Date.parse("2026-12-02T01:00:00Z"),
    spotBalances:{USDT:{status:"verified",free:"10"}},
    exchangeInfo:[]
  });
  assert.equal(missingMarket.assets.USDT.status,"unavailable");
  assert.equal(missingMarket.assets.USDT.reason,"no_active_spot_market_minimum_verified");
});

test("never combines USDT and IRT balances and never treats the funding view as extra equity",()=>{
  const result=assessTabdealMicroCapitalFeasibility({
    nowMs:Date.parse("2026-12-02T01:00:00Z"),
    spotBalances:{
      USDT:{status:"verified",free:"2"},
      IRT:{status:"verified",free:"100000"}
    },
    exchangeInfo:[market("BTCUSDT","USDT","1"),market("BTCIRT","IRT","50000")]
  });
  assert.equal(result.methodology.quoteAssetsKeptSeparate,true);
  assert.equal(result.methodology.fundingBalancesAdded,false);
  assert.equal(result.assets.USDT.quoteUnit,"USDT");
  assert.equal(result.assets.IRT.quoteUnit,"TOMAN");
  assert.equal(result.assets.USDT.spotFreeQuote,2);
  assert.equal(result.assets.IRT.spotFreeQuote,100000);
  assert.equal(TABDEAL_MICROCAPITAL_FEASIBILITY_POLICY.maxGrossExposurePctEquity,20);
});


test("a verified zero Spot balance is reported as infeasible rather than unavailable",()=>{
  const result=assessTabdealMicroCapitalFeasibility({
    nowMs:Date.parse("2026-12-02T01:00:00Z"),
    spotBalances:{USDT:{status:"verified",free:"0"}},
    exchangeInfo:[market("BTCUSDT","USDT","1")]
  });
  const usdt=result.assets.USDT;
  assert.equal(usdt.status,"checked");
  assert.equal(usdt.spotFreeQuote,0);
  assert.equal(usdt.maximumGrossExposure,0);
  assert.equal(usdt.capitalFeasibleForExchangeMinimum,false);
  assert.equal(usdt.additionalQuoteEquityRequired,5);
});

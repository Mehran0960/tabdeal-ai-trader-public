import test from "node:test";
import assert from "node:assert/strict";
import {
  estimateSellBook,
  runDomesticExchangeProbe
} from "../src/domestic-exchange-probe.js";

test("sell-book walk estimates quote proceeds across bid levels", () => {
  const result = estimateSellBook({
    bids: [[100, 0.00001], [99, 0.00003]],
    asks: [[101, 0.01]]
  }, "0.000033");
  assert.equal(result.canFillReferenceQuantity, true);
  assert.equal(result.bestBid, 100);
  assert.equal(result.bestAsk, 101);
  assert.ok(Math.abs(result.estimatedGrossUsdt - 0.003277) < 1e-12);
  assert.ok(Math.abs(result.estimatedVwap - (0.003277 / 0.000033)) < 1e-9);
});

test("missing book fails closed", () => {
  const result = estimateSellBook(null, "0.000033");
  assert.equal(result.status, "unavailable");
  assert.equal(result.canFillReferenceQuantity, false);
  assert.equal(result.estimatedGrossUsdt, null);
});

test("probe uses only unauthenticated GET requests and summarizes current pair rules", async () => {
  const payloads = new Map([
    ["https://api.exir.io/v2/health", {name: "Exir"}],
    ["https://api.exir.io/v2/constants", {
      pairs: {"btc-usdt": {active: true, min_size: 0.00001, increment_size: 0.000001, increment_price: 0.01}}
    }],
    ["https://api.exir.io/v2/ticker?symbol=btc-usdt", {last: 60000, timestamp: "2026-11-28T00:00:00Z"}],
    ["https://api.exir.io/v2/orderbook?symbol=btc-usdt", {
      "btc-usdt": {bids: [[59990, 0.1]], asks: [[60010, 0.1]], timestamp: "2026-11-28T00:00:00Z"}
    }],
    ["https://api.exir.io/v2/trades?symbol=btc-usdt", {"btc-usdt": [{price: 60000}]}],
    ["https://api.wallex.ir/v1/markets", {
      result: {symbols: {BTCUSDT: {minQty: 0.000001, minNotional: 10, stepSize: 6, tickSize: 2}}}
    }],
    ["https://api.wallex.ir/v1/depth?symbol=BTCUSDT", {
      result: {bid: [{price: "59990", quantity: 0.1}], ask: [{price: "60010", quantity: 0.1}]}
    }],
    ["https://api.wallex.ir/v1/otc/markets", {
      result: {symbols: {BTCUSDT: {minQty: 0.000001, minNotional: 5, sellStatus: "ENABLE"}}}
    }],
    ["https://api.wallex.ir/v1/trades?symbol=BTCUSDT", {result: {trades: [{price: 60000}]}}],
    ["https://api1.tabdeal.org/r/api/v1/exchangeInfo", [{
      symbol: "BTCUSDT", status: "TRADING", isSpotTradingAllowed: true,
      filters: [
        {filterType: "MARKET_LOT_SIZE", minQty: "0.000001", stepSize: "0.000001"},
        {filterType: "MIN_NOTIONAL", minNotional: "1", applyToMarket: true}
      ]
    }]],
    ["https://api1.tabdeal.org/r/api/v1/depth?symbol=BTCUSDT&limit=5", {
      bids: [[59990, 0.1]], asks: [[60010, 0.1]]
    }],
    ["https://api.bitpin.org/api/v1/mkt/markets/", [
      {symbol:"BTC_USDT",tradable:true,suspended:false,price_precision:2,base_amount_precision:6,quote_amount_precision:2},
      {symbol:"BTC_IRT",tradable:true,suspended:false,price_precision:0,base_amount_precision:8,quote_amount_precision:0}
    ]],
    ["https://api.bitpin.org/api/v1/mkt/tickers/", [
      {symbol:"BTC_USDT",price:"60000",timestamp:1796190000},
      {symbol:"BTC_IRT",price:"6000000000",timestamp:1796190000}
    ]],
    ["https://api.bitpin.org/api/v1/mth/orderbook/BTC_USDT/?limit=50", {
      bids:[["59990","0.1"]],asks:[["60010","0.1"]]
    }],
    ["https://api.bitpin.org/api/v1/mth/matches/BTC_USDT/?limit=50", [
      {price:"60000",base_amount:"0.001",quote_amount:"60",time:1796190000}
    ]],
    ["https://api.bitpin.org/api/v1/mth/orderbook/BTC_IRT/?limit=50", {
      bids:[["5999000000","0.1"]],asks:[["6001000000","0.1"]]
    }],
    ["https://api.bitpin.org/api/v1/mth/matches/BTC_IRT/?limit=50", [
      {price:"6000000000",base_amount:"0.001",quote_amount:"6000000",time:1796190000}
    ]],
    ["https://apiv2.nobitex.ir/market/stats?srcCurrency=btc&dstCurrency=usdt", {
      status:"ok",stats:{"btc-usdt":{isClosed:false,latest:"60000",volumeSrc:"20",volumeDst:"1200000"}}
    }],
    ["https://apiv2.nobitex.ir/v3/orderbook/BTCUSDT", {
      status:"ok",lastUpdate:1796190000000,bids:[["59990","0.1"]],asks:[["60010","0.1"]]
    }],
    ["https://apiv2.nobitex.ir/v2/trades/BTCUSDT", {
      status:"ok",trades:[{time:1796190000000,price:"60000",volume:"0.001",type:"buy"}]
    }],
    ["https://apiv2.nobitex.ir/market/stats?srcCurrency=btc&dstCurrency=rls", {
      status:"ok",stats:{"btc-rls":{isClosed:false,latest:"60000000000",volumeSrc:"20",volumeDst:"1200000000000"}}
    }],
    ["https://apiv2.nobitex.ir/v3/orderbook/BTCIRT", {
      status:"ok",lastUpdate:1796190000000,bids:[["59990000000","0.1"]],asks:[["60010000000","0.1"]]
    }],
    ["https://apiv2.nobitex.ir/v2/trades/BTCIRT", {
      status:"ok",trades:[{time:1796190000000,price:"60000000000",volume:"0.001",type:"buy"}]
    }]
  ]);
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({url, init});
    assert.equal(init.method, "GET");
    assert.equal(Object.keys(init.headers ?? {}).some(key => /authorization|api-key|signature/i.test(key)), false);
    assert.equal(url.includes("/order/") || url.includes("/orders"), false);
    const payload = payloads.get(url);
    assert.ok(payload, "unexpected URL " + url);
    return {ok: true, status: 200, json: async () => payload};
  };
  const report = await runDomesticExchangeProbe({
    fetchImpl,
    now: () => new Date("2026-11-28T00:00:00Z")
  });
  assert.equal(requests.length, 23);
  assert.equal(report.safety.privateEndpointsCalled, false);
  assert.equal(report.safety.apiKeysUsed, false);
  assert.equal(report.safety.ordersSubmitted, false);
  assert.equal(report.providers[0].marketActive, true);
  assert.equal(report.providers[0].referenceQuantityMeetsKnownMinimum, true);
  assert.equal(report.providers[1].spot.referenceQuantityMeetsKnownMinimum, false);
  assert.equal(report.providers[1].otc.referenceQuantityMeetsKnownMinimum, false);
  assert.equal(report.providers[2].referenceQuantityMeetsKnownMinimum, true);
  const bitpin = report.providers.filter(row => row.provider === "Bitpin");
  const nobitex = report.providers.filter(row => row.provider === "Nobitex");
  assert.equal(bitpin.length, 2);
  assert.equal(bitpin[0].marketListed, true);
  assert.equal(bitpin[0].book.canFillReferenceQuantity, true);
  assert.equal(bitpin[1].quoteUnit, "TOMAN");
  assert.equal(nobitex.length, 2);
  assert.equal(nobitex[0].book.canFillReferenceQuantity, true);
  assert.equal(nobitex[1].quoteUnit, "RIAL");
  assert.ok(nobitex[1].book.estimatedGrossToman > 0);
});

test("provider outages are represented as unknown rather than as tradable", async () => {
  const report = await runDomesticExchangeProbe({
    fetchImpl: async () => { throw new Error("offline"); },
    now: () => new Date("2026-11-28T00:00:00Z")
  });
  assert.equal(report.providers[0].marketListed, false);
  assert.equal(report.providers[0].referenceQuantityMeetsKnownMinimum, null);
  assert.equal(report.providers[0].book.canFillReferenceQuantity, false);
  assert.equal(report.safety.ordersSubmitted, false);
});

test("adds unauthenticated Bitpin and Nobitex spot books with explicit quote units", async () => {
  const report = await runDomesticExchangeProbe({
    fetchImpl: async (url, init) => {
      assert.equal(init.method, "GET");
      assert.ok(init.headers["user-agent"]);
      return {ok:false,status:404,json:async()=>({})};
    }
  });
  const bitpin = report.providers.filter(row => row.provider === "Bitpin");
  const nobitex = report.providers.filter(row => row.provider === "Nobitex");
  assert.deepEqual(bitpin.map(row=>row.market),["BTC_USDT","BTC_IRT"]);
  assert.deepEqual(nobitex.map(row=>row.market),["BTCUSDT","BTCIRT"]);
  assert.equal(bitpin[1].quoteUnit,"TOMAN");
  assert.equal(nobitex[1].quoteUnit,"RIAL");
  assert.equal(report.safety.apiKeysUsed,false);
  assert.equal(report.safety.ordersSubmitted,false);
});

test("Nobitex Rial book is explicitly converted to Toman only for normalized quote proceeds", () => {
  const result = estimateSellBook({
    bids:[["60000000000","0.001"]],
    asks:[["60010000000","0.001"]]
  },"0.000033","RIAL");
  assert.equal(result.quoteAsset,"RIAL");
  assert.ok(Math.abs(result.estimatedGrossToman-198000) < 1e-8);
  assert.equal(result.estimatedGrossUsdt,null);
});

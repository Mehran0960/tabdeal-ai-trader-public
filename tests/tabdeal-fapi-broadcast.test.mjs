import test from "node:test";
import assert from "node:assert/strict";
import {
  TABDEAL_FAPI_BROADCAST_WS_URL,
  parseTabdealFapiBroadcastTrade,
  aggregateTabdealFapiTrades,
  collectTabdealFapiBroadcastTrades,
  decodeTabdealFapiBroadcastMessage
} from "../src/tabdeal-fapi-broadcast.js";

const receivedAtMs = 1_800_000_000_500;

function trade(overrides = {}) {
  return {
    symbol: "BTCUSDT",
    id: 101,
    orderId: 9001,
    price: "65000.25",
    qty: "0.010",
    quoteQty: "650.0025",
    commission: "0.26",
    commissionAsset: "USDT",
    time: 1_800_000_000_100,
    buyer: true,
    maker: false,
    ...overrides
  };
}

class FakeWebSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    this.sent = [];
    this.readyState = 1;
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.emit("open", {}));
  }
  addEventListener(type, handler) {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }
  emit(type, event) {
    for (const handler of this.listeners.get(type) ?? []) handler(event);
  }
  send(message) {
    this.sent.push(message);
    if (message !== "BTC_USDT") return;
    queueMicrotask(() => {
      this.emit("message", {data: JSON.stringify({trade: trade({id: 101})})});
      this.emit("message", {data: JSON.stringify({trade: trade({
        id: 102,
        price: "65010.00",
        qty: "0.020",
        quoteQty: "1300.20",
        time: 1_800_000_000_200,
        buyer: false
      })})});
      this.emit("message", {data: JSON.stringify({trade: trade({id: 102})})});
    });
  }
  close(code = 1000, reason = "closed") {
    this.readyState = 3;
    this.emit("close", {code, reason});
  }
}

test("decodes text, Buffer, ArrayBuffer, Uint8Array and Blob WebSocket frames", async () => {
  const text = JSON.stringify({trade:trade()});
  assert.equal(await decodeTabdealFapiBroadcastMessage(text), text);
  if (typeof Buffer !== "undefined") {
    assert.equal(await decodeTabdealFapiBroadcastMessage(Buffer.from(text)), text);
  }
  const bytes = new TextEncoder().encode(text);
  assert.equal(await decodeTabdealFapiBroadcastMessage(bytes.buffer), text);
  assert.equal(await decodeTabdealFapiBroadcastMessage(bytes), text);
  if (typeof Blob !== "undefined") {
    assert.equal(await decodeTabdealFapiBroadcastMessage(new Blob([text])), text);
  }
});

test("parses the documented FAPI broadcast trade envelope and preserves decimal strings", () => {
  const result = parseTabdealFapiBroadcastTrade(
    JSON.stringify({trade: trade()}),
    "BTC_USDT",
    receivedAtMs
  );
  assert.equal(result.status, "trade");
  assert.equal(result.trade.id, "101");
  assert.equal(result.trade.price, "65000.25");
  assert.equal(result.trade.qty, "0.010");
  assert.equal(result.trade.quoteQty, "650.0025");
  assert.equal(result.trade.receiveLagMs, 400);
  assert.equal(result.trade.commission, "0.26");
  assert.equal(result.trade.buyer, true);
});

test("parses the actual live FAPI trade shape with sequence, amount, updated, side_name and underscored symbol", () => {
  const raw = {trade:{amount:"0.00005",price:"59450",updated:"2026-12-02 21:06:09.645000+00:00",sequence:59011324928,side_name:"Sell",symbol:"BTC_USDT"}};
  const result = parseTabdealFapiBroadcastTrade(JSON.stringify(raw), "BTC_USDT", receivedAtMs);
  assert.equal(result.status, "trade");
  assert.equal(result.trade.sequence, "59011324928");
  assert.equal(result.trade.qty, "0.00005");
  assert.equal(result.trade.price, "59450");
  assert.equal(result.trade.quoteQty, "2.9725");
  assert.equal(result.trade.timeMs, Date.parse("2026-12-02T21:06:09.645Z"));
  assert.equal(result.trade.reportedSide, "SELL");
  assert.equal(result.trade.buyer, null);
  assert.equal(result.trade.maker, null);
  assert.equal(result.trade.orderId, null);
});

test("builds stable but non-colliding identities when live sequence numbers repeat", () => {
  const base = {price:"100",updated:"2026-12-02 21:06:09.645000+00:00",sequence:59011324928,side_name:"Sell",symbol:"BTC_USDT"};
  const first = parseTabdealFapiBroadcastTrade(JSON.stringify({trade:{...base,amount:"0.1"}}), "BTC_USDT", receivedAtMs);
  const same = parseTabdealFapiBroadcastTrade(JSON.stringify({trade:{...base,amount:"0.1"}}), "BTC_USDT", receivedAtMs);
  const second = parseTabdealFapiBroadcastTrade(JSON.stringify({trade:{...base,amount:"0.2"}}), "BTC_USDT", receivedAtMs);
  assert.equal(first.status, "trade");
  assert.equal(same.status, "trade");
  assert.equal(second.status, "trade");
  assert.equal(first.trade.dedupeKey, same.trade.dedupeKey);
  assert.notEqual(first.trade.dedupeKey, second.trade.dedupeKey);
});

test("keeps live reported side separate from legacy taker-volume assumptions", () => {
  const parsed = [
    {symbol:"BTC_USDT",id:"100:1800000000100:100:0.1:BUY",sequence:"100",timeMs:1_800_000_000_100,price:"100",qty:"0.1",quoteQty:"10",buyer:null,maker:null,reportedSide:"BUY"},
    {symbol:"BTC_USDT",id:"101:1800000000200:101:0.2:SELL",sequence:"101",timeMs:1_800_000_000_200,price:"101",qty:"0.2",quoteQty:"20.2",buyer:null,maker:null,reportedSide:"SELL"}
  ];
  const [bar] = aggregateTabdealFapiTrades(parsed);
  assert.equal(bar.reportedBuyBaseVolume, "0.1");
  assert.equal(bar.reportedSellBaseVolume, "0.2");
  assert.equal(bar.takerBuyBaseVolume, "0");
  assert.equal(bar.takerSellBaseVolume, "0");
});

test("rejects malformed, mismatched and incomplete public trade events", () => {
  assert.equal(parseTabdealFapiBroadcastTrade("{", "BTC_USDT", receivedAtMs).status, "malformed_json");
  assert.equal(parseTabdealFapiBroadcastTrade(
    JSON.stringify({trade: trade({symbol: "ETHUSDT"})}), "BTC_USDT", receivedAtMs
  ).status, "symbol_mismatch");
  assert.equal(parseTabdealFapiBroadcastTrade(
    JSON.stringify({trade: trade({price: "NaN"})}), "BTC_USDT", receivedAtMs
  ).status, "invalid_trade_fields");
  assert.equal(parseTabdealFapiBroadcastTrade(
    JSON.stringify({error: "bad subscription"}), "BTC_USDT", receivedAtMs
  ).status, "server_error");
});

test("aggregates observed trades into explicitly partial one-minute candles", () => {
  const candles = aggregateTabdealFapiTrades([
    {symbol:"BTC_USDT",id:"2",timeMs:1_800_000_000_200,price:"65010",qty:"0.02",quoteQty:"1300.2",buyer:false,maker:false,receiveLagMs:20},
    {symbol:"BTC_USDT",id:"1",timeMs:1_800_000_000_100,price:"65000",qty:"0.01",quoteQty:"650",buyer:true,maker:false,receiveLagMs:10}
  ]);
  assert.equal(candles.length, 1);
  assert.equal(candles[0].open, "65000");
  assert.equal(candles[0].close, "65010");
  assert.equal(candles[0].high, "65010");
  assert.equal(candles[0].low, "65000");
  assert.equal(candles[0].baseVolume, "0.03");
  assert.equal(candles[0].quoteVolume, "1950.2");
  assert.equal(candles[0].tradeCount, 2);
  assert.equal(candles[0].takerBuyBaseVolume, "0.01");
  assert.equal(candles[0].takerSellBaseVolume, "0.02");
  assert.equal(candles[0].coverage, "partial_sampled_trade_tape");
});

test("uses one separate public broadcast socket per market and sends plain-text symbols", async () => {
  FakeWebSocket.instances = [];
  const report = await collectTabdealFapiBroadcastTrades({
    symbols: ["BTC_USDT"],
    durationMs: 5_000,
    WebSocketImpl: FakeWebSocket,
    clock: () => receivedAtMs,
    wait: async () => {}
  });
  const socket = FakeWebSocket.instances[0];
  assert.equal(socket.url, TABDEAL_FAPI_BROADCAST_WS_URL);
  assert.deepEqual(socket.sent, ["BTC_USDT"]);
  assert.equal(report.quality.connectedSymbolCount, 1);
  assert.equal(report.quality.totalTradeCount, 2);
  assert.equal(report.quality.totalDuplicateTradeCount, 1);
  assert.equal(report.candles.length, 1);
  assert.equal(report.candles[0].tradeCount, 2);
  assert.equal(report.quality.historyContinuity, "not_established_sampled_capture_windows");
  assert.equal(report.safety.apiKeyUsed, false);
  assert.equal(report.safety.placesOrders, false);
  assert.equal(report.safety.changesLeverage, false);
  assert.equal(report.safety.movesFunds, false);
  assert.equal(socket.readyState, 3);
});

test("rejects bad symbol sets and unbounded capture durations", async () => {
  await assert.rejects(collectTabdealFapiBroadcastTrades({
    symbols: ["BTCUSDT"], durationMs: 5_000, WebSocketImpl: FakeWebSocket
  }), /symbol_not_allowlisted/);
  await assert.rejects(collectTabdealFapiBroadcastTrades({
    symbols: ["BTC_USDT"], durationMs: 300_000, WebSocketImpl: FakeWebSocket
  }), /duration_invalid/);
});

test("rejects duplicate symbol subscriptions", async () => {
  await assert.rejects(collectTabdealFapiBroadcastTrades({
    symbols: ["BTC_USDT", "BTC_USDT"], durationMs: 5_000, WebSocketImpl: FakeWebSocket
  }), /symbol_not_allowlisted/);
});

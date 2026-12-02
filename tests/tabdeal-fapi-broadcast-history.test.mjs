import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {appendTabdealFapiBroadcastSnapshot} from "../scripts/append-tabdeal-fapi-history.mjs";
import {runCli} from "../scripts/collect-tabdeal-fapi-broadcast.mjs";

function snapshot() {
  return {
    schemaVersion: 1,
    provider: "TABDEAL_FAPI_BROADCAST_TRADES",
    captureId: "a".repeat(64),
    startedAt: "2026-12-03T00:00:00.000Z",
    endedAt: "2026-12-03T00:02:30.000Z",
    requestedSymbols: ["BTC_USDT"],
    markets: [{symbol:"BTC_USDT",connected:true,tradeCount:1,messageSamples:[{preview:"public diagnostic only"}]}],
    candles: [{symbol:"BTC_USDT",interval:"1m",openTime:1_800_000_000_000,coverage:"partial_sampled_trade_tape"}],
    quality: {
      connectedSymbolCount: 1,
      symbolsWithTrades: 1,
      totalTradeCount: 1,
      candleCoverage: "partial_sampled_trade_tape",
      historyContinuity: "not_established_sampled_capture_windows"
    },
    methodology: {coverage:"bounded capture windows"},
    safety: {
      publicWebsocketOnly: true,
      apiKeyUsed: false,
      apiSecretUsed: false,
      privateEndpointsUsed: false,
      placesOrders: false,
      cancelsOrders: false,
      changesLeverage: false,
      movesFunds: false,
      liveTradingEnabled: false
    }
  };
}

test("appends daily FAPI snapshots idempotently and stores aggregate candles only", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "tabdeal-fapi-history-"));
  try {
    const inputPath = path.join(root, "latest.json");
    const historyDir = path.join(root, "history");
    await writeFile(inputPath, JSON.stringify(snapshot()), "utf8");
    const first = await appendTabdealFapiBroadcastSnapshot({inputPath, historyDir});
    const second = await appendTabdealFapiBroadcastSnapshot({inputPath, historyDir});
    assert.equal(first.appended, true);
    assert.equal(second.duplicate, true);
    const contents = await readFile(first.outputPath, "utf8");
    const rows = contents.trim().split("\n");
    assert.equal(rows.length, 1);
    const record = JSON.parse(rows[0]);
    assert.equal(record.candles.length, 1);
    assert.equal(Object.hasOwn(record, "trades"), false);
    assert.equal(record.safety.apiKeyUsed, false);
    assert.equal(Object.hasOwn(record.markets[0], "messageSamples"), false);
  } finally {
    await rm(root, {recursive:true,force:true});
  }
});

test("rejects snapshots that do not explicitly prove their public-only collection boundary", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "tabdeal-fapi-history-"));
  try {
    const bad = snapshot();
    bad.safety.apiKeyUsed = true;
    const inputPath = path.join(root, "bad.json");
    await writeFile(inputPath, JSON.stringify(bad), "utf8");
    await assert.rejects(
      appendTabdealFapiBroadcastSnapshot({inputPath,historyDir:path.join(root,"history")}),
      /snapshot_invalid/
    );
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

test("collector runner writes a redacted summary and rejects empty market captures", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "tabdeal-fapi-runner-"));
  try {
    let written = "";
    let config;
    const good = snapshot();
    const result = await runCli({
      args:["--duration-seconds","60","--symbols","BTC_USDT","--output",path.join(root,"report.json")],
      collector:async options => { config=options; return good; },
      outputWriter:async (_path,contents) => { written=contents; },
      directoryCreator:async () => {},
      logger:{log(){}}
    });
    assert.equal(config.durationMs,60_000);
    assert.deepEqual(config.symbols,["BTC_USDT"]);
    assert.equal(result.summary.trades,1);
    assert.equal(JSON.parse(written).safety.liveTradingEnabled,false);

    await assert.rejects(runCli({
      args:["--duration-seconds","60","--symbols","BTC_USDT","--output",path.join(root,"empty.json")],
      collector:async () => ({
        ...good,
        quality:{...good.quality,totalTradeCount:0,connectedSymbolCount:0},
        candles:[]
      }),
      outputWriter:async()=>{},
      directoryCreator:async()=>{},
      logger:{log(){}}
    }), /no_connected_symbols/);
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

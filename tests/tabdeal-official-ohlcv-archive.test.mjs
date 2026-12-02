import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  appendArchive,
  readArchiveState
} from "../scripts/collect-tabdeal-official-ohlcv.mjs";

function candle(openTimeMs, overrides = {}) {
  return {
    recordType: "candle",
    source: "TABDEAL_OFFICIAL_OHLCV",
    provider: "TABDEAL",
    venue: "TABDEAL",
    market: "SPOT",
    symbol: "BTCUSDT",
    chartSymbol: "BTC_USDT",
    baseAsset: "BTC",
    quoteAsset: "USDT",
    quoteUnit: "USDT",
    resolution: "60",
    interval: "1h",
    intervalMs: 3_600_000,
    openTimeMs,
    closeTimeMs: openTimeMs + 3_600_000 - 1,
    open: "60000.1",
    high: "60001.2",
    low: "59999.8",
    close: "60000.9",
    volume: "0.00123456789",
    volumeUnit: "UNVERIFIED",
    capturedAtMs: openTimeMs + 3_600_000 + 5_000,
    ...overrides
  };
}

async function withArchive(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), "tabdeal-ohlcv-archive-"));
  try {
    await run(root);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

test("archive partitions candles by UTC day instead of producing oversized monthly files", async () => {
  await withArchive(async historyDir => {
    const first = Date.UTC(2026, 11, 1, 23, 0, 0);
    const second = Date.UTC(2026, 11, 2, 0, 0, 0);
    const result = await appendArchive([
      candle(first),
      candle(second, {symbol: "ETHUSDT", chartSymbol: "ETH_USDT", baseAsset: "ETH"})
    ], new Map(), historyDir);

    assert.equal(result.appendedRecordCount, 2);
    assert.deepEqual(
      (await readdir(historyDir)).sort(),
      ["2026-12-01.jsonl", "2026-12-02.jsonl"]
    );
    assert.equal(result.appendedFiles.length, 2);
  });
});

test("identical OHLCV rows are idempotent and are not written twice", async () => {
  await withArchive(async historyDir => {
    const row = candle(Date.UTC(2026, 11, 2, 10, 0, 0));
    const first = await appendArchive([row], new Map(), historyDir);
    assert.equal(first.appendedRecordCount, 1);

    const state = await readArchiveState(historyDir);
    const second = await appendArchive([row], state, historyDir);
    assert.equal(second.duplicateRecordCount, 1);
    assert.equal(second.appendedRecordCount, 0);
    assert.deepEqual(second.appendedFiles, []);

    const content = await readFile(
      path.join(historyDir, "2026-12-02.jsonl"),
      "utf8"
    );
    assert.equal(content.trim().split(/\r?\n/).length, 1);
  });
});

test("changed historical candles append explicit revisions without overwriting original evidence", async () => {
  await withArchive(async historyDir => {
    const openTimeMs = Date.UTC(2026, 11, 2, 10, 0, 0);
    const original = candle(openTimeMs);
    await appendArchive([original], new Map(), historyDir);

    const revised = candle(openTimeMs, {
      close: "60002.1",
      high: "60002.4",
      capturedAtMs: original.capturedAtMs + 86_400_000
    });
    const state = await readArchiveState(historyDir);
    const originalFingerprint = state.get("BTCUSDT|60|" + openTimeMs).fingerprint;
    const result = await appendArchive([revised], state, historyDir);

    assert.equal(result.revisionRecordCount, 1);
    assert.equal(result.appendedRecordCount, 1);

    const lines = (await readFile(
      path.join(historyDir, "2026-12-02.jsonl"),
      "utf8"
    )).trim().split(/\r?\n/).map(line => JSON.parse(line));

    assert.equal(lines.length, 2);
    assert.equal(lines[0].recordType, "candle");
    assert.equal(lines[0].close, "60000.9");
    assert.equal(lines[1].recordType, "candle_revision");
    assert.equal(lines[1].close, "60002.1");
    assert.equal(lines[1].revisionNumber, 1);
    assert.equal(lines[1].supersedesFingerprint, originalFingerprint);

    const latest = await readArchiveState(historyDir);
    assert.equal(latest.get("BTCUSDT|60|" + openTimeMs).revisionNumber, 1);
  });
});

test("archive reader rejects corrupt and foreign-source records", async () => {
  await withArchive(async historyDir => {
    await appendArchive([candle(Date.UTC(2026, 11, 2, 10, 0, 0))], new Map(), historyDir);
    const file = path.join(historyDir, "2026-12-02.jsonl");
    const original = await readFile(file, "utf8");
    await (await import("node:fs/promises")).writeFile(file, original + "{broken}\n");
    await assert.rejects(readArchiveState(historyDir), /jsonl_corrupt/);

    await (await import("node:fs/promises")).writeFile(
      file,
      JSON.stringify({...candle(Date.UTC(2026, 11, 2, 10, 0, 0)), source: "UNTRUSTED"})
    );
    await assert.rejects(readArchiveState(historyDir), /record_invalid/);
  });
});

#!/usr/bin/env node
import {mkdir, readFile, writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

function validSnapshot(snapshot) {
  return snapshot?.schemaVersion === 1 &&
    snapshot?.provider === "TABDEAL_FAPI_BROADCAST_TRADES" &&
    /^[a-f0-9]{64}$/.test(String(snapshot.captureId || "")) &&
    Array.isArray(snapshot.candles) &&
    Array.isArray(snapshot.markets) &&
    snapshot.safety?.publicWebsocketOnly === true &&
    snapshot.safety?.apiKeyUsed === false &&
    snapshot.safety?.apiSecretUsed === false &&
    snapshot.safety?.privateEndpointsUsed === false &&
    snapshot.safety?.placesOrders === false &&
    snapshot.safety?.movesFunds === false &&
    snapshot.safety?.changesLeverage === false &&
    snapshot.safety?.liveTradingEnabled === false &&
    snapshot.quality?.candleCoverage === "partial_sampled_trade_tape";
}

export async function appendTabdealFapiBroadcastSnapshot({
  inputPath = path.join("artifacts", "tabdeal-fapi-broadcast", "latest.json"),
  historyDir = path.join("data", "tabdeal-fapi-broadcast"),
  readFileImpl = readFile,
  writeFileImpl = writeFile,
  mkdirImpl = mkdir
} = {}) {
  const snapshot = JSON.parse(await readFileImpl(inputPath, "utf8"));
  if (!validSnapshot(snapshot)) {
    throw new Error("tabdeal_fapi_broadcast_history_snapshot_invalid");
  }
  const capturedAt = new Date(snapshot.endedAt);
  if (!Number.isFinite(capturedAt.getTime())) {
    throw new Error("tabdeal_fapi_broadcast_history_capture_time_invalid");
  }
  const day = capturedAt.toISOString().slice(0, 10);
  const outputPath = path.join(historyDir, day + ".jsonl");
  await mkdirImpl(path.dirname(outputPath), {recursive: true});

  let existing = "";
  try {
    existing = await readFileImpl(outputPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const seen = new Set();
  for (const line of existing.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      throw new Error("tabdeal_fapi_broadcast_history_existing_jsonl_corrupt");
    }
    if (typeof record.captureId === "string") seen.add(record.captureId);
  }
  if (seen.has(snapshot.captureId)) {
    return {appended: false, duplicate: true, outputPath, captureId: snapshot.captureId};
  }

  // Keep the durable archive compact: aggregate candles and market-level quality
  // only. Never persist raw broadcast messages or any account-specific material.
  const record = {
    schemaVersion: snapshot.schemaVersion,
    provider: snapshot.provider,
    captureId: snapshot.captureId,
    startedAt: snapshot.startedAt,
    endedAt: snapshot.endedAt,
    requestedSymbols: snapshot.requestedSymbols,
    markets: snapshot.markets.map(({messageSamples, ...market}) => market),
    candles: snapshot.candles,
    quality: snapshot.quality,
    methodology: snapshot.methodology,
    safety: snapshot.safety
  };
  const line = JSON.stringify(record);
  await writeFileImpl(outputPath,
    existing + (existing && !existing.endsWith("\n") ? "\n" : "") + line + "\n",
    "utf8"
  );
  return {appended: true, duplicate: false, outputPath, captureId: snapshot.captureId};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  appendTabdealFapiBroadcastSnapshot({
    inputPath: process.argv[2] || undefined,
    historyDir: process.argv[3] || undefined
  }).then(result => {
    console.log("TABDEAL_FAPI_BROADCAST_HISTORY_APPEND");
    console.log(JSON.stringify(result, null, 2));
  }).catch(error => {
    console.error("TABDEAL_FAPI_BROADCAST_HISTORY_APPEND_FAILED");
    console.error(String(error?.message || error).slice(0, 180));
    process.exitCode = 1;
  });
}

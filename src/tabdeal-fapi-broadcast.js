
export const TABDEAL_FAPI_BROADCAST_WS_URL =
  "wss://api1.tabdeal.org/special_margin/broadcast/";

export const TABDEAL_FAPI_BROADCAST_DEFAULT_SYMBOLS = Object.freeze([
  "BTC_USDT", "ETH_USDT", "XRP_USDT", "BNB_USDT",
  "SOL_USDT", "TRX_USDT", "ADA_USDT", "DOGE_USDT"
]);

const MAX_SYMBOLS = 16;
const MAX_TRADES_PER_SYMBOL = 50_000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeSymbol(value) {
  const symbol = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{2,20}_[A-Z0-9]{2,20}$/.test(symbol) ? symbol : null;
}

function decimalString(value, {allowZero = false} = {}) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  if (!/^\d{1,40}(?:\.\d{1,30})?$/.test(raw)) return null;
  const number = Number(raw);
  if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0)) return null;
  return raw;
}

function integerString(value, {allowZero = false} = {}) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  if (!/^\d{1,30}$/.test(raw)) return null;
  try {
    const number = BigInt(raw);
    if (allowZero ? number < 0n : number <= 0n) return null;
    return number.toString();
  } catch {
    return null;
  }
}

function timestampMs(value) {
  const raw = integerString(value);
  if (raw === null) return null;
  const number = Number(raw);
  return Number.isSafeInteger(number) ? number : null;
}

function timestampFromUpdated(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value.trim());
  if (!match) return null;
  const milliseconds = (match[3] || "").slice(0, 3).padEnd(3, "0");
  const iso = match[1] + "T" + match[2] + "." + milliseconds + match[4];
  const parsed = Date.parse(iso);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function rawMessageObject(raw) {
  try {
    if (typeof raw === "string") return JSON.parse(raw);
    if (typeof Buffer !== "undefined" && Buffer.isBuffer(raw)) return JSON.parse(raw.toString("utf8"));
  } catch { return null; }
  return isRecord(raw) ? raw : null;
}

/** Normalize Node Buffer, browser Blob and WHATWG binary WebSocket frames. */
export async function decodeTabdealFapiBroadcastMessage(raw) {
  if (typeof raw === "string") return raw;
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (typeof ArrayBuffer !== "undefined" && raw instanceof ArrayBuffer) {
    return new TextDecoder("utf-8", {fatal:false}).decode(raw);
  }
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(raw)) {
    return new TextDecoder("utf-8", {fatal:false}).decode(
      new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    );
  }
  if (raw && typeof raw.text === "function") return await raw.text();
  return raw;
}

/**
 * Parse the documented FAPI Broadcast trade envelope and the live schema observed on the endpoint.
 * The API's public commission field is retained as source metadata, but it
 * must never be treated as this user's actual fee schedule.
 */
export function parseTabdealFapiBroadcastTrade(raw, expectedSymbol, receivedAtMs = Date.now()) {
  const expected = normalizeSymbol(expectedSymbol);
  if (!expected || !Number.isSafeInteger(receivedAtMs) || receivedAtMs <= 0) {
    return {status: "invalid_input"};
  }

  const message = rawMessageObject(raw);
  if (!message) return {status: "malformed_json"};
  if (typeof message.error === "string") {
    return {status: "server_error", error: message.error.slice(0, 160)};
  }
  if (!isRecord(message.trade)) return {status: "ignored_message"};

  const source = message.trade;
  const exchangeSymbol = String(source.symbol ?? "").trim().toUpperCase();
  const normalizedSourceSymbol = normalizeSymbol(exchangeSymbol);
  const legacySourceSymbol = /^[A-Z0-9]{4,40}$/.test(exchangeSymbol) &&
    exchangeSymbol === expected.replace("_", "");
  if (normalizedSourceSymbol !== expected && !legacySourceSymbol) {
    return {status: "symbol_mismatch"};
  }

  const price = decimalString(source.price);
  const qty = decimalString(source.qty ?? source.amount);
  const quoteQtySource = decimalString(source.quoteQty);
  const timeMs = timestampMs(source.time) ?? timestampFromUpdated(source.updated);
  const sequence = integerString(source.sequence);
  const sourceId = integerString(source.id);
  const orderId = integerString(source.orderId, {allowZero: true});
  const sideName = String(source.side_name ?? "").trim().toUpperCase();
  const reportedSide = sideName === "BUY" || sideName === "SELL" ? sideName : null;
  const hasLegacyDirection = typeof source.buyer === "boolean" && typeof source.maker === "boolean";

  if (price === null || qty === null || timeMs === null ||
      (sourceId === null && sequence === null) ||
      (!hasLegacyDirection && reportedSide === null)) {
    return {status: "invalid_trade_fields"};
  }

  const quoteQty = quoteQtySource ?? multiplyPositiveDecimals(price, qty);
  if (quoteQty === null) return {status: "invalid_trade_fields"};

  const id = sourceId ?? [sequence, timeMs, price, qty, reportedSide || "UNKNOWN"].join(":");
  const dedupeKey = sourceId !== null
    ? sourceId
    : [sequence, timeMs, price, qty, reportedSide || "UNKNOWN"].join("|");

  const commission = source.commission === undefined
    ? null
    : decimalString(source.commission, {allowZero: true});
  if (source.commission !== undefined && commission === null) {
    return {status: "invalid_trade_commission"};
  }
  const commissionAsset = source.commissionAsset === undefined
    ? null
    : String(source.commissionAsset).trim().toUpperCase().slice(0, 20);

  return {
    status: "trade",
    trade: {
      symbol: expected,
      exchangeSymbol,
      id,
      dedupeKey,
      sequence,
      orderId,
      price,
      qty,
      quoteQty,
      timeMs,
      buyer: typeof source.buyer === "boolean" ? source.buyer : null,
      maker: typeof source.maker === "boolean" ? source.maker : null,
      reportedSide,
      commission,
      commissionAsset,
      receivedAtMs,
      receiveLagMs: receivedAtMs - timeMs
    }
  };
}

function normalizePositiveDecimal(value) {
  const [wholeRaw, fractionRaw = ""] = String(value).split(".");
  const whole = wholeRaw.replace(/^0+(?=\d)/, "") || "0";
  const fraction = fractionRaw.replace(/0+$/, "");
  return fraction ? whole + "." + fraction : whole;
}

function comparePositiveDecimals(left, right) {
  const [leftWhole, leftFraction = ""] = normalizePositiveDecimal(left).split(".");
  const [rightWhole, rightFraction = ""] = normalizePositiveDecimal(right).split(".");
  if (leftWhole.length !== rightWhole.length) {
    return leftWhole.length < rightWhole.length ? -1 : 1;
  }
  if (leftWhole !== rightWhole) return leftWhole < rightWhole ? -1 : 1;
  const width = Math.max(leftFraction.length, rightFraction.length);
  const a = leftFraction.padEnd(width, "0");
  const b = rightFraction.padEnd(width, "0");
  return a === b ? 0 : a < b ? -1 : 1;
}

function addPositiveDecimals(left, right) {
  const [leftWhole, leftFraction = ""] = String(left).split(".");
  const [rightWhole, rightFraction = ""] = String(right).split(".");
  const scale = Math.max(leftFraction.length, rightFraction.length);
  const leftUnits = BigInt(leftWhole + leftFraction.padEnd(scale, "0"));
  const rightUnits = BigInt(rightWhole + rightFraction.padEnd(scale, "0"));
  const total = (leftUnits + rightUnits).toString().padStart(scale + 1, "0");
  if (scale === 0) return total;
  const split = total.length - scale;
  return normalizePositiveDecimal(total.slice(0, split) + "." + total.slice(split));
}

function multiplyPositiveDecimals(left, right) {
  const [leftWhole, leftFraction = ""] = String(left).split(".");
  const [rightWhole, rightFraction = ""] = String(right).split(".");
  const scale = leftFraction.length + rightFraction.length;
  const product = (BigInt(leftWhole + leftFraction) * BigInt(rightWhole + rightFraction))
    .toString().padStart(scale + 1, "0");
  if (scale === 0) return product;
  const split = product.length - scale;
  return normalizePositiveDecimal(product.slice(0, split) + "." + product.slice(split));
}

function compareTradeIds(left, right) {
  const a = left.sequence === null || left.sequence === undefined ? null : BigInt(left.sequence);
  const b = right.sequence === null || right.sequence === undefined ? null : BigInt(right.sequence);
  if (a !== null && b !== null && a !== b) return a < b ? -1 : 1;
  return String(left.id).localeCompare(String(right.id));
}

/**
 * Build observed 1m trade bars. These are deliberately labelled partial:
 * the collector samples bounded websocket windows and does not claim
 * continuous minute coverage between scheduled runs.
 */
export function aggregateTabdealFapiTrades(trades, {intervalMs = 60_000} = {}) {
  if (!Array.isArray(trades) ||
      !Number.isSafeInteger(intervalMs) || intervalMs < 1_000) {
    throw new Error("tabdeal_fapi_trade_aggregation_input_invalid");
  }
  const ordered = [...trades].sort((a, b) =>
    a.timeMs - b.timeMs || compareTradeIds(a, b)
  );
  const bars = new Map();

  for (const trade of ordered) {
    if (!isRecord(trade) || !normalizeSymbol(trade.symbol) ||
        !Number.isSafeInteger(trade.timeMs) || trade.timeMs <= 0 ||
        decimalString(trade.price) === null ||
        decimalString(trade.qty) === null ||
        decimalString(trade.quoteQty) === null ||
        !((typeof trade.buyer === "boolean" && typeof trade.maker === "boolean") ||
        trade.reportedSide === "BUY" || trade.reportedSide === "SELL")) {
      continue;
    }
    const openTime = Math.floor(trade.timeMs / intervalMs) * intervalMs;
    const key = trade.symbol + ":" + openTime;
    let bar = bars.get(key);

    if (!bar) {
      bar = {
        symbol: trade.symbol,
        interval: intervalMs === 60_000 ? "1m" : intervalMs + "ms",
        openTime,
        closeTime: openTime + intervalMs - 1,
        open: trade.price,
        high: trade.price,
        low: trade.price,
        close: trade.price,
        baseVolume: "0",
        quoteVolume: "0",
        takerBuyBaseVolume: "0",
        takerSellBaseVolume: "0",
        makerBaseVolume: "0",
        reportedBuyBaseVolume: "0",
        reportedSellBaseVolume: "0",
        reportedBuyQuoteVolume: "0",
        reportedSellQuoteVolume: "0",
        tradeCount: 0,
        firstTradeId: trade.id,
        lastTradeId: trade.id,
        firstTradeAt: new Date(trade.timeMs).toISOString(),
        lastTradeAt: new Date(trade.timeMs).toISOString(),
        minReceiveLagMs: trade.receiveLagMs ?? null,
        maxReceiveLagMs: trade.receiveLagMs ?? null,
        coverage: "partial_sampled_trade_tape"
      };
      bars.set(key, bar);
    }

    if (comparePositiveDecimals(trade.price, bar.high) > 0) bar.high = trade.price;
    if (comparePositiveDecimals(trade.price, bar.low) < 0) bar.low = trade.price;
    bar.close = trade.price;
    bar.baseVolume = addPositiveDecimals(bar.baseVolume, trade.qty);
    bar.quoteVolume = addPositiveDecimals(bar.quoteVolume, trade.quoteQty);
    if (trade.reportedSide === "BUY") {
      bar.reportedBuyBaseVolume = addPositiveDecimals(bar.reportedBuyBaseVolume, trade.qty);
      bar.reportedBuyQuoteVolume = addPositiveDecimals(bar.reportedBuyQuoteVolume, trade.quoteQty);
    } else if (trade.reportedSide === "SELL") {
      bar.reportedSellBaseVolume = addPositiveDecimals(bar.reportedSellBaseVolume, trade.qty);
      bar.reportedSellQuoteVolume = addPositiveDecimals(bar.reportedSellQuoteVolume, trade.quoteQty);
    }
    if (trade.buyer === true && trade.maker === false) {
      bar.takerBuyBaseVolume = addPositiveDecimals(bar.takerBuyBaseVolume, trade.qty);
    }
    if (trade.buyer === false && trade.maker === false) {
      bar.takerSellBaseVolume = addPositiveDecimals(bar.takerSellBaseVolume, trade.qty);
    }
    if (trade.maker === true) {
      bar.makerBaseVolume = addPositiveDecimals(bar.makerBaseVolume, trade.qty);
    }
    bar.tradeCount++;
    bar.lastTradeId = trade.id;
    bar.lastTradeAt = new Date(trade.timeMs).toISOString();
    if (Number.isFinite(trade.receiveLagMs)) {
      bar.minReceiveLagMs = bar.minReceiveLagMs === null
        ? trade.receiveLagMs : Math.min(bar.minReceiveLagMs, trade.receiveLagMs);
      bar.maxReceiveLagMs = bar.maxReceiveLagMs === null
        ? trade.receiveLagMs : Math.max(bar.maxReceiveLagMs, trade.receiveLagMs);
    }
  }

  return [...bars.values()]
    .sort((a, b) => a.openTime - b.openTime || a.symbol.localeCompare(b.symbol))
    .map(bar => ({
      ...bar,
      baseVolume: normalizePositiveDecimal(bar.baseVolume),
      quoteVolume: normalizePositiveDecimal(bar.quoteVolume),
      takerBuyBaseVolume: normalizePositiveDecimal(bar.takerBuyBaseVolume),
      takerSellBaseVolume: normalizePositiveDecimal(bar.takerSellBaseVolume),
      makerBaseVolume: normalizePositiveDecimal(bar.makerBaseVolume),
      reportedBuyBaseVolume: normalizePositiveDecimal(bar.reportedBuyBaseVolume),
      reportedSellBaseVolume: normalizePositiveDecimal(bar.reportedSellBaseVolume),
      reportedBuyQuoteVolume: normalizePositiveDecimal(bar.reportedBuyQuoteVolume),
      reportedSellQuoteVolume: normalizePositiveDecimal(bar.reportedSellQuoteVolume)
    }));
}

function validateSymbols(symbols) {
  if (!Array.isArray(symbols) || symbols.length < 1 || symbols.length > MAX_SYMBOLS) {
    throw new Error("tabdeal_fapi_broadcast_symbols_invalid");
  }
  const normalized = symbols.map(normalizeSymbol);
  if (normalized.some(value => value === null) ||
      new Set(normalized).size !== normalized.length) {
    throw new Error("tabdeal_fapi_broadcast_symbol_not_allowlisted");
  }
  return normalized;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function collectTabdealFapiBroadcastTrades({
  symbols = TABDEAL_FAPI_BROADCAST_DEFAULT_SYMBOLS,
  durationMs = 180_000,
  connectionTimeoutMs = 15_000,
  WebSocketImpl = globalThis.WebSocket,
  clock = () => Date.now(),
  wait = delay
} = {}) {
  const requestedSymbols = validateSymbols(symbols);
  if (!Number.isSafeInteger(durationMs) || durationMs < 5_000 || durationMs > 240_000) {
    throw new Error("tabdeal_fapi_broadcast_duration_invalid");
  }
  if (!Number.isSafeInteger(connectionTimeoutMs) || connectionTimeoutMs < 1_000 ||
      connectionTimeoutMs > 60_000) {
    throw new Error("tabdeal_fapi_broadcast_connection_timeout_invalid");
  }
  if (typeof WebSocketImpl !== "function") {
    throw new Error("tabdeal_fapi_broadcast_websocket_unavailable");
  }

  const startedAtMs = clock();
  if (!Number.isSafeInteger(startedAtMs) || startedAtMs <= 0) {
    throw new Error("tabdeal_fapi_broadcast_clock_invalid");
  }

  const states = new Map(requestedSymbols.map(symbol => [symbol, {
    symbol,
    socket: null,
    connected: false,
    subscriptionSent: false,
    closeCode: null,
    closeReason: null,
    closedEarly: false,
    messages: 0,
    trades: [],
    seenTradeIds: new Set(),
    duplicateTradeCount: 0,
    malformedMessageCount: 0,
    ignoredMessageCount: 0,
    serverErrorCount: 0,
    errors: [],
    parseStatusCounts: {},
    messageSamples: [],
    pendingMessageTasks: new Set(),
    truncated: false
  }]));

  let capturing = true;

  const connectionPromises = [...states.values()].map(state => new Promise(resolve => {
    let settled = false;
    let connectionTimer;
    const settle = value => {
      if (settled) return;
      settled = true;
      clearTimeout(connectionTimer);
      resolve(value);
    };

    try {
      state.socket = new WebSocketImpl(TABDEAL_FAPI_BROADCAST_WS_URL);
    } catch (error) {
      state.errors.push(String(error?.message || "websocket_connect_failed").slice(0, 160));
      settle(false);
      return;
    }

    connectionTimer = setTimeout(() => {
      state.errors.push("websocket_open_timeout");
      try { state.socket?.close(); } catch {}
      settle(false);
    }, connectionTimeoutMs);

    state.socket.addEventListener("open", () => {
      state.connected = true;
      try {
        // FAPI Broadcast requires a plain-text market symbol, not JSON.
        state.socket.send(state.symbol);
        state.subscriptionSent = true;
        settle(true);
      } catch (error) {
        state.errors.push(String(error?.message || "websocket_subscribe_send_failed").slice(0, 160));
        settle(false);
      }
    });

    state.socket.addEventListener("message", event => {
      if (!capturing) return;
      state.messages++;
      const raw = event?.data;
      const dataKind = raw === null ? "null" : raw === undefined ? "undefined"
        : (raw?.constructor?.name || typeof raw);
      const task = (async () => {
        try {
          const decoded = await decodeTabdealFapiBroadcastMessage(raw);
          const preview = typeof decoded === "string" ? decoded.slice(0, 600) : String(decoded).slice(0, 200);
          const parsed = parseTabdealFapiBroadcastTrade(decoded, state.symbol, clock());
          state.parseStatusCounts[parsed.status] = (state.parseStatusCounts[parsed.status] || 0) + 1;
          if (state.messageSamples.length < 4) state.messageSamples.push({dataKind, decodedType:typeof decoded, status:parsed.status, preview});
          if (parsed.status === "trade") {
            const dedupeKey = parsed.trade.dedupeKey ?? parsed.trade.id;
            if (state.seenTradeIds.has(dedupeKey)) { state.duplicateTradeCount++; return; }
            state.seenTradeIds.add(dedupeKey);
            if (state.trades.length < MAX_TRADES_PER_SYMBOL) state.trades.push(parsed.trade);
            else state.truncated = true;
          } else if (parsed.status === "malformed_json" || parsed.status === "invalid_trade_fields" ||
                     parsed.status === "symbol_mismatch" || parsed.status === "invalid_trade_commission") {
            state.malformedMessageCount++;
          } else if (parsed.status === "server_error") {
            state.serverErrorCount++;
            state.errors.push(parsed.error);
          } else state.ignoredMessageCount++;
        } catch (error) {
          state.parseStatusCounts.decoder_error = (state.parseStatusCounts.decoder_error || 0) + 1;
          if (state.messageSamples.length < 4) state.messageSamples.push({
            dataKind, decodedType:"error", status:"decoder_error",
            preview:String(error?.message || "decode_error").slice(0,160)
          });
        }
      })();
      state.pendingMessageTasks.add(task);
      task.then(() => state.pendingMessageTasks.delete(task), () => state.pendingMessageTasks.delete(task));
    });

    state.socket.addEventListener("error", event => {
      const message = String(event?.message || "websocket_error").slice(0, 160);
      state.errors.push(message);
      settle(false);
    });

    state.socket.addEventListener("close", event => {
      state.closeCode = Number.isInteger(event?.code) ? event.code : null;
      state.closeReason = String(event?.reason || "").slice(0, 120) || null;
      if (capturing) state.closedEarly = true;
      settle(false);
    });
  }));

  const connectionResults = await Promise.all(connectionPromises);
  await wait(durationMs);
  const endedAtMs = clock();
  capturing = false;
  await Promise.all([...states.values()].flatMap(state => [...state.pendingMessageTasks]));

  for (const state of states.values()) {
    try {
      if (state.socket && state.socket.readyState !== 3) {
        state.socket.close(1000, "capture-window-complete");
      }
    } catch {
      state.errors.push("websocket_close_failed");
    }
  }

  const markets = [...states.values()].map(state => {
    const chronological = [...state.trades].sort((a, b) =>
      a.timeMs - b.timeMs || compareTradeIds(a, b)
    );
    const firstTrade = chronological[0] ?? null;
    const lastTrade = chronological.at(-1) ?? null;
    return {
      symbol: state.symbol,
      connected: state.connected,
      subscriptionSent: state.subscriptionSent,
      closeCode: state.closeCode,
      closeReason: state.closeReason,
      closedEarly: state.closedEarly,
      messageCount: state.messages,
      tradeCount: state.trades.length,
      duplicateTradeCount: state.duplicateTradeCount,
      malformedMessageCount: state.malformedMessageCount,
      ignoredMessageCount: state.ignoredMessageCount,
      serverErrorCount: state.serverErrorCount,
      parseStatusCounts: state.parseStatusCounts,
      messageSamples: state.messageSamples,
      firstTradeAt: firstTrade ? new Date(firstTrade.timeMs).toISOString() : null,
      lastTradeAt: lastTrade ? new Date(lastTrade.timeMs).toISOString() : null,
      firstTradeId: firstTrade?.id ?? null,
      lastTradeId: lastTrade?.id ?? null,
      truncated: state.truncated,
      errors: state.errors.slice(0, 10)
    };
  });

  const trades = [...states.values()].flatMap(state => state.trades);
  const candles = aggregateTabdealFapiTrades(trades);
  const captureMaterial = {
    startedAtMs, endedAtMs, requestedSymbols,
    tradeCounts: markets.map(row => [row.symbol, row.tradeCount]),
    firstCandle: candles[0]?.openTime ?? null,
    lastCandle: candles.at(-1)?.openTime ?? null
  };
  const captureId = await sha256Hex(JSON.stringify(captureMaterial));
  const connectedSymbolCount = markets.filter(row => row.connected && row.subscriptionSent).length;
  const symbolsWithTrades = markets.filter(row => row.tradeCount > 0).length;
  const totalTradeCount = markets.reduce((sum, row) => sum + row.tradeCount, 0);
  const totalDuplicateTradeCount = markets.reduce((sum, row) => sum + row.duplicateTradeCount, 0);
  const totalMalformedMessageCount = markets.reduce((sum, row) => sum + row.malformedMessageCount, 0);

  return {
    schemaVersion: 1,
    provider: "TABDEAL_FAPI_BROADCAST_TRADES",
    captureId,
    websocketUrl: TABDEAL_FAPI_BROADCAST_WS_URL,
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
    durationMs: Math.max(0, endedAtMs - startedAtMs),
    requestedSymbols,
    markets,
    candles,
    quality: {
      requestedSymbolCount: requestedSymbols.length,
      connectedSymbolCount,
      symbolsWithTrades,
      totalTradeCount,
      totalDuplicateTradeCount,
      totalMalformedMessageCount,
      allRequestedSocketsOpened: connectionResults.every(Boolean),
      noEarlySocketClosures: markets.every(row => !row.closedEarly),
      historyContinuity: "not_established_sampled_capture_windows",
      candleCoverage: "partial_sampled_trade_tape"
    },
    methodology: {
      channel: "special_margin/broadcast",
      subscriptionFormat: "plain text BASE_QUOTE per WebSocket connection",
      eventEnvelope: "{trade:{symbol,id,orderId,price,qty,quoteQty,time,buyer,maker,...}}",
      candleInterval: "1m",
      aggregation: "trade-event OHLCV; legacy buyer/maker taker volumes and separately labelled reported-side volumes; no interpolation",
      supportedTradeSchemas: [
        "documented: id/orderId/qty/quoteQty/time/buyer/maker",
        "observed: sequence/amount/updated/side_name with underscore symbol"
      ],
      commissionUsage: "broadcast commission metadata is not assumed to be the account's fee schedule",
      coverage: "bounded capture windows; gaps between scheduled runs are not backfilled"
    },
    safety: {
      publicWebsocketOnly: true,
      apiKeyUsed: false,
      apiSecretUsed: false,
      privateEndpointsUsed: false,
      authenticatedAccountAccess: false,
      placesOrders: false,
      cancelsOrders: false,
      changesLeverage: false,
      movesFunds: false,
      liveTradingEnabled: false
    }
  };
}

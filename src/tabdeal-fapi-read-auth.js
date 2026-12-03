import {createHmac} from "node:crypto";

const FAPI_READ_BASE = "https://api1.tabdeal.org/r/fapi";
export const TABDEAL_FAPI_AUDIT_SYMBOLS = Object.freeze([
  "BTCUSDT", "ETHUSDT", "XRPUSDT", "BNBUSDT",
  "SOLUSDT", "TRXUSDT", "ADAUSDT", "DOGEUSDT"
]);
export const TABDEAL_FAPI_AUDIT_SYMBOL_VARIANTS = Object.freeze([
  "BTCUSDT",
  "BTC_USDT"
]);

const ALLOWED_FAPI_SYMBOLS = new Set([
  ...TABDEAL_FAPI_AUDIT_SYMBOLS,
  ...TABDEAL_FAPI_AUDIT_SYMBOLS.map(symbol => symbol.slice(0,-4) + "_USDT")
]);
function compactFapiUsdtSymbol(symbol) {
  if (typeof symbol !== "string") return null;
  if (/^[A-Z0-9]{1,20}_USDT$/.test(symbol)) return symbol.replace("_USDT", "USDT");
  if (/^[A-Z0-9]{1,20}USDT$/.test(symbol)) return symbol;
  return null;
}

function fapiUsdtSymbolAlias(symbol, format) {
  const compact = compactFapiUsdtSymbol(symbol);
  if (!compact) return null;
  const base = compact.slice(0, -4);
  return format === "UNDERSCORE" ? base + "_USDT" : compact;
}

const isAllowlistedFapiUsdtSymbol = symbol =>
  ALLOWED_FAPI_SYMBOLS.has(symbol) || compactFapiUsdtSymbol(symbol) !== null;

const ALLOWED_PATHS = new Set([
  "/v3/account",
  "/v3/balance",
  "/v3/positionRisk",
  "/v1/leverage",
  "/v1/userTrades",
  "/v1/income",
  "/v1/transfer",
  "/v1/position",
  "/v1/forceOrders",
  "/v1/openOrders"
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeTimestamp(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function safeCode(value) {
  const code = value?.code;
  return typeof code === "number" || (typeof code === "string" && code.length <= 32)
    ? code : null;
}

function pickParams(path, params) {
  if (!isRecord(params)) throw new Error("fapi_audit_params_invalid");
  const keys = Object.keys(params);
  const allow = (expected, fields) => {
    if (keys.some(key => !fields.includes(key))) {
      throw new Error("fapi_audit_param_not_allowlisted");
    }
    for (const key of expected) {
      if (params[key] === undefined || params[key] === null) {
        throw new Error("fapi_audit_required_param_missing");
      }
    }
  };

  if (["/v3/account", "/v3/balance", "/v3/positionRisk"].includes(path)) {
    allow([], []);
    return {};
  }
  if (path === "/v1/leverage") {
    allow(["symbol"], ["symbol"]);
    if (!isAllowlistedFapiUsdtSymbol(params.symbol)) {
      throw new Error("fapi_audit_symbol_not_allowlisted");
    }
    return {symbol: params.symbol};
  }
  if (path === "/v1/userTrades") {
    allow(["symbol"], ["symbol", "startTime", "endTime", "limit"]);
    if (!isAllowlistedFapiUsdtSymbol(params.symbol)) {
      throw new Error("fapi_audit_symbol_not_allowlisted");
    }
    const result = {symbol: params.symbol};
    if (params.startTime !== undefined) {
      if (!Number.isSafeInteger(params.startTime) || params.startTime <= 0) {
        throw new Error("fapi_audit_start_time_invalid");
      }
      result.startTime = params.startTime;
    }
    if (params.endTime !== undefined) {
      if (!Number.isSafeInteger(params.endTime) || params.endTime <= 0) {
        throw new Error("fapi_audit_end_time_invalid");
      }
      result.endTime = params.endTime;
    }
    if (params.limit !== undefined) {
      if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 1000) {
        throw new Error("fapi_audit_limit_invalid");
      }
      result.limit = params.limit;
    }
    return result;
  }
  if (path === "/v1/income") {
    allow([], ["startTime", "endTime", "limit"]);
    const result = {};
    if (params.startTime !== undefined) {
      if (!Number.isSafeInteger(params.startTime) || params.startTime <= 0) {
        throw new Error("fapi_audit_start_time_invalid");
      }
      result.startTime = params.startTime;
    }
    if (params.endTime !== undefined) {
      if (!Number.isSafeInteger(params.endTime) || params.endTime <= 0) {
        throw new Error("fapi_audit_end_time_invalid");
      }
      result.endTime = params.endTime;
    }
    if (params.limit !== undefined) {
      if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 100) {
        throw new Error("fapi_audit_income_limit_invalid");
      }
      result.limit = params.limit;
    }
    return result;
  }
  if (path === "/v1/openOrders") {
    allow([], ["symbol", "limit"]);
    const result = {};
    if (params.symbol !== undefined) {
      if (!isAllowlistedFapiUsdtSymbol(params.symbol)) {
        throw new Error("fapi_audit_symbol_not_allowlisted");
      }
      result.symbol = params.symbol;
    }
    if (params.limit !== undefined) {
      if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 100) {
        throw new Error("fapi_audit_open_orders_limit_invalid");
      }
      result.limit = params.limit;
    }
    return result;
  }
  if (path === "/v1/position") {
    allow([], ["symbol", "startTime", "endTime", "limit"]);
    const result = {};
    if (params.symbol !== undefined) {
      if (!isAllowlistedFapiUsdtSymbol(params.symbol)) {
        throw new Error("fapi_audit_symbol_not_allowlisted");
      }
      result.symbol = params.symbol;
    }
    for (const key of ["startTime", "endTime"]) {
      if (params[key] !== undefined) {
        if (!Number.isSafeInteger(params[key]) || params[key] <= 0) {
          throw new Error("fapi_audit_" + key + "_invalid");
        }
        result[key] = params[key];
      }
    }
    if (result.startTime !== undefined && result.endTime !== undefined) {
      if (result.startTime > result.endTime) {
        throw new Error("fapi_audit_position_time_range_invalid");
      }
      if (result.endTime - result.startTime > 90 * 24 * 60 * 60 * 1000) {
        throw new Error("fapi_audit_position_time_range_too_large");
      }
    }
    if (params.limit !== undefined) {
      if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 100) {
        throw new Error("fapi_audit_position_limit_invalid");
      }
      result.limit = params.limit;
    }
    return result;
  }
  if (path === "/v1/forceOrders") {
    allow([], ["symbol"]);
    const result = {};
    if (params.symbol !== undefined) {
      if (!isAllowlistedFapiUsdtSymbol(params.symbol)) {
        throw new Error("fapi_audit_symbol_not_allowlisted");
      }
      result.symbol = params.symbol;
    }
    return result;
  }
  if (path === "/v1/transfer") {
    allow([], ["startTime", "endTime", "limit"]);
    const result = {};
    for (const key of ["startTime", "endTime"]) {
      if (params[key] !== undefined) {
        if (!Number.isSafeInteger(params[key]) || params[key] <= 0) {
          throw new Error("fapi_audit_" + key + "_invalid");
        }
        result[key] = params[key];
      }
    }
    if (result.startTime !== undefined && result.endTime !== undefined &&
        result.startTime > result.endTime) {
      throw new Error("fapi_audit_transfer_time_range_invalid");
    }
    if (params.limit !== undefined) {
      if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 100) {
        throw new Error("fapi_audit_transfer_limit_invalid");
      }
      result.limit = params.limit;
    }
    return result;
  }
  throw new Error("fapi_audit_path_not_allowlisted");
}

/** Builds GET-only signatures for an exact FAPI read endpoint allowlist. */
export function buildTabdealSignedFapiReadRequest({
  apiKey,
  apiSecret,
  path,
  params = {},
  timestamp = Date.now(),
  receiveWindow = 5000
} = {}) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("tabdeal_fapi_api_key_missing");
  }
  if (typeof apiSecret !== "string" || !apiSecret.trim()) {
    throw new Error("tabdeal_fapi_api_secret_missing");
  }
  if (!ALLOWED_PATHS.has(path)) throw new Error("fapi_audit_path_not_allowlisted");
  if (!safeTimestamp(timestamp)) throw new Error("fapi_audit_timestamp_invalid");
  if (!Number.isInteger(receiveWindow) || receiveWindow < 1000 || receiveWindow > 60000) {
    throw new Error("fapi_audit_receive_window_invalid");
  }

  const safeParams = pickParams(path, params);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(safeParams)) query.append(key, String(value));
  query.append("timestamp", String(timestamp));
  query.append("recvWindow", String(receiveWindow));
  const unsignedQuery = query.toString();
  const signature = createHmac("sha256", apiSecret)
    .update(unsignedQuery, "utf8")
    .digest("hex");
  const url = new URL(FAPI_READ_BASE + path);
  url.search = unsignedQuery + "&signature=" + signature;
  return Object.freeze({
    method: "GET",
    url: url.toString(),
    headers: Object.freeze({
      accept: "application/json",
      "X-MBX-APIKEY": apiKey
    }),
    securityClass: "TRADE_READ_ONLY",
    privateRead: true,
    mutatingRequest: false
  });
}

function safeApiErrorClass(data) {
  const code = Number(data?.code);
  if (code === 1207) return "fapi_feature_disabled_or_time_range_error";
  if (code === 1208) return "fapi_invalid_symbol_or_asset";
  if (code === 1209) return "fapi_collateral_or_order_constraints";
  if (code === 1203) return "fapi_parameter_invalid";
  if (code === 1300) return "fapi_unknown_server_error";
  const message = String(data?.msg ?? data?.message ?? data?.detail ?? "").toLowerCase();
  if (/symbol|market|instrument/.test(message)) return "symbol_or_market_rejected";
  if (/permission|forbidden|unauthori[sz]ed|access denied/.test(message)) return "permission_denied";
  if (/signature|timestamp|api.?key|recv.?window/.test(message)) return "authentication_or_signature_error";
  if (/balance|margin|collateral|account/.test(message)) return "account_or_collateral_issue";
  if (/not found|does not exist|unknown resource/.test(message)) return "resource_not_found";
  if (/parameter|invalid|required|missing/.test(message)) return "parameter_rejected";
  if (/internal|server|unexpected/.test(message)) return "server_internal_error";
  return "unclassified_api_error";
}

function safeSchemaSummary(data) {
  if (Array.isArray(data)) {
    const rowFields = [...new Set(data.slice(0,20).flatMap(row =>
      isRecord(row) ? Object.keys(row) : []
    ))].sort();
    return {rootType:"array",rowCount:data.length,rowFieldNames:rowFields};
  }
  if (!isRecord(data)) {
    return {rootType:data===null?"null":typeof data,rootFieldNames:[],arrayFields:[]};
  }
  const rootFieldNames = Object.keys(data).sort();
  const arrayFields = rootFieldNames.flatMap(key => {
    const value = data[key];
    if (!Array.isArray(value)) return [];
    return [{
      fieldName:key,
      rowCount:value.length,
      rowFieldNames:[...new Set(value.slice(0,20).flatMap(row =>
        isRecord(row) ? Object.keys(row) : []
      ))].sort()
    }];
  });
  return {rootType:"object",rootFieldNames,arrayFields};
}

function positiveStatus(value) {
  if ((typeof value !== "string" && typeof value !== "number") ||
      String(value).trim() === "" || !Number.isFinite(Number(value)) || Number(value) < 0) {
    return "unreadable";
  }
  return Number(value) > 0 ? "positive" : "zero";
}

function findUsdtRow(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.balances) ? data.balances :
      Array.isArray(data?.assets) ? data.assets :
        Array.isArray(data?.data) ? data.data :
          Array.isArray(data?.result) ? data.result :
            Array.isArray(data?.rows) ? data.rows : null;
  if (!rows) return {
    rowCount: null, status: "not_returned", availableStatus: "not_returned",
    walletStatus: "not_returned", marginBalanceStatus: "not_returned",
    crossWalletBalanceStatus: "not_returned"
  };
  const matches = rows.filter(row => isRecord(row) &&
    String(row.asset ?? "").trim().toUpperCase() === "USDT");
  if (matches.length === 0) {
    return {
      rowCount: 0, status: "absent", availableStatus: "not_applicable",
      walletStatus: "not_applicable", marginBalanceStatus: "not_applicable",
      crossWalletBalanceStatus: "not_applicable"
    };
  }
  if (matches.length !== 1) {
    return {
      rowCount: matches.length, status: "ambiguous", availableStatus: "ambiguous",
      walletStatus: "ambiguous", marginBalanceStatus: "ambiguous",
      crossWalletBalanceStatus: "ambiguous"
    };
  }
  const row = matches[0];
  const available = row.availableBalance ?? row.available ?? row.free;
  const wallet = row.walletBalance ?? row.balance ?? row.totalWalletBalance;
  const margin = row.marginBalance;
  const crossWallet = row.crossWalletBalance;
  return {
    rowCount: 1,
    status: "present",
    availableStatus: positiveStatus(available),
    walletStatus: positiveStatus(wallet),
    marginBalanceStatus: positiveStatus(margin),
    crossWalletBalanceStatus: positiveStatus(crossWallet),
    // Exact balances stay in memory and are never copied to the report.
    _availableQuote: Number.isFinite(Number(available)) ? Number(available) : null,
    _walletQuote: Number.isFinite(Number(wallet)) ? Number(wallet) : null
  };
}

function summarizePositions(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.positions) ? data.positions : null;
  if (!rows) return {status: "not_returned", openPositionCount: null, liquidationPriceCoverage: null};
  const open = rows.filter(row => isRecord(row) &&
    Number.isFinite(Number(row.positionAmt ?? row.positionAmount)) &&
    Math.abs(Number(row.positionAmt ?? row.positionAmount)) > 0);
  const withLiquidation = open.filter(row =>
    Number.isFinite(Number(row.liquidationPrice)) && Number(row.liquidationPrice) > 0
  ).length;
  return {
    status: "read",
    openPositionCount: open.length,
    liquidationPriceCoverage: open.length ? withLiquidation / open.length : null
  };
}

async function readPublicFapiExchangeInfo({fetchImpl}) {
  try {
    const response = await fetchImpl(FAPI_READ_BASE + "/v1/exchangeInfo", {
      method:"GET",
      headers:{accept:"application/json"},
      redirect:"error",
      signal:globalThis.AbortSignal?.timeout
        ?globalThis.AbortSignal.timeout(15000):undefined
    });
    if (!response.ok) {
      return {ok:false,httpStatus:response.status,symbols:[],result:"http_error"};
    }
    const text=await response.text();
    if (text.length>1_000_000) {
      return {ok:false,httpStatus:response.status,symbols:[],result:"response_too_large"};
    }
    let data;
    try { data=JSON.parse(text); } catch { data=null; }
    const rows=Array.isArray(data?.symbols)?data.symbols:null;
    if (!rows) {
      return {ok:false,httpStatus:response.status,symbols:[],result:"schema_invalid"};
    }
    const symbols=[...new Set(rows.flatMap(row=>{
      if(!isRecord(row) ||
         String(row.status??"").toUpperCase()!=="TRADING" ||
         String(row.quoteAsset??"").toUpperCase()!=="USDT") return [];
      const base=String(row.baseAsset??"").toUpperCase();
      const reported=String(row.symbol??"").toUpperCase();
      if(!/^[A-Z0-9]{1,20}$/.test(base)) return [];
      if(reported!==base+"_USDT" && reported!==base+"USDT") return [];
      return [reported];
    }))].sort();
    if(symbols.length>250) {
      return {
        ok:false,httpStatus:response.status,symbols:[],
        activeUsdtMarketCount:symbols.length,result:"market_universe_too_large"
      };
    }
    return {
      ok:symbols.length>0,
      httpStatus:response.status,
      symbols,
      activeUsdtMarketCount:symbols.length,
      result:symbols.length>0?"read":"no_active_usdt_markets"
    };
  } catch {
    return {ok:false,httpStatus:null,symbols:[],result:"network_or_json_error"};
  }
}

async function mapInBatches(items,batchSize,mapper) {
  const results=[];
  for(let i=0;i<items.length;i+=batchSize) {
    const batch=items.slice(i,i+batchSize);
    results.push(...await Promise.all(batch.map(mapper)));
  }
  return results;
}

async function readFapiGet({apiKey, apiSecret, path, params = {}, fetchImpl}) {
  try {
    const request = buildTabdealSignedFapiReadRequest({apiKey, apiSecret, path, params});
    const response = await fetchImpl(request.url, {
      method: "GET",
      headers: request.headers,
      redirect: "error",
      signal: globalThis.AbortSignal?.timeout
        ? globalThis.AbortSignal.timeout(15000) : undefined
    });
    const text = await response.text();
    if (text.length > 1_000_000) {
      return {ok: false, httpStatus: response.status, result: "response_too_large"};
    }
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (!response.ok) {
      return {
        ok: false,
        httpStatus: response.status,
        apiErrorCode: safeCode(data),
        apiErrorClass: safeApiErrorClass(data),
        result: "http_error"
      };
    }
    if (data === null) {
      return {ok: false, httpStatus: response.status, result: "unexpected_json"};
    }
    return {ok: true, httpStatus: response.status, data};
  } catch {
    return {ok: false, httpStatus: null, apiErrorCode: null, result: "network_or_signing_error"};
  }
}

function summarizeTrades(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.trades) ? data.trades : null;
  if (!rows) return {status: "not_returned", tradeCount: null, feeSamples: 0, effectiveFeeBps: null};
  let usdtNotional = 0;
  let usdtCommission = 0;
  let feeSamples = 0;
  let makerNotional = 0;
  let makerCommission = 0;
  let takerNotional = 0;
  let takerCommission = 0;
  let makerSamples = 0;
  let takerSamples = 0;
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const quote = Number(row.quoteQty ?? row.cummulativeQuoteQty);
    const commission = Number(row.commission);
    const asset = String(row.commissionAsset ?? "").trim().toUpperCase();
    if (!(Number.isFinite(quote) && quote > 0 &&
          Number.isFinite(commission) && commission >= 0 && asset === "USDT")) continue;
    usdtNotional += quote;
    usdtCommission += commission;
    feeSamples++;
    const maker = typeof row.maker === "boolean" ? row.maker :
      typeof row.isMaker === "boolean" ? row.isMaker : null;
    if (maker === true) {
      makerNotional += quote;
      makerCommission += commission;
      makerSamples++;
    } else if (maker === false) {
      takerNotional += quote;
      takerCommission += commission;
      takerSamples++;
    }
  }
  const bps = (fee, notional) => notional > 0
    ? Number((fee / notional * 10000).toFixed(4)) : null;
  return {
    status: "read",
    tradeCount: rows.length,
    feeSamples,
    effectiveFeeBps: bps(usdtCommission, usdtNotional),
    makerSamples,
    effectiveMakerFeeBps: bps(makerCommission, makerNotional),
    takerSamples,
    effectiveTakerFeeBps: bps(takerCommission, takerNotional)
  };
}

function countField(rows, field, fallback = "UNKNOWN") {
  const counts = new Map();
  for (const row of rows) {
    const value = String(row?.[field] ?? fallback).trim().toUpperCase().slice(0, 40) || fallback;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({value, count}))
    .sort((a, b) => a.value.localeCompare(b.value));
}

function summarizeIncome(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.rows) ? data.rows : null;
  if (!rows) return {
    status: "not_returned", recordCount: null, incomeTypes: [],
    assetCounts: [], amountDirectionCounts: null
  };
  const amountDirectionCounts = {positive: 0, negative: 0, zero: 0, unreadable: 0};
  for (const row of rows) {
    const amount = Number(row?.income ?? row?.amount);
    if (!Number.isFinite(amount)) amountDirectionCounts.unreadable++;
    else if (amount > 0) amountDirectionCounts.positive++;
    else if (amount < 0) amountDirectionCounts.negative++;
    else amountDirectionCounts.zero++;
  }
  return {
    status: "read",
    recordCount: rows.length,
    incomeTypes: countField(rows, "incomeType"),
    assetCounts: countField(rows, "asset"),
    amountDirectionCounts
  };
}

function summarizePositionHistory(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.positions) ? data.positions :
      Array.isArray(data?.data) ? data.data : null;
  if (!rows) return {
    status: "not_returned", recordCount: null, activePositionCount: null,
    stateCounts: [], sideCounts: []
  };
  const activePositionCount = rows.filter(row =>
    row?.isActive === true ||
    ["ACTIVE", "OPEN"].includes(String(row?.state ?? row?.status ?? "").toUpperCase())
  ).length;
  return {
    status: "read",
    recordCount: rows.length,
    activePositionCount,
    stateCounts: countField(rows, "state", "UNKNOWN"),
    sideCounts: countField(rows, "side", "UNKNOWN")
  };
}

function summarizeForceOrders(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.forceOrders) ? data.forceOrders :
      Array.isArray(data?.orders) ? data.orders : null;
  if (!rows) return {
    status: "not_returned", recordCount: null, symbolCounts: [],
    sideCounts: [], statusCounts: []
  };
  return {
    status: "read",
    recordCount: rows.length,
    symbolCounts: countField(rows, "symbol"),
    sideCounts: countField(rows, "side"),
    statusCounts: countField(rows, "status")
  };
}

function summarizeOpenOrders(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.orders) ? data.orders : null;
  if (!rows) {
    return {status:"not_returned",openOrderCount:null,statusCounts:[]};
  }
  const counts = new Map();
  for (const row of rows) {
    const status = String(row?.status ?? "UNKNOWN").slice(0,32);
    counts.set(status,(counts.get(status) ?? 0) + 1);
  }
  return {
    status:"read",
    openOrderCount:rows.length,
    statusCounts:[...counts.entries()]
      .map(([status,count])=>({status,count}))
      .sort((a,b)=>a.status.localeCompare(b.status))
  };
}

// Tabdeal FAPI transfer-history type 2 is Spot -> professional leverage;
// type 1 is professional leverage -> Spot (per docs.tabdeal.org).
function summarizeTransfers(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.transfers) ? data.transfers : null;
  if (!rows) {
    return {
      status: "not_returned",
      recordCount: null,
      usdtInboundTransferCount: 0,
      confirmedUsdtInboundTransferCount: 0,
      latestConfirmedUsdtInboundTransferAt: null
    };
  }
  const inbound = rows.filter(row =>
    isRecord(row) &&
    String(row.asset ?? "").trim().toUpperCase() === "USDT" &&
    Number(row.type) === 2 &&
    Number.isFinite(Number(row.amount)) &&
    Number(row.amount) > 0
  );
  const confirmed = inbound.filter(row =>
    String(row.status ?? "").trim().toUpperCase() === "CONFIRMED"
  );
  const latestTimestamp = confirmed.reduce((latest, row) => {
    const value = Number(row.timestamp ?? row.time);
    return Number.isSafeInteger(value) && value > latest ? value : latest;
  }, 0);
  return {
    status: "read",
    recordCount: rows.length,
    usdtInboundTransferCount: inbound.length,
    confirmedUsdtInboundTransferCount: confirmed.length,
    latestConfirmedUsdtInboundTransferAt: latestTimestamp > 0
      ? new Date(latestTimestamp).toISOString() : null
  };
}

export async function runTabdealFapiReadOnlyAudit({
  apiKey = process.env.TABDEAL_API_KEY,
  apiSecret = process.env.TABDEAL_API_SECRET,
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
  symbols = TABDEAL_FAPI_AUDIT_SYMBOLS
} = {}) {
  const credentialsPresent = {
    apiKey: typeof apiKey === "string" && apiKey.trim() !== "",
    apiSecret: typeof apiSecret === "string" && apiSecret.trim() !== ""
  };
  if (!safeTimestamp(nowMs)) throw new Error("fapi_audit_clock_invalid");
  const checkedAt = new Date(nowMs).toISOString();
  const baseSafety = {
    securityClass: "TRADE_READ_ONLY",
    allRequestsGetOnly: true,
    privateFapiEndpointsRead: true,
    ordersSubmitted: false,
    ordersCancelled: false,
    leverageChanged: false,
    positionStopsChanged: false,
    fundsMoved: false,
    transfersMade: false,
    exactBalancesLogged: false,
    exactBalancesPersisted: false,
    rawTradesLogged: false,
    credentialsLogged: false,
    liveExecutionAllowed: false
  };
  if (!credentialsPresent.apiKey || !credentialsPresent.apiSecret) {
    return {
      status: "CREDENTIAL_VARIABLES_MISSING",
      checkedAt,
      credentialsPresent,
      blockers: ["signed_fapi_credentials_missing"],
      safety: baseSafety
    };
  }
  if (!Array.isArray(symbols) ||
      symbols.some(s => !TABDEAL_FAPI_AUDIT_SYMBOLS.includes(s)) ||
      new Set(symbols).size !== symbols.length) {
    throw new Error("fapi_audit_input_invalid");
  }

  // The official SDK docs use BTCUSDT, while live public-market metadata and
  // broadcast samples have also exposed BTC_USDT. Probe both read-only forms
  // for a single market before fanning out to the core universe.
  const symbolFormatProbes = await Promise.all(TABDEAL_FAPI_AUDIT_SYMBOL_VARIANTS.map(async symbol => {
    const result = await readFapiGet({
      apiKey, apiSecret, path: "/v1/leverage", params: {symbol}, fetchImpl
    });
    const leverage = result.ok ? Number(result.data?.leverage) : NaN;
    const verified = Number.isInteger(leverage) && leverage > 0;
    return {
      symbol,
      status: verified ? "verified" : "not_verified",
      currentLeverage: verified ? leverage : null,
      httpStatus: result.httpStatus ?? null,
      apiErrorCode: result.apiErrorCode ?? null,
      apiErrorClass: result.apiErrorClass ?? null,
      _raw: result
    };
  }));
  const selectedFormatProbe = symbolFormatProbes.find(row => row.status === "verified") ?? null;
  const symbolFormat = selectedFormatProbe
    ? selectedFormatProbe.symbol.includes("_") ? "UNDERSCORE" : "COMPACT"
    : "NOT_VERIFIED";
  const selectedSymbols = symbolFormat === "UNDERSCORE"
    ? symbols.map(symbol => symbol.slice(0,-4) + "_USDT")
    : symbols;

  const startTime = nowMs - 30 * 24 * 60 * 60 * 1000;
  const [account, balance, positionRisk, income, transfers, positionHistory, forceOrders] =
    await Promise.all([
      readFapiGet({apiKey, apiSecret, path: "/v3/account", fetchImpl}),
      readFapiGet({apiKey, apiSecret, path: "/v3/balance", fetchImpl}),
      readFapiGet({apiKey, apiSecret, path: "/v3/positionRisk", fetchImpl}),
      readFapiGet({
        apiKey, apiSecret, path: "/v1/income",
        params: {startTime, endTime: nowMs, limit: 100},
        fetchImpl
      }),
      readFapiGet({
        apiKey, apiSecret, path: "/v1/transfer",
        params: {startTime: nowMs - 24 * 60 * 60 * 1000, endTime: nowMs, limit: 100},
        fetchImpl
      }),
      readFapiGet({
        apiKey, apiSecret, path: "/v1/position",
        params: {startTime, endTime: nowMs, limit: 100},
        fetchImpl
      }),
      readFapiGet({apiKey, apiSecret, path: "/v1/forceOrders", fetchImpl})
    ]);

  let leverageResultRows = [];
  let coreLeverageResultRows = [];
  let tradeResults = [];
  let openOrderResults = [];
  let leverageAuditUniverse={
    status:"not_verified",httpStatus:null,result:"not_attempted",
    activeUsdtMarketCount:0,symbols:[]
  };
  let openOrderAuditUniverse={
    status:"not_verified",httpStatus:null,result:"not_attempted",
    activeUsdtMarketCount:0,symbols:[]
  };
  if (selectedFormatProbe) {
    const publicUniverse=await readPublicFapiExchangeInfo({fetchImpl});
    const symbolsForMarketAudit=publicUniverse.ok
      ?publicUniverse.symbols:selectedSymbols;
    const inspectLeverage = async marketSymbol => {
      const preferredSymbol=fapiUsdtSymbolAlias(marketSymbol,symbolFormat);
      if(!preferredSymbol) {
        return {
          result:{ok:false,httpStatus:null,apiErrorCode:null,
            apiErrorClass:"fapi_market_symbol_invalid",result:"invalid_symbol"},
          symbol:marketSymbol,marketDirectorySymbol:marketSymbol,
          symbolFormat:"NOT_VERIFIED",fallbackAttempted:false,
          fallbackStatus:null,primaryHttpStatus:null,primaryApiErrorCode:null,
          primaryApiErrorClass:null,fallbackHttpStatus:null,
          fallbackApiErrorCode:null,fallbackApiErrorClass:null
        };
      }
      if(preferredSymbol===selectedFormatProbe.symbol) {
        return {
          result:selectedFormatProbe._raw,symbol:preferredSymbol,
          marketDirectorySymbol:marketSymbol,symbolFormat,
          fallbackAttempted:false,fallbackStatus:null,
          primaryHttpStatus:null,primaryApiErrorCode:null,
          primaryApiErrorClass:null,fallbackHttpStatus:null,
          fallbackApiErrorCode:null,fallbackApiErrorClass:null
        };
      }
      const primaryResult=await readFapiGet({
        apiKey,apiSecret,path:"/v1/leverage",
        params:{symbol:preferredSymbol},fetchImpl
      });
      if(primaryResult.ok) {
        return {
          result:primaryResult,symbol:preferredSymbol,
          marketDirectorySymbol:marketSymbol,symbolFormat,
          fallbackAttempted:false,fallbackStatus:null,
          primaryHttpStatus:null,primaryApiErrorCode:null,
          primaryApiErrorClass:null,fallbackHttpStatus:null,
          fallbackApiErrorCode:null,fallbackApiErrorClass:null
        };
      }
      const fallbackFormat=symbolFormat==="UNDERSCORE"?"COMPACT":"UNDERSCORE";
      const fallbackSymbol=fapiUsdtSymbolAlias(marketSymbol,fallbackFormat);
      const fallbackResult=await readFapiGet({
        apiKey,apiSecret,path:"/v1/leverage",
        params:{symbol:fallbackSymbol},fetchImpl
      });
      if(fallbackResult.ok) {
        return {
          result:fallbackResult,symbol:fallbackSymbol,
          marketDirectorySymbol:marketSymbol,symbolFormat:fallbackFormat,
          fallbackAttempted:true,fallbackStatus:"verified",
          primaryHttpStatus:primaryResult.httpStatus??null,
          primaryApiErrorCode:primaryResult.apiErrorCode??null,
          primaryApiErrorClass:primaryResult.apiErrorClass??null,
          fallbackHttpStatus:fallbackResult.httpStatus??null,
          fallbackApiErrorCode:fallbackResult.apiErrorCode??null,
          fallbackApiErrorClass:fallbackResult.apiErrorClass??null
        };
      }
      return {
        result:primaryResult,symbol:preferredSymbol,
        marketDirectorySymbol:marketSymbol,symbolFormat,
        fallbackAttempted:true,fallbackStatus:"not_verified",
        primaryHttpStatus:primaryResult.httpStatus??null,
        primaryApiErrorCode:primaryResult.apiErrorCode??null,
        primaryApiErrorClass:primaryResult.apiErrorClass??null,
        fallbackHttpStatus:fallbackResult.httpStatus??null,
        fallbackApiErrorCode:fallbackResult.apiErrorCode??null,
        fallbackApiErrorClass:fallbackResult.apiErrorClass??null
      };
    };
    leverageResultRows=await mapInBatches(symbolsForMarketAudit,6,inspectLeverage);
    coreLeverageResultRows=leverageResultRows.filter(row=>
      symbols.includes(compactFapiUsdtSymbol(row.marketDirectorySymbol)));
    tradeResults=await Promise.all(coreLeverageResultRows.map(row=>
      readFapiGet({
        apiKey,apiSecret,path:"/v1/userTrades",
        params:{symbol:row.symbol},fetchImpl
      })
    ));
    const symbolsForOpenOrderAudit=publicUniverse.ok
      ?publicUniverse.symbols:selectedSymbols;
    openOrderResults=await mapInBatches(
      symbolsForOpenOrderAudit,6,symbol=>readFapiGet({
        apiKey,apiSecret,path:"/v1/openOrders",
        params:{symbol,limit:100},fetchImpl
      })
    );
    leverageAuditUniverse={
      status:publicUniverse.ok?"read":"not_verified",
      httpStatus:publicUniverse.httpStatus??null,
      result:publicUniverse.result,
      activeUsdtMarketCount:publicUniverse.activeUsdtMarketCount??0,
      queriedSymbolCount:leverageResultRows.length,
      verifiedSymbolCount:leverageResultRows.filter(row=>row.result?.ok&&
        Number.isInteger(Number(row.result.data?.leverage))&&Number(row.result.data.leverage)>0).length,
      symbols:symbolsForMarketAudit
    };
    openOrderAuditUniverse={
      status:publicUniverse.ok?"read":"not_verified",
      httpStatus:publicUniverse.httpStatus??null,
      result:publicUniverse.result,
      activeUsdtMarketCount:publicUniverse.activeUsdtMarketCount??0,
      symbols:symbolsForOpenOrderAudit
    };
  }

  const accountData = account.ok ? account.data : null;
  const balanceSummary = balance.ok ? findUsdtRow(balance.data) :
    {rowCount:null,status:"not_verified",availableStatus:"not_verified"};
  const positionSummary = positionRisk.ok ? summarizePositions(positionRisk.data) :
    {status:"not_verified",openPositionCount:null,liquidationPriceCoverage:null};
  const leverages = selectedFormatProbe
    ? leverageResultRows.map(row => {
        const result = row.result;
        const leverage = result?.ok ? Number(result.data?.leverage) : NaN;
        return {
          symbol:row.symbol,
          marketDirectorySymbol:row.marketDirectorySymbol??row.symbol,
          symbolFormat:row.symbolFormat,
          status:Number.isInteger(leverage)&&leverage>0?"verified":"not_verified",
          currentLeverage:Number.isInteger(leverage)&&leverage>0?leverage:null,
          httpStatus:result?.httpStatus??null,
          apiErrorCode:result?.apiErrorCode??null,
          apiErrorClass:result?.apiErrorClass??null,
          fallbackAttempted:row.fallbackAttempted,
          fallbackStatus:row.fallbackStatus,
          primaryHttpStatus:row.primaryHttpStatus,
          primaryApiErrorCode:row.primaryApiErrorCode,
          primaryApiErrorClass:row.primaryApiErrorClass,
          fallbackHttpStatus:row.fallbackHttpStatus,
          fallbackApiErrorCode:row.fallbackApiErrorCode,
          fallbackApiErrorClass:row.fallbackApiErrorClass
        };
      })
    : [];
  const userTrades = selectedFormatProbe
    ? tradeResults.map((result,index) => ({
        symbol:coreLeverageResultRows[index].symbol,
        marketDirectorySymbol:coreLeverageResultRows[index].marketDirectorySymbol,
        symbolFormat:coreLeverageResultRows[index].symbolFormat,
        ...(result.ok?summarizeTrades(result.data):
          {status:"not_verified",tradeCount:null,feeSamples:0,effectiveFeeBps:null}),
        httpStatus:result?.httpStatus??null,
        apiErrorCode:result?.apiErrorCode??null,
        apiErrorClass:result?.apiErrorClass??null
      }))
    : [];
  const verifiedSymbolFormats = [...new Set(
    leverages.filter(item=>item.status==="verified").map(item=>item.symbolFormat)
  )];
  const reportedSymbolFormat = verifiedSymbolFormats.length > 1
    ? "MIXED"
    : verifiedSymbolFormats[0] ?? symbolFormat;
  const incomeSummary = income.ok ? summarizeIncome(income.data) :
    {status:"not_verified",recordCount:null,incomeTypes:[],assetCounts:[],amountDirectionCounts:null};
  const positionHistorySummary = positionHistory.ok
    ? summarizePositionHistory(positionHistory.data)
    : {status:"not_verified",recordCount:null,activePositionCount:null,stateCounts:[],sideCounts:[]};
  const forceOrdersSummary = forceOrders.ok
    ? summarizeForceOrders(forceOrders.data)
    : {status:"not_verified",recordCount:null,symbolCounts:[],sideCounts:[],statusCounts:[]};

  const accountAssets = Array.isArray(accountData?.assets)?accountData.assets:[];
  const accountUsdt=accountAssets.filter(row=>
    String(row?.asset??"").trim().toUpperCase()==="USDT"
  );
  const accountUsdtSummary = account.ok
    ? findUsdtRow(accountAssets)
    : {rowCount:null,status:"not_verified",availableStatus:"not_verified",walletStatus:"not_verified"};
  const transferSummary = transfers.ok
    ? summarizeTransfers(transfers.data)
    : {status:"not_verified",recordCount:null,usdtInboundTransferCount:0,
       confirmedUsdtInboundTransferCount:0,latestConfirmedUsdtInboundTransferAt:null};
  const openOrderSymbolSummaries = openOrderResults.map((result,index)=>({
    symbol:openOrderAuditUniverse.symbols[index]??null,
    ...(result.ok?summarizeOpenOrders(result.data):
      {status:"not_verified",openOrderCount:null,statusCounts:[]}),
    httpStatus:result.httpStatus??null,
    apiErrorCode:result.apiErrorCode??null,
    apiErrorClass:result.apiErrorClass??null
  }));
  const verifiedOpenOrderRows=openOrderSymbolSummaries.filter(row=>row.status==="read");
  const failedOpenOrderRows=openOrderSymbolSummaries.filter(row=>row.status!=="read");
  const allOpenOrdersVerified =
    selectedFormatProbe!==null &&
    openOrderAuditUniverse.status==="read" &&
    openOrderSymbolSummaries.length===openOrderAuditUniverse.activeUsdtMarketCount &&
    failedOpenOrderRows.length===0;
  const observedOpenOrderCount=verifiedOpenOrderRows.reduce(
    (sum,row)=>sum+row.openOrderCount,0
  );
  const openOrdersSummary = {
    status:allOpenOrdersVerified?"read":"partial",
    marketUniverseStatus:openOrderAuditUniverse.status,
    activeUsdtMarketCount:openOrderAuditUniverse.activeUsdtMarketCount,
    queriedSymbolCount:openOrderSymbolSummaries.length,
    verifiedSymbolCount:verifiedOpenOrderRows.length,
    failedSymbolCount:failedOpenOrderRows.length,
    openOrderCount:allOpenOrdersVerified?observedOpenOrderCount:null,
    observedOpenOrderCount,
    symbolsWithOpenOrders:verifiedOpenOrderRows.filter(row=>row.openOrderCount>0)
      .map(row=>({symbol:row.symbol,openOrderCount:row.openOrderCount,statusCounts:row.statusCounts})),
    failedSymbols:failedOpenOrderRows.slice(0,20).map(row=>({
      symbol:row.symbol,httpStatus:row.httpStatus,
      apiErrorCode:row.apiErrorCode,apiErrorClass:row.apiErrorClass
    }))
  };
  const availableStatusesMatch =
    accountUsdtSummary.status==="present" &&
    balanceSummary.status==="present" &&
    accountUsdtSummary.availableStatus===balanceSummary.availableStatus;
  const noObservedOpenExposure =
    positionSummary.status==="read" &&
    positionSummary.openPositionCount===0 &&
    openOrdersSummary.status==="read" &&
    openOrdersSummary.openOrderCount===0;
  const zeroAvailableWithPositiveWallet =
    accountUsdtSummary.availableStatus==="zero" &&
    balanceSummary.availableStatus==="zero" &&
    accountUsdtSummary.walletStatus==="positive" &&
    balanceSummary.walletStatus==="positive" &&
    accountUsdtSummary.marginBalanceStatus==="positive" &&
    accountUsdtSummary.crossWalletBalanceStatus==="positive" &&
    balanceSummary.crossWalletBalanceStatus==="positive" &&
    noObservedOpenExposure;
  const collateralDiagnostics = {
    accountAndBalanceAvailableStatus:
      availableStatusesMatch ? "match" : "not_matching_or_not_comparable",
    accountAvailableBalanceStatus:accountUsdtSummary.availableStatus,
    balanceAvailableBalanceStatus:balanceSummary.availableStatus,
    accountWalletBalanceStatus:accountUsdtSummary.walletStatus,
    balanceWalletBalanceStatus:balanceSummary.walletStatus,
    accountMarginBalanceStatus:accountUsdtSummary.marginBalanceStatus,
    accountCrossWalletBalanceStatus:accountUsdtSummary.crossWalletBalanceStatus,
    balanceCrossWalletBalanceStatus:balanceSummary.crossWalletBalanceStatus,
    openPositionCount:positionSummary.status==="read"
      ?positionSummary.openPositionCount:null,
    openOrderCount:openOrdersSummary.status==="read"
      ?openOrdersSummary.openOrderCount:null,
    noObservedOpenExposure,
    diagnosis:zeroAvailableWithPositiveWallet
      ?"zero_available_with_positive_wallet_and_no_observed_open_exposure"
      :accountUsdtSummary.availableStatus==="positive"&&balanceSummary.availableStatus==="positive"
        ?"positive_available_balance_verified"
        :"available_balance_state_requires_review",
    rootCause:"not_determined_by_read_only_account_balance_position_and_open_order_responses"
  };
  const coreLeverageRows=leverages.filter(item=>
    symbols.includes(compactFapiUsdtSymbol(item.marketDirectorySymbol)));
  const allCoreLeverageVerified = selectedFormatProbe!==null &&
    coreLeverageRows.length===symbols.length &&
    coreLeverageRows.every(item=>item.status==="verified");
  const allActiveMarketLeveragesVerified = selectedFormatProbe!==null &&
    leverageAuditUniverse.status==="read" &&
    leverageAuditUniverse.queriedSymbolCount===leverageAuditUniverse.activeUsdtMarketCount &&
    leverageAuditUniverse.verifiedSymbolCount===leverageAuditUniverse.activeUsdtMarketCount &&
    leverages.length===leverageAuditUniverse.activeUsdtMarketCount &&
    leverages.every(item=>item.status==="verified");
  const blockers=[];
  if(!account.ok) blockers.push("fapi_account_read_failed");
  if(!balance.ok) blockers.push("fapi_balance_read_failed");
  if(!positionRisk.ok) blockers.push("fapi_position_risk_read_failed");
  if(accountData?.canTrade===false) blockers.push("fapi_account_can_trade_false");
  if(accountData?.canTrade!==true) blockers.push("fapi_account_can_trade_not_verified");
  if(balanceSummary.status!=="present"||balanceSummary.availableStatus!=="positive") {
    blockers.push("positive_usdt_collateral_not_verified");
  }
  if(accountUsdtSummary.status!=="present"||accountUsdtSummary.availableStatus!=="positive") {
    blockers.push("positive_usdt_collateral_not_verified_in_account_assets");
  }
  if(zeroAvailableWithPositiveWallet) {
    blockers.push("usdt_available_balance_zero_despite_positive_wallet_and_no_observed_open_exposure");
  }
  if(positionSummary.status!=="read") blockers.push("position_risk_not_verified");
  if(!allOpenOrdersVerified) blockers.push("all_market_open_orders_not_verified");
  if(selectedFormatProbe&&leverageAuditUniverse.status!=="read") {
    blockers.push("fapi_public_market_universe_not_verified");
  }
  if(!selectedFormatProbe) blockers.push("private_fapi_symbol_format_not_verified");
  if(selectedFormatProbe&&!allCoreLeverageVerified) {
    blockers.push("one_or_more_core_symbol_leverages_not_verified");
  }
  if(selectedFormatProbe&&!allActiveMarketLeveragesVerified) {
    blockers.push("one_or_more_active_market_leverages_not_verified");
  }
  if(!userTrades.some(item=>item.feeSamples>0)) blockers.push("no_account_specific_usdt_trade_fee_sample");

  const status=blockers.length===0
    ?"FAPI_PRIVATE_READS_AND_CORE_LEVERAGE_VERIFIED"
    :"FAPI_PRIVATE_READS_PARTIAL_OR_NOT_READY";

  return {
    schemaVersion:1,
    status,
    checkedAt,
    credentialsPresent,
    accountRead:{
      ok:account.ok,
      httpStatus:account.httpStatus??null,
      apiErrorCode:account.apiErrorCode??null,
      apiErrorClass:account.apiErrorClass??null,
      schema:safeSchemaSummary(accountData),
      canTrade:typeof accountData?.canTrade==="boolean"?accountData.canTrade:null,
      canDeposit:typeof accountData?.canDeposit==="boolean"?accountData.canDeposit:null,
      canWithdraw:typeof accountData?.canWithdraw==="boolean"?accountData.canWithdraw:null,
      accountUsdtAssetRows:accountUsdt.length,
      usdtAssetStatus:accountUsdtSummary.status,
      usdtAvailableBalanceStatus:accountUsdtSummary.availableStatus,
      usdtWalletBalanceStatus:accountUsdtSummary.walletStatus??"not_returned",
      usdtMarginBalanceStatus:accountUsdtSummary.marginBalanceStatus??"not_returned",
      usdtCrossWalletBalanceStatus:accountUsdtSummary.crossWalletBalanceStatus??"not_returned"
    },
    balanceRead:{
      ok:balance.ok,
      httpStatus:balance.httpStatus??null,
      apiErrorCode:balance.apiErrorCode??null,
      apiErrorClass:balance.apiErrorClass??null,
      schema:balance.ok?safeSchemaSummary(balance.data):null,
      usdtAssetRows:balanceSummary.rowCount,
      usdtAssetStatus:balanceSummary.status,
      usdtAvailableBalanceStatus:balanceSummary.availableStatus,
      usdtWalletBalanceStatus:balanceSummary.walletStatus??"not_returned",
      usdtMarginBalanceStatus:balanceSummary.marginBalanceStatus??"not_returned",
      usdtCrossWalletBalanceStatus:balanceSummary.crossWalletBalanceStatus??"not_returned",
      exactAmountsUsedInProcess:balance.ok,
      exactAmountsLogged:false,
      exactAmountsPersisted:false
    },
    positionsRead:{
      ok:positionRisk.ok,
      httpStatus:positionRisk.httpStatus??null,
      apiErrorCode:positionRisk.apiErrorCode??null,
      apiErrorClass:positionRisk.apiErrorClass??null,
      ...positionSummary
    },
    leverageRead:{
      symbolFormat:reportedSymbolFormat,
      preferredSymbolFormat:symbolFormat,
      symbolFormatProbes:symbolFormatProbes.map(({_raw,...row})=>row),
      marketUniverseStatus:leverageAuditUniverse.status,
      activeUsdtMarketCount:leverageAuditUniverse.activeUsdtMarketCount,
      queriedMarketCount:leverageAuditUniverse.queriedSymbolCount??0,
      verifiedMarketCount:leverageAuditUniverse.verifiedSymbolCount??0,
      allCoreSymbolsVerified:allCoreLeverageVerified,
      allActiveMarketsVerified:allActiveMarketLeveragesVerified,
      unverifiedSymbols:leverages.filter(item=>item.status!=="verified")
        .map(item=>({
          marketDirectorySymbol:item.marketDirectorySymbol,
          symbolFormat:item.symbolFormat,
          httpStatus:item.httpStatus,
          apiErrorCode:item.apiErrorCode,
          apiErrorClass:item.apiErrorClass,
          fallbackAttempted:item.fallbackAttempted,
          fallbackHttpStatus:item.fallbackHttpStatus,
          fallbackApiErrorCode:item.fallbackApiErrorCode,
          fallbackApiErrorClass:item.fallbackApiErrorClass
        })),
      symbols:leverages
    },
    recentTradeHistory:{
      queryWindow:"exchange_default",
      scope:"eight_core_strategy_markets_only",
      symbols:userTrades
    },
    incomeHistory:{
      queryWindow:"last_30_days",
      httpStatus:income.httpStatus??null,
      apiErrorCode:income.apiErrorCode??null,
      apiErrorClass:income.apiErrorClass??null,
      ...incomeSummary
    },
    positionHistory:{
      queryWindow:"last_30_days",
      httpStatus:positionHistory.httpStatus??null,
      apiErrorCode:positionHistory.apiErrorCode??null,
      apiErrorClass:positionHistory.apiErrorClass??null,
      ...positionHistorySummary
    },
    forceOrdersHistory:{
      queryWindow:"exchange_default",
      httpStatus:forceOrders.httpStatus??null,
      apiErrorCode:forceOrders.apiErrorCode??null,
      apiErrorClass:forceOrders.apiErrorClass??null,
      ...forceOrdersSummary
    },
    transferHistory:{
      queryWindow:"last_24_hours",
      httpStatus:transfers.httpStatus??null,
      apiErrorCode:transfers.apiErrorCode??null,
      apiErrorClass:transfers.apiErrorClass??null,
      ...transferSummary
    },
    openOrdersRead:{
      ...openOrdersSummary
    },
    collateralDiagnostics,
    exchangeMinimumOrder:{
      verified:false,
      reason:"Public FAPI exchangeInfo returned precision fields but no minimum quantity/notional filters."
    },
    executionReadiness:{
      paperModeOnly:true,
      liveExecutionAllowed:false,
      apiPostPermissionVerified:false,
      serverSideStopVerified:false,
      liquidationMaintenanceScheduleVerified:false,
      allInFapiFeeScheduleVerified:userTrades.some(item=>item.feeSamples>0)
    },
    blockers,
    safety:baseSafety
  };
}

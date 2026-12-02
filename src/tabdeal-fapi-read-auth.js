import {createHmac} from "node:crypto";

const FAPI_READ_BASE = "https://api1.tabdeal.org/r/fapi";
export const TABDEAL_FAPI_AUDIT_SYMBOLS = Object.freeze([
  "BTCUSDT", "ETHUSDT", "XRPUSDT", "BNBUSDT",
  "SOLUSDT", "TRXUSDT", "ADAUSDT", "DOGEUSDT"
]);

const ALLOWED_PATHS = new Set([
  "/v3/account",
  "/v3/balance",
  "/v3/positionRisk",
  "/v1/leverage",
  "/v1/userTrades",
  "/v1/income"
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
    if (!TABDEAL_FAPI_AUDIT_SYMBOLS.includes(params.symbol)) {
      throw new Error("fapi_audit_symbol_not_allowlisted");
    }
    return {symbol: params.symbol};
  }
  if (path === "/v1/userTrades") {
    allow(["symbol"], ["symbol", "startTime", "endTime", "limit"]);
    if (!TABDEAL_FAPI_AUDIT_SYMBOLS.includes(params.symbol)) {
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
      if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 1000) {
        throw new Error("fapi_audit_limit_invalid");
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
      Array.isArray(data?.assets) ? data.assets : null;
  if (!rows) return {rowCount: null, status: "not_returned", availableStatus: "not_returned"};
  const matches = rows.filter(row => isRecord(row) &&
    String(row.asset ?? "").trim().toUpperCase() === "USDT");
  if (matches.length === 0) {
    return {rowCount: 0, status: "absent", availableStatus: "not_applicable"};
  }
  if (matches.length !== 1) {
    return {rowCount: matches.length, status: "ambiguous", availableStatus: "ambiguous"};
  }
  const row = matches[0];
  const available = row.availableBalance ?? row.available ?? row.free;
  const wallet = row.walletBalance ?? row.balance ?? row.totalWalletBalance;
  return {
    rowCount: 1,
    status: "present",
    availableStatus: positiveStatus(available),
    walletStatus: positiveStatus(wallet),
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

function summarizeIncome(data) {
  const rows = Array.isArray(data) ? data :
    Array.isArray(data?.rows) ? data.rows : null;
  if (!rows) return {status: "not_returned", recordCount: null, incomeTypes: []};
  const counts = new Map();
  for (const row of rows) {
    const type = String(row?.incomeType ?? "UNKNOWN").slice(0, 40);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return {
    status: "read",
    recordCount: rows.length,
    incomeTypes: [...counts.entries()].map(([incomeType, count]) => ({incomeType, count}))
      .sort((a, b) => a.incomeType.localeCompare(b.incomeType))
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
  if (!safeTimestamp(nowMs) || !Array.isArray(symbols) ||
      symbols.some(s => !TABDEAL_FAPI_AUDIT_SYMBOLS.includes(s)) ||
      new Set(symbols).size !== symbols.length) {
    throw new Error("fapi_audit_input_invalid");
  }
  const startTime = nowMs - 30 * 24 * 60 * 60 * 1000;
  const [account, balance, positionRisk, income] = await Promise.all([
    readFapiGet({apiKey, apiSecret, path: "/v3/account", fetchImpl}),
    readFapiGet({apiKey, apiSecret, path: "/v3/balance", fetchImpl}),
    readFapiGet({apiKey, apiSecret, path: "/v3/positionRisk", fetchImpl}),
    readFapiGet({
      apiKey, apiSecret, path: "/v1/income",
      params: {startTime, endTime: nowMs, limit: 1000}, fetchImpl
    })
  ]);

  const leverageResults = await Promise.all(symbols.map(symbol =>
    readFapiGet({apiKey, apiSecret, path: "/v1/leverage", params: {symbol}, fetchImpl})
  ));
  const tradeResults = await Promise.all(symbols.map(symbol =>
    readFapiGet({
      apiKey, apiSecret, path: "/v1/userTrades",
      params: {symbol, startTime, endTime: nowMs, limit: 1000}, fetchImpl
    })
  ));

  const accountData = account.ok ? account.data : null;
  const balanceSummary = balance.ok ? findUsdtRow(balance.data) :
    {rowCount: null, status: "not_verified", availableStatus: "not_verified"};
  const positionSummary = positionRisk.ok ? summarizePositions(positionRisk.data) :
    {status: "not_verified", openPositionCount: null, liquidationPriceCoverage: null};
  const leverages = leverageResults.map((result, index) => {
    const leverage = result.ok ? Number(result.data?.leverage) : NaN;
    return {
      symbol: symbols[index],
      status: Number.isInteger(leverage) && leverage > 0 ? "verified" : "not_verified",
      currentLeverage: Number.isInteger(leverage) && leverage > 0 ? leverage : null,
      httpStatus: result.httpStatus ?? null,
      apiErrorCode: result.apiErrorCode ?? null
    };
  });
  const userTrades = tradeResults.map((result, index) => ({
    symbol: symbols[index],
    ...(result.ok ? summarizeTrades(result.data) :
      {status: "not_verified", tradeCount: null, feeSamples: 0, effectiveFeeBps: null}),
    httpStatus: result.httpStatus ?? null,
    apiErrorCode: result.apiErrorCode ?? null
  }));
  const incomeSummary = income.ok ? summarizeIncome(income.data) :
    {status: "not_verified", recordCount: null, incomeTypes: []};

  const accountAssets = Array.isArray(accountData?.assets) ? accountData.assets : [];
  const accountUsdt = accountAssets.filter(row =>
    String(row?.asset ?? "").trim().toUpperCase() === "USDT"
  );
  const blockers = [];
  if (!account.ok) blockers.push("fapi_account_read_failed");
  if (!balance.ok) blockers.push("fapi_balance_read_failed");
  if (!positionRisk.ok) blockers.push("fapi_position_risk_read_failed");
  if (accountData?.canTrade === false) blockers.push("fapi_account_can_trade_false");
  if (accountData?.canTrade !== true) blockers.push("fapi_account_can_trade_not_verified");
  if (balanceSummary.status !== "present" || balanceSummary.availableStatus !== "positive") {
    blockers.push("positive_usdt_collateral_not_verified");
  }
  if (positionSummary.status !== "read") blockers.push("position_risk_not_verified");
  if (leverages.some(item => item.status !== "verified")) blockers.push("one_or_more_symbol_leverages_not_verified");
  if (!userTrades.some(item => item.feeSamples > 0)) blockers.push("no_account_specific_usdt_trade_fee_sample");
  const allCoreLeverageVerified = leverages.every(item => item.status === "verified");
  const status = blockers.length === 0
    ? "FAPI_PRIVATE_READS_AND_CORE_LEVERAGE_VERIFIED"
    : "FAPI_PRIVATE_READS_PARTIAL_OR_NOT_READY";

  const report = {
    schemaVersion: 1,
    status,
    checkedAt,
    credentialsPresent,
    accountRead: {
      ok: account.ok,
      httpStatus: account.httpStatus ?? null,
      apiErrorCode: account.apiErrorCode ?? null,
      canTrade: typeof accountData?.canTrade === "boolean" ? accountData.canTrade : null,
      canDeposit: typeof accountData?.canDeposit === "boolean" ? accountData.canDeposit : null,
      canWithdraw: typeof accountData?.canWithdraw === "boolean" ? accountData.canWithdraw : null,
      accountUsdtAssetRows: accountUsdt.length
    },
    balanceRead: {
      ok: balance.ok,
      httpStatus: balance.httpStatus ?? null,
      apiErrorCode: balance.apiErrorCode ?? null,
      usdtAssetRows: balanceSummary.rowCount,
      usdtAssetStatus: balanceSummary.status,
      usdtAvailableBalanceStatus: balanceSummary.availableStatus,
      usdtWalletBalanceStatus: balanceSummary.walletStatus ?? "not_returned",
      // These assertions document that raw quote amounts remain in-memory only.
      exactAmountsUsedInProcess: balance.ok,
      exactAmountsLogged: false,
      exactAmountsPersisted: false
    },
    positionsRead: {
      ok: positionRisk.ok,
      httpStatus: positionRisk.httpStatus ?? null,
      apiErrorCode: positionRisk.apiErrorCode ?? null,
      ...positionSummary
    },
    leverageRead: {
      allCoreSymbolsVerified: allCoreLeverageVerified,
      symbols: leverages
    },
    recentTradeHistory: {
      lookbackDays: 30,
      symbols: userTrades
    },
    incomeHistory: {
      lookbackDays: 30,
      ...incomeSummary
    },
    exchangeMinimumOrder: {
      verified: false,
      reason: "Public FAPI exchangeInfo returned precision fields but no minimum quantity/notional filters."
    },
    executionReadiness: {
      paperModeOnly: true,
      liveExecutionAllowed: false,
      apiPostPermissionVerified: false,
      serverSideStopVerified: false,
      liquidationMaintenanceScheduleVerified: false,
      allInFapiFeeScheduleVerified: userTrades.some(item => item.feeSamples > 0)
    },
    blockers,
    safety: baseSafety
  };
  return report;
}

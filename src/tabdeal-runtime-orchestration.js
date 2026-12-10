function scheduledAtMs(event, nowMs) {
  const raw = Number(event?.scheduledTime);
  if (Number.isSafeInteger(raw) && raw > 0) {
    return raw < 1_000_000_000_000 ? raw * 1000 : raw;
  }
  return Number.isSafeInteger(nowMs) && nowMs > 0 ? nowMs : null;
}

export function shouldRunTabdealAuxiliaryCollectors(event, nowMs = Date.now()) {
  const timestamp = scheduledAtMs(event, nowMs);
  if (timestamp === null) return false;
  const date = new Date(timestamp);
  // Cron delivery can be a few seconds late; only the UTC minute defines the cadence.
  return date.getUTCMinutes() % 5 === 0;
}

function safeErrorCode(error) {
  const message = String(error?.message ?? "");
  return /^[a-z0-9_]+$/.test(message) ? message : "collector_dispatch_failed";
}

// These bindings are private Worker-to-Worker service bindings. Keep the
// target Workers' workers.dev subdomains and public routes disabled.
export function dispatchTabdealAuxiliaryCollectors(event, env, ctx, nowMs = Date.now()) {
  if (!shouldRunTabdealAuxiliaryCollectors(event, nowMs)) {
    return {status: "not_due", taskCount: 0, missingBindings: [], completion: Promise.resolve()};
  }

  const tasks = [];
  const missingBindings = [];

  const fapi = env?.FAPI_MARKET_SHADOW;
  if (typeof fapi?.fetch === "function") {
    tasks.push(Promise.resolve().then(async () => {
      const response = await fapi.fetch(new Request(
        "https://fapi.internal/internal/run-service", {method: "POST"}
      ));
      if (!response?.ok) throw new Error("fapi_collector_http_" + String(response?.status ?? "unknown"));
      const report = await response.json();
      console.info("TABDEAL_FAPI_AUXILIARY_COLLECTOR", JSON.stringify({
        capturedAt: report.capturedAt ?? null,
        activeMarketCount: report.activeMarketCount ?? null,
        selectedForDepth: report.selectedForDepth ?? null,
        validBooks: report.validBooks ?? null,
        failedBooks: report.failedBooks ?? null,
        tradeFlowStatus: report.tradeFlow?.status ?? "not_collected",
        tradeFlowDirection: report.tradeFlow?.direction ?? "NEUTRAL",
        macroContextStatus: report.macroContext?.status ?? "not_collected",
        macroRegime: report.macroContext?.globalRegime ?? "UNCONFIRMED"
      }));
    }).catch(error => {
      console.error("tabdeal_fapi_auxiliary_collector_failed", safeErrorCode(error));
    }));
  } else {
    missingBindings.push("FAPI_MARKET_SHADOW");
  }

  const domestic = env?.DOMESTIC_MARKET_SHADOW;
  if (typeof domestic?.fetch === "function") {
    tasks.push(Promise.resolve().then(async () => {
      const response = await domestic.fetch(new Request(
        "https://domestic.internal/collect", {method: "GET"}
      ));
      if (!response?.ok) throw new Error("domestic_collector_http_" + String(response?.status ?? "unknown"));
      console.info("TABDEAL_DOMESTIC_AUXILIARY_COLLECTOR", JSON.stringify({
        status: response.status
      }));
    }).catch(error => {
      console.error("tabdeal_domestic_auxiliary_collector_failed", safeErrorCode(error));
    }));
  } else {
    missingBindings.push("DOMESTIC_MARKET_SHADOW");
  }

  const completion = Promise.all(tasks);
  if (tasks.length && typeof ctx?.waitUntil === "function") ctx.waitUntil(completion);
  if (missingBindings.length) {
    console.warn("TABDEAL_AUXILIARY_BINDINGS_MISSING", JSON.stringify(missingBindings));
  }

  return {
    status: missingBindings.length ? (tasks.length ? "partial" : "unavailable") : "scheduled",
    taskCount: tasks.length,
    missingBindings,
    completion
  };
}

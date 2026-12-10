import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTabdealCentralTradingContext,
  fetchTabdealCentralTradingContext
} from "../src/tabdeal-central-intelligence.js";

const nowMs=Date.parse("2026-12-10T03:30:00.000Z");

function centralPayload(overrides={}) {
  return {
    schema_version:1,
    service:"mofid-cross-asset-watch",
    status:"RESEARCH_CONTEXT_READY",
    as_of_ms:nowMs-60_000,
    as_of:new Date(nowMs-60_000).toISOString(),
    freshness:{quality_checks:{monitor:true,quotes:true,news:true,ai:true,calendar:true}},
    market_regime:{status:"RESEARCH_CONTEXT_ONLY",direction:"RISK_ON"},
    event_analysis:{
      summary_fa:"تحلیل کلان صرفاً پژوهشی",
      events:[{
        category:"MONETARY_POLICY",horizon:"DAYS",headline:"Policy update",
        evidence_status:"MULTI_PUBLISHER_CORROBORATED",
        impact_status:"HYPOTHESIS_ONLY_NOT_MARKET_CONFIRMED",
        impacts:{gold:"BEARISH",crypto:"BULLISH"}
      }]
    },
    calendar:{last_event_count:4,upcoming_events:[{
      event_name:"CPI",event_category:"INFLATION",country_code:"US",
      scheduled_date:"2026-12-10",scheduled_at_ms:nowMs+3_600_000,
      time_zone:"America/New_York",time_precision:"MINUTE"
    }]},
    decision_authority:{
      buy_sell_instruction:null,order_authorized:false,
      live_orders_enabled:false,probability:null
    },
    ...overrides
  };
}

test("accepts fresh shared macro context as research annotation only",()=>{
  const result=normalizeTabdealCentralTradingContext(centralPayload(),{nowMs});
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.globalRegime,"RISK_ON");
  assert.equal(result.events.length,1);
  assert.equal(result.events[0].impactStatus,"HYPOTHESIS_ONLY_NOT_MARKET_CONFIRMED");
  assert.equal(result.upcomingEvents.length,1);
  assert.equal(result.researchOnly,true);
  assert.equal(result.affectsTradeDirection,false);
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});

test("downgrades stale, incomplete and future-dated context to unconfirmed regime",()=>{
  const stale=normalizeTabdealCentralTradingContext(centralPayload({
    as_of_ms:nowMs-90*60_000,
    as_of:new Date(nowMs-90*60_000).toISOString()
  }),{nowMs});
  assert.equal(stale.status,"DEGRADED");
  assert.equal(stale.globalRegime,"UNCONFIRMED");

  const incomplete=normalizeTabdealCentralTradingContext(centralPayload({
    freshness:{quality_checks:{monitor:true,quotes:false,news:true,ai:true,calendar:true}}
  }),{nowMs});
  assert.equal(incomplete.status,"DEGRADED");
  assert.equal(incomplete.globalRegime,"UNCONFIRMED");

  const future=normalizeTabdealCentralTradingContext(centralPayload({
    as_of_ms:nowMs+60*60_000,as_of:new Date(nowMs+60*60_000).toISOString()
  }),{nowMs});
  assert.equal(future.status,"DEGRADED");
  assert.equal(future.globalRegime,"UNCONFIRMED");
  assert.equal(future.reason,"future_dated_context");
});

test("rejects any central context that attempts to grant order authority",()=>{
  const result=normalizeTabdealCentralTradingContext(centralPayload({
    decision_authority:{
      buy_sell_instruction:"BUY",order_authorized:true,
      live_orders_enabled:true,probability:0.9
    }
  }),{nowMs});
  assert.equal(result.status,"UNAVAILABLE");
  assert.equal(result.globalRegime,"UNCONFIRMED");
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});

test("fetches only the internal read-only context route and validates its payload",async()=>{
  let requestUrl="";
  let method="";
  const binding={fetch:async request=>{
    requestUrl=request.url;
    method=request.method;
    return Response.json(centralPayload());
  }};
  const result=await fetchTabdealCentralTradingContext(binding,{nowMs});
  assert.equal(requestUrl,"https://mofid-cross-asset-watch/trading-context");
  assert.equal(method,"GET");
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.orderAuthorized,false);
});

test("service binding failure and missing binding are fail-soft",async()=>{
  const missing=await fetchTabdealCentralTradingContext(null,{nowMs});
  assert.equal(missing.status,"UNAVAILABLE");
  assert.equal(missing.orderAuthorized,false);
  const failed=await fetchTabdealCentralTradingContext({
    fetch:async()=>{throw new Error("network_down");}
  },{nowMs});
  assert.equal(failed.status,"UNAVAILABLE");
  assert.equal(failed.liveTradingEnabled,false);
});
console.log("Tabdeal central intelligence tests: 5 groups passed");

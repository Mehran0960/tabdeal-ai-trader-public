import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {
  fetchTabdealCentralTradingContext,
  normalizeTabdealCentralTradingContext
} from "../src/tabdeal-central-intelligence.js";
const nowMs=Date.parse("2026-12-10T03:30:00.000Z");
function payload(overrides={}) {
  return {
    schema_version:1,service:"mofid-cross-asset-watch",status:"RESEARCH_CONTEXT_READY",
    as_of_ms:nowMs-60_000,as_of:new Date(nowMs-60_000).toISOString(),
    freshness:{successful_source_count:3,fresh_primary_source_count:2,fresh_aggregated_source_count:1,
      quality_checks:{monitor:true,quotes:true,news:true,ai:true,calendar:true,primary_sources:true}},
    market_regime:{status:"RESEARCH_CONTEXT_ONLY",direction:"RISK_ON"},
    event_analysis:{summary_fa:"research only",events:[{
      category:"MONETARY_POLICY",horizon:"DAYS",headline:"Policy update",
      evidence_status:"MULTI_PUBLISHER_CORROBORATED",
      impact_status:"HYPOTHESIS_ONLY_NOT_MARKET_CONFIRMED",
      impacts:{gold:"BEARISH",crypto:"BULLISH"}
    }]},
    historical_event_study:{
      schema_version:1,generated_at_ms:nowMs-20_000,status:"INSUFFICIENT_SAMPLE",
      lookback_days:180,headline_count:500,eligible_event_count:2,
      independently_corroborated_event_count:1,market_observation_count:12,
      minimum_sample_size:20,
      groups:[{category:"ENERGY",symbol:"CL=F",horizon_sessions:1,sample_count:2,
        mean_return_bps:12,median_return_bps:8,positive_rate_pct:50,
        p25_return_bps:-5,p75_return_bps:20,corroborated_event_count:1,
        primary_only_event_count:1,sample_status:"INSUFFICIENT_SAMPLE"}],
      recent_events:[],forecast_authorized:false,trade_authority:false
    },
    calendar:{last_event_count:3,upcoming_events:[{
      event_name:"CPI",event_category:"INFLATION",country_code:"US",
      scheduled_date:"2026-12-10",scheduled_at_ms:nowMs+3_600_000,
      time_zone:"America/New_York",time_precision:"MINUTE"
    }]},
    source_health:[
      {source_id:"fed",source_name:"Federal Reserve",tier:"PRIMARY",category:"MONETARY_POLICY",last_success_ms:nowMs-30_000,last_accepted_count:2},
      {source_id:"bls",source_name:"BLS",tier:"PRIMARY",category:"GROWTH",last_success_ms:nowMs-30_000,last_accepted_count:1},
      {source_id:"news",source_name:"Global macro",tier:"AGGREGATED",category:"OTHER",last_success_ms:nowMs-30_000,last_accepted_count:3}
    ],
    decision_authority:{buy_sell_instruction:null,order_authorized:false,
      live_orders_enabled:false,probability:null},
    ...overrides
  };
}

test("normalizes fresh shared macro context into a read-only research annotation",()=>{
  const result=normalizeTabdealCentralTradingContext(payload(),{nowMs});
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.globalRegime,"RISK_ON");
  assert.equal(result.events.length,1);
  assert.equal(result.events[0].impactStatus,"HYPOTHESIS_ONLY_NOT_MARKET_CONFIRMED");
  assert.equal(result.historicalEventStudy.status,"INSUFFICIENT_SAMPLE");
  assert.equal(result.historicalEventStudy.groups[0].sampleCount,2);
  assert.equal(result.historicalEventStudy.groups[0].sampleStatus,"INSUFFICIENT_SAMPLE");
  assert.equal(result.historicalEventStudy.forecastAuthorized,false);
  assert.equal(result.historicalEventStudy.tradeAuthority,false);
  assert.equal(result.upcomingEvents.length,1);
  assert.equal(result.sourceHealth.length,3);
  assert.equal(result.sourceHealthSummary.freshPrimary,2);
  assert.equal(result.sourceHealthSummary.freshAggregated,1);
  assert.equal(result.researchOnly,true);
  assert.equal(result.affectsTradeDirection,false);
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
  assert.equal(result.historicalEventStudy.researchOnly,true);
});


test("exposes validated indicative Iranian FX gold and crypto references without trade authority",()=>{
  const result=normalizeTabdealCentralTradingContext(payload({
    local_market_references:{
      provider:"untrusted",status:"READY",captured_at_ms:nowMs-30_000,
      fiat:[{code:"USD",name:"US Dollar",buy_toman:291000,sell_toman:293000,
        change:"up",canonical_url:"https://www.arzbin.com/currency/usd-to-toman"}],
      gold:[{code:"GOLD_GRAM",name:"Gold",buy_toman:0,sell_toman:26000000,
        canonical_url:"https://www.arzbin.com/gold"}],
      crypto:[{code:"USDT",name:"Tether",toman_price:298000,usd_price:1,
        change_24h_pct:0.2,change_7d_pct:0.1,is_stale:false,
        updated_at:"2026-12-10T03:30:00Z",canonical_url:"https://www.arzbin.com/crypto"}]
    }
  }),{nowMs});
  assert.equal(result.localMarketReferences.provider,"Arzbin");
  assert.equal(result.localMarketReferences.fiat[0].sellToman,293000);
  assert.equal(result.localMarketReferences.gold[0].buyToman,null);
  assert.equal(result.localMarketReferences.crypto[0].code,"USDT");
  assert.equal(result.localMarketReferences.indicativeOnly,true);
  assert.equal(result.localMarketReferences.affectsTradeDirection,false);
  assert.equal(result.orderAuthorized,false);
});

test("normalizes the shared Gate.io derivatives benchmark as research-only data",()=>{
  const result=normalizeTabdealCentralTradingContext(payload({
    crypto_derivatives:{
      schema_version:1,provider:"Gate.io API v4 public USDT perpetual futures",status:"READY",
      captured_at_ms:nowMs-30_000,markets:[{
        symbol:"BTCUSDT",status:"READY",funding_rate:0.0001,mark_price:46200,index_price:46203,
        next_funding_time_ms:nowMs+8*60*60_000,mark_index_basis_bps:2.5,
        open_interest_contracts:1234,open_interest_value_usd:123456,open_interest_value_1h_change_pct:1.75,
        taker_long_size:125,taker_short_size:100,
        taker_buy_sell_ratio:1.2,
        checks:{ticker:true,openInterestHistory:true,takerTrades:true},
        observed_at_ms:{ticker:nowMs-20_000,open_interest_history:nowMs-10_000,latest_trade:nowMs-600_000}
      }],
      research_only:true,affects_trade_direction:false,order_authorized:false,live_trading_enabled:false
    }
  }),{nowMs});
  assert.equal(result.cryptoDerivatives.status,"READY");
  assert.equal(result.cryptoDerivatives.markets[0].symbol,"BTCUSDT");
  assert.equal(result.cryptoDerivatives.markets[0].fundingRate,0.0001);
  assert.equal(result.cryptoDerivatives.markets[0].markPrice,46200);
  assert.equal(result.cryptoDerivatives.markets[0].indexPrice,46203);
  assert.equal(result.cryptoDerivatives.markets[0].nextFundingTimeMs,nowMs+8*60*60_000);
  assert.equal(result.cryptoDerivatives.markets[0].openInterestValue1hChangePct,1.75);
  assert.equal(result.cryptoDerivatives.affectsTradeDirection,false);
  assert.equal(result.cryptoDerivatives.orderAuthorized,false);
  assert.equal(result.cryptoDerivatives.liveTradingEnabled,false);
});

test("rejects unknown and stale public crypto benchmark payloads",()=>{
  const unknown=normalizeTabdealCentralTradingContext(payload({
    crypto_derivatives:{schema_version:1,provider:"unknown",status:"READY",captured_at_ms:nowMs-30_000,markets:[]}
  }),{nowMs});
  assert.equal(unknown.cryptoDerivatives.status,"UNAVAILABLE");
  const stale=normalizeTabdealCentralTradingContext(payload({
    crypto_derivatives:{schema_version:1,provider:"Gate.io API v4 public USDT perpetual futures",
      status:"READY",captured_at_ms:nowMs-25*60_000,markets:[]}
  }),{nowMs});
  assert.equal(stale.cryptoDerivatives.status,"STALE");
  assert.equal(stale.cryptoDerivatives.affectsTradeDirection,false);
});

test("stale, incomplete and future-dated inputs are degraded and cannot steer direction",()=>{
  const stale=normalizeTabdealCentralTradingContext(payload({
    as_of_ms:nowMs-90*60_000,as_of:new Date(nowMs-90*60_000).toISOString()
  }),{nowMs});
  assert.equal(stale.status,"DEGRADED");
  assert.equal(stale.globalRegime,"UNCONFIRMED");
  const incomplete=normalizeTabdealCentralTradingContext(payload({
    freshness:{quality_checks:{monitor:true,quotes:false,news:true,ai:true,calendar:true,primary_sources:false}}
  }),{nowMs});
  assert.equal(incomplete.status,"DEGRADED");
  assert.equal(incomplete.globalRegime,"UNCONFIRMED");
  const future=normalizeTabdealCentralTradingContext(payload({
    as_of_ms:nowMs+60*60_000,as_of:new Date(nowMs+60*60_000).toISOString()
  }),{nowMs});
  assert.equal(future.status,"DEGRADED");
  assert.equal(future.reason,"future_dated_context");
  assert.equal(future.globalRegime,"UNCONFIRMED");
});


test("insufficient primary-source coverage degrades otherwise complete macro context",()=>{
  const result=normalizeTabdealCentralTradingContext(payload({
    freshness:{
      successful_source_count:1,fresh_primary_source_count:1,fresh_aggregated_source_count:0,
      quality_checks:{monitor:true,quotes:true,news:true,ai:true,calendar:true,primary_sources:false}
    },
    source_health:[{source_id:"news",tier:"AGGREGATED",last_success_ms:nowMs-30_000}]
  }),{nowMs});
  assert.equal(result.status,"DEGRADED");
  assert.equal(result.globalRegime,"UNCONFIRMED");
  assert.equal(result.sourceHealthSummary.freshPrimary,1);
  assert.equal(result.orderAuthorized,false);
});

test("rejects central payloads that try to grant an order or directional instruction",()=>{
  const result=normalizeTabdealCentralTradingContext(payload({
    decision_authority:{buy_sell_instruction:"BUY",order_authorized:true,
      live_orders_enabled:true,probability:0.9}
  }),{nowMs});
  assert.equal(result.status,"UNAVAILABLE");
  assert.equal(result.globalRegime,"UNCONFIRMED");
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});

test("uses only an internal GET service-binding route",async()=>{
  let requestUrl="",method="";
  const binding={fetch:async request=>{
    requestUrl=request.url;method=request.method;
    return Response.json(payload());
  }};
  const result=await fetchTabdealCentralTradingContext(binding,{nowMs});
  assert.equal(requestUrl,"https://mofid-cross-asset-watch/trading-context");
  assert.equal(method,"GET");
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.orderAuthorized,false);
});

test("missing binding and network errors are fail-soft",async()=>{
  const missing=await fetchTabdealCentralTradingContext(null,{nowMs});
  assert.equal(missing.status,"UNAVAILABLE");
  assert.equal(missing.orderAuthorized,false);
  const failed=await fetchTabdealCentralTradingContext({fetch:async()=>{throw new Error("network_down");}},{nowMs});
  assert.equal(failed.status,"UNAVAILABLE");
  assert.match(failed.reason,/central_context_fetch_failed_error_network_down/i);
  assert.equal(failed.liveTradingEnabled,false);
});

test("FAPI Worker imports the shared-context reader but still records no trade authority",async()=>{
  const source=await readFile(new URL("../workers/tabdeal-fapi-market-shadow/index.js",import.meta.url),"utf8");
  assert.match(source,/fetchTabdealCentralTradingContext/);
  assert.match(source,/macroContextProvider: env\?\.MACRO_INTELLIGENCE/);
  assert.match(source,/tradeFlowDirection: result\.tradeFlow/);
  assert.match(source,/liveTradingEnabled: false/);
});
test("AI interpretation is optional when primary research context is fresh",()=>{
  const result=normalizeTabdealCentralTradingContext(payload({
    freshness:{
      successful_source_count:10,fresh_primary_source_count:7,fresh_aggregated_source_count:0,
      ai_analysis_status:"INVALID_OUTPUT",
      quality_checks:{monitor:true,quotes:true,news:true,ai:false,calendar:true,primary_sources:true}
    },
    event_analysis:null,
    recent_headlines:[{
      title:"Central bank policy update",
      source:"Federal Reserve",
      url:"https://www.federalreserve.gov/newsevents/test.htm",
      published_at_ms:nowMs-30_000,
      captured_at_ms:nowMs-20_000
    }]
  }),{nowMs});
  assert.equal(result.status,"RESEARCH_CONTEXT_READY");
  assert.equal(result.globalRegime,"RISK_ON");
  assert.equal(result.analysisAvailable,false);
  assert.equal(result.analysisStatus,"INVALID_OUTPUT");
  assert.equal(result.events.length,0);
  assert.equal(result.recentHeadlines.length,1);
  assert.equal(result.recentHeadlines[0].source,"Federal Reserve");
  assert.equal(result.orderAuthorized,false);
  assert.equal(result.liveTradingEnabled,false);
});
console.log("Tabdeal central intelligence tests: 7 groups passed");

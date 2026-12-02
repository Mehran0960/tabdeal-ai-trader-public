import test from "node:test";
import assert from "node:assert/strict";
import {runTabdealCloudflareReadOnlyBalanceDiagnostic} from "../workers/tabdeal-mvp-shadow/index.js";

const env = {TABDEAL_API_KEY: "test-key-not-real", TABDEAL_API_SECRET: "test-secret-not-real"};
const nowMs = 1_798_000_000_000;

function response(payload,status=200) {
  return new Response(JSON.stringify(payload),{status,headers:{"content-type":"application/json"}});
}
const defaultExchangeInfo = [
  {symbol:"BTCUSDT",status:"TRADING",quoteAsset:"USDT",isSpotTradingAllowed:true,
    permissions:["SPOT"],filters:[{filterType:"MIN_NOTIONAL",minNotional:"1"}]},
  {symbol:"BTCIRT",status:"TRADING",quoteAsset:"IRT",isSpotTradingAllowed:true,
    permissions:["SPOT"],filters:[{filterType:"MIN_NOTIONAL",minNotional:"50000"}]}
];

function mockFetch(accountPayload,{
  accountStatus=200,
  funding={
    USDT:{asset:"USDT",free:"0",freeze:"0"},
    IRT:{asset:"IRT",free:"0",freeze:"0"}
  },
  fundingStatus=200,
  exchangeInfo=defaultExchangeInfo,
  exchangeInfoStatus=200
}={}) {
  const calls=[];
  const fetchImpl=async(input,options)=>{
    const url=new URL(typeof input==="string"?input:input.url);
    calls.push({url:url.toString(),options});
    if(url.pathname.endsWith("/account"))return response(accountPayload,accountStatus);
    if(url.pathname.endsWith("/asset/get-funding-asset")){
      const asset=url.searchParams.get("asset");
      return response(funding[asset]??{asset,free:"0",freeze:"0"},fundingStatus);
    }
    if(url.pathname.endsWith("/exchangeInfo"))return response(exchangeInfo,exchangeInfoStatus);
    throw new Error("unexpected_test_endpoint");
  };
  return {fetchImpl,calls};
}

test("permanent read-only endpoint reads Spot and funding balances but never double-counts identical views",async()=>{
  const {fetchImpl,calls}=mockFetch({accountType:"SPOT",balances:[
    {asset:"BTC",free:"0.1",freeze:"0",locked:"0"},
    {asset:"USDT",free:"12.30000000",freeze:"0.70000000",locked:"0"},
    {asset:"IRT",free:"2500000",freeze:"35000",locked:"0"}
  ]},{funding:{
    USDT:{asset:"USDT",free:"12.30000000",freeze:"0.70000000"},
    IRT:{asset:"IRT",free:"2500000",freeze:"35000"}
  }});
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,fetchImpl,nowMs);
  assert.equal(result.status,"signed_account_balances_confirmed");
  assert.deepEqual(result.assets.USDT,{
    status:"verified",asset:"USDT",quoteUnit:"USDT",
    free:"12.3",freeze:"0.7",locked:"0",total:"13",rowCount:1,nonZeroRowCount:1
  });
  assert.deepEqual(result.assets.IRT,{
    status:"verified",asset:"IRT",quoteUnit:"TOMAN",
    free:"2500000",freeze:"35000",locked:"0",total:"2535000",rowCount:1,nonZeroRowCount:1
  });
  assert.equal(result.fundingAssets.USDT.total,"13");
  assert.equal(result.fundingAssets.IRT.total,"2535000");
  assert.equal(result.combined.USDT.status,"verified_same_balance");
  assert.equal(result.combined.USDT.total,"13");
  assert.equal(result.combined.IRT.status,"verified_same_balance");
  assert.equal(result.combined.IRT.total,"2535000");
  assert.equal(result.accountRead.accountType,"SPOT");
  assert.equal(calls.length,4);
  assert.equal(calls.filter(c=>new URL(c.url).pathname.endsWith("/account")).length,1);
  assert.equal(calls.filter(c=>new URL(c.url).pathname.endsWith("/asset/get-funding-asset")).length,2);
  for(const call of calls.filter(item=>new URL(item.url).pathname.endsWith("/account") ||
      new URL(item.url).pathname.endsWith("/asset/get-funding-asset"))){
    assert.equal(call.options.method,"GET");
    assert.equal(call.options.headers["X-MBX-APIKEY"],env.TABDEAL_API_KEY);
    assert.match(new URL(call.url).searchParams.get("signature"),/^[a-f0-9]{64}$/);
  }
  assert.equal(calls.filter(item=>new URL(item.url).pathname.endsWith("/exchangeInfo")).length,1);
  assert.equal(Object.keys(result.assets).length,2);
  assert.equal(Object.keys(result.fundingAssets).length,2);
  assert.equal(result.ordersSubmitted,false);
  assert.equal(result.cancelAttempted,false);
  assert.equal(result.fundsMoved,false);
  assert.equal(result.rawBalancesReturned,false);
  assert.equal(result.balancesLogged,false);
  assert.equal(result.credentialsLogged,false);
  assert.equal(result.capitalFeasibility.status,"capital_feasibility_checked");
  assert.equal(result.capitalFeasibility.assets.USDT.capitalFeasibleForExchangeMinimum,false);
  assert.equal(result.capitalFeasibility.assets.IRT.capitalFeasibleForExchangeMinimum,false);
  assert.equal(result.capitalFeasibility.execution.tradeApproved,false);
  assert.equal("balances" in result,false);
  assert.equal("BTC" in result.assets,false);
});

test("duplicate zero rows are summed safely, but multiple non-zero entries fail closed",async()=>{
  const {fetchImpl}=mockFetch({balances:[
    {asset:"USDT",free:"2",freeze:"0",locked:"0"},
    {asset:"USDT",free:"0",freeze:"0",locked:"0"},
    {asset:"IRT",free:"1000",freeze:"0",locked:"0"}
  ]});
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,fetchImpl,nowMs);
  assert.equal(result.assets.USDT.status,"verified");
  assert.equal(result.assets.USDT.free,"2");
  assert.equal(result.assets.USDT.rowCount,2);

  const second=mockFetch({balances:[
    {asset:"USDT",free:"2",freeze:"0",locked:"0"},
    {asset:"USDT",free:"3",freeze:"0",locked:"0"},
    {asset:"IRT",free:"1000",freeze:"0",locked:"0"}
  ]});
  const ambiguous=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,second.fetchImpl,nowMs);
  assert.equal(ambiguous.assets.USDT.status,"ambiguous_nonzero_rows");
  assert.equal(ambiguous.assets.USDT.free,null);
  assert.equal(ambiguous.status,"signed_account_balance_rows_incomplete");
});

test("different Spot and funding values are shown separately and never added without reconciliation",async()=>{
  const {fetchImpl}=mockFetch({balances:[
    {asset:"USDT",free:"2",freeze:"0",locked:"0"},
    {asset:"IRT",free:"1000",freeze:"0",locked:"0"}
  ]},{funding:{
    USDT:{asset:"USDT",free:"5",freeze:"1"},
    IRT:{asset:"IRT",free:"2000",freeze:"0"}
  }});
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,fetchImpl,nowMs);
  assert.equal(result.status,"signed_account_balances_confirmed");
  assert.equal(result.combined.USDT.status,"sources_differ_do_not_sum");
  assert.equal(result.combined.USDT.total,null);
  assert.equal(result.combined.USDT.spotFree,"2");
  assert.equal(result.combined.USDT.fundingFree,"5");
});

test("missing IRT rows are not silently reported as zero",async()=>{
  const {fetchImpl}=mockFetch({balances:[{asset:"USDT",free:"4",freeze:"0",locked:"0"}]});
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,fetchImpl,nowMs);
  assert.equal(result.assets.IRT.status,"not_returned");
  assert.equal(result.assets.IRT.total,null);
  assert.equal(result.combined.IRT.status,"incomplete");
});

test("invalid or negative amounts fail closed without disclosing partial values",async()=>{
  const {fetchImpl}=mockFetch({balances:[
    {asset:"USDT",free:"-1",freeze:"0",locked:"0"},
    {asset:"IRT",free:"1e3",freeze:"0",locked:"0"}
  ]});
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,fetchImpl,nowMs);
  assert.equal(result.assets.USDT.status,"invalid_amount");
  assert.equal(result.assets.USDT.free,null);
  assert.equal(result.assets.IRT.status,"invalid_amount");
});

test("missing credentials never sends a request",async()=>{
  let calls=0;
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic({},async()=>{calls++;},nowMs);
  assert.equal(result.status,"credentials_missing");
  assert.equal(calls,0);
});

test("non-successful account reads disclose no balance values",async()=>{
  const {fetchImpl}=mockFetch({code:-2015,msg:"invalid key"},{accountStatus:401});
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,fetchImpl,nowMs);
  assert.equal(result.status,"signed_account_read_failed");
  assert.equal(result.accountRead.httpStatus,401);
  assert.equal("assets" in result,false);
  assert.equal(result.fundsMoved,false);
});


test("public exchange metadata failure does not invalidate verified private balances",async()=>{
  const {fetchImpl}=mockFetch({balances:[
    {asset:"USDT",free:"2",freeze:"0",locked:"0"},
    {asset:"IRT",free:"100000",freeze:"0",locked:"0"}
  ]},{exchangeInfoStatus:503});
  const result=await runTabdealCloudflareReadOnlyBalanceDiagnostic(env,fetchImpl,nowMs);
  assert.equal(result.status,"signed_account_balances_confirmed");
  assert.equal(result.assets.USDT.status,"verified");
  assert.equal(result.capitalFeasibility.status,"unavailable");
  assert.equal(result.ordersSubmitted,false);
  assert.equal(result.fundsMoved,false);
});

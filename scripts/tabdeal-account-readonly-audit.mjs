#!/usr/bin/env node
import {appendFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildTabdealSignedReadRequest} from "../src/tabdeal-account-read-auth.js";

const AUDIT_CLIENT_ORDER_ID="audit-probe-no-order-20261127";

function safeCode(data) {
  return data&&typeof data==="object"&&
    (typeof data.code==="number"||typeof data.code==="string")?data.code:null;
}

function safeCommissionBps(value) {
  const number=Number(value);
  return Number.isSafeInteger(number)&&number>=0&&number<=10_000?number:null;
}

// Extract only whether a quote-asset row exists and whether its free
// balance is positive or zero. Never return, persist, or log the amount.
function readAssetBalanceStatus(data,assetCode,prefix) {
  const field=suffix=>prefix+suffix;
  if(!Array.isArray(data?.balances)) {
    return {
      [field("BalanceAssetCodeStatus")]:"not_returned",
      [field("FreeBalanceStatus")]:"not_returned",
      [field("BalanceEntryCount")]:null,
      [field("FreeBalanceEntryStatuses")]:[],
      [field("HasPositiveFreeBalanceEntry")]:false
    };
  }
  const matches=data.balances.filter(row=>
    row&&typeof row==="object"&&!Array.isArray(row)&&
    String(row.asset??"").trim().toUpperCase()===assetCode
  );
  const entryStatuses=matches.map(row=>{
    const raw=row.free;
    if((typeof raw!=="string"&&typeof raw!=="number")||
       String(raw).trim()===""||!Number.isFinite(Number(raw))||Number(raw)<0) {
      return "unreadable";
    }
    return Number(raw)>0?"positive":"zero";
  });
  // Expose field names only, never values, to determine whether duplicate
  // asset rows carry documented wallet/account discriminators.
  const balanceEntryFieldNames=[...new Set(matches.flatMap(row=>Object.keys(row)))].sort();
  const balanceEntryShapes=[...new Set(matches.map(row=>Object.keys(row).sort().join(",")))].slice(0,5);
  const discriminatorNames=new Set([
    "account","accountId","accountType","balanceType","bucket","chain",
    "network","subAccount","subaccount","type","wallet","walletId","walletType"
  ]);
  const balanceEntryDiscriminatorFieldNames=balanceEntryFieldNames
    .filter(name=>discriminatorNames.has(name));
  const base={
    [field("BalanceEntryCount")]:matches.length,
    [field("FreeBalanceEntryStatuses")]:entryStatuses,
    [field("HasPositiveFreeBalanceEntry")]:entryStatuses.includes("positive"),
    [field("BalanceEntryFieldNames")]:balanceEntryFieldNames,
    [field("BalanceEntryShapes")]:balanceEntryShapes,
    [field("BalanceEntryDiscriminatorFieldNames")]:balanceEntryDiscriminatorFieldNames
  };
  if(matches.length===0) {
    return {[field("BalanceAssetCodeStatus")]:"absent",
      [field("FreeBalanceStatus")]:"not_applicable",...base};
  }
  if(matches.length!==1) {
    return {[field("BalanceAssetCodeStatus")]:"ambiguous",
      [field("FreeBalanceStatus")]:"ambiguous",...base};
  }
  return {[field("BalanceAssetCodeStatus")]:"present",
    [field("FreeBalanceStatus")]:entryStatuses[0],...base};
}

async function readOnlyGet({apiKey,apiSecret,path,params,fetchImpl}) {
  try {
    const request=buildTabdealSignedReadRequest({apiKey,apiSecret,path,params});
    const response=await fetchImpl(request.url,{
      method:"GET",headers:request.headers,redirect:"error",
      signal:AbortSignal.timeout(15000)
    });
    const body=await response.text();
    if(body.length>1_000_000) return {ok:false,httpStatus:response.status,result:"response_too_large"};
    let data;
    try {data=JSON.parse(body);} catch {data=null;}
    if(!response.ok) {
      const code=safeCode(data);
      // Tabdeal documents API code 1204 as "order not found".
      // Do not treat a bare 404 or any other code as an empty lookup.
      if(path==="/order"&&Number(code)===1204) {
        return {ok:true,httpStatus:response.status,apiErrorCode:code,found:false,
          result:"synthetic_order_not_found_as_expected"};
      }
      return {
        ok:false,httpStatus:response.status,apiErrorCode:code,
        result:path==="/order"&&response.status===404
          ?"unclassified_order_lookup_404":"http_error"
      };
    }
    if(path==="/account") {
      if(!data||typeof data!=="object"||Array.isArray(data)) {
        return {ok:false,httpStatus:response.status,result:"unexpected_schema"};
      }
      const makerCommissionBps=safeCommissionBps(data.makerCommission);
      const takerCommissionBps=safeCommissionBps(data.takerCommission);
      return {
        ok:true,httpStatus:response.status,
        accountType:typeof data.accountType==="string"?data.accountType:null,
        canTrade:typeof data.canTrade==="boolean"?data.canTrade:null,
        makerCommissionBps,
        takerCommissionBps,
        commissionFieldsAvailable:makerCommissionBps!==null&&takerCommissionBps!==null,
        ...readAssetBalanceStatus(data,"IRT","irt"),
        ...readAssetBalanceStatus(data,"USDT","usdt")
      };
    }
    if(path==="/openOrders") {
      const orders=Array.isArray(data)?data:
        data&&typeof data==="object"&&Array.isArray(data.orders)?data.orders:null;
      if(!orders) return {ok:false,httpStatus:response.status,result:"unexpected_open_orders_schema"};
      return {ok:true,httpStatus:response.status,openOrderCount:orders.length};
    }
    if(!data||typeof data!=="object"||Array.isArray(data)) {
      return {ok:false,httpStatus:response.status,result:"unexpected_order_lookup_schema"};
    }
    const hasOrderIdentity=data.orderId!==undefined&&data.orderId!==null;
    return {ok:true,httpStatus:response.status,found:hasOrderIdentity,
      result:hasOrderIdentity?"synthetic_id_resolved":"order_identity_missing"};
  } catch {
    return {ok:false,httpStatus:null,result:"network_or_signing_error"};
  }
}

export async function runTabdealTradeReadAudit({
  apiKey=process.env.TABDEAL_API_KEY,
  apiSecret=process.env.TABDEAL_API_SECRET,
  fetchImpl=fetch
}={}) {
  const credentialsPresent={
    apiKey:typeof apiKey==="string"&&apiKey.trim()!=="",
    apiSecret:typeof apiSecret==="string"&&apiSecret.trim()!==""
  };
  const checkedAt=new Date().toISOString();
  if(!credentialsPresent.apiKey||!credentialsPresent.apiSecret) {
    const noCall={ok:false,httpStatus:null,result:"not_attempted"};
    return {
      status:"CREDENTIAL_VARIABLES_MISSING",checkedAt,credentialsPresent,
      accountRead:noCall,openOrdersRead:noCall,orderLookupRead:noCall,
      symbolChecked:"PAXGUSDT",securityClass:"TRADE",
      ordersSubmitted:false,cancelAttempted:false,fundsMoved:false
    };
  }

  const accountRead=await readOnlyGet({
    apiKey,apiSecret,path:"/account",params:{},fetchImpl
  });
  const openOrdersRead=await readOnlyGet({
    apiKey,apiSecret,path:"/openOrders",params:{symbol:"PAXGUSDT"},fetchImpl
  });
  const orderLookupRead=await readOnlyGet({
    apiKey,apiSecret,path:"/order",
    params:{symbol:"PAXGUSDT",origClientOrderId:AUDIT_CLIENT_ORDER_ID},fetchImpl
  });
  const commissionScheduleAvailable=accountRead.ok&&
    accountRead.commissionFieldsAvailable===true;
  const allOk=accountRead.ok&&openOrdersRead.ok&&orderLookupRead.ok;
  const status=allOk
    ?commissionScheduleAvailable
      ?"SIGNED_ACCOUNT_OPEN_ORDERS_ORDER_LOOKUP_AND_FEES_CONFIRMED"
      :"SIGNED_READS_OK_COMMISSION_FIELDS_MISSING"
    :accountRead.ok&&openOrdersRead.ok
      ?commissionScheduleAvailable
        ?"ACCOUNT_AND_OPEN_ORDERS_OK_ORDER_LOOKUP_FAILED"
        :"ACCOUNT_AND_OPEN_ORDERS_OK_COMMISSION_FIELDS_MISSING"
      :accountRead.ok
        ?"ACCOUNT_READ_OK_OTHER_ORDER_READS_NOT_CONFIRMED"
        :"SIGNED_TRADE_READS_NOT_CONFIRMED";
  return {
    status,checkedAt,credentialsPresent,accountRead,openOrdersRead,orderLookupRead,
    commissionScheduleAvailable,
    symbolChecked:"PAXGUSDT",orderLookupUsedSyntheticClientOrderId:true,
    securityClass:"TRADE",ordersSubmitted:false,cancelAttempted:false,fundsMoved:false,
    balanceStatusExtracted:true,balanceAmountDisclosed:false,balanceAmountPersisted:false,
    balanceAmountLogged:false,irtBalanceStatusOnly:true,orderDetailsLogged:false,credentialsLogged:false
  };
}

export function safeAuditSummary(report) {
  return {
    status:report.status,checkedAt:report.checkedAt,
    apiKeyVariablePresent:report.credentialsPresent.apiKey,
    apiSecretVariablePresent:report.credentialsPresent.apiSecret,
    accountRead:report.accountRead,openOrdersRead:report.openOrdersRead,
    orderLookupRead:report.orderLookupRead,symbolChecked:report.symbolChecked,
    orderLookupUsedSyntheticClientOrderId:report.orderLookupUsedSyntheticClientOrderId,
    commissionScheduleAvailable:report.commissionScheduleAvailable===true,
    makerCommissionBps:report.accountRead?.makerCommissionBps??null,
    takerCommissionBps:report.accountRead?.takerCommissionBps??null,
    irtBalanceAssetCodeStatus:report.accountRead?.irtBalanceAssetCodeStatus??"not_returned",
    irtFreeBalanceStatus:report.accountRead?.irtFreeBalanceStatus??"not_returned",
    irtBalanceEntryCount:report.accountRead?.irtBalanceEntryCount??null,
    irtFreeBalanceEntryStatuses:report.accountRead?.irtFreeBalanceEntryStatuses??[],
    irtBalanceEntryFieldNames:report.accountRead?.irtBalanceEntryFieldNames??[],
    irtBalanceEntryShapes:report.accountRead?.irtBalanceEntryShapes??[],
    irtBalanceEntryDiscriminatorFieldNames:report.accountRead?.irtBalanceEntryDiscriminatorFieldNames??[],
    irtHasPositiveFreeBalanceEntry:report.accountRead?.irtHasPositiveFreeBalanceEntry===true,
    irtBalanceVerified:report.accountRead?.irtBalanceAssetCodeStatus==="present"&&
      report.accountRead?.irtFreeBalanceStatus==="positive",
    usdtBalanceAssetCodeStatus:report.accountRead?.usdtBalanceAssetCodeStatus??"not_returned",
    usdtFreeBalanceStatus:report.accountRead?.usdtFreeBalanceStatus??"not_returned",
    usdtBalanceEntryCount:report.accountRead?.usdtBalanceEntryCount??null,
    usdtFreeBalanceEntryStatuses:report.accountRead?.usdtFreeBalanceEntryStatuses??[],
    usdtBalanceEntryFieldNames:report.accountRead?.usdtBalanceEntryFieldNames??[],
    usdtBalanceEntryShapes:report.accountRead?.usdtBalanceEntryShapes??[],
    usdtBalanceEntryDiscriminatorFieldNames:report.accountRead?.usdtBalanceEntryDiscriminatorFieldNames??[],
    usdtHasPositiveFreeBalanceEntry:report.accountRead?.usdtHasPositiveFreeBalanceEntry===true,
    usdtBalanceVerified:report.accountRead?.usdtBalanceAssetCodeStatus==="present"&&
      report.accountRead?.usdtFreeBalanceStatus==="positive",
    securityClass:report.securityClass,
    ordersSubmitted:false,cancelAttempted:false,fundsMoved:false,
    balanceStatusExtracted:true,balanceAmountDisclosed:false,balanceAmountPersisted:false,
    balanceAmountLogged:false,quoteBalanceStatusOnly:true,orderDetailsLogged:false,credentialsLogged:false,
    note:"Only signed GET requests were sent. This audit extracts accountType, canTrade, maker/taker commission rates, and only the presence/positive-or-zero status of the native USDT and IRT free-balance rows. No balance amount, order detail, or credential is persisted or logged. GET access does not prove POST /order permission."
  };
}

async function main() {
  const report=await runTabdealTradeReadAudit();
  console.log(JSON.stringify(safeAuditSummary(report),null,2));
  if(process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      "## Tabdeal signed TRADE read audit (read-only)\n\n"+
      "- Status: **"+report.status+"**\n"+
      "- API key variable present: "+(report.credentialsPresent.apiKey?"yes":"no")+"\n"+
      "- API secret variable present: "+(report.credentialsPresent.apiSecret?"yes":"no")+"\n"+
      "- GET /account: "+(report.accountRead.ok?"success":"not confirmed")+"\n"+
      "- Account canTrade flag: "+(report.accountRead.canTrade??"not returned")+"\n"+
      "- Account maker commission: "+(report.accountRead.makerCommissionBps===null?"not returned":report.accountRead.makerCommissionBps+" bps ("+(report.accountRead.makerCommissionBps/100).toFixed(4)+"%)")+"\n"+
      "- Account taker commission: "+(report.accountRead.takerCommissionBps===null?"not returned":report.accountRead.takerCommissionBps+" bps ("+(report.accountRead.takerCommissionBps/100).toFixed(4)+"%)")+"\n"+
      "- IRT asset code present: "+(report.accountRead.irtBalanceAssetCodeStatus??"not returned")+"\n"+
      "- IRT balance row count: "+(report.accountRead.irtBalanceEntryCount??"not returned")+"\n"+
      "- IRT free status per row (amounts withheld): "+(report.accountRead.irtFreeBalanceEntryStatuses??[]).join(", ")+"\n"+
      "- Any positive free IRT row: "+(report.accountRead.irtHasPositiveFreeBalanceEntry===true?"yes":"no / unknown")+"\n"+
      "- IRT free-balance overall status: "+(report.accountRead.irtFreeBalanceStatus??"not returned")+"\n"+
      "- IRT balance row field names only: "+(report.accountRead.irtBalanceEntryFieldNames??[]).join(", ")+"\n"+
      "- IRT discriminator field names only: "+(report.accountRead.irtBalanceEntryDiscriminatorFieldNames??[]).join(", ")+"\n"+
      "- USDT balance row field names only: "+(report.accountRead.usdtBalanceEntryFieldNames??[]).join(", ")+"\n"+
      "- USDT discriminator field names only: "+(report.accountRead.usdtBalanceEntryDiscriminatorFieldNames??[]).join(", ")+"\n"+
      "- GET /openOrders?symbol=PAXGUSDT: "+(report.openOrdersRead.ok?"success":"not confirmed")+"\n"+
      "- Open-order count: "+(report.openOrdersRead.openOrderCount??"not returned")+"\n"+
      "- GET /order with synthetic client ID: "+(report.orderLookupRead.ok?"success":"not confirmed")+"\n"+
      "- Synthetic order found: "+(report.orderLookupRead.found??"not returned")+"\n"+
      "- Order lookup API code: "+(report.orderLookupRead.apiErrorCode??"not returned")+"\n"+
      "- Authentication class: TRADE\n"+
      "- POST /order, cancellation, withdrawal, transfer: not attempted\n"+
      "- Balance values, order details and credentials: not logged\n\n"+
      "> Successful GET requests do not prove that POST /order will be accepted.\n","utf8");
  }
  // Account and open-order reads are the core capability checks. Keep an unclassified\n  // synthetic order lookup visible as unresolved without masking those successful checks.\n  if(!report.accountRead.ok||!report.openOrdersRead.ok||!report.commissionScheduleAvailable) process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) await main();

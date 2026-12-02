#!/usr/bin/env node
import {mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {
  TABDEAL_FAPI_BOOK_PAPER_POLICY,
  normalizeTabdealFapiBookHistory,
  runTabdealFapiBookPaperResearch
} from "../src/tabdeal-fapi-book-paper.js";

const DEFAULT_BASE_URL="https://tabdeal-fapi-market-shadow.m-hoseyni-6966.workers.dev";
const SYMBOLS=["BTC_USDT","ETH_USDT","XRP_USDT","BNB_USDT","SOL_USDT","TRX_USDT","ADA_USDT","DOGE_USDT"];

function parseArgs(args){
  const read=(name,fallback)=>{const index=args.indexOf(name);return index>=0?args[index+1]:fallback;};
  return {
    date:read("--date",new Date().toISOString().slice(0,10)),
    baseUrl:read("--base-url",process.env.FAPI_BOOK_HISTORY_BASE_URL||DEFAULT_BASE_URL),
    output:read("--output","artifacts/tabdeal-fapi-book-paper/latest.json")
  };
}

function validDate(value){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=Date.parse(value+"T00:00:00.000Z");
  return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===value;
}

export async function collectTabdealFapiBookHistory({
  date=new Date().toISOString().slice(0,10),
  baseUrl=DEFAULT_BASE_URL,
  fetchImpl=globalThis.fetch
}={}){
  if(!validDate(date))throw new Error("tabdeal_fapi_paper_date_invalid");
  if(typeof baseUrl!=="string"||!/^https:\/\//.test(baseUrl))throw new Error("tabdeal_fapi_paper_base_url_invalid");
  if(typeof fetchImpl!=="function")throw new Error("tabdeal_fapi_paper_fetch_missing");
  const root=baseUrl.replace(/\/$/,"");
  const results=await Promise.all(SYMBOLS.map(async symbol=>{
    const url=root+"/snapshots?date="+encodeURIComponent(date)+"&symbol="+encodeURIComponent(symbol);
    try{
      const response=await fetchImpl(url,{
        method:"GET",
        headers:{accept:"application/json"},
        redirect:"error",
        signal:globalThis.AbortSignal?.timeout
          ?globalThis.AbortSignal.timeout(20_000):undefined
      });
      if(!response?.ok)return {symbol,status:"http_error",httpStatus:response.status,rows:[]};
      const data=await response.json();
      if(data?.symbol!==symbol||data?.date!==date||!Array.isArray(data?.snapshots)){
        return {symbol,status:"schema_invalid",httpStatus:response.status,rows:[]};
      }
      return {symbol,status:"read",httpStatus:response.status,rows:data.snapshots};
    }catch{
      return {symbol,status:"network_or_json_error",httpStatus:null,rows:[]};
    }
  }));
  return {
    date,
    symbols:Object.fromEntries(results.map(row=>[row.symbol,row.rows])),
    sources:results.map(({symbol,status,httpStatus,rows})=>({
      symbol,status,httpStatus,rowCount:rows.length
    }))
  };
}

export async function runCli({
  args=process.argv.slice(2),
  fetchImpl=globalThis.fetch,
  outputWriter=writeFile,
  directoryCreator=mkdir,
  logger=console,
  clock=()=>Date.now()
}={}){
  const options=parseArgs(args);
  const gathered=await collectTabdealFapiBookHistory({
    date:options.date,baseUrl:options.baseUrl,fetchImpl
  });
  const nowMs=clock();
  const normalized=normalizeTabdealFapiBookHistory(gathered.symbols,{
    symbols:SYMBOLS,
    nowMs
  });
  const report=runTabdealFapiBookPaperResearch(normalized,{generatedAtMs:nowMs});
  report.collection={
    requestedDate:gathered.date,
    baseUrl:options.baseUrl,
    endpoints:gathered.sources,
    allSymbolsReadable:gathered.sources.every(row=>row.status==="read"),
    rawSnapshotsPersisted:false
  };
  report.policy={
    ...report.policy,
    feeScheduleVerified:false,
    fundingScheduleVerified:false,
    minimumOrderVerified:false,
    serverSideStopVerified:false
  };
  const outputPath=path.resolve(options.output);
  await directoryCreator(path.dirname(outputPath),{recursive:true});
  await outputWriter(outputPath,JSON.stringify(report,null,2)+"\n","utf8");
  const summary={
    status:report.status,
    generatedAt:report.generatedAt,
    requestedDate:gathered.date,
    totalSnapshots:report.dataset.totalSnapshots,
    symbolsWithData:report.dataset.symbolsWithData,
    stale:report.dataset.latestDataStale,
    strategies:report.strategies.map(item=>({
      family:item.family,candidates:item.candidateCount,
      completed5m:item.completed5m,completed15m:item.completed15m,
      mean5mBps:item.outcomes5m.meanAfterBookWalkBps,
      mean15mBps:item.outcomes15m.meanAfterBookWalkBps,
      breakEvenFee5mBps:item.outcomes5m.meanBreakEvenRoundTripFeeBps
    })),
    liveExecutionAllowed:report.promotionGate.liveExecutionAllowed,
    ordersSubmitted:report.safety.ordersSubmitted,
    outputPath
  };
  logger.log("TABDEAL_FAPI_BOOK_PAPER_RESEARCH");
  logger.log(JSON.stringify(summary,null,2));
  return {report,summary,outputPath};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  runCli().catch(error=>{
    console.error("TABDEAL_FAPI_BOOK_PAPER_RESEARCH_FAILED");
    console.error(String(error?.message||error).slice(0,180));
    process.exitCode=1;
  });
}

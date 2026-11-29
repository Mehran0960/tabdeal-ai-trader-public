#!/usr/bin/env node
import {appendFile,mkdir,readFile,readdir,writeFile} from "node:fs/promises";
import {createReadStream} from "node:fs";
import readline from "node:readline";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {runTabdealDynamicRotationHistoryCapture} from "../src/tabdeal-dynamic-rotation-history.js";
import {buildTabdealDynamicSpotWatchlist, collectTabdealRecentTradeActivity, rankTabdealLocalLiquidityCandidates} from "../src/tabdeal-live-watchlist.js";
import {appendInternationalMarketSnapshot} from "./append-international-market-history.mjs";

function arg(name,fallback){const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]??fallback:fallback;}
async function rebuildLatestIndex(historyDir){
  const latest={};
  let files=[];
  try{files=(await readdir(historyDir)).filter(name=>/^\d{4}-\d{2}\.jsonl$/.test(name)).sort();}
  catch(error){if(error?.code!=="ENOENT")throw error;}
  for(const name of files){
    const input=createReadStream(path.join(historyDir,name),{encoding:"utf8"});
    const lines=readline.createInterface({input,crlfDelay:Infinity});
    for await(const line of lines){
      if(!line.trim())continue;
      let row;
      try{row=JSON.parse(line);}catch{throw new Error("dynamic_history_existing_jsonl_corrupt_"+name);}
      if(row.recordType!=="candle"||row.provider!=="binance_spot"||row.interval!=="4h"||
         row.quoteUnit!=="USDT"||typeof row.symbol!=="string")continue;
      const time=Number(row.openTimeMs);
      if(Number.isSafeInteger(time)&&time>0)latest[row.symbol]=Math.max(latest[row.symbol]||0,time);
    }
  }
  return latest;
}
async function main(){
  const historyDir=arg("--history-dir",path.join("signal-history","data","international-market-history"));
  const stateDir=arg("--state-dir",path.join("signal-history","data","dynamic-tabdeal-rotation-universe"));
  const outputPath=arg("--output",path.join("artifacts","tabdeal-dynamic-rotation-history","latest.json"));
  const maxMarkets=Number(arg("--max-markets","1200"));
  const maxHistoryMarkets=Number(arg("--max-history-markets","300"));
  const backfillDays=Number(arg("--backfill-days","730"));
  await mkdir(stateDir,{recursive:true});
  const indexPath=path.join(stateDir,"candle-index.json");
  let latestOpenTimeBySymbol={},indexSource="existing_index";
  try{
    const index=JSON.parse(await readFile(indexPath,"utf8"));
    if(index?.schemaVersion!==1||typeof index.latestOpenTimeBySymbol!=="object"||
       index.latestOpenTimeBySymbol===null)throw new Error("dynamic_history_index_invalid");
    latestOpenTimeBySymbol=index.latestOpenTimeBySymbol;
  }catch(error){
    if(error?.code!=="ENOENT")throw error;
    latestOpenTimeBySymbol=await rebuildLatestIndex(historyDir);
    indexSource="rebuilt_from_existing_history";
  }
  const capture=await runTabdealDynamicRotationHistoryCapture({
    latestOpenTimeBySymbol,maxMarkets,maximumHistoryMarkets:maxHistoryMarkets,backfillDays
  });
  const bookCandidates=rankTabdealLocalLiquidityCandidates({
    universe:capture.universe,books:capture.snapshot.tabdealBooks,
    capturedAtMs:Date.parse(capture.snapshot.capturedAt),maxBookCandidates:200
  });
  // Sample local five-minute activity across the full supported USDT Spot universe.
  // This remains a serial public-GET research scan; only the 200 strongest book candidates
  // are allowed into the joined liquidity/activity shortlist below.
  const activitySymbols=capture.universe.markets.map(row=>row.symbol);
  const tradeActivityCapture=await collectTabdealRecentTradeActivity({
    symbols:activitySymbols,
    requestSpacingMs:200,timeoutMs:8_000,maxRetries:2
  });
  const watchlist=buildTabdealDynamicSpotWatchlist({
    universe:capture.universe,books:capture.snapshot.tabdealBooks,
    tradeActivity:tradeActivityCapture.activities,
    capturedAtMs:Date.now(),maxSymbols:20,maxBookCandidates:200
  });
  const watchlistPath=path.join(stateDir,"latest-watchlist.json");
  await writeFile(watchlistPath,JSON.stringify(watchlist,null,2)+"\n","utf8");
  const snapshotPath=path.join(path.dirname(outputPath),"internal-snapshot.json");
  await mkdir(path.dirname(outputPath),{recursive:true});
  await writeFile(snapshotPath,JSON.stringify(capture.snapshot)+"\n","utf8");
  const appendResult=await appendInternationalMarketSnapshot({
    inputPath:snapshotPath,historyDir
  });
  const nextIndex={
    schemaVersion:1,updatedAt:new Date().toISOString(),
    latestOpenTimeBySymbol:capture.latestOpenTimeBySymbol
  };
  await writeFile(indexPath,JSON.stringify(nextIndex,null,2)+"\n","utf8");
  const universePath=path.join(stateDir,"latest-universe.json");
  await writeFile(universePath,JSON.stringify({
    schemaVersion:1,generatedAt:capture.snapshot.capturedAt,
    ...capture.universe,
    source:"tabdeal_active_spot_usdt_with_optional_binance_history",
    historyCoveragePolicy:{
      interval:"4h",backfillDays,minimumBarsForTournament:2000,
      maximumHistoryMarkets:maxHistoryMarkets,
      latestOpenTimeBySymbol:capture.latestOpenTimeBySymbol
    }
  },null,2)+"\n","utf8");
  const report={
    schemaVersion:1,reportType:"TABDEAL_DYNAMIC_ROTATION_HISTORY_CAPTURE",
    generatedAt:capture.snapshot.capturedAt,
    snapshotId:capture.snapshot.snapshotId,
    universe:{
      status:capture.universe.status,
      coverageComplete:capture.universe.coverageComplete,
      eligibleBeforeCap:capture.universe.eligibleBeforeCap,
      selectedMarketCount:capture.universe.selectedMarketCount,
      omittedBySafetyCap:capture.universe.omittedBySafetyCap,
      excluded:capture.universe.excluded,
      markets:capture.universe.markets.map(row=>({
        symbol:row.symbol,baseAsset:row.baseAsset,binanceHistoryAvailable:row.binanceHistoryAvailable,
        binanceQuoteVolumeUsdt:row.binanceQuoteVolumeUsdt,marketRulesReady:row.marketRules.ready
      }))
    },
    collection:capture.summary,
    collectionCounts:capture.counts,
    sourceErrors:capture.sourceErrors,
    historyAppend:appendResult,
    historyIndexSource:indexSource,
    tradeActivityCapture:tradeActivityCapture.summary,
    watchlist:{status:watchlist.status,selectedSymbolCount:watchlist.symbols.length,
      symbols:watchlist.symbols.map(row=>({symbol:row.symbol,spreadBps:row.spreadBps,
        twoSidedDepthUsdt:row.twoSidedDepthUsdt}))},
    safety:capture.safety,
    limitations:[
      "The observation universe is discovered from Tabdeal active USDT Spot markets only; Binance is optional history enrichment.",
      "Binance turnover never filters or ranks local Tabdeal markets and is not local execution liquidity.",
      "Where available, historical signals use Binance candles; all order books are fetched from Tabdeal. No external candle price is used as a Tabdeal fill.",
      "Order-book sequence semantics, account-specific fees and partial-fill behavior remain unverified.",
      "Symbols need at least 2,000 synchronized contiguous 4h bars before they can qualify for the strategy tournament."
    ]
  };
  await writeFile(outputPath,JSON.stringify(report,null,2)+"\n","utf8");
  const lines=[
    "## Dynamic Tabdeal Spot market-history capture","",
    "- Universe: **"+report.universe.status+"**",
    "- Eligible before cap: "+report.universe.eligibleBeforeCap,
    "- Selected markets: "+report.universe.selectedMarketCount,
    "- Coverage complete: "+report.universe.coverageComplete,
    "- Markets with optional Binance history: "+capture.summary.binanceHistoryEligibleMarkets,
    "- New/updated Binance candles: "+appendResult.appendedRecordCount,
    "- Valid Tabdeal local books: "+capture.summary.validTabdealBooks,
    "- Local recent-trade activity: "+tradeActivityCapture.summary.activeSymbols+"/"+tradeActivityCapture.summary.requestedSymbols+" active symbols, "+tradeActivityCapture.summary.failedSymbols+" fetch/parse failures",
    "- Dynamic local-liquidity and trade-activity watchlist: "+watchlist.symbols.length+" symbols ("+watchlist.status+")",
    "- Source errors: "+capture.sourceErrors.length,
    "- Duplicate history records skipped: "+appendResult.duplicateRecordCount,
    "- Exchange orders placed: 0",
    "- Live trading enabled: false","",
    "History-only capture; no account data, private endpoints or exchange orders."
  ].join("\n");
  console.log(lines);
  if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,lines+"\n","utf8");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{
    console.error("TABDEAL_DYNAMIC_ROTATION_HISTORY_FAILED");
    console.error(String(error?.message||error).slice(0,200));
    process.exitCode=1;
  });
}

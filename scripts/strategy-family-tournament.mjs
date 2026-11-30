#!/usr/bin/env node
import {appendFile,readFile,readdir} from "node:fs/promises";
import {createReadStream} from "node:fs";
import readline from "node:readline";
import path from "node:path";
import {runStrategyFamilyTournament} from "../src/strategy-family-tournament.js";
import {runTabdealBtcSlowTrendResearch} from "../src/tabdeal-btc-slow-trend-research.js";
import {runTabdealLongHorizonResearch} from "../src/tabdeal-long-horizon-research.js";
import {runTabdealMicrocapitalPullbackResearch} from "../src/tabdeal-microcapital-pullback-research.js";
import {selectTabdealTournamentUniverse} from "../src/tabdeal-tournament-selection.js";
import {parseStrategyHistoryJsonLine} from "../src/strategy-history-ingestion.js";

function arg(name,fallback){const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]??fallback:fallback;}
const historyDir=arg("--history-dir",path.join("signal-history","data","international-market-history"));
const universePath=arg("--universe",path.join("signal-history","data","dynamic-tabdeal-rotation-universe","latest-universe.json"));
const outputPath=arg("--output",path.join("artifacts","strategy-family-tournament","latest.json"));
let dynamicUniverse=null,requestedSymbols=null;
let universeSelection=null;
try{
  dynamicUniverse=JSON.parse(await readFile(universePath,"utf8"));
  if(!Array.isArray(dynamicUniverse?.markets))throw new Error("strategy_tournament_dynamic_universe_invalid");
  requestedSymbols=dynamicUniverse.markets.map(row=>String(row.symbol||"").toUpperCase())
    .filter(symbol=>/^[A-Z0-9]{2,30}$/.test(symbol));
  if(new Set(requestedSymbols).size!==requestedSymbols.length)throw new Error("strategy_tournament_dynamic_universe_duplicates");
}catch(error){
  if(error?.code!=="ENOENT")throw error;
  dynamicUniverse=null;
  requestedSymbols=null;
}
const requestedSet=requestedSymbols?new Set(requestedSymbols):null;
const files=(await readdir(historyDir)).filter(name=>/^\d{4}-\d{2}\.jsonl$/.test(name)).sort();
if(!files.length)throw new Error("strategy_tournament_history_files_missing");
const rows=[],bookSnapshots=[];
let totalRecordsRead=0,eligibleCandlesRead=0;
let corruptHistoryLineCount=0,nonObjectHistoryRecordCount=0;
const corruptHistoryLineSamples=[];
for(const name of files){
  const input=createReadStream(path.join(historyDir,name),{encoding:"utf8"});
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  let lineNumber=0;
  for await(const line of lines){
    lineNumber++;
    if(!line.trim())continue;
    totalRecordsRead++;
    const parsed=parseStrategyHistoryJsonLine(line);
    if(!parsed.ok){
      corruptHistoryLineCount++;
      if(corruptHistoryLineSamples.length<25){
        corruptHistoryLineSamples.push({file:name,line:lineNumber,code:parsed.errorCode});
      }
      continue;
    }
    const row=parsed.value;
    if(row===null||typeof row!=="object"||Array.isArray(row)){
      nonObjectHistoryRecordCount++;
      if(corruptHistoryLineSamples.length<25){
        corruptHistoryLineSamples.push({file:name,line:lineNumber,code:"history_line_not_an_object"});
      }
      continue;
    }
    if(row.recordType==="tabdeal_book"){
      const symbol=String(row.symbol||"").toUpperCase();
      if((!requestedSet||requestedSet.has(symbol))&&row.quoteUnit==="USDT")bookSnapshots.push(row);
      continue;
    }
    if(row.recordType!=="candle"||row.provider!=="binance_spot"||
       row.interval!=="4h"||row.quoteAsset!=="USDT"||row.quoteUnit!=="USDT")continue;
    const symbol=String(row.symbol||"").toUpperCase();
    if(requestedSet&&!requestedSet.has(symbol))continue;
    rows.push(row);
    eligibleCandlesRead++;
  }
}
if(dynamicUniverse){
  universeSelection=selectTabdealTournamentUniverse({
    markets:dynamicUniverse.markets,
    candleRows:rows,
    bookSnapshots,
    nowMs:Date.now()
  });
  requestedSymbols=universeSelection.selectedSymbols;
  dynamicUniverse={...dynamicUniverse,universeSelection};
}
let report=runStrategyFamilyTournament({
  rows,symbols:requestedSymbols,dynamicUniverse
});
// Separate single-asset, low-turnover diagnostic. It is not part of the
// existing tournament, does not alter its FDR gates, and cannot promote to Paper.
report.btcSlowTrendResearch=runTabdealBtcSlowTrendResearch({rows,nowMs:Date.now()});
report.longHorizonPositionResearch=runTabdealLongHorizonResearch({rows,nowMs:Date.now()});
// Isolated small-capital, low-turnover diagnostic. It does not join the
// existing FDR family set and can never promote itself to Paper or live.
report.microcapitalPullbackResearch=runTabdealMicrocapitalPullbackResearch({rows,nowMs:Date.now()});
if(universeSelection){
  const historyCoverageSymbols=Array.isArray(universeSelection.historyCoverageSelectedSymbols)
    ?universeSelection.historyCoverageSelectedSymbols:[];
  const primarySymbols=new Set(Array.isArray(universeSelection.selectedSymbols)
    ?universeSelection.selectedSymbols:[]);
  const hasBroaderHistoryUniverse=historyCoverageSymbols.length>=3&&
    historyCoverageSymbols.some(symbol=>!primarySymbols.has(symbol));
  if(universeSelection.fallbackUsed===true){
    report.historyCoverageResearch={
      status:"primary_already_uses_history_only_fallback",
      available:report.available===true,
      selectedSymbols:historyCoverageSymbols,
      localLiquiditySelectionReady:false,
      paperReviewReady:false
    };
  }else if(universeSelection.localLiquiditySelectionReady===true&&hasBroaderHistoryUniverse){
    const broadSelection={
      ...universeSelection,
      method:"history_coverage_research_only",
      status:"degraded_history_only",
      candidateCountBeforeCap:Number(universeSelection.historyCoverageCandidateCount)||historyCoverageSymbols.length,
      selectedCount:historyCoverageSymbols.length,
      selectedSymbols:historyCoverageSymbols,
      selected:Array.isArray(universeSelection.historyCoverageSelected)
        ?universeSelection.historyCoverageSelected:[],
      fallbackUsed:true,
      localLiquiditySelectionReady:false,
      localBooksReady:false,
      tournamentReady:true,
      retrospectiveSelectionBias:true,
      paperReviewReady:false
    };
    const broadUniverse={...dynamicUniverse,universeSelection:broadSelection};
    try{
      const broadReport=runStrategyFamilyTournament({
        rows,symbols:historyCoverageSymbols,dynamicUniverse:broadUniverse
      });
      report.historyCoverageResearch={
        status:broadReport.status,
        available:broadReport.available===true,
        reason:broadReport.reason||null,
        selectedSymbols:historyCoverageSymbols,
        history:broadReport.history?{
          symbolCount:broadReport.history.symbolCount,
          symbols:broadReport.history.symbols,
          alignedBars:broadReport.history.alignedBars,
          latestContiguousBars:broadReport.history.latestContiguousBars,
          latestClosedAt:broadReport.history.latestClosedAt
        }:null,
        results:Array.isArray(broadReport.results)?broadReport.results:[],
        localLiquiditySelectionReady:false,
        localBooksReady:false,
        retrospectiveSelectionBias:true,
        paperReviewReady:false,
        paperReviewBlockReason:broadReport.paperReviewBlockReason||
          "retrospective_local_liquidity_selection_bias",
        paperTradingEnabled:false,
        liveTradingEnabled:false,
        exchangeOrdersPlaced:0
      };
    }catch(error){
      const message=String(error?.message||"");
      report.historyCoverageResearch={
        status:"research_track_error",
        available:false,
        reason:/^[a-z0-9_]+$/.test(message)?message:"history_coverage_research_failed",
        selectedSymbols:historyCoverageSymbols,
        localLiquiditySelectionReady:false,
        localBooksReady:false,
        retrospectiveSelectionBias:true,
        paperReviewReady:false,
        paperTradingEnabled:false,
        liveTradingEnabled:false,
        exchangeOrdersPlaced:0
      };
    }
  }else{
    report.historyCoverageResearch={
      status:historyCoverageSymbols.length>=3?"same_universe_as_primary":"insufficient_history_symbols",
      available:report.available===true,
      selectedSymbols:historyCoverageSymbols,
      localLiquiditySelectionReady:universeSelection.localLiquiditySelectionReady===true,
      localBooksReady:universeSelection.localBooksReady===true,
      retrospectiveSelectionBias:true,
      paperReviewReady:false
    };
  }
  report.universeSelection=universeSelection;
  report.universeCoverage=report.universeCoverage||{
    source:dynamicUniverse.source||"dynamic_tabdeal_binance_spot_usdt",
    status:dynamicUniverse.status||"unknown",
    coverageComplete:dynamicUniverse.coverageComplete===true,
    eligibleBeforeCap:Number(dynamicUniverse.eligibleBeforeCap)||0,
    selectedMarketCount:Number(dynamicUniverse.selectedMarketCount)||0,
    omittedBySafetyCap:Number(dynamicUniverse.omittedBySafetyCap)||0
  };
  report.universeCoverage.tournamentSelection={
    method:universeSelection.method,
    status:universeSelection.status,
    candidateCountBeforeCap:universeSelection.candidateCountBeforeCap,
    selectedCount:universeSelection.selectedCount,
    selectedSymbols:universeSelection.selectedSymbols,
    tournamentReady:universeSelection.tournamentReady,
    localLiquiditySelectionReady:universeSelection.localLiquiditySelectionReady===true,
    localLiquidityCandidateCount:Number(universeSelection.localLiquidityCandidateCount)||0,
    historyCoverageCandidateCount:Number(universeSelection.historyCoverageCandidateCount)||0,
    historyCoverageSelectedCount:Number(universeSelection.historyCoverageSelectedCount)||0,
    historyCoverageSelectedSymbols:Array.isArray(universeSelection.historyCoverageSelectedSymbols)
      ?universeSelection.historyCoverageSelectedSymbols:[],
    fallbackUsed:universeSelection.fallbackUsed===true,
    localBooksReady:universeSelection.localBooksReady===true,
    retrospectiveSelectionBias:universeSelection.retrospectiveSelectionBias
  };
  if(!universeSelection.tournamentReady){
    report.status="data_not_ready";
    report.reason=universeSelection.fallbackUsed
      ?"insufficient_history_symbols"
      :"tabdeal_local_liquidity_universe_not_ready";
    report.paperReviewBlockReason=report.reason;
    report.prospectivePaperCandidates=[];
  }
}
report.historyFilesRead=files.length;
report.historyRecordsRead=totalRecordsRead;
report.historyCandlesRead=eligibleCandlesRead;
report.historyCorruptLineCount=corruptHistoryLineCount;
report.historyNonObjectRecordCount=nonObjectHistoryRecordCount;
report.historyCorruptLineSamples=corruptHistoryLineSamples;
report.dynamicUniverseManifest=dynamicUniverse?universePath:null;
await import("node:fs/promises").then(({mkdir,writeFile})=>
  mkdir(path.dirname(outputPath),{recursive:true}).then(()=>
    writeFile(outputPath,JSON.stringify(report,null,2)+"\n","utf8")));
const lines=[
  "## Tabdeal strategy-family tournament","",
  "- Status: **"+report.status+"**",
  "- Historical symbols: "+(report.history?.symbols||[]).join(", "),
  "- Selected symbol count: "+(report.history?.symbolCount??0),
  "- Synchronized 4h bars: "+(report.history?.latestContiguousBars??0),
  "- OOS bars: "+(report.history?.oosBars??0),
  "- Corrupt JSONL history lines skipped: "+corruptHistoryLineCount,
  "- Non-object history records skipped: "+nonObjectHistoryRecordCount,
  "- Quarantined invalid market series: "+(report.history?.excludedInvalidSymbolCount??0),
  "- Market manifest: "+(dynamicUniverse?"dynamic Tabdeal/Binance USDT Spot":"legacy history fallback"),
  "- Tournament universe mode: "+(universeSelection?.status||"not applied"),
  "- Local liquidity ranking ready: "+(universeSelection?.localLiquiditySelectionReady??false),
  "- History-only fallback used: "+(universeSelection?.fallbackUsed??false),
  "- Selected local-liquidity markets: "+(universeSelection?.selectedSymbols||[]).join(", "),
  "- Broad history-only track: "+(report.historyCoverageResearch?.status||"not_run"),
  "- Broad history-only symbols: "+(report.historyCoverageResearch?.selectedSymbols||[]).join(", "),
  "- Local-book samples required for liquidity ranking: "+(universeSelection?.policy?.minimumBookSnapshots??"n/a"),
  "- Universe coverage complete: "+(report.universeCoverage?.coverageComplete??"not supplied"),
  "- Candidate markets in manifest: "+(report.universeCoverage?.selectedMarketCount??"n/a"),
  "- Paper review block: "+(report.paperReviewBlockReason||"none"),
  "- Model families: relative value, cross-sectional momentum, hybrid, Donchian 55/20 breakout",
  "- Cost cases: base / moderate / severe",
  "- Paper enabled: no","- Live trading enabled: no","- Exchange orders placed: 0","","### Results"
];
for(const row of report.results||[]){
  lines.push("- "+row.strategyId+" / "+row.costScenario+
    ": net "+Number(row.totalReturnPct).toFixed(2)+"%; CAGR "+Number(row.cagrPct).toFixed(2)+
    "%; max DD "+Number(row.maxDrawdownPct).toFixed(2)+"%; equal-weight excess "+
    Number(row.excessVsEqualWeightPct).toFixed(2)+"%; switches "+row.switchCount+
    "; winning windows "+Number(row.outperformanceWindowRatePct).toFixed(1)+"%; q="+
    Number(row.fdrQValue).toFixed(4));
}
if(report.historyCoverageResearch?.results?.length){
  lines.push("","### Broad history-only research (non-Paper)");
  for(const row of report.historyCoverageResearch.results){
    lines.push("- "+row.strategyId+" / "+row.costScenario+
      ": net "+Number(row.totalReturnPct).toFixed(2)+"%; max DD "+
      Number(row.maxDrawdownPct).toFixed(2)+"%; switches "+row.switchCount+
      "; q="+Number(row.fdrQValue).toFixed(4));
  }
}
if(report.longHorizonPositionResearch){
  const research=report.longHorizonPositionResearch;
  lines.push("","### Long-horizon position strategy (55-day breakout; no time stop)",
    "- Status: "+research.status,
    "- Holding rule: "+research.strategy.holdingPeriod,
    "- Actual account fee model: 40 bps/side base; 50 and 75 bps/side stress cases");
  for(const item of research.results||[]){
    if(item.available!==true){
      lines.push("- "+item.symbol+": not ready ("+item.reason+")");
      continue;
    }
    const base=item.scenarios.find(row=>row.costScenario==="base");
    const hold=base?.untouchedHoldout;
    lines.push("- "+item.symbol+": OOS "+
      Number(base?.oos?.totalReturnPct).toFixed(2)+"%; OOS DD "+
      Number(base?.oos?.maxDrawdownPct).toFixed(2)+"%; trades "+
      (base?.oos?.tradeCount??0)+"; average hold "+
      (base?.oos?.averageHoldDays===null?"n/a":Number(base?.oos?.averageHoldDays).toFixed(1)+" days")+
      "; untouched holdout "+(hold?.available?Number(hold.totalReturnPct).toFixed(2)+"%":"unavailable")+
      "; holdout trades "+(hold?.tradeCount??0));
  }
  lines.push("- Paper/live promotion: disabled; historical Binance prices are not Tabdeal fills");
}
lines.push("","This is a fixed-parameter historical research screen. It does not initiate Paper or live trading.");
const summary=lines.join("\n");
console.log(summary);
if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,summary+"\n","utf8");

// Strategy-family tournament remains research-only; it never enables Paper or live orders.

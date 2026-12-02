#!/usr/bin/env node
import {appendFile,mkdir,readdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import {runTabdealOfficialOhlcvStrategyResearch} from "../src/tabdeal-official-ohlcv-research.js";

function arg(name,fallback){const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]??fallback:fallback;}
const historyDir=arg("--history-dir",path.join("signal-history","data","tabdeal-official-ohlcv"));
const outputPath=arg("--output",path.join("artifacts","tabdeal-official-ohlcv-research","latest.json"));
const files=(await readdir(historyDir)).filter(name=>/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort();
if(!files.length)throw new Error("tabdeal_official_ohlcv_research_history_missing");
const rows=[];
let corruptLineCount=0,corruptLineSamples=[];
for(const name of files){
  const content=await readFile(path.join(historyDir,name),"utf8");
  for(const [index,line] of content.split(/\r?\n/).entries()){
    if(!line.trim())continue;
    try{rows.push(JSON.parse(line));}
    catch{
      corruptLineCount++;
      if(corruptLineSamples.length<25)corruptLineSamples.push({file:name,line:index+1});
    }
  }
}
const report=runTabdealOfficialOhlcvStrategyResearch({rows,nowMs:Date.now()});
report.archiveRead={filesRead:files.length,recordsRead:rows.length,
  corruptLineCount,corruptLineSamples,historyDir};
await mkdir(path.dirname(outputPath),{recursive:true});
await writeFile(outputPath,JSON.stringify(report,null,2)+"\n","utf8");
const lines=[
  "## Tabdeal official OHLCV short-horizon research","",
  "- Status: **"+report.status+"**",
  "- Archive files / records: "+files.length+" / "+rows.length,
  "- Valid latest candle keys: "+report.summary.archivedCandleCount,
  "- Available quote/timeframe groups: "+report.summary.availableGroupCount,
  "- Tested strategy/cost cases: "+report.summary.testedStrategyCostCases,
  "- Qualified groups: "+report.summary.qualifiedStrategyGroupCount,
  "- Corrupt JSONL lines: "+corruptLineCount,
  "- Volume used: **no** (source denomination remains unverified)",
  "- Paper enabled: **no**",
  "- Live trading enabled: **no**",
  "- Leverage / short selling / borrowing: **not used**","",
  "Historical results cannot qualify prospective validation or authorize live execution."
];
const summary=lines.join("\n");
console.log(summary);
if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,summary+"\n","utf8");
if(corruptLineCount>0||!report.available)process.exitCode=1;

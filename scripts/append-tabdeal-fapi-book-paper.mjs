#!/usr/bin/env node
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

function validateReport(report){
  return report?.schemaVersion===1&&
    report?.engine==="TABDEAL_FAPI_BOOK_PAPER_RESEARCH"&&
    typeof report.generatedAt==="string"&&Number.isFinite(Date.parse(report.generatedAt))&&
    Array.isArray(report.strategies)&&
    report.promotionGate?.liveExecutionAllowed===false&&
    report.safety?.publicDataOnly===true&&
    report.safety?.privateEndpointsUsed===false&&
    report.safety?.ordersSubmitted===false&&
    report.safety?.fundsMoved===false&&
    report.safety?.liveTradingEnabled===false&&
    report.collection?.rawSnapshotsPersisted===false;
}

function sanitizeStrategy(row){
  return {
    family:row.family,
    candidateCount:row.candidateCount,
    completed5m:row.completed5m,
    completed15m:row.completed15m,
    outcomes5m:row.outcomes5m,
    outcomes15m:row.outcomes15m
  };
}

export async function appendTabdealFapiBookPaperReport({
  inputPath=path.join("artifacts","tabdeal-fapi-book-paper","latest.json"),
  historyDir=path.join("data","tabdeal-fapi-book-paper"),
  readFileImpl=readFile,
  writeFileImpl=writeFile,
  mkdirImpl=mkdir
}={}){
  const report=JSON.parse(await readFileImpl(inputPath,"utf8"));
  if(!validateReport(report))throw new Error("tabdeal_fapi_paper_history_report_invalid");
  const day=report.generatedAt.slice(0,10);
  const outputPath=path.join(historyDir,day+".jsonl");
  await mkdirImpl(path.dirname(outputPath),{recursive:true});

  const record={
    schemaVersion:1,
    engine:report.engine,
    generatedAt:report.generatedAt,
    requestedDate:report.collection.requestedDate,
    status:report.status,
    dataset:report.dataset,
    collection: {
      endpoints:report.collection.endpoints,
      allSymbolsReadable:report.collection.allSymbolsReadable,
      rawSnapshotsPersisted:false
    },
    strategies:report.strategies.map(sanitizeStrategy),
    promotionGate:report.promotionGate,
    safety:report.safety
  };
  const recordId=createHash("sha256").update(JSON.stringify(record)).digest("hex");
  let existing="";
  try{existing=await readFileImpl(outputPath,"utf8");}
  catch(error){if(error?.code!=="ENOENT")throw error;}
  const seen=new Set();
  for(const line of existing.split(/\r?\n/)){
    if(!line.trim())continue;
    let prior;
    try{prior=JSON.parse(line);}catch{throw new Error("tabdeal_fapi_paper_existing_history_corrupt");}
    if(typeof prior.recordId==="string")seen.add(prior.recordId);
  }
  if(seen.has(recordId))return {appended:false,duplicate:true,recordId,outputPath};

  const line=JSON.stringify({...record,recordId});
  await writeFileImpl(outputPath,
    existing+(existing&&!existing.endsWith("\n")?"\n":"")+line+"\n","utf8");
  return {appended:true,duplicate:false,recordId,outputPath};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  appendTabdealFapiBookPaperReport({
    inputPath:process.argv[2]||undefined,
    historyDir:process.argv[3]||undefined
  }).then(result=>{
    console.log("TABDEAL_FAPI_BOOK_PAPER_HISTORY");
    console.log(JSON.stringify(result,null,2));
  }).catch(error=>{
    console.error("TABDEAL_FAPI_BOOK_PAPER_HISTORY_FAILED");
    console.error(String(error?.message||error).slice(0,180));
    process.exitCode=1;
  });
}

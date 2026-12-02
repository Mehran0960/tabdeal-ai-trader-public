import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {appendTabdealFapiBookPaperReport} from "../scripts/append-tabdeal-fapi-book-paper.mjs";

function report(){
  return {
    schemaVersion:1,
    engine:"TABDEAL_FAPI_BOOK_PAPER_RESEARCH",
    generatedAt:"2026-12-03T01:00:00.000Z",
    status:"RESEARCH_ONLY",
    dataset:{
      source:"public_tabdeal_fapi_depth_worker",
      totalSnapshots:24,
      snapshotsBySymbol:{BTC_USDT:24},
      latestCaptureAt:"2026-12-03T00:55:00.000Z",
      continuity:"observed_5m_snapshots_only_no_interpolation"
    },
    collection:{
      requestedDate:"2026-12-03",
      endpoints:[{symbol:"BTC_USDT",status:"read",rowCount:24}],
      allSymbolsReadable:true,
      rawSnapshotsPersisted:false
    },
    strategies:[{
      family:"BOOK_IMBALANCE",
      candidateCount:2,
      completed5m:1,
      completed15m:0,
      outcomes5m:{count:1,wins:1,losses:0,winRate:100,meanAfterBookWalkBps:2.1},
      outcomes15m:{count:0,wins:0,losses:0,winRate:null,meanAfterBookWalkBps:null},
      latestCandidates:[{symbol:"BTC_USDT",side:"LONG",entryVwap:60001,rawSnapshot:{bid:1}}]
    }],
    promotionGate:{
      liveExecutionAllowed:false,
      blockers:["fees_unverified"]
    },
    safety:{
      publicDataOnly:true,
      privateEndpointsUsed:false,
      ordersSubmitted:false,
      fundsMoved:false,
      liveTradingEnabled:false
    }
  };
}

test("archives only sanitized Paper summary and is idempotent",async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),"fapi-paper-history-"));
  try{
    const inputPath=path.join(root,"report.json");
    const historyDir=path.join(root,"history");
    await writeFile(inputPath,JSON.stringify(report()),"utf8");
    const first=await appendTabdealFapiBookPaperReport({inputPath,historyDir});
    const second=await appendTabdealFapiBookPaperReport({inputPath,historyDir});
    assert.equal(first.appended,true);
    assert.equal(second.duplicate,true);
    const text=await readFile(first.outputPath,"utf8");
    const rows=text.trim().split("\n");
    assert.equal(rows.length,1);
    const record=JSON.parse(rows[0]);
    assert.equal(record.strategies[0].candidateCount,2);
    assert.equal(Object.hasOwn(record.strategies[0],"latestCandidates"),false);
    assert.equal(Object.hasOwn(record,"rawSnapshots"),false);
    assert.equal(Object.hasOwn(record.strategies[0],"rawSnapshot"),false);
    assert.equal(record.safety.liveTradingEnabled,false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test("rejects Paper reports with any live-execution or private-data flag",async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),"fapi-paper-history-"));
  try{
    const bad=report();
    bad.safety.privateEndpointsUsed=true;
    const inputPath=path.join(root,"bad.json");
    await writeFile(inputPath,JSON.stringify(bad),"utf8");
    await assert.rejects(appendTabdealFapiBookPaperReport({
      inputPath,historyDir:path.join(root,"history")
    }),/report_invalid/);
  }finally{await rm(root,{recursive:true,force:true});}
});

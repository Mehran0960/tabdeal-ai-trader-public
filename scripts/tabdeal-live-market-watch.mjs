#!/usr/bin/env node
import {mkdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {
  TABDEAL_LIVE_WATCH_POLICY,
  discoverTabdealSpotUniverse,
  buildTabdealSubscriptionBatches,
  normalizeTabdealLiveDepthMessage,
  createTabdealLiveWatchState,
  updateTabdealLiveMinuteBar,
  evaluateTabdealRelativeWatch,
  summarizeTabdealLiveWatch,
  resolveTabdealSocketAckWaiters,
  buildTabdealPointInTimeMarketSnapshot
} from "../src/tabdeal-live-market-watch.js";

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function arg(name,fallback){
  const index=process.argv.indexOf(name);
  return index>=0?process.argv[index+1]??fallback:fallback;
}
function fail(code){throw new Error(code);}

export function validateTabdealLiveWatchDuration(mode,durationMinutes){
  if(!["probe","continuous"].includes(mode))fail("tabdeal_live_watch_mode_invalid");
  if(!Number.isSafeInteger(durationMinutes)||durationMinutes<1||durationMinutes>340)
    fail("tabdeal_live_watch_duration_invalid");
  const minimumContinuousMinutes=TABDEAL_LIVE_WATCH_POLICY.relativeLookbackMinutes+5;
  if(mode==="continuous"&&durationMinutes<minimumContinuousMinutes)
    fail("tabdeal_live_watch_continuous_window_too_short_for_15m_history");
  return true;
}

export function createTabdealLiveWatchObservation({state,markets,nowMs,final=false}){
  if(!Number.isSafeInteger(nowMs))fail("tabdeal_live_watch_observation_clock_invalid");
  const evaluation=evaluateTabdealRelativeWatch({state,markets,nowMs});
  return {
    observedAt:new Date(nowMs).toISOString(),
    ...evaluation,
    ...(final?{finalObservation:true}:{})
  };
}
async function getJson(url,{timeoutMs=12_000,fetchImpl=fetch}={}){
  const response=await fetchImpl(url,{
    method:"GET",headers:{accept:"application/json"},redirect:"follow",
    signal:AbortSignal.timeout(timeoutMs)
  });
  if(!response?.ok)throw new Error(response.status===429?"tabdeal_http_429":"tabdeal_http_"+response.status);
  return response.json();
}
async function loadRollingState(filePath,nowMs){
  try{
    const parsed=JSON.parse(await readFile(filePath,"utf8"));
    return createTabdealLiveWatchState(parsed,{nowMs});
  }catch(error){
    if(error?.code==="ENOENT")return createTabdealLiveWatchState(null,{nowMs});
    throw error;
  }
}
export function appendPointInTimeMarketSnapshot(existingContent,snapshot,{maxSnapshotsPerDay=96}={}){
  if(typeof existingContent!=="string"||!snapshot||typeof snapshot!=="object"||
     snapshot.schemaVersion!==1||snapshot.snapshotType!=="TABDEAL_POINT_IN_TIME_SPOT_UNIVERSE"||
     typeof snapshot.captureId!=="string"||!snapshot.captureId.trim()||
     typeof snapshot.capturedAt!=="string"||!Number.isFinite(Date.parse(snapshot.capturedAt))||
     !Array.isArray(snapshot.markets)||!Number.isSafeInteger(maxSnapshotsPerDay)||
     maxSnapshotsPerDay<1||maxSnapshotsPerDay>240){
    fail("point_in_time_market_snapshot_invalid");
  }
  const lines=existingContent.split("\n").filter(line=>line.trim());
  let duplicate=false;
  for(const line of lines){
    let prior;
    try{prior=JSON.parse(line);}catch{fail("point_in_time_snapshot_history_corrupt");}
    if(!prior||prior.schemaVersion!==1||prior.snapshotType!=="TABDEAL_POINT_IN_TIME_SPOT_UNIVERSE"||
       typeof prior.captureId!=="string")fail("point_in_time_snapshot_history_schema_invalid");
    if(prior.captureId===snapshot.captureId){
      if(JSON.stringify(prior)!==JSON.stringify(snapshot))fail("point_in_time_snapshot_capture_id_conflict");
      duplicate=true;
    }
  }
  if(duplicate)return {appended:false,reason:"capture_already_persisted",content:existingContent};
  if(lines.length>=maxSnapshotsPerDay)fail("point_in_time_snapshot_daily_limit_reached");
  const content=(existingContent&& !existingContent.endsWith("\n")?existingContent+"\n":existingContent)+
    JSON.stringify(snapshot)+"\n";
  return {appended:true,reason:"point_in_time_snapshot_appended",content};
}

export function pushSignalHistoryWithRetry(git,{maxAttempts=4}={}){
  if(typeof git!=="function"||!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>8){
    fail("signal_history_retry_policy_invalid");
  }
  let lastPushError=null;
  for(let attempt=1;attempt<=maxAttempts;attempt++){
    try{
      git(["push","origin","HEAD:signal-history"]);
      return {pushed:true,attempts:attempt};
    }catch(error){
      lastPushError=error;
      if(attempt===maxAttempts)break;
      try{
        git(["fetch","origin","signal-history"]);
        git(["rebase","origin/signal-history"]);
      }catch(rebaseError){
        try{git(["rebase","--abort"]);}catch{}
        const failure=new Error("signal_history_rebase_conflict_or_fetch_failure");
        failure.cause=rebaseError;
        throw failure;
      }
    }
  }
  const failure=new Error("signal_history_push_failed_after_retries");
  failure.cause=lastPushError;
  throw failure;
}

async function persistStateToSignalHistory({state,historyRepo,stateRelativePath,nowMs,marketSnapshot=null,marketSnapshotRelativePath=null}){
  if(!historyRepo)return {persisted:false,reason:"history_repo_not_configured"};
  const absolute=path.join(historyRepo,stateRelativePath);
  const relative=path.relative(historyRepo,absolute);
  if(relative.startsWith("..")||path.isAbsolute(relative))fail("live_watch_state_path_invalid");
  let snapshotAbsolute=null,snapshotRelative=null;
  if(marketSnapshot){
    if(typeof marketSnapshotRelativePath!=="string"||!marketSnapshotRelativePath)fail("point_in_time_snapshot_path_missing");
    snapshotAbsolute=path.join(historyRepo,marketSnapshotRelativePath);
    snapshotRelative=path.relative(historyRepo,snapshotAbsolute);
    if(snapshotRelative.startsWith("..")||path.isAbsolute(snapshotRelative))fail("point_in_time_snapshot_path_invalid");
  }
  const persisted={
    schemaVersion:TABDEAL_LIVE_WATCH_POLICY.stateSchemaVersion,
    updatedAt:new Date(nowMs).toISOString(),
    barsBySymbol:state.barsBySymbol
  };
  const git=(args)=>execFileSync("git",["-C",historyRepo,...args],{stdio:"pipe"});
  // Rebase before writing so other scheduled public-history collectors do not
  // cause avoidable push races on the shared signal-history branch.
  git(["pull","--rebase","origin","signal-history"]);
  await mkdir(path.dirname(absolute),{recursive:true});
  await writeFile(absolute,JSON.stringify(persisted)+"\n","utf8");
  const stagedPaths=[relative];
  let snapshotPersisted=false;
  if(marketSnapshot&&snapshotAbsolute&&snapshotRelative){
    let existing="";
    try{existing=await readFile(snapshotAbsolute,"utf8");}
    catch(error){if(error?.code!=="ENOENT")throw error;}
    const append=appendPointInTimeMarketSnapshot(existing,marketSnapshot);
    if(append.appended){
      await mkdir(path.dirname(snapshotAbsolute),{recursive:true});
      await writeFile(snapshotAbsolute,append.content,"utf8");
      stagedPaths.push(snapshotRelative);
      snapshotPersisted=true;
    }
  }
  git(["add",...stagedPaths]);
  const staged=spawnSync("git",["-C",historyRepo,"diff","--cached","--quiet"],{stdio:"pipe"});
  if(staged.status===0)return {persisted:false,reason:"state_unchanged"};
  if(staged.status!==1)throw new Error("live_watch_git_diff_failed");
  git(["config","user.name","github-actions[bot]"]);
  git(["config","user.email","41898282+github-actions[bot]@users.noreply.github.com"]);
  git(["commit","-m","data: checkpoint continuous Tabdeal live market watch"]);
  const publish=pushSignalHistoryWithRetry(git);
  return {persisted:true,reason:"rolling_minute_history_checkpointed",relativePath:relative,pointInTimeSnapshotPersisted:snapshotPersisted,pointInTimeSnapshotPath:snapshotPersisted?snapshotRelative:null,pushAttempts:publish.attempts};
}

async function main(){
  const mode=arg("--mode",process.env.TABDEAL_LIVE_WATCH_MODE||"probe");
  const durationMinutes=Number(arg("--duration-minutes",process.env.TABDEAL_LIVE_WATCH_DURATION_MINUTES||"3"));
  const maxMarkets=Number(arg("--max-markets",process.env.TABDEAL_LIVE_WATCH_MAX_MARKETS||String(TABDEAL_LIVE_WATCH_POLICY.maximumMarkets)));
  const batchSize=Number(arg("--batch-size",process.env.TABDEAL_LIVE_WATCH_BATCH_SIZE||String(TABDEAL_LIVE_WATCH_POLICY.subscriptionBatchSize)));
  const historyRepo=arg("--history-repo",process.env.TABDEAL_LIVE_WATCH_HISTORY_REPO||"");
  const stateRelativePath=arg("--state-file","data/tabdeal-live-market-watch/rolling-state.json");
  const snapshotDirectory=arg("--snapshot-dir","data/tabdeal-market-universe");
  const outputPath=arg("--output",path.join("artifacts","tabdeal-live-market-watch","latest.json"));
  const persistEveryMinutes=Number(arg("--persist-every-minutes","15"));
  validateTabdealLiveWatchDuration(mode,durationMinutes);
  if(!Number.isSafeInteger(persistEveryMinutes)||persistEveryMinutes<1||persistEveryMinutes>60)fail("tabdeal_live_watch_persist_interval_invalid");
  if(typeof globalThis.WebSocket!=="function")fail("tabdeal_live_watch_websocket_unavailable");

  const startedAtMs=Date.now();
  const exchangeInfo=await getJson(TABDEAL_LIVE_WATCH_POLICY.apiBase+"/exchangeInfo");
  const universe=discoverTabdealSpotUniverse(exchangeInfo,{maxMarkets});
  if(!universe.markets.length)fail("tabdeal_live_watch_no_supported_spot_markets");
  const symbols=universe.markets.map(row=>row.symbol);
  const quoteBySymbol=new Map(universe.markets.map(row=>[row.symbol,row.quoteAsset]));
  const topicToSymbol=new Map(symbols.map(symbol=>[symbol.toLowerCase()+"@depth@2000ms",symbol]));
  const batches=buildTabdealSubscriptionBatches(symbols,{batchSize});
  const nowMs=Date.now();
  const state=historyRepo
    ?await loadRollingState(path.join(historyRepo,stateRelativePath),nowMs)
    :createTabdealLiveWatchState(null,{nowMs});
  const stats={
    connectionsOpened:0,reconnects:0,subscriptionAcks:0,
    subscriptionAcceptedSymbols:0,subscriptionRejectedSymbols:0,subscriptionRejections:0,
    subscriptionSetupIncomplete:false,
    receivedMessages:0,invalidMessages:0,ignoredMessages:0,
    eventLagSum:0,eventLagCount:0,maxAbsoluteEventLagMs:0,
    bySymbol:Object.fromEntries(symbols.map(symbol=>[symbol,{
      updateCount:0,lastEventAtMs:null,eventLagMsSum:0,eventLagMsCount:0,
      sequenceFields:[]
    }]))
  };
  const observations=[];
  const persistResults=[];
  let latestEvaluation=null,checkpointSequence=0;
  const ackWaiters=new Map();
  let nextSubscriptionRequestId=1000;
  let activeSocket=null,stopping=false,connectionTimer=null,reconnectTimer=null;
  let reconnectDelayMs=1_000,lastEvaluationBucket=0,lastPersistAtMs=startedAtMs;
  let subscriptionErrors=[];
  const endAtMs=startedAtMs+durationMinutes*60_000;
  const requestStop=()=>{stopping=true;};
  process.once("SIGTERM",requestStop);
  process.once("SIGINT",requestStop);

  function recordMessage(raw){
    let parsed;
    try{parsed=JSON.parse(raw);}catch{stats.invalidMessages++;return;}
    if(parsed&&Number.isSafeInteger(Number(parsed.id))){
      const id=Number(parsed.id);
      const waiter=ackWaiters.get(id);
      if(parsed.error){
        const error={
          id,code:String(parsed.error.code??"subscription_rejected"),
          message:String(parsed.error.msg??"").slice(0,120)
        };
        stats.subscriptionRejections++;
        subscriptionErrors.push(error);
        waiter?.resolve({ok:false,error});
      }else if(parsed.result===null){
        stats.subscriptionAcks++;
        waiter?.resolve({ok:true});
      }else{
        stats.ignoredMessages++;
        waiter?.resolve({ok:false,error:{id,code:"subscription_ack_shape_invalid"}});
      }
      return;
    }
    if(!isRecordMessage(parsed)||typeof parsed.stream!=="string"){
      stats.ignoredMessages++;return;
    }
    const symbol=topicToSymbol.get(parsed.stream.toLowerCase());
    if(!symbol){stats.ignoredMessages++;return;}
    stats.receivedMessages++;
    const receivedAtMs=Date.now();
    const row=normalizeTabdealLiveDepthMessage(parsed,{
      expectedSymbol:symbol,receivedAtMs,quoteAsset:quoteBySymbol.get(symbol)
    });
    if(!row){stats.invalidMessages++;return;}
    if(Math.abs(row.eventLagMs)>TABDEAL_LIVE_WATCH_POLICY.maximumEventLagMs){
      stats.invalidMessages++;return;
    }
    const current=stats.bySymbol[symbol];
    current.updateCount++;
    current.lastEventAtMs=row.eventTimeMs;
    current.eventLagMsSum+=row.eventLagMs;
    current.eventLagMsCount++;
    for(const field of row.sequenceFields)if(!current.sequenceFields.includes(field))current.sequenceFields.push(field);
    stats.eventLagSum+=row.eventLagMs;
    stats.eventLagCount++;
    stats.maxAbsoluteEventLagMs=Math.max(stats.maxAbsoluteEventLagMs,Math.abs(row.eventLagMs));
    updateTabdealLiveMinuteBar(state,row);
  }
  function isRecordMessage(value){
    return value!==null&&typeof value==="object"&&!Array.isArray(value);
  }
  async function sendSubscriptions(ws){
    // Report the coverage of the latest connection, not a cumulative count
    // that can exceed the universe after reconnects.
    stats.subscriptionAcceptedSymbols=0;
    stats.subscriptionRejectedSymbols=0;
    stats.subscriptionSetupIncomplete=false;
    const queue=[...batches];
    let sent=0,accepted=0,rejectedSymbols=[];
    const setupDeadlineMs=Date.now()+5*60_000;
    while(queue.length&&!stopping&&ws===activeSocket&&ws.readyState===1&&Date.now()<setupDeadlineMs){
      const batch=queue.shift();
      const id=nextSubscriptionRequestId++;
      const message={...batch.message,id};
      const ackPromise=new Promise(resolve=>{
        const timer=setTimeout(()=>{
          ackWaiters.delete(id);
          resolve({ok:false,error:{id,code:"subscription_ack_timeout"}});
        },8_000);
        ackWaiters.set(id,{
          ws,
          resolve:value=>{clearTimeout(timer);ackWaiters.delete(id);resolve(value);}
        });
      });
      try{
        ws.send(JSON.stringify(message));
        sent++;
      }catch{
        const result={ok:false,error:{id,code:"subscription_send_failed"}};
        ackWaiters.get(id)?.resolve(result);
        if(batch.symbols.length>1){
          const half=Math.ceil(batch.symbols.length/2);
          queue.unshift(
            {symbols:batch.symbols.slice(half),message:{method:"SUBSCRIBE",params:batch.symbols.slice(half).map(symbol=>symbol.toLowerCase()+"@depth@2000ms")}},
            {symbols:batch.symbols.slice(0,half),message:{method:"SUBSCRIBE",params:batch.symbols.slice(0,half).map(symbol=>symbol.toLowerCase()+"@depth@2000ms")}}
          );
        }else rejectedSymbols.push(...batch.symbols);
        continue;
      }
      const result=await ackPromise;
      if(result.ok){
        accepted+=batch.symbols.length;
      }else if(batch.symbols.length>1){
        const half=Math.ceil(batch.symbols.length/2);
        // Retry rejected payloads in smaller batches; never increase request rate.
        queue.unshift(
          {symbols:batch.symbols.slice(half),message:{method:"SUBSCRIBE",params:batch.symbols.slice(half).map(symbol=>symbol.toLowerCase()+"@depth@2000ms")}},
          {symbols:batch.symbols.slice(0,half),message:{method:"SUBSCRIBE",params:batch.symbols.slice(0,half).map(symbol=>symbol.toLowerCase()+"@depth@2000ms")}}
        );
      }else{
        rejectedSymbols.push(...batch.symbols);
      }
      await sleep(250);
    }
    if(queue.length){
      stats.subscriptionSetupIncomplete=true;
      for(const batch of queue)rejectedSymbols.push(...batch.symbols);
    }
    stats.subscriptionAcceptedSymbols=accepted;
    stats.subscriptionRejectedSymbols=rejectedSymbols.length;
    subscriptionErrors.push({
      code:"subscription_batch_summary",
      sentBatches:sent,acceptedSymbols:accepted,
      rejectedSymbols:rejectedSymbols.slice(0,100),
      rejectedSymbolCount:rejectedSymbols.length
    });
    return {sentBatches:sent,acceptedSymbols:accepted,rejectedSymbols};
  }
  function connect(){
    if(stopping)return;
    let ws;
    try{ws=new globalThis.WebSocket(TABDEAL_LIVE_WATCH_POLICY.websocketUrl);}
    catch{
      scheduleReconnect("socket_constructor_failed");
      return;
    }
    activeSocket=ws;
    stats.connectionsOpened++;
    let opened=false,closedHandled=false;
    connectionTimer=setTimeout(()=>{
      if(!opened){
        try{ws.close();}catch{}
        scheduleReconnect("websocket_open_timeout");
      }
    },15_000);
    ws.addEventListener("open",()=>{
      if(stopping||ws!==activeSocket)return;
      opened=true;
      reconnectDelayMs=1_000;
      clearTimeout(connectionTimer);
      sendSubscriptions(ws).catch(()=>scheduleReconnect("subscription_send_loop_failed"));
    });
    ws.addEventListener("message",async event=>{
      if(ws!==activeSocket)return;
      let raw=event?.data;
      if(typeof raw!=="string"){
        if(Buffer.isBuffer(raw))raw=raw.toString("utf8");
        else if(raw&&typeof raw.text==="function"){
          try{raw=await raw.text();}catch{stats.invalidMessages++;return;}
        }else raw=String(raw??"");
      }
      recordMessage(raw);
    });
    const onClosed=reason=>{
      if(closedHandled)return;
      closedHandled=true;
      clearTimeout(connectionTimer);
      resolveTabdealSocketAckWaiters(ackWaiters,ws,"websocket_disconnected");
      if(ws===activeSocket){
        activeSocket=null;
        try{ws.close();}catch{}
        if(!stopping)scheduleReconnect(reason);
      }
    };
    ws.addEventListener("error",()=>onClosed("websocket_error"));
    ws.addEventListener("close",()=>onClosed("websocket_closed"));
  }
  function scheduleReconnect(reason){
    if(stopping||reconnectTimer)return;
    stats.reconnects++;
    const delay=Math.min(reconnectDelayMs,60_000);
    reconnectDelayMs=Math.min(reconnectDelayMs*2,60_000);
    reconnectTimer=setTimeout(()=>{
      reconnectTimer=null;
      if(!stopping)connect();
    },delay);
    console.warn("TABDEAL_LIVE_WATCH_RECONNECT",JSON.stringify({reason,delayMs:delay}));
  }
  async function persistCheckpoint(){
    if(!historyRepo)return;
    try{
      const checkpointAtMs=Date.now();
      let marketSnapshot=null,marketSnapshotRelativePath=null;
      if(latestEvaluation){
        const runId=String(process.env.GITHUB_RUN_ID||"local-watch");
        const runAttempt=String(process.env.GITHUB_RUN_ATTEMPT||"1");
        const captureId=runId+":"+runAttempt+":"+(checkpointSequence++)+":"+Math.floor(checkpointAtMs/60_000);
        marketSnapshot=buildTabdealPointInTimeMarketSnapshot({
          universe:universe.universe,
          markets:universe.evaluationMarkets||universe.markets,stats,state,
          evaluation:latestEvaluation,nowMs:checkpointAtMs,captureId,
          maxBookAgeMs:TABDEAL_LIVE_WATCH_POLICY.maximumBookAgeMs
        });
        marketSnapshotRelativePath=path.join(snapshotDirectory,
          new Date(checkpointAtMs).toISOString().slice(0,10)+".jsonl");
      }
      const result=await persistStateToSignalHistory({
        state,historyRepo,stateRelativePath,nowMs:checkpointAtMs,
        marketSnapshot,marketSnapshotRelativePath
      });
      persistResults.push({at:new Date().toISOString(),...result});
      lastPersistAtMs=Date.now();
      if(persistResults.length>30)persistResults.shift();
    }catch(error){
      persistResults.push({at:new Date().toISOString(),persisted:false,reason:String(error?.message||error).slice(0,150)});
      console.warn("TABDEAL_LIVE_WATCH_CHECKPOINT_FAILED",String(error?.message||error).slice(0,150));
    }
  }

  connect();
  console.log("TABDEAL_LIVE_MARKET_WATCH_STARTED",JSON.stringify({
    mode,durationMinutes,startedAt:new Date(startedAtMs).toISOString(),
    universe:universe.universe,batchCount:batches.length,batchSize
  }));
  const tickMs=1_000;
  while(Date.now()<endAtMs&&!stopping){
    await sleep(tickMs);
    const now=Date.now();
    const evaluationBucket=Math.floor(now/60_000);
    if(evaluationBucket!==lastEvaluationBucket){
      lastEvaluationBucket=evaluationBucket;
      let item;
      try{item=createTabdealLiveWatchObservation({
        state,markets:universe.evaluationMarkets||universe.markets,nowMs:now
      });}
      catch(error){item={observedAt:new Date(now).toISOString(),status:"evaluation_error",reason:String(error?.message||error).slice(0,120),tradeAuthorized:false};}
      latestEvaluation=item;
      observations.push(item);
      if(observations.length>120)observations.shift();
      console.log("TABDEAL_LIVE_RELATIVE_WATCH",JSON.stringify({
        observedAt:item.observedAt,status:item.status,
        availableAssets:item.availableAssets??0,
        evaluatedMarketCount:item.evaluatedMarketCount??0,
        marketsWithSignals:item.marketsWithSignalCandidates??0,
        candidate:item.candidate??null,
        discoveryCandidateCount:item.discoveryCandidates?.length??0,
        observationOnlyDiscoveryCandidateCount:item.observationOnlyDiscoveryCandidates?.length??0,
        topDiscoveryCandidates:(item.discoveryCandidates||[]).slice(0,5),
        reason:item.reason??null,tradeAuthorized:false
      }));
    }
    if(historyRepo&&now-lastPersistAtMs>=persistEveryMinutes*60_000){
      await persistCheckpoint();
    }
  }
  // Re-evaluate once at shutdown. The last minute-boundary evaluation can
  // precede the freshest depth messages by tens of seconds, which incorrectly
  // labels otherwise fresh books stale in the persisted final snapshot.
  const finalObservationAtMs=Date.now();
  let finalObservation;
  try{
    finalObservation=createTabdealLiveWatchObservation({
      state,markets:universe.evaluationMarkets||universe.markets,
      nowMs:finalObservationAtMs,final:true
    });
  }catch(error){
    finalObservation={observedAt:new Date(finalObservationAtMs).toISOString(),
      finalObservation:true,status:"evaluation_error",
      reason:String(error?.message||error).slice(0,120),tradeAuthorized:false};
  }
  latestEvaluation=finalObservation;
  observations.push(finalObservation);
  if(observations.length>120)observations.shift();
  console.log("TABDEAL_LIVE_RELATIVE_WATCH_FINAL",JSON.stringify({
    observedAt:finalObservation.observedAt,
    finalObservation:true,
    status:finalObservation.status,
    evaluatedMarketCount:finalObservation.evaluatedMarketCount??0,
    discoveryCandidateCount:finalObservation.discoveryCandidates?.length??0,
    tradeAuthorized:false
  }));
  stopping=true;
  clearTimeout(connectionTimer);
  clearTimeout(reconnectTimer);
  try{activeSocket?.close(1000,"watch-window-complete");}catch{}
  await persistCheckpoint();
  const endedAtMs=Date.now();
  const report=summarizeTabdealLiveWatch({
    universe,stats,state,nowMs:endedAtMs,durationMs:endedAtMs-startedAtMs,mode
  });
  report.startedAt=new Date(startedAtMs).toISOString();
  report.endedAt=new Date(endedAtMs).toISOString();
  report.observationCount=observations.length;
  report.latestOpportunityObservation=observations.at(-1)||null;
  report.recentOpportunityObservations=observations
    .filter(row=>row.candidate||(Array.isArray(row.discoveryCandidates)&&row.discoveryCandidates.length>0))
    .slice(-20);
  report.subscriptionErrors=subscriptionErrors.slice(-100);
  report.checkpoints=persistResults;
  report.safety={
    ...report.safety,
    persistedRollingState:Boolean(historyRepo),
    opportunitiesAreProvisionalWatchCandidates:true,
    noTradingDecisionOrOrderWasMade:true
  };
  await mkdir(path.dirname(outputPath),{recursive:true});
  await writeFile(outputPath,JSON.stringify(report,null,2)+"\n","utf8");
  console.log("TABDEAL_LIVE_MARKET_WATCH_COMPLETE");
  console.log(JSON.stringify({
    startedAt:report.startedAt,endedAt:report.endedAt,durationMs:report.durationMs,
    universe:report.universe,
    connectionStats:report.connectionStats,
    recentOpportunityObservations:report.recentOpportunityObservations.slice(-5),
    checkpoints:report.checkpoints.slice(-3),
    exchangeOrdersPlaced:0,liveTradingEnabled:false
  },null,2));
  if(report.connectionStats.distinctSymbolsWithUpdates===0)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{
    console.error("TABDEAL_LIVE_MARKET_WATCH_FAILED");
    console.error(String(error?.message||error).slice(0,200));
    process.exitCode=1;
  });
}

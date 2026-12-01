import test from "node:test";
import assert from "node:assert/strict";
import {
  TABDEAL_LOCAL_FOUR_HOUR_POLICY,
  latestClosedTabdealFourHourWindow,
  shouldAggregateTabdealFourHourWindow,
  shouldRunTabdealFourHourBackfill,
  buildTabdealFourHourCandle,
  runTabdealLocalFourHourAggregation,
  backfillTabdealLocalFourHourHistory,
  readTabdealLocalFourHourHistory
} from "../src/tabdeal-local-four-hour-candles.js";

const HOUR=60*60*1000;
const INTERVAL=TABDEAL_LOCAL_FOUR_HOUR_POLICY.intervalMs;
const MINUTE=60_000;
const START=Date.UTC(2026,0,1,0,0,0);

function makeMinuteRows({
  symbol="BTCUSDT",
  startMs=START,
  count=240,
  epoch=7,
  noTradeAt=[0,20,239],
  gapAt=-1,
  epochChangeAt=-1,
  openMinuteAt=-1
}={}){
  const rows=[];
  let priorClose=100;
  for(let i=0;i<count;i++){
    if(i===gapAt)continue;
    const minuteOpenMs=startMs+i*MINUTE;
    const noTrade=noTradeAt.includes(i);
    const open=priorClose;
    const close=noTrade?priorClose:priorClose+0.01;
    const high=noTrade?priorClose:close+0.05;
    const low=noTrade?priorClose:open-0.05;
    rows.push({
      symbol,
      minute_open_ms:minuteOpenMs,
      open_price:open.toFixed(2),
      high_price:high.toFixed(2),
      low_price:low.toFixed(2),
      close_price:close.toFixed(2),
      base_volume:noTrade?"0.00000000":"0.10000000",
      quote_volume:noTrade?"0.00000000":"10.00000000",
      trade_count:noTrade?0:2,
      first_trade_time_ms:noTrade?null:minuteOpenMs+100,
      last_trade_time_ms:noTrade?null:minuteOpenMs+500,
      continuity_epoch:i===epochChangeAt?epoch+1:epoch,
      coverage_status:noTrade?"no_trade":"complete",
      is_closed:i===openMinuteAt?0:1,
      updated_at_ms:minuteOpenMs+MINUTE
    });
    priorClose=close;
  }
  return rows;
}

function descendingFourHourRows(count=1_200){
  return Array.from({length:count},(_,index)=>{
    const candleOpenMs=START+(count-1-index)*INTERVAL;
    return {
      candle_open_ms:candleOpenMs,
      candle_close_ms:candleOpenMs+INTERVAL,
      open_price:"100.00",high_price:"101.00",low_price:"99.00",close_price:"100.50",
      base_volume:"1.00000000",quote_volume:"100.00000000",
      trade_count:20,minute_count:240,trading_minute_count:230,no_trade_minute_count:10,
      continuity_epoch:7,first_trade_time_ms:candleOpenMs+100,last_trade_time_ms:candleOpenMs+INTERVAL-100,
      coverage_status:"complete",
      created_at_ms:candleOpenMs+INTERVAL+1_000
    };
  });
}

test("pre-registers 4h archive from 240 local minutes and a 200-day readiness threshold",()=>{
  assert.equal(TABDEAL_LOCAL_FOUR_HOUR_POLICY.interval,"4h");
  assert.equal(TABDEAL_LOCAL_FOUR_HOUR_POLICY.requiredMinuteBars,240);
  assert.equal(TABDEAL_LOCAL_FOUR_HOUR_POLICY.slowTrendLookbackBars,1_200);
  assert.equal(TABDEAL_LOCAL_FOUR_HOUR_POLICY.slowTrendLookbackDays,200);
  assert.equal(TABDEAL_LOCAL_FOUR_HOUR_POLICY.archiveRetentionDays,null);
});

test("selects only the most recently completed UTC 4h window",()=>{
  const atBoundary=START+INTERVAL;
  assert.deepEqual(latestClosedTabdealFourHourWindow(atBoundary+1),{
    windowOpenMs:START,windowCloseMs:START+INTERVAL
  });
  assert.equal(latestClosedTabdealFourHourWindow(0),null);
  assert.equal(latestClosedTabdealFourHourWindow(Number.NaN),null);
});

test("aggregates exactly 240 contiguous closed minutes with exact decimal volumes",()=>{
  const rows=makeMinuteRows();
  const result=buildTabdealFourHourCandle(rows,{symbol:"BTCUSDT",windowOpenMs:START});
  assert.equal(result.status,"ready");
  assert.equal(result.candle.minute_count,240);
  assert.equal(result.candle.trading_minute_count,237);
  assert.equal(result.candle.no_trade_minute_count,3);
  assert.equal(result.candle.trade_count,474);
  assert.equal(result.candle.base_volume,"23.7");
  assert.equal(result.candle.quote_volume,"2370");
  assert.equal(result.candle.continuity_epoch,7);
  assert.equal(result.candle.candle_open_ms,START);
  assert.equal(result.candle.candle_close_ms,START+INTERVAL);
  assert.equal(result.candle.first_trade_time_ms,START+MINUTE+100);
  assert.equal(result.candle.last_trade_time_ms,START+238*MINUTE+500);
  assert.equal(result.candle.coverage_status,"complete");
  assert.equal(result.candle.open_price,rows[0].open_price);
  assert.equal(result.candle.close_price,rows.at(-1).close_price);
});

test("refuses a missing minute, an unclosed minute or a mixed continuity epoch",()=>{
  const missing=buildTabdealFourHourCandle(
    makeMinuteRows({gapAt:121}),{symbol:"BTCUSDT",windowOpenMs:START}
  );
  assert.equal(missing.status,"blocked");
  assert.equal(missing.reason,"four_hour_minute_coverage_incomplete");

  const open=buildTabdealFourHourCandle(
    makeMinuteRows({openMinuteAt:239}),{symbol:"BTCUSDT",windowOpenMs:START}
  );
  assert.equal(open.status,"blocked");
  assert.equal(open.reason,"four_hour_minute_row_invalid");

  const epoch=buildTabdealFourHourCandle(
    makeMinuteRows({epochChangeAt:120}),{symbol:"BTCUSDT",windowOpenMs:START}
  );
  assert.equal(epoch.status,"blocked");
  assert.equal(epoch.reason,"four_hour_continuity_epoch_mismatch");
});

test("rejects malformed zero-trade minutes, trade timestamps and unaligned windows",()=>{
  const badNoTrade=makeMinuteRows();
  badNoTrade[20].quote_volume="0.01";
  const noTradeResult=buildTabdealFourHourCandle(badNoTrade,{symbol:"BTCUSDT",windowOpenMs:START});
  assert.equal(noTradeResult.reason,"four_hour_no_trade_minute_invalid");

  const badTime=makeMinuteRows();
  badTime[2].last_trade_time_ms=badTime[2].minute_open_ms+MINUTE;
  const timeResult=buildTabdealFourHourCandle(badTime,{symbol:"BTCUSDT",windowOpenMs:START});
  assert.equal(timeResult.reason,"four_hour_trade_time_invalid");

  assert.equal(buildTabdealFourHourCandle(makeMinuteRows(),{
    symbol:"BTCUSDT",windowOpenMs:START+MINUTE
  }).reason,"four_hour_window_alignment_invalid");
});

test("runs aggregation once and persists only complete 4h bars",async()=>{
  const rows=makeMinuteRows();
  const writes=[];
  const DB={
    prepare(sql){
      const statement={sql,args:[],bind(...args){this.args=args;return this;}};
      statement.first=async()=>{
        if(sql.includes("FROM tabdeal_spot_candles_4h"))return null;
        throw new Error("unexpected_first_query");
      };
      statement.all=async()=>{
        if(sql.includes("FROM tabdeal_spot_candles_1m"))return {results:rows};
        throw new Error("unexpected_all_query");
      };
      statement.run=async()=>{
        if(sql.includes("INSERT OR IGNORE INTO tabdeal_spot_candles_4h")){
          writes.push({sql,args:statement.args});
          return {meta:{changes:1}};
        }
        throw new Error("unexpected_run_query");
      };
      return statement;
    }
  };
  const result=await runTabdealLocalFourHourAggregation({DB},{
    symbol:"BTCUSDT",nowMs:START+INTERVAL+30_000,windowOpenMs:START
  });
  assert.equal(result.status,"aggregated");
  assert.equal(result.minuteCount,240);
  assert.equal(writes.length,1);
  assert.equal(writes[0].args[0],"BTCUSDT");
  assert.equal(writes[0].args[1],START);
  assert.equal(writes[0].args[9],474);
  assert.equal(writes[0].args[10],240);
});

test("does not write an incomplete or already archived 4h window",async()=>{
  const rows=makeMinuteRows({gapAt:50});
  let writeCount=0,minuteReadCount=0;
  let existing=false;
  const DB={
    prepare(sql){
      const statement={sql,args:[],bind(...args){this.args=args;return this;}};
      statement.first=async()=>existing?{candle_open_ms:START}:null;
      statement.all=async()=>{minuteReadCount++;return {results:rows};};
      statement.run=async()=>{writeCount++;return {meta:{changes:1}};};
      return statement;
    }
  };
  const incomplete=await runTabdealLocalFourHourAggregation({DB},{
    symbol:"BTCUSDT",nowMs:START+INTERVAL+1,windowOpenMs:START
  });
  assert.equal(incomplete.status,"incomplete");
  assert.equal(incomplete.reason,"four_hour_minute_coverage_incomplete");
  assert.equal(writeCount,0);

  existing=true;
  const present=await runTabdealLocalFourHourAggregation({DB},{
    symbol:"BTCUSDT",nowMs:START+INTERVAL+1,windowOpenMs:START
  });
  assert.equal(present.status,"already_aggregated");
  assert.equal(minuteReadCount,1);
  assert.equal(writeCount,0);
});


test("backfills only complete archived windows from already-stored local trade minutes",async()=>{
  const rows=makeMinuteRows();
  const writes=[];
  const DB={
    prepare(sql){
      const statement={sql,args:[],bind(...args){this.args=args;return this;}};
      statement.first=async()=>{
        if(sql.includes("FROM tabdeal_spot_candles_4h"))return null;
        throw new Error("unexpected_first_query");
      };
      statement.all=async()=>{
        if(sql.includes("FROM tabdeal_spot_candles_1m AS m")){
          assert.match(sql,/NOT EXISTS/);
          assert.match(sql,/COUNT\(DISTINCT m\.continuity_epoch\)=1/);
          return {results:[{window_open_ms:START}]};
        }
        if(sql.includes("FROM tabdeal_spot_candles_1m WHERE symbol=?")){
          assert.equal(statement.args[1],START);
          return {results:rows};
        }
        throw new Error("unexpected_all_query");
      };
      statement.run=async()=>{
        writes.push(statement.args);
        return {meta:{changes:1}};
      };
      return statement;
    }
  };
  const result=await backfillTabdealLocalFourHourHistory({DB},{
    symbol:"BTCUSDT",nowMs:START+3*INTERVAL,lookbackDays:7,maxWindows:1
  });
  assert.equal(result.status,"completed");
  assert.equal(result.provenance,"historical_tabdeal_trade_derived_1m_backfill");
  assert.equal(result.prospectiveValidationEligible,false);
  assert.equal(result.candidateCount,1);
  assert.equal(result.aggregatedCount,1);
  assert.equal(writes.length,1);
});

test("rejects malformed or oversized historical backfill requests",async()=>{
  const result=await backfillTabdealLocalFourHourHistory({DB:{}},{
    symbol:"BTCUSDT",nowMs:START,lookbackDays:31,maxWindows:1
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.reason,"four_hour_backfill_request_invalid");
});

test("historical backfill candles cannot satisfy the prospective slow-trend history gate",async()=>{
  const rows=descendingFourHourRows(1_200);
  for(let i=1;i<rows.length;i++)rows[i].created_at_ms=rows[i].candle_close_ms+4*HOUR;
  const DB={
    prepare(sql){
      const statement={sql,args:[],bind(...args){this.args=args;return this;}};
      statement.first=async()=>({
        candle_count:1_200,first_open_ms:START,
        latest_open_ms:START+1_199*INTERVAL,latest_close_ms:START+1_200*INTERVAL
      });
      statement.all=async()=>({results:rows});
      return statement;
    }
  };
  const result=await readTabdealLocalFourHourHistory({DB},{
    symbol:"BTCUSDT",nowMs:START+1_200*INTERVAL+60_000,limit:20
  });
  assert.equal(result.candleCount,1_200);
  assert.equal(result.consecutiveBars,1_200);
  assert.equal(result.prospectiveConsecutiveBars,1);
  assert.equal(result.historicalBackfillBarsInReadWindow,1_199);
  assert.equal(result.slowTrendReady,false);
  assert.equal(result.candles[0].historicalBackfill,true);
  assert.equal(result.candles.at(-1).historicalBackfill,false);
});

test("runs the broad historical 4h backfill once per UTC day and tolerates a short delay",()=>{
  const daily=Date.UTC(2026,0,2,0,15,0);
  assert.equal(shouldRunTabdealFourHourBackfill({scheduledTime:daily},daily+30_000),true);
  assert.equal(shouldRunTabdealFourHourBackfill({scheduledTime:daily/1000},daily+15*60_000),true);
  assert.equal(shouldRunTabdealFourHourBackfill({scheduledTime:daily},daily+16*60_000),false);
  assert.equal(shouldRunTabdealFourHourBackfill({scheduledTime:daily+60_000},daily+60_000),false);
  assert.equal(shouldRunTabdealFourHourBackfill({scheduledTime:daily+6*HOUR},daily+6*HOUR),false);
  assert.equal(shouldRunTabdealFourHourBackfill({},daily),true);
  assert.equal(shouldRunTabdealFourHourBackfill({},daily+60_000),false);
  assert.equal(shouldRunTabdealFourHourBackfill({},Number.NaN),false);
});

test("only triggers scheduled aggregation at a UTC 4h boundary and tolerates a short delay",()=>{
  const boundary=Date.UTC(2026,0,1,4,0,0);
  assert.equal(shouldAggregateTabdealFourHourWindow({scheduledTime:boundary},boundary+20_000),true);
  assert.equal(shouldAggregateTabdealFourHourWindow({scheduledTime:boundary+60_000},boundary+60_000),false);
  assert.equal(shouldAggregateTabdealFourHourWindow({scheduledTime:boundary},boundary+16*60_000),false);
  assert.equal(shouldAggregateTabdealFourHourWindow({},boundary),true);
  assert.equal(shouldAggregateTabdealFourHourWindow({},boundary+60_000),false);
});

test("checks the full contiguous 1200-bar tail even when the API returns only 20 candles",async()=>{
  const rows=descendingFourHourRows();
  const DB={
    prepare(sql){
      const statement={sql,args:[],bind(...args){this.args=args;return this;}};
      statement.first=async()=>({
        candle_count:1200,
        first_open_ms:START,
        latest_open_ms:START+1199*INTERVAL,
        latest_close_ms:START+1200*INTERVAL
      });
      statement.all=async()=>({results:rows.slice(0,Number(statement.args[1]))});
      return statement;
    }
  };
  const result=await readTabdealLocalFourHourHistory({DB},{
    symbol:"BTCUSDT",nowMs:START+1200*INTERVAL+60_000,limit:20
  });
  assert.equal(result.status,"ready_for_200_day_local_history");
  assert.equal(result.candleCount,1200);
  assert.equal(result.consecutiveBars,1200);
  assert.equal(result.slowTrendReady,true);
  assert.equal(result.candles.length,20);
});

test("never marks a gapped 1200-bar archive as ready for a slow regime strategy",async()=>{
  const rows=descendingFourHourRows();
  rows[450].candle_open_ms-=MINUTE;
  const DB={
    prepare(sql){
      const statement={sql,args:[],bind(...args){this.args=args;return this;}};
      statement.first=async()=>({
        candle_count:1200,first_open_ms:START,
        latest_open_ms:START+1199*INTERVAL,latest_close_ms:START+1200*INTERVAL
      });
      statement.all=async()=>({results:rows});
      return statement;
    }
  };
  const result=await readTabdealLocalFourHourHistory({DB},{
    symbol:"BTCUSDT",nowMs:START+1200*INTERVAL+60_000,limit:20
  });
  assert.equal(result.slowTrendReady,false);
  assert.equal(result.status,"collecting_local_4h_history");

  const epochRows=descendingFourHourRows();
  epochRows[450].continuity_epoch=8;
  const epochDb={
    prepare(sql){
      const statement={sql,args:[],bind(...args){this.args=args;return this;}};
      statement.first=async()=>({
        candle_count:1200,first_open_ms:START,
        latest_open_ms:START+1199*INTERVAL,latest_close_ms:START+1200*INTERVAL
      });
      statement.all=async()=>({results:epochRows});
      return statement;
    }
  };
  const epochResult=await readTabdealLocalFourHourHistory({DB:epochDb},{
    symbol:"BTCUSDT",nowMs:START+1200*INTERVAL+60_000,limit:20
  });
  assert.equal(epochResult.slowTrendReady,false);
  assert.equal(epochResult.consecutiveBars,450);
});

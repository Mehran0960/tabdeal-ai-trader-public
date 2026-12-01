import test from "node:test";
import assert from "node:assert/strict";
import {
  shouldAggregateTabdealHigherTimeframe,
  buildTabdealHigherTimeframeCandle
} from "../src/dual-market-timeframe-aggregation.js";

const HOUR=60*60_000;
const MINUTE=60_000;
const NOW=Date.parse("2026-12-01T04:01:00.000Z");

function minuteRows(intervalMinutes,windowOpenMs,{epoch=0,missingIndex=-1,quietIndex=-1}={}){
  const rows=[];
  let price=100;
  for(let i=0;i<intervalMinutes;i++){
    if(i===missingIndex)continue;
    const quiet=i===quietIndex;
    const open=price;
    const close=quiet?open:open*1.0001;
    rows.push({
      minute_open_ms:windowOpenMs+i*MINUTE,
      open_price:String(open),
      high_price:String(quiet?open:close*1.001),
      low_price:String(quiet?open:open*0.999),
      close_price:String(close),
      base_volume:quiet?"0":"1",
      quote_volume:quiet?"0":"100",
      trade_count:quiet?0:3,
      continuity_epoch:epoch,
      coverage_status:quiet?"no_trade":"complete",
      is_closed:1
    });
    price=close;
  }
  return rows;
}

test("aggregates an exact, closed, contiguous 1h window of native spot trade candles",()=>{
  const windowOpenMs=Date.parse("2026-12-01T03:00:00.000Z");
  const result=buildTabdealHigherTimeframeCandle(minuteRows(60,windowOpenMs),{
    symbol:"BTCUSDT",windowOpenMs,intervalMinutes:60
  });
  assert.equal(result.status,"ready");
  assert.equal(result.candle.minute_count,60);
  assert.equal(result.candle.trading_minute_count,60);
  assert.equal(result.candle.trade_count,180);
  assert.equal(result.candle.coverage_status,"complete");
  assert.ok(Number(result.candle.high_price)>Number(result.candle.open_price));
});

test("accepts verified carry-forward no-trade minutes but never invents their volume",()=>{
  const windowOpenMs=Date.parse("2026-12-01T03:00:00.000Z");
  const result=buildTabdealHigherTimeframeCandle(minuteRows(60,windowOpenMs,{quietIndex:20}),{
    symbol:"BTCIRT",windowOpenMs,intervalMinutes:60
  });
  assert.equal(result.status,"ready");
  assert.equal(result.candle.trading_minute_count,59);
  assert.equal(result.candle.no_trade_minute_count,1);
  assert.equal(result.candle.trade_count,177);
});

test("rejects a missing minute or mixed continuity epoch rather than fabricating a candle",()=>{
  const windowOpenMs=Date.parse("2026-12-01T03:00:00.000Z");
  const missing=buildTabdealHigherTimeframeCandle(minuteRows(60,windowOpenMs,{missingIndex:10}),{
    symbol:"BTCUSDT",windowOpenMs,intervalMinutes:60
  });
  assert.equal(missing.status,"blocked");
  assert.equal(missing.reason,"higher_timeframe_minute_coverage_incomplete");

  const mixed=minuteRows(60,windowOpenMs);
  mixed[30].continuity_epoch=1;
  const epoch=buildTabdealHigherTimeframeCandle(mixed,{
    symbol:"BTCUSDT",windowOpenMs,intervalMinutes:60
  });
  assert.equal(epoch.status,"blocked");
  assert.equal(epoch.reason,"higher_timeframe_continuity_epoch_mismatch");
});

test("runs aggregation only at the requested UTC candle boundary",()=>{
  const oneHourBoundary=Date.parse("2026-12-01T04:00:00.000Z");
  const dailyBoundary=Date.parse("2026-12-01T00:00:00.000Z");
  assert.equal(shouldAggregateTabdealHigherTimeframe(
    {scheduledTime:oneHourBoundary},oneHourBoundary+5_000,60),true);
  assert.equal(shouldAggregateTabdealHigherTimeframe(
    {scheduledTime:oneHourBoundary+60_000},oneHourBoundary+65_000,60),false);
  assert.equal(shouldAggregateTabdealHigherTimeframe(
    {scheduledTime:dailyBoundary},dailyBoundary+30_000,1440),true);
});

test("rejects an invalid or unclosed timeframe interval",()=>{
  const windowOpenMs=Date.parse("2026-12-01T03:00:00.000Z");
  const rows=minuteRows(60,windowOpenMs);
  rows[0].is_closed=0;
  const result=buildTabdealHigherTimeframeCandle(rows,{
    symbol:"BTCUSDT",windowOpenMs,intervalMinutes:60
  });
  assert.equal(result.status,"blocked");
  assert.equal(result.reason,"higher_timeframe_minute_row_invalid");
});

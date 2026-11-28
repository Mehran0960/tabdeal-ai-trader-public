import test from "node:test";
import assert from "node:assert/strict";
import {parseStrategyHistoryJsonLine} from "../src/strategy-history-ingestion.js";

test("parses a valid JSONL record without changing its fields",()=>{
  const parsed=parseStrategyHistoryJsonLine('{"recordType":"candle","symbol":"BTCUSDT","close":65000}');
  assert.equal(parsed.ok,true);
  assert.deepEqual(parsed.value,{recordType:"candle",symbol:"BTCUSDT",close:65000});
});

test("returns a bounded diagnostic for malformed JSON instead of throwing",()=>{
  const parsed=parseStrategyHistoryJsonLine('{"recordType":"candle",');
  assert.equal(parsed.ok,false);
  assert.equal(parsed.value,null);
  assert.equal(parsed.errorCode,"history_line_invalid_json");
});

test("rejects non-string input explicitly",()=>{
  const parsed=parseStrategyHistoryJsonLine(null);
  assert.equal(parsed.ok,false);
  assert.equal(parsed.errorCode,"history_line_not_a_string");
});

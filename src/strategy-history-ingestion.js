/**
 * Safe parsing for append-only research history JSONL.
 * A malformed line is recorded as a diagnostic and must not abort unrelated
 * market analysis. Instrument-level semantic validation is handled downstream.
 */
export function parseStrategyHistoryJsonLine(line){
  if(typeof line!=="string"){
    return {ok:false,errorCode:"history_line_not_a_string",value:null};
  }
  try{
    return {ok:true,errorCode:null,value:JSON.parse(line)};
  }catch{
    return {ok:false,errorCode:"history_line_invalid_json",value:null};
  }
}

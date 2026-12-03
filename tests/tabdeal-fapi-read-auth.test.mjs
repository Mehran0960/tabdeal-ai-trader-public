import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {
  buildTabdealSignedFapiReadRequest,
  runTabdealFapiReadOnlyAudit,
  TABDEAL_FAPI_AUDIT_SYMBOLS,
  TABDEAL_FAPI_AUDIT_SYMBOL_VARIANTS
} from "../src/tabdeal-fapi-read-auth.js";

const fixedTime = 1_800_000_000_000;

test("builds a correctly signed read-only FAPI account request", () => {
  const request = buildTabdealSignedFapiReadRequest({
    apiKey:"test-key",
    apiSecret:"test-secret",
    path:"/v3/account",
    timestamp:fixedTime
  });
  const url = new URL(request.url);
  const signature = url.searchParams.get("signature");
  url.searchParams.delete("signature");
  assert.equal(request.method,"GET");
  assert.equal(request.securityClass,"TRADE_READ_ONLY");
  assert.equal(request.mutatingRequest,false);
  assert.equal(url.origin,"https://api1.tabdeal.org");
  assert.equal(url.pathname,"/r/fapi/v3/account");
  assert.equal(url.searchParams.get("timestamp"),String(fixedTime));
  assert.equal(url.searchParams.get("recvWindow"),"5000");
  assert.equal(signature,createHmac("sha256","test-secret")
    .update(url.searchParams.toString(),"utf8").digest("hex"));
  assert.equal(request.headers["X-MBX-APIKEY"],"test-key");
});

test("supports only the explicit FAPI read endpoint and parameter allowlists", () => {
  for (const path of [
    "/v1/order","/v1/positionSlTp",
    "/v1/leverage/change","/withdraw","/account","/api/v1/order"
  ]) {
    assert.throws(() => buildTabdealSignedFapiReadRequest({
      apiKey:"key",apiSecret:"secret",path,timestamp:fixedTime
    }),/path_not_allowlisted/);
  }
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/leverage",
    params:{symbol:"BTC_IRT"},timestamp:fixedTime
  }),/symbol_not_allowlisted/);
  const openOrdersRequest = buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/openOrders",
    params:{limit:100},timestamp:fixedTime
  });
  assert.equal(openOrdersRequest.method,"GET");
  assert.equal(new URL(openOrdersRequest.url).pathname,"/r/fapi/v1/openOrders");
  assert.equal(new URL(openOrdersRequest.url).searchParams.get("limit"),"100");
  const dynamicMarketOpenOrdersRequest = buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/openOrders",
    params:{symbol:"LINK_USDT",limit:100},timestamp:fixedTime
  });
  assert.equal(new URL(dynamicMarketOpenOrdersRequest.url).searchParams.get("symbol"),"LINK_USDT");
  for (const symbol of ["Q_USDT","S_USDT","QUSDT","SUSDT","LINKUSDT"]) {
    const request=buildTabdealSignedFapiReadRequest({
      apiKey:"key",apiSecret:"secret",path:"/v1/leverage",
      params:{symbol},timestamp:fixedTime
    });
    assert.equal(new URL(request.url).searchParams.get("symbol"),symbol);
  }
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/openOrders",
    params:{limit:101},timestamp:fixedTime
  }),/open_orders_limit_invalid/);
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/openOrders",
    params:{symbol:"BTC_IRT"},timestamp:fixedTime
  }),/symbol_not_allowlisted/);
  const positionHistoryRequest = buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/position",
    params:{startTime:fixedTime-30*24*60*60*1000,endTime:fixedTime,limit:100},
    timestamp:fixedTime
  });
  assert.equal(positionHistoryRequest.method,"GET");
  assert.equal(new URL(positionHistoryRequest.url).pathname,"/r/fapi/v1/position");
  assert.equal(new URL(positionHistoryRequest.url).searchParams.get("limit"),"100");
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/position",
    params:{startTime:fixedTime-91*24*60*60*1000,endTime:fixedTime,limit:100},
    timestamp:fixedTime
  }),/position_time_range_too_large/);
  const forceOrdersRequest = buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/forceOrders",
    params:{symbol:"BTC_USDT"},timestamp:fixedTime
  });
  assert.equal(forceOrdersRequest.method,"GET");
  assert.equal(new URL(forceOrdersRequest.url).pathname,"/r/fapi/v1/forceOrders");
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/forceOrders",
    params:{symbol:"BTC_IRT"},timestamp:fixedTime
  }),/symbol_not_allowlisted/);
  const transferHistoryRequest = buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/transfer",
    params:{startTime:fixedTime-1000,endTime:fixedTime,limit:100},
    timestamp:fixedTime
  });
  assert.equal(transferHistoryRequest.method,"GET");
  assert.equal(new URL(transferHistoryRequest.url).pathname,"/r/fapi/v1/transfer");
  assert.equal(new URL(transferHistoryRequest.url).searchParams.get("limit"),"100");
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/transfer",
    params:{limit:101},timestamp:fixedTime
  }),/transfer_limit_invalid/);
  const underscoreVariant = buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/leverage",
    params:{symbol:"BTC_USDT"},timestamp:fixedTime
  });
  assert.equal(new URL(underscoreVariant.url).searchParams.get("symbol"),"BTC_USDT");
  assert.ok(TABDEAL_FAPI_AUDIT_SYMBOL_VARIANTS.includes("BTC_USDT"));
  for (const symbol of ["ETH_USDT","XRP_USDT","BNB_USDT","SOL_USDT","TRX_USDT","ADA_USDT","DOGE_USDT"]) {
    const request = buildTabdealSignedFapiReadRequest({
      apiKey:"key",apiSecret:"secret",path:"/v1/leverage",
      params:{symbol},timestamp:fixedTime
    });
    assert.equal(new URL(request.url).searchParams.get("symbol"),symbol);
  }
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/leverage",
    params:{symbol:"BTCUSDT",leverage:100},timestamp:fixedTime
  }),/param_not_allowlisted/);
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/userTrades",
    params:{symbol:"BTCUSDT",limit:1001},timestamp:fixedTime
  }),/limit_invalid/);
  const incomeHistoryRequest = buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/income",
    params:{startTime:fixedTime-30*24*60*60*1000,endTime:fixedTime,limit:100},
    timestamp:fixedTime
  });
  assert.equal(new URL(incomeHistoryRequest.url).searchParams.get("limit"),"100");
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/income",
    params:{startTime:fixedTime-30*24*60*60*1000,endTime:fixedTime,limit:101},
    timestamp:fixedTime
  }),/income_limit_invalid/);
  assert.throws(() => buildTabdealSignedFapiReadRequest({
    apiKey:"key",apiSecret:"secret",path:"/v1/income",
    params:{incomeType:"TRANSFER"},timestamp:fixedTime
  }),/param_not_allowlisted/);
});

test("classifies documented FAPI error codes from signed leverage responses",async()=>{
  const cases = [
    [1207,"fapi_feature_disabled_or_time_range_error"],
    [1208,"fapi_invalid_symbol_or_asset"],
    [1209,"fapi_collateral_or_order_constraints"],
    [1203,"fapi_parameter_invalid"],
    [1300,"fapi_unknown_server_error"]
  ];
  for (const [code, expected] of cases) {
    const report = await runTabdealFapiReadOnlyAudit({
      apiKey:"test-key",apiSecret:"test-secret",nowMs:fixedTime,
      fetchImpl:async url=>{
        const path = new URL(url).pathname;
        if (path.endsWith("/v1/leverage")) {
          return {ok:false,status:400,text:async()=>JSON.stringify({code,msg:"documented error"})};
        }
        if (path.endsWith("/v3/account")) {
          return {ok:true,status:200,text:async()=>JSON.stringify({canTrade:true,assets:[]})};
        }
        if (path.endsWith("/v3/balance") || path.endsWith("/v3/positionRisk") ||
            path.endsWith("/v1/income") || path.endsWith("/v1/transfer") ||
            path.endsWith("/v1/position") || path.endsWith("/v1/forceOrders")) {
          return {ok:true,status:200,text:async()=>"[]"};
        }
        throw new Error("unexpected_endpoint:"+path);
      }
    });
    assert.equal(report.leverageRead.symbolFormat,"NOT_VERIFIED");
    assert.equal(report.leverageRead.symbolFormatProbes[0].apiErrorClass,expected);
  }
});

test("does not call the network when credentials are missing",async()=>{
  let calls=0;
  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"",apiSecret:"",
    nowMs:fixedTime,
    fetchImpl:async()=>{calls++;throw new Error("must not call");}
  });
  assert.equal(calls,0);
  assert.equal(report.status,"CREDENTIAL_VARIABLES_MISSING");
  assert.equal(report.safety.ordersSubmitted,false);
  assert.equal(report.safety.liveExecutionAllowed,false);
});

test("performs only signed GET reads and returns no exact balance amounts or raw trade rows",async()=>{
  const calls=[];
  const tradeRows = [
    {symbol:"BTCUSDT",id:1,price:"60000",qty:"0.001",quoteQty:"60",
      commission:"0.06",commissionAsset:"USDT",maker:false},
    {symbol:"BTCUSDT",id:2,price:"60100",qty:"0.002",quoteQty:"120",
      commission:"0.024",commissionAsset:"USDT",maker:true},
    {symbol:"BTCUSDT",id:3,price:"60200",qty:"0.003",quoteQty:"180",
      commission:"0.05",commissionAsset:"BTC",maker:false}
  ];
  const fetchImpl=async(url,options)=>{
    const parsed=new URL(url);
    calls.push({url:parsed,options});
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"error");
    let body;
    if(parsed.pathname.endsWith("/v1/exchangeInfo")){
      assert.equal(options.headers["X-MBX-APIKEY"],undefined);
      body={symbols:[
        ...TABDEAL_FAPI_AUDIT_SYMBOLS.map(symbol=>({
          symbol,baseAsset:symbol.slice(0,-4),quoteAsset:"USDT",status:"TRADING"
        })),
        {symbol:"LINKUSDT",baseAsset:"LINK",quoteAsset:"USDT",status:"TRADING"},
        {symbol:"BTCIRT",baseAsset:"BTC",quoteAsset:"IRT",status:"TRADING"},
        {symbol:"NEWUSDT",baseAsset:"NEW",quoteAsset:"USDT",status:"BREAK"}
      ]};
    } else if(parsed.pathname.endsWith("/v3/account")){
      assert.ok(options.headers["X-MBX-APIKEY"]);
      body={canTrade:true,canDeposit:true,canWithdraw:true,assets:[{
        asset:"USDT",walletBalance:"12.3456",availableBalance:"10.5",
        marginBalance:"11.9",crossWalletBalance:"12.3456"
      }]};
    } else if(parsed.pathname.endsWith("/v3/balance")){
      body=[{asset:"USDT",walletBalance:"12.3456",availableBalance:"10.5",
        crossWalletBalance:"12.3456"}];
    } else if(parsed.pathname.endsWith("/v3/positionRisk")){
      body=[{symbol:"BTCUSDT",positionAmt:"0",liquidationPrice:"0"}];
    } else if(parsed.pathname.endsWith("/v1/income")){
      body=[
        {incomeType:"FUNDING_FEE",income:"-0.01",asset:"USDT"},
        {incomeType:"COMMISSION",income:"-0.08",asset:"USDT"}
      ];
    } else if(parsed.pathname.endsWith("/v1/position")){
      body=[{
        symbol:"BTC_USDT",side:"LONG",state:"CLOSED",isActive:false,
        realizedPnl:"123.456",entryPrice:"60001.25",updateTime:fixedTime
      }];
    } else if(parsed.pathname.endsWith("/v1/forceOrders")){
      body=[{
        symbol:"ETH_USDT",side:"SELL",status:"FILLED",
        executedQty:"9.876",avgPrice:"1234.56",time:fixedTime
      }];
    } else if(parsed.pathname.endsWith("/v1/transfer")){
      body=[
        {tranId:1,asset:"USDT",amount:"250.0",type:2,status:"CONFIRMED",timestamp:fixedTime},
        {tranId:2,asset:"USDT",amount:"10.0",type:1,status:"CONFIRMED",timestamp:fixedTime-1000},
        {tranId:3,asset:"USDT",amount:"50.0",type:2,status:"PENDING",timestamp:fixedTime-500}
      ];
    } else if(parsed.pathname.endsWith("/v1/openOrders")){
      body=parsed.searchParams.get("symbol")==="LINKUSDT"
        ?[{status:"NEW"}]:[];
    } else if(parsed.pathname.endsWith("/v1/leverage")){
      body={symbol:parsed.searchParams.get("symbol"),leverage:10};
    } else if(parsed.pathname.endsWith("/v1/userTrades")){
      body=parsed.searchParams.get("symbol")==="BTCUSDT"?tradeRows:[];
    } else {
      throw new Error("unexpected_endpoint:"+parsed.pathname);
    }
    return {ok:true,status:200,text:async()=>JSON.stringify(body)};
  };

  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"test-key",apiSecret:"test-secret",fetchImpl,nowMs:fixedTime
  });

  assert.equal(calls.length,35,JSON.stringify(calls.map(call=>call.url.pathname)));
  assert.ok(calls.every(call=>call.options.method==="GET"));
  const privateCalls=calls.filter(call=>!call.url.pathname.endsWith("/v1/exchangeInfo"));
  assert.ok(privateCalls.every(call=>call.url.pathname.startsWith("/r/fapi/")));
  assert.ok(privateCalls.every(call=>call.url.searchParams.has("signature")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/exchangeInfo")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v3/account")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v3/balance")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v3/positionRisk")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/income")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/position")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/forceOrders")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/transfer")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/openOrders")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/userTrades")));
  assert.ok(calls.some(call=>call.url.pathname.endsWith("/v1/leverage")));

  assert.equal(report.accountRead.ok,true);
  assert.equal(report.accountRead.canTrade,true);
  assert.equal(report.accountRead.usdtAssetStatus,"present");
  assert.equal(report.accountRead.usdtAvailableBalanceStatus,"positive");
  assert.equal(report.accountRead.usdtWalletBalanceStatus,"positive");
  assert.equal(report.accountRead.usdtMarginBalanceStatus,"positive");
  assert.equal(report.accountRead.usdtCrossWalletBalanceStatus,"positive");
  assert.equal(report.balanceRead.usdtAssetStatus,"present");
  assert.equal(report.balanceRead.usdtCrossWalletBalanceStatus,"positive");
  assert.equal(report.balanceRead.usdtAvailableBalanceStatus,"positive");
  assert.equal(report.positionsRead.openPositionCount,0);
  assert.equal(report.openOrdersRead.status,"read");
  assert.equal(report.openOrdersRead.marketUniverseStatus,"read");
  assert.equal(report.openOrdersRead.activeUsdtMarketCount,TABDEAL_FAPI_AUDIT_SYMBOLS.length+1);
  assert.equal(report.openOrdersRead.queriedSymbolCount,TABDEAL_FAPI_AUDIT_SYMBOLS.length+1);
  assert.equal(report.openOrdersRead.verifiedSymbolCount,TABDEAL_FAPI_AUDIT_SYMBOLS.length+1);
  assert.equal(report.openOrdersRead.failedSymbolCount,0);
  assert.equal(report.openOrdersRead.openOrderCount,1);
  assert.deepEqual(report.openOrdersRead.symbolsWithOpenOrders,[{
    symbol:"LINKUSDT",openOrderCount:1,statusCounts:[{status:"NEW",count:1}]
  }]);
  assert.equal(report.leverageRead.symbolFormat,"COMPACT");
  assert.deepEqual(report.leverageRead.symbolFormatProbes.map(x=>x.symbol),["BTCUSDT","BTC_USDT"]);
  assert.equal(report.leverageRead.symbolFormatProbes.length,2);
  assert.equal(report.leverageRead.marketUniverseStatus,"read");
  assert.equal(report.leverageRead.activeUsdtMarketCount,TABDEAL_FAPI_AUDIT_SYMBOLS.length+1);
  assert.equal(report.leverageRead.queriedMarketCount,TABDEAL_FAPI_AUDIT_SYMBOLS.length+1);
  assert.equal(report.leverageRead.verifiedMarketCount,TABDEAL_FAPI_AUDIT_SYMBOLS.length+1);
  assert.equal(report.leverageRead.allCoreSymbolsVerified,true);
  assert.equal(report.leverageRead.allActiveMarketsVerified,true);
  assert.equal(report.leverageRead.symbols.length,9);
  const btcTradeHistory=report.recentTradeHistory.symbols.find(row=>
    row.marketDirectorySymbol==="BTCUSDT");
  assert.ok(btcTradeHistory);
  assert.equal(btcTradeHistory.feeSamples,2);
  assert.equal(btcTradeHistory.effectiveFeeBps,4.6667);
  assert.equal(btcTradeHistory.effectiveMakerFeeBps,2);
  assert.equal(btcTradeHistory.effectiveTakerFeeBps,10);
  assert.equal(report.incomeHistory.queryWindow,"last_30_days");
  assert.equal(report.incomeHistory.incomeTypes.length,2);
  assert.deepEqual(report.incomeHistory.amountDirectionCounts,{
    positive:0,negative:2,zero:0,unreadable:0
  });
  assert.equal(report.positionHistory.status,"read");
  assert.equal(report.positionHistory.recordCount,1);
  assert.equal(report.positionHistory.activePositionCount,0);
  assert.deepEqual(report.positionHistory.stateCounts,[{value:"CLOSED",count:1}]);
  assert.equal(report.forceOrdersHistory.status,"read");
  assert.equal(report.forceOrdersHistory.recordCount,1);
  assert.deepEqual(report.forceOrdersHistory.symbolCounts,[{value:"ETH_USDT",count:1}]);
  assert.equal(report.transferHistory.status,"read");
  assert.equal(report.transferHistory.queryWindow,"last_24_hours");
  assert.equal(report.transferHistory.usdtInboundTransferCount,2);
  assert.equal(report.transferHistory.confirmedUsdtInboundTransferCount,1);
  assert.equal(report.transferHistory.latestConfirmedUsdtInboundTransferAt,new Date(fixedTime).toISOString());
  assert.equal(report.recentTradeHistory.queryWindow,"exchange_default");
  assert.equal(report.accountRead.schema.rootFieldNames.includes("assets"),true);
  assert.equal(report.transferHistory.status,"read");
  assert.equal(report.balanceRead.schema.rowCount,1);
  assert.equal(btcTradeHistory.status,"read");
  assert.equal(calls.find(call=>call.url.pathname.endsWith("/v1/userTrades"))
    .url.searchParams.has("startTime"),false);
  assert.equal(calls.find(call=>call.url.pathname.endsWith("/v1/income"))
    .url.searchParams.get("startTime"),String(fixedTime-30*24*60*60*1000));
  assert.equal(calls.find(call=>call.url.pathname.endsWith("/v1/income"))
    .url.searchParams.get("endTime"),String(fixedTime));
  assert.equal(calls.find(call=>call.url.pathname.endsWith("/v1/income"))
    .url.searchParams.get("limit"),"100");
  assert.equal(report.executionReadiness.liveExecutionAllowed,false);
  assert.equal(report.safety.ordersSubmitted,false);
  assert.equal(report.safety.leverageChanged,false);

  const serialized=JSON.stringify(report);
  for(const secret of ["12.3456","10.5","11.9","250.0","10.0","50.0","60000","0.001","-0.01","-0.08","123.456","60001.25","9.876","1234.56","test-secret"]) {
    assert.equal(serialized.includes(secret),false,"sensitive value leaked: "+secret);
  }
  assert.equal(serialized.includes("signature"),false);
});

test("selects the underscore symbol format only when the compact format is rejected",async()=>{
  const requestedSymbols=[];
  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"test-key",apiSecret:"test-secret",nowMs:fixedTime,
    fetchImpl:async url=>{
      const parsed=new URL(url);
      const path=parsed.pathname;
      const symbol=parsed.searchParams.get("symbol");
      if(path.endsWith("/v1/exchangeInfo")) return {
        ok:true,status:200,text:async()=>JSON.stringify({symbols:TABDEAL_FAPI_AUDIT_SYMBOLS.map(symbol=>({
          symbol:symbol.slice(0,-4)+"_USDT",baseAsset:symbol.slice(0,-4),
          quoteAsset:"USDT",status:"TRADING"
        }))})
      };
      if(path.endsWith("/v3/account")) return {ok:true,status:200,text:async()=>JSON.stringify({canTrade:true,assets:[]})};
      if(path.endsWith("/v3/balance")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v3/positionRisk")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/income")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/transfer")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/openOrders")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/leverage")){
        requestedSymbols.push(symbol);
        if(symbol==="BTCUSDT") return {
          ok:false,status:400,text:async()=>JSON.stringify({code:1208,msg:"Symbol not found"})
        };
        return {ok:true,status:200,text:async()=>JSON.stringify({symbol,leverage:8})};
      }
      if(path.endsWith("/v1/userTrades")) {
        requestedSymbols.push(symbol);
        return {ok:true,status:200,text:async()=>"[]"};
      }
      throw new Error("unexpected_endpoint");
    }
  });
  assert.equal(report.leverageRead.symbolFormat,"UNDERSCORE");
  assert.equal(report.leverageRead.activeUsdtMarketCount,TABDEAL_FAPI_AUDIT_SYMBOLS.length);
  assert.equal(report.leverageRead.allActiveMarketsVerified,true);
  assert.equal(report.leverageRead.symbolFormatProbes[0].apiErrorClass,"fapi_invalid_symbol_or_asset");
  assert.equal(report.leverageRead.symbolFormatProbes[0].apiErrorCode,1208);
  assert.equal(report.leverageRead.allCoreSymbolsVerified,true,JSON.stringify({
    selectedFormat:report.leverageRead.symbolFormat,
    probe:report.leverageRead.symbolFormatProbes.map(x=>({symbol:x.symbol,status:x.status,httpStatus:x.httpStatus,code:x.apiErrorCode})),
    symbols:report.leverageRead.symbols.map(x=>({symbol:x.symbol,status:x.status,httpStatus:x.httpStatus,code:x.apiErrorCode,leverage:x.currentLeverage})),
    requestedSymbols
  }));
  assert.ok(requestedSymbols.includes("BTC_USDT"));
  assert.ok(requestedSymbols.includes("ETH_USDT"));
  assert.equal(requestedSymbols.includes("ETHUSDT"),false);
  assert.ok(report.leverageRead.allActiveMarketsVerified);
});

test("does not fan out symbol-specific private reads when neither FAPI symbol format is accepted",async()=>{
  let symbolSpecificCalls=0;
  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"test-key",apiSecret:"test-secret",nowMs:fixedTime,
    fetchImpl:async url=>{
      const parsed=new URL(url),path=parsed.pathname;
      if(path.endsWith("/v3/account")) return {ok:true,status:200,text:async()=>JSON.stringify({canTrade:true})};
      if(path.endsWith("/v3/balance")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v3/positionRisk")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/income")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/leverage")) {
        symbolSpecificCalls++;
        return {ok:false,status:400,text:async()=>JSON.stringify({code:1208,msg:"Unsupported symbol"})};
      }
      if(path.endsWith("/v1/userTrades")) {
        symbolSpecificCalls++;
        return {ok:true,status:200,text:async()=>"[]"};
      }
      throw new Error("unexpected_endpoint");
    }
  });
  assert.equal(symbolSpecificCalls,2);
  assert.equal(report.leverageRead.symbolFormat,"NOT_VERIFIED");
  assert.equal(report.leverageRead.symbolFormatProbes.every(x=>x.apiErrorClass==="fapi_invalid_symbol_or_asset"),true);
  assert.equal(report.leverageRead.symbols.length,0);
  assert.equal(report.leverageRead.allActiveMarketsVerified,false);
  assert.ok(report.blockers.includes("private_fapi_symbol_format_not_verified"));
  assert.equal(report.executionReadiness.liveExecutionAllowed,false);
});

test("falls back per symbol when the preferred leverage alias returns a server error",async()=>{
  const leverageRequests=[];
  const tradeRequests=[];
  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"test-key",apiSecret:"test-secret",nowMs:fixedTime,
    fetchImpl:async url=>{
      const parsed=new URL(url),path=parsed.pathname,symbol=parsed.searchParams.get("symbol");
      if(path.endsWith("/v3/account")) return {ok:true,status:200,text:async()=>JSON.stringify({canTrade:true})};
      if(path.endsWith("/v3/balance")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v3/positionRisk")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/income")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/transfer")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/exchangeInfo")) return {
        ok:true,status:200,text:async()=>JSON.stringify({symbols:TABDEAL_FAPI_AUDIT_SYMBOLS.map(item=>({
          symbol:item,baseAsset:item.slice(0,-4),quoteAsset:"USDT",status:"TRADING"
        }))})
      };
      if(path.endsWith("/v1/openOrders")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/leverage")){
        leverageRequests.push(symbol);
        if(symbol==="BTCUSDT") return {
          ok:false,status:400,text:async()=>JSON.stringify({code:1208,msg:"Symbol not found"})
        };
        if(symbol==="BTC_USDT") return {
          ok:true,status:200,text:async()=>JSON.stringify({symbol,leverage:100})
        };
        if(symbol==="ETH_USDT") return {
          ok:false,status:500,text:async()=>JSON.stringify({code:1300,msg:"Internal server error"})
        };
        return {
          ok:true,status:200,text:async()=>JSON.stringify({symbol,leverage:symbol==="ETHUSDT"?20:10})
        };
      }
      if(path.endsWith("/v1/userTrades")){
        tradeRequests.push(symbol);
        return {ok:true,status:200,text:async()=>"[]"};
      }
      throw new Error("unexpected_endpoint:"+path);
    }
  });

  assert.equal(report.leverageRead.symbolFormat,"MIXED");
  assert.equal(report.leverageRead.preferredSymbolFormat,"UNDERSCORE");
  assert.equal(report.leverageRead.allCoreSymbolsVerified,true);
  const eth=report.leverageRead.symbols.find(row=>row.symbol==="ETHUSDT");
  assert.deepEqual({
    status:eth.status,
    symbolFormat:eth.symbolFormat,
    currentLeverage:eth.currentLeverage,
    fallbackAttempted:eth.fallbackAttempted,
    fallbackStatus:eth.fallbackStatus,
    primaryHttpStatus:eth.primaryHttpStatus,
    primaryApiErrorCode:eth.primaryApiErrorCode,
    primaryApiErrorClass:eth.primaryApiErrorClass,
    fallbackHttpStatus:eth.fallbackHttpStatus,
    fallbackApiErrorClass:eth.fallbackApiErrorClass
  },{
    status:"verified",
    symbolFormat:"COMPACT",
    currentLeverage:20,
    fallbackAttempted:true,
    fallbackStatus:"verified",
    primaryHttpStatus:500,
    primaryApiErrorCode:1300,
    primaryApiErrorClass:"fapi_unknown_server_error",
    fallbackHttpStatus:200,
    fallbackApiErrorClass:null
  });
  assert.ok(leverageRequests.includes("ETH_USDT"));
  assert.ok(leverageRequests.includes("ETHUSDT"));
  assert.ok(tradeRequests.includes("ETHUSDT"));
  assert.equal(tradeRequests.includes("ETH_USDT"),false);
  assert.equal(report.executionReadiness.liveExecutionAllowed,false);
  assert.equal(report.safety.ordersSubmitted,false);
  assert.equal(report.safety.leverageChanged,false);
});

test("diagnoses zero available USDT with positive wallet and no observed open exposure",async()=>{
  const calls=[];
  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"test-key",apiSecret:"test-secret",nowMs:fixedTime,
    fetchImpl:async(url,options)=>{
      const parsed=new URL(url),path=parsed.pathname,symbol=parsed.searchParams.get("symbol");
      calls.push({path,method:options.method,hasSignature:parsed.searchParams.has("signature")});
      assert.equal(options.method,"GET");
      let body;
      if(path.endsWith("/v3/account")){
        body={canTrade:true,canDeposit:true,canWithdraw:true,assets:[{
          asset:"USDT",walletBalance:"12.5000",availableBalance:"0",
          marginBalance:"12.5000",crossWalletBalance:"12.5000",
          crossUnPnl:"0",unrealizedProfit:"0"
        }],positions:[]};
      }else if(path.endsWith("/v3/balance")){
        body=[{asset:"USDT",walletBalance:"12.5000",availableBalance:"0",
          crossWalletBalance:"12.5000",crossUnPnl:"0"}];
      }else if(path.endsWith("/v3/positionRisk")){
        body=[];
      }else if(path.endsWith("/v1/income")){
        body=[];
      }else if(path.endsWith("/v1/transfer")){
        body=[
          {tranId:1,asset:"USDT",amount:"5.0",type:2,status:"CONFIRMED",timestamp:fixedTime},
          {tranId:2,asset:"USDT",amount:"7.5",type:2,status:"CONFIRMED",timestamp:fixedTime-1000},
          {tranId:3,asset:"USDT",amount:"2.0",type:1,status:"CONFIRMED",timestamp:fixedTime-2000}
        ];
      }else if(path.endsWith("/v1/exchangeInfo")){
        body={symbols:TABDEAL_FAPI_AUDIT_SYMBOLS.map(item=>({
          symbol:item,baseAsset:item.slice(0,-4),quoteAsset:"USDT",status:"TRADING"
        }))};
      }else if(path.endsWith("/v1/leverage")){
        body={symbol,leverage:10};
      }else if(path.endsWith("/v1/userTrades")){
        body=[];
      }else if(path.endsWith("/v1/openOrders")){
        body=[];
      }else{
        throw new Error("unexpected_endpoint:"+path);
      }
      return {ok:true,status:200,text:async()=>JSON.stringify(body)};
    }
  });

  assert.equal(report.accountRead.usdtAvailableBalanceStatus,"zero");
  assert.equal(report.balanceRead.usdtAvailableBalanceStatus,"zero");
  assert.equal(report.accountRead.usdtWalletBalanceStatus,"positive");
  assert.equal(report.accountRead.usdtMarginBalanceStatus,"positive");
  assert.equal(report.accountRead.usdtCrossWalletBalanceStatus,"positive");
  assert.equal(report.positionsRead.openPositionCount,0);
  assert.equal(report.openOrdersRead.status,"read");
  assert.equal(report.openOrdersRead.openOrderCount,0);
  assert.deepEqual(report.collateralDiagnostics,{
    accountAndBalanceAvailableStatus:"match",
    accountAvailableBalanceStatus:"zero",
    balanceAvailableBalanceStatus:"zero",
    accountWalletBalanceStatus:"positive",
    balanceWalletBalanceStatus:"positive",
    accountMarginBalanceStatus:"positive",
    accountCrossWalletBalanceStatus:"positive",
    balanceCrossWalletBalanceStatus:"positive",
    openPositionCount:0,
    openOrderCount:0,
    noObservedOpenExposure:true,
    diagnosis:"zero_available_with_positive_wallet_and_no_observed_open_exposure",
    rootCause:"not_determined_by_read_only_account_balance_position_and_open_order_responses"
  });
  assert.ok(report.blockers.includes(
    "usdt_available_balance_zero_despite_positive_wallet_and_no_observed_open_exposure"
  ));
  assert.equal(report.transferHistory.usdtInboundTransferCount,2);
  assert.equal(report.transferHistory.confirmedUsdtInboundTransferCount,2);
  assert.equal(report.executionReadiness.liveExecutionAllowed,false);
  assert.equal(report.safety.ordersSubmitted,false);
  assert.equal(report.safety.transfersMade,false);
  assert.ok(calls.every(call=>call.method==="GET"));
  assert.ok(calls.filter(call=>call.path.startsWith("/r/fapi/")&&!call.path.endsWith("/v1/exchangeInfo"))
    .every(call=>call.hasSignature));
  const serialized=JSON.stringify(report);
  for(const secret of ["12.5000","5.0","7.5","2.0","test-secret"]) {
    assert.equal(serialized.includes(secret),false,"sensitive value leaked: "+secret);
  }
  assert.equal(serialized.includes("signature"),false);
});

test("fails closed when any required private read returns an HTTP error",async()=>{
  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"test-key",apiSecret:"test-secret",nowMs:fixedTime,
    fetchImpl:async url=>{
      const path=new URL(url).pathname;
      if(path.endsWith("/v3/account")) return {
        ok:true,status:200,text:async()=>JSON.stringify({canTrade:true})
      };
      return {ok:false,status:403,text:async()=>JSON.stringify({code:-2015,msg:"invalid key"})};
    }
  });
  assert.equal(report.status,"FAPI_PRIVATE_READS_PARTIAL_OR_NOT_READY");
  assert.ok(report.blockers.includes("fapi_balance_read_failed"));
  assert.equal(report.executionReadiness.liveExecutionAllowed,false);
  assert.equal(report.safety.ordersSubmitted,false);
});

test("does not promote Spot-only trade permission into FAPI permission",async()=>{
  const report=await runTabdealFapiReadOnlyAudit({
    apiKey:"test-key",apiSecret:"test-secret",nowMs:fixedTime,
    fetchImpl:async url=>{
      const path=new URL(url).pathname;
      if(path.endsWith("/v3/account")) return {
        ok:true,status:200,text:async()=>JSON.stringify({canTrade:true})
      };
      if(path.endsWith("/v3/balance")) return {
        ok:true,status:200,text:async()=>JSON.stringify([{asset:"BTC",walletBalance:"1",availableBalance:"1"}])
      };
      if(path.endsWith("/v3/positionRisk")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/income")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/transfer")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/openOrders")) return {ok:true,status:200,text:async()=>"[]"};
      if(path.endsWith("/v1/leverage")) return {ok:true,status:200,text:async()=>JSON.stringify({leverage:10})};
      if(path.endsWith("/v1/userTrades")) return {ok:true,status:200,text:async()=>"[]"};
      return {ok:false,status:404,text:async()=>"{}"};
    }
  });
  assert.ok(report.blockers.includes("positive_usdt_collateral_not_verified"));
  assert.equal(report.balanceRead.usdtAssetStatus,"absent");
  assert.equal(report.executionReadiness.liveExecutionAllowed,false);
});

#!/usr/bin/env node
import {mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {runTabdealFapiReadOnlyAudit} from "../src/tabdeal-fapi-read-auth.js";

export async function runCli({
  audit=runTabdealFapiReadOnlyAudit,
  outputWriter=writeFile,
  directoryCreator=mkdir,
  args=process.argv.slice(2),
  logger=console
}={}) {
  const index=args.indexOf("--output");
  const outputPath=path.resolve(index>=0
    ? args[index+1]
    : "artifacts/tabdeal-fapi-readonly-audit/latest.json");
  const report=await audit();
  await directoryCreator(path.dirname(outputPath),{recursive:true});
  await outputWriter(outputPath,JSON.stringify(report,null,2)+"\n","utf8");
  logger.log("TABDEAL_FAPI_READ_ONLY_AUDIT");
  logger.log(JSON.stringify({
    status:report.status,
    checkedAt:report.checkedAt,
    apiKeyVariablePresent:report.credentialsPresent?.apiKey===true,
    apiSecretVariablePresent:report.credentialsPresent?.apiSecret===true,
    accountRead:report.accountRead?.ok===true,
    accountCanTrade:report.accountRead?.canTrade??null,
    usdtCollateralStatus:report.balanceRead?.usdtAvailableBalanceStatus??"not_verified",
    openPositionCount:report.positionsRead?.openPositionCount??null,
    symbolFormat:report.leverageRead?.symbolFormat??"not_verified",
    symbolFormatProbes:report.leverageRead?.symbolFormatProbes?.map(x=>({
      symbol:x.symbol,status:x.status,httpStatus:x.httpStatus,
      apiErrorCode:x.apiErrorCode,apiErrorClass:x.apiErrorClass
    }))??[],
    allCoreLeverageVerified:report.leverageRead?.allCoreSymbolsVerified===true,
    symbolsWithUsdtFeeSamples:report.recentTradeHistory?.symbols?.filter(x=>x.feeSamples>0).length??0,
    incomeHistoryStatus:report.incomeHistory?.status??"not_verified",
    blockers:report.blockers??[],
    liveExecutionAllowed:report.executionReadiness?.liveExecutionAllowed??false,
    ordersSubmitted:report.safety?.ordersSubmitted??false,
    fundsMoved:report.safety?.fundsMoved??false
  },null,2));
  if(report.status==="CREDENTIAL_VARIABLES_MISSING") {
    throw new Error("tabdeal_fapi_signed_read_credentials_missing");
  }
  return {report,outputPath};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  runCli().catch(error=>{
    console.error("TABDEAL_FAPI_READ_ONLY_AUDIT_FAILED");
    console.error(String(error?.message||error).slice(0,180));
    process.exitCode=1;
  });
}

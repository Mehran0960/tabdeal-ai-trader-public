/**
 * Tabdeal Spot quote-asset denomination mapping.
 *
 * The exchange uses IRT for Iranian Toman on its Spot market payloads.
 * This is distinct from external data sources that publish Toman prices
 * which must be converted to canonical Rials (Toman × 10).
 */
export const TABDEAL_QUOTE_UNIT_BY_ASSET = Object.freeze({
  USDT: "USDT",
  BTC: "BTC",
  IRT: "TOMAN"
});

export function getTabdealQuoteUnit(quoteAsset) {
  const asset = String(quoteAsset ?? "").trim().toUpperCase();
  return TABDEAL_QUOTE_UNIT_BY_ASSET[asset] ?? "UNVERIFIED";
}

export function getTabdealQuoteUnitFromSymbol(symbol) {
  const pair = String(symbol ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,24}$/.test(pair)) return "UNVERIFIED";
  for (const quoteAsset of ["USDT", "IRT", "BTC"]) {
    if (pair.endsWith(quoteAsset) && pair.length > quoteAsset.length) {
      return getTabdealQuoteUnit(quoteAsset);
    }
  }
  return "UNVERIFIED";
}

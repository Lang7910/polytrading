import { createBinance } from "@/lib/market-data/binance";
import { createBybit } from "@/lib/market-data/bybit";
import { createOkx } from "@/lib/market-data/okx";
import type { MarketData } from "@/lib/market-data/types";
import type { Exchange, PriceSource, Product } from "@/lib/types";

export const EXCHANGES: Exchange[] = ["binance", "okx", "bybit"];
export const PRODUCTS: Product[] = ["spot", "perp"];
export const EXCHANGE_NAMES: Record<Exchange, string> = { binance: "Binance", okx: "OKX", bybit: "Bybit" };
export const PRICE_SOURCES = EXCHANGES.flatMap((exchange) =>
  PRODUCTS.map((product): PriceSource => `${exchange}-${product}`),
);

export function parseSource(source: PriceSource) {
  return source.split("-") as [Exchange, Product];
}

const FACTORIES = { binance: createBinance, okx: createOkx, bybit: createBybit };
const cache = new Map<PriceSource, MarketData>();

export function marketData(source: PriceSource): MarketData {
  let data = cache.get(source);
  if (!data) {
    const [exchange, product] = parseSource(source);
    data = FACTORIES[exchange](product);
    cache.set(source, data);
  }
  return data;
}

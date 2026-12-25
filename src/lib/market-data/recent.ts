import { marketData } from "@/lib/market-data";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import type { Asset, KlinePoint, PriceSource, Timeframe } from "@/lib/types";

/** Pages are requested a few at a time, since OKX needs twenty of them for two months. */
const PARALLEL = 10;

/** The latest `count` candles or slightly more, however many pages that takes; `skip` leaves out the newest ones. */
export async function fetchRecent(source: PriceSource, asset: Asset, timeframe: Timeframe, count: number, skip = 0) {
  const market = marketData(source);
  const candleMs = TIMEFRAME_SECONDS[timeframe] * 1000;
  const now = (Math.floor(Date.now() / candleMs) - skip) * candleMs;
  const total = Math.ceil(count / market.pageSize);
  const pages: KlinePoint[][] = [];
  for (let first = 0; first < total; first += PARALLEL) {
    const batch = Array.from({ length: Math.min(PARALLEL, total - first) }, (_, index) => {
      const startTime = now - ((total - first - index) * market.pageSize - 1) * candleMs;
      return market.fetchKlines(asset, timeframe, { startTime, endTime: startTime + market.pageSize * candleMs - 1 });
    });
    pages.push(...(await Promise.all(batch)));
  }
  return pages.flat();
}

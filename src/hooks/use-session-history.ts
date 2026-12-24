"use client";

import useSWR from "swr";
import { marketData } from "@/lib/market-data";
import type { Asset, KlinePoint, PriceSource } from "@/lib/types";

const CANDLES = 6000;
const CANDLE_MS = 15 * 60_000;
/** Pages are requested a few at a time, since OKX needs twenty of them. */
const PARALLEL = 10;

/** About two months of 15m candles, independent of the timeframe on the chart. */
async function loadHistory([, source, asset]: [string, PriceSource, Asset]): Promise<KlinePoint[]> {
  const market = marketData(source);
  const now = Math.floor(Date.now() / CANDLE_MS) * CANDLE_MS;
  const count = CANDLES / market.pageSize;
  const pages: KlinePoint[][] = [];
  for (let first = 0; first < count; first += PARALLEL) {
    const batch = Array.from({ length: Math.min(PARALLEL, count - first) }, (_, index) => {
      const startTime = now - ((count - first - index) * market.pageSize - 1) * CANDLE_MS;
      return market.fetchKlines(asset, "15m", { startTime, endTime: startTime + market.pageSize * CANDLE_MS - 1 });
    });
    pages.push(...(await Promise.all(batch)));
  }
  return pages.flat();
}

export function useSessionHistory(source: PriceSource, asset: Asset, enabled: boolean) {
  const { data, error } = useSWR<KlinePoint[], Error>(enabled ? ["session-history", source, asset] : null, loadHistory, {
    refreshInterval: 5 * 60_000,
    revalidateOnFocus: false,
  });
  return { candles: data ?? null, failed: Boolean(error) && !data };
}

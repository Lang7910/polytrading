"use client";

import useSWR from "swr";
import { fetchKlines, KLINE_PAGE } from "@/lib/binance";
import type { Asset, KlinePoint } from "@/lib/types";

const PAGES = 6;
const CANDLE_MS = 15 * 60_000;

/** About two months of 15m candles, independent of the timeframe on the chart. */
async function loadHistory([, asset]: [string, Asset]): Promise<KlinePoint[]> {
  const now = Math.floor(Date.now() / CANDLE_MS) * CANDLE_MS;
  const pages = await Promise.all(
    Array.from({ length: PAGES }, (_, index) => {
      const startTime = now - ((PAGES - index) * KLINE_PAGE - 1) * CANDLE_MS;
      return fetchKlines(asset, "15m", { startTime, endTime: startTime + KLINE_PAGE * CANDLE_MS - 1 });
    }),
  );
  return pages.flat();
}

export function useSessionHistory(asset: Asset, enabled: boolean) {
  const { data, error } = useSWR<KlinePoint[], Error>(enabled ? ["session-history", asset] : null, loadHistory, {
    refreshInterval: 5 * 60_000,
    revalidateOnFocus: false,
  });
  return { candles: data ?? null, failed: Boolean(error) && !data };
}

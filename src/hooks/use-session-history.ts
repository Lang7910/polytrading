"use client";

import useSWR from "swr";
import { fetchRecent } from "@/lib/market-data/recent";
import type { Asset, KlinePoint, PriceSource } from "@/lib/types";

/** About two months of 15m candles, independent of the timeframe on the chart. */
const CANDLES = 6000;

export function useSessionHistory(source: PriceSource, asset: Asset, enabled: boolean) {
  const { data, error } = useSWR<KlinePoint[], Error>(
    enabled ? ["session-history", source, asset] : null,
    () => fetchRecent(source, asset, "15m", CANDLES),
    { refreshInterval: 5 * 60_000, revalidateOnFocus: false },
  );
  return { candles: data ?? null, failed: Boolean(error) && !data };
}

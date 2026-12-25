"use client";

import { useMemo } from "react";
import useSWR from "swr";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import { fetchFeed } from "@/lib/fetch-feed";
import { fetchRecent } from "@/lib/market-data/recent";
import {
  CADENCE_SECONDS,
  HISTORY_WINDOWS,
  priceRecords,
  type DirectionalCadence,
  type OddsHistory,
} from "@/lib/odds-history";
import type { Asset, KlinePoint, PriceSource, Timeframe } from "@/lib/types";

/** Polymarket's longer windows follow New York time, so their edges fall between the candles of the same length. */
const CANDLES: Record<DirectionalCadence, Timeframe> = { "5m": "5m", "15m": "15m", "1h": "1h", "4h": "1h", "1d": "1h" };
/** Candles before the first window, to know how much price was moving then. */
const LEAD_WINDOWS = 24;

// Defined out here because SWR restarts its timer whenever it is given a new function.
const refreshInterval = (history?: OddsHistory) => (history?.isComplete ? 30_000 : 3_000);

/** Past odds of the up/down markets. The server reads them bit by bit, newest first. */
export function useOdds(asset: Asset, cadence: DirectionalCadence, enabled: boolean) {
  const { data, error } = useSWR<OddsHistory, Error>(
    enabled ? `/api/polymarket/history?asset=${asset}&cadence=${cadence}` : null,
    fetchFeed,
    { refreshInterval, dedupingInterval: 2_000, errorRetryInterval: 10_000 },
  );
  return {
    records: data?.records ?? null,
    progress: data && !data.isComplete ? { done: data.records.length, total: data.expected } : null,
    error: error?.message ?? null,
  };
}

/** Past odds of the up/down markets joined with what price did, or null until both have arrived. */
export function useOddsHistory(source: PriceSource, asset: Asset, cadence: DirectionalCadence, enabled: boolean) {
  const odds = useOdds(asset, cadence, enabled);

  const seconds = CADENCE_SECONDS[cadence];
  const timeframe = CANDLES[cadence];
  const candleSeconds = TIMEFRAME_SECONDS[timeframe];
  const prices = useSWR<KlinePoint[], Error>(
    enabled ? ["odds-history-prices", source, asset, cadence] : null,
    () => fetchRecent(source, asset, timeframe, ((HISTORY_WINDOWS[cadence] + LEAD_WINDOWS) * seconds) / candleSeconds),
    { refreshInterval: 60_000, revalidateOnFocus: false },
  );

  const records = useMemo(
    () => (odds.records && prices.data ? priceRecords(odds.records, seconds, prices.data, candleSeconds) : null),
    [candleSeconds, odds.records, prices.data, seconds],
  );
  return {
    records,
    progress: odds.progress,
    error: odds.error ?? prices.error?.message ?? null,
  };
}

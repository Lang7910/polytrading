"use client";

import { useEffect, useMemo } from "react";
import useSWR from "swr";
import { mergeCandles } from "@/lib/candles";
import { TIMEFRAME_SECONDS, TIMEFRAMES } from "@/lib/constants";
import { marketData } from "@/lib/market-data";
import { fetchRecent } from "@/lib/market-data/recent";
import type { Asset, KlinePoint, PriceSource, Timeframe } from "@/lib/types";

/** Enough past to find look-alikes in, and few enough requests for OKX, which needs 34. */
const CANDLES = 10_000;
/** Read first, so that there is something to show while the rest arrives. */
const FIRST = 3_000;

type Key = [name: string, source: PriceSource, asset: Asset, timeframe: Timeframe];

// Defined out here because SWR restarts its timer whenever it is given a new function. The newest page is
// read again when a candle closes; the exchanges get a few seconds to finish it.
const REFRESH = Object.fromEntries(
  TIMEFRAMES.map((timeframe) => {
    const candleMs = TIMEFRAME_SECONDS[timeframe] * 1000;
    return [timeframe, () => candleMs - (Date.now() % candleMs) + 3_000];
  }),
) as Record<Timeframe, () => number>;

/** The last candle is still running, unless the exchange is slow to open the next one. */
function onlyClosed(candles: KlinePoint[], timeframe: Timeframe) {
  const now = Date.now() / 1000;
  return candles.filter(({ time }) => time + TIMEFRAME_SECONDS[timeframe] <= now);
}

const loadFirst = async ([, source, asset, timeframe]: Key) =>
  onlyClosed(await fetchRecent(source, asset, timeframe, FIRST), timeframe);
const loadOlder = ([, source, asset, timeframe]: Key) => fetchRecent(source, asset, timeframe, CANDLES - FIRST, FIRST);
const loadNewest = async ([, source, asset, timeframe]: Key) =>
  onlyClosed(await marketData(source).fetchKlines(asset, timeframe), timeframe);

/**
 * The last ten thousand closed candles, or as many as there are. Null until the newest of them have
 * loaded; `isComplete` once the older ones have joined them.
 */
export function useHistory(source: PriceSource, asset: Asset, timeframe: Timeframe, enabled: boolean) {
  const options = { revalidateOnFocus: false, errorRetryInterval: 10_000 };
  const key = (name: string, isWanted: boolean): Key | null => (isWanted ? [name, source, asset, timeframe] : null);
  const once = { ...options, revalidateIfStale: false };
  const first = useSWR<KlinePoint[], Error, Key | null>(key("history", enabled), loadFirst, once);
  const hasFirst = enabled && first.data !== undefined;
  const older = useSWR<KlinePoint[], Error, Key | null>(key("history-older", hasFirst), loadOlder, once);
  const newest = useSWR<KlinePoint[], Error, Key | null>(key("history-newest", hasFirst), loadNewest, {
    ...options,
    refreshInterval: REFRESH[timeframe],
  });

  // After a long sleep the newest page no longer reaches the rest.
  const lastLoaded = first.data?.at(-1)?.time;
  const firstNew = newest.data?.[0]?.time;
  const hasHole =
    lastLoaded !== undefined && firstNew !== undefined && firstNew - lastLoaded > TIMEFRAME_SECONDS[timeframe];
  const { mutate: reloadFirst } = first;
  const { mutate: reloadOlder } = older;
  useEffect(() => {
    if (hasHole) void Promise.all([reloadFirst(), reloadOlder()]);
  }, [hasHole, reloadFirst, reloadOlder]);

  const candles = useMemo(
    () =>
      first.data ? mergeCandles(mergeCandles(older.data ?? [], first.data), hasHole ? [] : (newest.data ?? [])) : null,
    [first.data, hasHole, newest.data, older.data],
  );
  return { candles, isComplete: older.data !== undefined, error: first.error?.message ?? null };
}

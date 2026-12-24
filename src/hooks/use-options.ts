"use client";

import useSWR from "swr";
import { fetchFeed } from "@/lib/fetch-feed";
import { marketData } from "@/lib/market-data";
import { realizedVolatility, type OptionFeed } from "@/lib/options";
import type { Asset, PriceSource } from "@/lib/types";

/**
 * An exchange that is still loading is worth coming back for sooner. Defined out here because SWR
 * restarts its timer whenever it is given a new function, and prices render this hook many times a second.
 */
const refreshInterval = (feed?: OptionFeed) =>
  feed?.venues.some(({ status }) => status === "connecting") ? 4_000 : 15_000;

export function useOptions(asset: Asset) {
  const { data, error, isLoading } = useSWR<OptionFeed, Error>(`/api/options?asset=${asset}`, fetchFeed, {
    refreshInterval,
    dedupingInterval: 3_000,
    errorRetryInterval: 10_000,
  });
  return { feed: data ?? null, error: error?.message ?? null, isLoading };
}

const RV_DAYS = 30;

async function loadRealized([, source, asset]: [string, PriceSource, Asset]) {
  const candles = await marketData(source).fetchKlines(asset, "1d");
  // The last candle is today's and still moving.
  return realizedVolatility(candles.slice(-RV_DAYS - 2, -1).map((candle) => candle.close));
}

/** Volatility of the last 30 completed daily candles. */
export function useRealizedVolatility(source: PriceSource, asset: Asset) {
  const { data } = useSWR(["realized-volatility", source, asset], loadRealized, {
    refreshInterval: 30 * 60_000,
    revalidateOnFocus: false,
  });
  return data ?? null;
}

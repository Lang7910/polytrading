"use client";

import useSWR from "swr";
import { fetchFeed } from "@/lib/fetch-feed";
import type { Asset, PredictionEvent, PredictionFeed } from "@/lib/types";

const NO_EVENTS: PredictionEvent[] = [];

export function usePredictions(asset: Asset) {
  const { data, error, isLoading } = useSWR<PredictionFeed, Error>(`/api/polymarket/markets?asset=${asset}`, fetchFeed, {
    refreshInterval: 15_000,
    dedupingInterval: 5_000,
    errorRetryInterval: 10_000,
  });
  return { events: data?.events ?? NO_EVENTS, fetchedAt: data?.fetchedAt ?? null, error: error?.message ?? null, isLoading };
}

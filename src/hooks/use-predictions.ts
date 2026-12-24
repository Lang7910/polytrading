"use client";

import useSWR from "swr";
import type { Asset, PredictionEvent, PredictionFeed } from "@/lib/types";

const NO_EVENTS: PredictionEvent[] = [];

async function load(url: string): Promise<PredictionFeed> {
  const response = await fetch(url, { cache: "no-store" });
  const payload = (await response.json()) as PredictionFeed & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
  return payload;
}

export function usePredictions(asset: Asset) {
  const { data, error, isLoading } = useSWR<PredictionFeed, Error>(`/api/polymarket/markets?asset=${asset}`, load, {
    refreshInterval: 15_000,
    dedupingInterval: 5_000,
    errorRetryInterval: 10_000,
  });
  return { events: data?.events ?? NO_EVENTS, fetchedAt: data?.fetchedAt ?? null, error: error?.message ?? null, isLoading };
}

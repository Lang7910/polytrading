"use client";

import { useMemo } from "react";
import useSWR from "swr";
import { fetchRecent } from "@/lib/market-data/recent";
import { forecastHours, forecastSpans, HISTORY, HOUR, pastForecasts, toSeries, trackRecord } from "@/lib/storm";
import { STORM_MODEL } from "@/lib/storm-model";
import type { Asset, KlinePoint, PriceSource } from "@/lib/types";

/** Two months to judge the forecasts by, on top of the month that each of them looks back on. */
const JUDGED = 60 * 24;

// Defined out here because SWR restarts its timer whenever it is given a new function. The forecast
// changes when an hourly candle closes; the exchanges get a few seconds to finish it.
const refreshInterval = () => HOUR * 1000 - (Date.now() % (HOUR * 1000)) + 4_000;

async function loadClosed([, source, asset]: [string, PriceSource, Asset]): Promise<KlinePoint[]> {
  const candles = await fetchRecent(source, asset, "1h", JUDGED + HISTORY + 48);
  // The last candle is still running, unless the exchange is slow to open the next one.
  return candles.filter(({ time }) => (time + HOUR) * 1000 <= Date.now());
}

export function useStorm(source: PriceSource, asset: Asset, enabled: boolean) {
  const { data, error } = useSWR<KlinePoint[], Error>(enabled ? ["storm", source, asset] : null, loadClosed, {
    refreshInterval,
    revalidateOnFocus: false,
    errorRetryInterval: 10_000,
  });

  const storm = useMemo(() => {
    const closed = data ?? [];
    if (closed.length < HISTORY + 48) return null;
    const series = toSeries(closed);
    const past = pastForecasts(series, STORM_MODEL, JUDGED);
    return {
      series,
      past,
      spans: forecastSpans(series, STORM_MODEL),
      hours: forecastHours(series, STORM_MODEL),
      record: trackRecord(past),
    };
  }, [data]);
  return { storm, error: error?.message ?? null, isShort: Boolean(data) && !storm };
}

export type Storm = NonNullable<ReturnType<typeof useStorm>["storm"]>;

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { mergeCandles } from "@/lib/candles";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import { marketData } from "@/lib/market-data";
import { openSocket } from "@/lib/socket";
import type { Asset, ConnectionStatus, KlinePoint, PriceSource, Timeframe } from "@/lib/types";

const POLL_MS = 15_000;
const MAX_CANDLES = 20_000;
const MAX_REMEMBERED = 1000;
const NO_CANDLES: KlinePoint[] = [];

/** Charts viewed earlier in this visit, shown at once on return while the missing candles load. */
const recent = new Map<string, KlinePoint[]>();

interface KlineState {
  key: string;
  candles: KlinePoint[];
  failed: boolean;
}

export function useKlines(source: PriceSource, asset: Asset, timeframe: Timeframe) {
  const key = `${source}:${asset}-${timeframe}`;
  const [state, setState] = useState<KlineState>({ key, candles: NO_CANDLES, failed: false });
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const candlesRef = useRef<{ key: string; candles: KlinePoint[] }>({ key, candles: NO_CANDLES });
  const olderRef = useRef<{ key: string; loading: boolean; exhausted: boolean }>({ key, loading: false, exhausted: false });

  const merge = useCallback((target: string, points: KlinePoint[]) => {
    const current = candlesRef.current.key === target ? candlesRef.current.candles : NO_CANDLES;
    const candles = mergeCandles(current, points);
    candlesRef.current = { key: target, candles };
    setState({ key: target, candles, failed: false });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const interval = TIMEFRAME_SECONDS[timeframe];
    const market = marketData(source);
    const stream = market.klineStream(asset, timeframe);
    let live = false;
    let syncing = false;

    candlesRef.current = { key, candles: recent.get(key) ?? NO_CANDLES };
    olderRef.current = { key, loading: false, exhausted: false };

    /** First load, and afterwards everything since the last candle we hold, so an outage leaves no gap. */
    async function sync() {
      if (syncing) return;
      syncing = true;
      try {
        const last = candlesRef.current.candles.at(-1);
        const points = await market.fetchKlines(asset, timeframe, last ? { startTime: last.time * 1000 } : {}, controller.signal);
        // More was missed than fits one page: start over instead of keeping a hole.
        if (last && points.length === market.pageSize) {
          candlesRef.current = { key, candles: NO_CANDLES };
          syncing = false;
          await sync();
          return;
        }
        merge(key, points);
      } catch {
        if (controller.signal.aborted) return;
        const { candles } = candlesRef.current;
        setState({ key, candles, failed: candles.length === 0 });
      } finally {
        syncing = false;
      }
    }

    void sync();

    const close = openSocket({
      urls: stream.urls,
      ping: stream.ping,
      onOpen: (send) => stream.subscribe && send(JSON.stringify(stream.subscribe)),
      onStatus: (next) => {
        live = next === "live";
        setStatus(next);
        if (live) void sync();
      },
      onMessage: (message) => {
        const last = candlesRef.current.candles.at(-1);
        const parsed = stream.parse(message);
        if (!last || !parsed) return;
        const points = parsed.filter((point) => point.time >= last.time);
        if (points.length === 0) return;
        if (points[0].time - last.time > interval) void sync();
        else merge(key, points);
      },
    });

    const poll = window.setInterval(() => {
      if (!live || candlesRef.current.candles.length === 0) void sync();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      recent.set(key, candlesRef.current.candles.slice(-MAX_REMEMBERED));
      controller.abort();
      close();
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [asset, key, merge, source, timeframe]);

  const loadOlder = useCallback(async () => {
    const older = olderRef.current;
    const first = candlesRef.current.candles[0];
    if (!first || older.key !== key || older.loading || older.exhausted) return;
    if (candlesRef.current.candles.length >= MAX_CANDLES) return;
    older.loading = true;
    const market = marketData(source);
    try {
      const points = await market.fetchKlines(asset, timeframe, { endTime: first.time * 1000 - 1 });
      older.exhausted = points.length < market.pageSize;
      if (candlesRef.current.key === key) merge(key, points);
    } catch {
      // The next scroll to the left edge tries again.
    } finally {
      older.loading = false;
    }
  }, [asset, key, merge, source, timeframe]);

  const isCurrent = state.key === key;
  return {
    candles: isCurrent ? state.candles : (recent.get(key) ?? NO_CANDLES),
    failed: isCurrent && state.failed,
    status,
    loadOlder,
  };
}

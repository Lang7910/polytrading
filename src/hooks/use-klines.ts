"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchKlines, KLINE_PAGE, streamUrls } from "@/lib/binance";
import { mergeCandles } from "@/lib/candles";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import { openSocket } from "@/lib/socket";
import type { Asset, ConnectionStatus, KlinePoint, Timeframe } from "@/lib/types";

const POLL_MS = 15_000;
const MAX_CANDLES = 20_000;
const NO_CANDLES: KlinePoint[] = [];

/** Charts viewed earlier in this visit, shown at once on return while the missing candles load. */
const recent = new Map<string, KlinePoint[]>();

interface KlineState {
  key: string;
  candles: KlinePoint[];
  failed: boolean;
}

interface KlineMessage {
  data?: { k?: { t: number; o: string; h: string; l: string; c: string; v: string } };
}

export function useKlines(asset: Asset, timeframe: Timeframe) {
  const key = `${asset}-${timeframe}`;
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
        const points = await fetchKlines(asset, timeframe, last ? { startTime: last.time * 1000 } : {}, controller.signal);
        // More was missed than fits one page: start over instead of keeping a hole.
        if (last && points.length === KLINE_PAGE) {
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
      urls: streamUrls([`${asset.toLowerCase()}usdt@kline_${timeframe}`]),
      onStatus: (next) => {
        live = next === "live";
        setStatus(next);
        if (live) void sync();
      },
      onMessage: (message) => {
        const kline = (message as KlineMessage).data?.k;
        const last = candlesRef.current.candles.at(-1);
        if (!kline || !last) return;
        const time = kline.t / 1000;
        if (time < last.time) return;
        if (time - last.time > interval) {
          void sync();
          return;
        }
        merge(key, [
          {
            time,
            open: Number(kline.o),
            high: Number(kline.h),
            low: Number(kline.l),
            close: Number(kline.c),
            volume: Number(kline.v),
          },
        ]);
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
      recent.set(key, candlesRef.current.candles.slice(-KLINE_PAGE));
      controller.abort();
      close();
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [asset, key, merge, timeframe]);

  const loadOlder = useCallback(async () => {
    const older = olderRef.current;
    const first = candlesRef.current.candles[0];
    if (!first || older.key !== key || older.loading || older.exhausted) return;
    if (candlesRef.current.candles.length >= MAX_CANDLES) return;
    older.loading = true;
    try {
      const points = await fetchKlines(asset, timeframe, { endTime: first.time * 1000 - 1 });
      older.exhausted = points.length < KLINE_PAGE;
      if (candlesRef.current.key === key) merge(key, points);
    } catch {
      // The next scroll to the left edge tries again.
    } finally {
      older.loading = false;
    }
  }, [asset, key, merge, timeframe]);

  const isCurrent = state.key === key;
  return {
    candles: isCurrent ? state.candles : (recent.get(key) ?? NO_CANDLES),
    failed: isCurrent && state.failed,
    status,
    loadOlder,
  };
}

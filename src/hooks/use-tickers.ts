"use client";

import { useEffect, useState } from "react";
import { fetchTickers, streamUrls, toTicker, type Ticker } from "@/lib/binance";
import { ASSETS } from "@/lib/constants";
import { openSocket } from "@/lib/socket";
import type { Asset } from "@/lib/types";

interface MiniTickerMessage {
  data?: { s?: string; c?: string; o?: string };
}

const FLUSH_MS = 500;

export function useTickers() {
  const [tickers, setTickers] = useState<Partial<Record<Asset, Ticker>>>({});

  useEffect(() => {
    const controller = new AbortController();
    // One message per symbol per second; gather them into a single render.
    let pending: Partial<Record<Asset, Ticker>> = {};
    const flush = window.setInterval(() => {
      if (Object.keys(pending).length === 0) return;
      const batch = pending;
      pending = {};
      setTickers((previous) => ({ ...previous, ...batch }));
    }, FLUSH_MS);

    fetchTickers(ASSETS, controller.signal)
      .then((initial) => setTickers((live) => ({ ...initial, ...live })))
      .catch(() => undefined); // The stream fills these in.

    const close = openSocket({
      urls: streamUrls(ASSETS.map((asset) => `${asset.toLowerCase()}usdt@miniTicker`)),
      onMessage: (message) => {
        const { s, c, o } = (message as MiniTickerMessage).data ?? {};
        const asset = s?.replace(/USDT$/, "") as Asset | undefined;
        if (!asset || !ASSETS.includes(asset)) return;
        pending[asset] = toTicker(Number(o), Number(c));
      },
    });
    return () => {
      controller.abort();
      window.clearInterval(flush);
      close();
    };
  }, []);

  return tickers;
}

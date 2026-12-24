"use client";

import { useEffect, useState } from "react";
import { ASSETS } from "@/lib/constants";
import { marketData } from "@/lib/market-data";
import type { TickerMap } from "@/lib/market-data/types";
import { openSocket } from "@/lib/socket";
import type { PriceSource } from "@/lib/types";

const FLUSH_MS = 500;
const NO_TICKERS: TickerMap = {};

export function useTickers(source: PriceSource) {
  const [state, setState] = useState({ source, tickers: NO_TICKERS });

  useEffect(() => {
    const controller = new AbortController();
    const market = marketData(source);
    const stream = market.tickerStream(ASSETS);
    const update = (change: (current: TickerMap) => TickerMap) =>
      setState((previous) => ({ source, tickers: change(previous.source === source ? previous.tickers : NO_TICKERS) }));

    // Several messages per symbol per second; gather them into a single render.
    let pending: TickerMap = {};
    const flush = window.setInterval(() => {
      if (Object.keys(pending).length === 0) return;
      const batch = pending;
      pending = {};
      update((current) => ({ ...current, ...batch }));
    }, FLUSH_MS);

    market
      .fetchTickers(ASSETS, controller.signal)
      .then((initial) => update((live) => ({ ...initial, ...live })))
      .catch(() => undefined); // The stream fills these in.

    const close = openSocket({
      urls: stream.urls,
      ping: stream.ping,
      onOpen: (send) => stream.subscribe && send(JSON.stringify(stream.subscribe)),
      onMessage: (message) => {
        const tickers = stream.parse(message);
        if (tickers) pending = { ...pending, ...tickers };
      },
    });
    return () => {
      controller.abort();
      window.clearInterval(flush);
      close();
    };
  }, [source]);

  return state.source === source ? state.tickers : NO_TICKERS;
}

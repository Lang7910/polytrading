"use client";

import { useEffect, useState } from "react";
import { openSocket } from "@/lib/socket";
import type { ConnectionStatus, Quote } from "@/lib/types";

const STREAM_URL = process.env.NEXT_PUBLIC_POLYMARKET_WS_URL || "wss://ws-subscriptions-clob.polymarket.com/ws/market";
const POLL_MS = 10_000;
/** Books move many times a second; the eye does not need that. */
const FLUSH_MS = 400;

export type QuoteMap = Record<string, Quote>;

interface ClobMessage {
  event_type?: string;
  asset_id?: string;
  best_bid?: string;
  best_ask?: string;
  bids?: Array<{ price: string }>;
  asks?: Array<{ price: string }>;
}

function toPrice(value: string | number | undefined) {
  const price = Number(value);
  return price > 0 && price < 1 ? price : undefined;
}

function readQuote(message: ClobMessage): Quote | null {
  if (message.event_type === "best_bid_ask") {
    return { bid: toPrice(message.best_bid), ask: toPrice(message.best_ask) };
  }
  if (message.event_type === "book") {
    const bids = (message.bids ?? []).map((level) => Number(level.price));
    const asks = (message.asks ?? []).map((level) => Number(level.price));
    return {
      bid: bids.length > 0 ? toPrice(Math.max(...bids)) : undefined,
      ask: asks.length > 0 ? toPrice(Math.min(...asks)) : undefined,
    };
  }
  return null;
}

/** Streams best bid/ask for the given tokens, and polls our own API while the stream is down. */
export function useLiveQuotes(tokens: string[]) {
  const [quotes, setQuotes] = useState<QuoteMap>({});
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const tokenKey = Array.from(new Set(tokens)).sort().join(",");

  useEffect(() => {
    if (!tokenKey) return;
    const tokenIds = tokenKey.split(",");
    const wanted = new Set(tokenIds);
    let pending: QuoteMap = {};
    let live = false;

    const flush = window.setInterval(() => {
      if (Object.keys(pending).length === 0) return;
      const batch = pending;
      pending = {};
      // Forget tokens nobody asks for any more; windows expire every five minutes.
      setQuotes((previous) => ({
        ...Object.fromEntries(Object.entries(previous).filter(([id]) => wanted.has(id))),
        ...batch,
      }));
    }, FLUSH_MS);

    async function poll() {
      if (live || document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/polymarket/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tokenIds }),
        });
        if (response.ok && !live) Object.assign(pending, ((await response.json()) as { quotes: QuoteMap }).quotes);
      } catch {
        // Gamma's own bid/ask stays on screen.
      }
    }
    const polling = window.setInterval(poll, POLL_MS);

    const close = openSocket({
      urls: [STREAM_URL],
      ping: "PING",
      onStatus: (next) => {
        live = next === "live";
        setStatus(next);
      },
      onOpen: (send) => send(JSON.stringify({ type: "market", assets_ids: tokenIds, custom_feature_enabled: true })),
      onMessage: (data) => {
        for (const message of (Array.isArray(data) ? data : [data]) as ClobMessage[]) {
          const quote = message.asset_id && wanted.has(message.asset_id) ? readQuote(message) : null;
          if (quote) pending[message.asset_id!] = quote;
        }
      },
    });

    return () => {
      close();
      window.clearInterval(flush);
      window.clearInterval(polling);
    };
  }, [tokenKey]);

  return { quotes, status };
}

import { NextResponse } from "next/server";
import type { Quote } from "@/lib/types";

/** Polling fallback for browsers that cannot hold Polymarket's WebSocket open. */

const CLOB_URL = (process.env.POLYMARKET_CLOB_URL || "https://clob.polymarket.com")
  .replace(/[`'"]/g, "")
  .trim()
  .replace(/\/+$/, "");

const TIMEOUT_MS = 10_000;
const MAX_TOKENS = 200;

function toPrice(value: unknown) {
  const price = Number(value);
  return value !== undefined && price > 0 && price < 1 ? price : undefined;
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { tokenIds?: unknown } | null;
  const tokenIds = Array.from(
    new Set(
      (Array.isArray(body?.tokenIds) ? body.tokenIds : []).filter(
        (item): item is string => typeof item === "string" && /^\d{1,80}$/.test(item),
      ),
    ),
  ).slice(0, MAX_TOKENS);
  if (tokenIds.length === 0) {
    return NextResponse.json({ error: "no_tokens" }, { status: 400 });
  }

  try {
    const response = await fetch(`${CLOB_URL}/prices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tokenIds.flatMap((id) => [{ token_id: id, side: "BUY" }, { token_id: id, side: "SELL" }])),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`CLOB responded ${response.status}`);
    const prices = (await response.json()) as Record<string, { BUY?: string; SELL?: string }>;
    // CLOB sides name the resting order: BUY is the best bid, SELL is the best ask.
    const quotes: Record<string, Quote> = {};
    for (const [id, price] of Object.entries(prices)) {
      quotes[id] = { bid: toPrice(price.BUY), ask: toPrice(price.SELL) };
    }
    return NextResponse.json({ quotes });
  } catch (error) {
    const message = error instanceof Error ? error.message : "CLOB is unreachable";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

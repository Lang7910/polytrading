import { after, NextResponse } from "next/server";
import { ASSETS } from "@/lib/constants";
import { createFeedCache } from "@/lib/feed-cache";
import { feedResponse } from "@/lib/feed-response";
import {
  parseBybit,
  parseDeribit,
  parseOkx,
  type BybitTicker,
  type DeribitSummary,
  type OkxInterest,
  type OkxSummary,
  type OkxTicker,
  type VenueData,
} from "@/lib/option-venues";
import { groupQuotes, VENUES, type OptionFeed, type OptionVenue } from "@/lib/options";
import type { Asset } from "@/lib/types";

const TIMEOUT_MS = 20_000;
/** An exchange slower than this joins the next refresh instead of holding back the others. */
const GRACE_MS = 4_000;
/** Quotes older than this mark their exchange as not answering. */
const LATE_MS = 45_000;
/** How long an exchange that stops answering keeps its last quotes on screen. */
const KEEP_MS = 2 * 60_000;

/** Exchanges that list options on each coin. */
const LISTED: Record<Asset, OptionVenue[]> = {
  BTC: ["deribit", "deribit-usdc", "bybit", "okx"],
  ETH: ["deribit", "deribit-usdc", "bybit", "okx"],
  SOL: ["deribit-usdc", "bybit"],
  XRP: ["deribit-usdc", "bybit"],
  DOGE: ["bybit"],
  BNB: [],
};

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${new URL(url).host} responded ${response.status}`);
  return (await response.json()) as T;
}

async function deribit(currency: string) {
  const url = `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${currency}&kind=option`;
  return (await json<{ result: DeribitSummary[] }>(url)).result;
}

/** One large reply that covers every coin, so coins asked for at the same time share it. */
let usdcRequest: Promise<DeribitSummary[]> | null = null;
function deribitUsdc() {
  usdcRequest ??= deribit("USDC").finally(() => (usdcRequest = null));
  return usdcRequest;
}

async function okx<T>(path: string) {
  const reply = await json<{ code: string; msg: string; data: T[] }>(`https://www.okx.com/api/v5/${path}`);
  if (reply.code !== "0") throw new Error(`OKX: ${reply.msg || reply.code}`);
  return reply.data;
}

const LOADERS: Record<OptionVenue, (asset: Asset) => Promise<VenueData>> = {
  deribit: async (asset) => parseDeribit(await deribit(asset), asset),
  "deribit-usdc": async (asset) => parseDeribit(await deribitUsdc(), `${asset}_USDC`),
  async bybit(asset) {
    const url = `https://api.bybit.com/v5/market/tickers?category=option&baseCoin=${asset}`;
    const reply = await json<{ retCode: number; retMsg: string; result: { list: BybitTicker[] } }>(url);
    if (reply.retCode !== 0) throw new Error(`Bybit: ${reply.retMsg}`);
    return parseBybit(reply.result.list);
  },
  async okx(asset) {
    const family = `${asset}-USD`;
    const [tickers, summaries, interest, index] = await Promise.all([
      okx<OkxTicker>(`market/tickers?instType=OPTION&instFamily=${family}`),
      okx<OkxSummary>(`public/opt-summary?instFamily=${family}`),
      okx<OkxInterest>(`public/open-interest?instType=OPTION&instFamily=${family}`),
      okx<{ idxPx: string }>(`market/index-tickers?instId=${family}`),
    ]);
    return parseOkx(tickers, summaries, interest, Number(index[0].idxPx));
  },
};

const lastGood = new Map<string, { at: number; data: VenueData }>();
const inFlight = new Map<string, Promise<void>>();

/** Brings `lastGood` up to date. Rejects if the exchange has nothing to offer. */
function refreshVenue(asset: Asset, venue: OptionVenue): Promise<void> {
  const key = `${asset}:${venue}`;
  const running = inFlight.get(key);
  if (running) return running;
  const request = LOADERS[venue](asset)
    .then((data) => {
      if (data.quotes.length === 0) throw new Error("no options returned");
      lastGood.set(key, { at: Date.now(), data });
    })
    .catch((error) => {
      console.error(`options: ${key}:`, error instanceof Error ? error.message : error);
      throw error;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

async function loadFeed(asset: Asset): Promise<OptionFeed> {
  const requests = LISTED[asset].map((venue) => refreshVenue(asset, venue));
  if (requests.length > 0) {
    await Promise.race([Promise.allSettled(requests), new Promise((resolve) => setTimeout(resolve, GRACE_MS))]);
  }
  const recent = () =>
    LISTED[asset].map((venue) => {
      const kept = lastGood.get(`${asset}:${venue}`);
      return { venue, kept: kept && Date.now() - kept.at < KEEP_MS ? kept : null };
    });
  // With nothing to show yet, the first exchange to answer will do.
  if (requests.length > 0 && recent().every(({ kept }) => !kept)) {
    await Promise.any(requests).catch(() => {
      throw new Error("No options exchange is reachable");
    });
  }

  const now = Date.now();
  const venues = recent();
  return {
    asset,
    indexes: Object.fromEntries(
      venues.flatMap(({ venue, kept }) => (kept?.data.spot ? [[venue, kept.data.spot]] : [])),
    ),
    venues: VENUES.flatMap((venue) => {
      const item = venues.find((candidate) => candidate.venue === venue);
      if (!item) return [];
      if (item.kept && now - item.kept.at < LATE_MS) return { venue, status: "live" as const };
      return { venue, status: inFlight.has(`${asset}:${venue}`) ? ("connecting" as const) : ("offline" as const) };
    }),
    expiries: groupQuotes(venues.flatMap(({ kept }) => kept?.data.quotes ?? []).filter((quote) => quote.endTime > now)),
    fetchedAt: now,
  };
}

// Pages poll every 15 seconds: that should fetch new quotes, not hand out those of the previous poll.
const feeds = createFeedCache<Asset, OptionFeed>(loadFeed, {
  freshMs: 8_000,
  staleMs: (feed) => (feed.venues.some(({ status }) => status === "connecting") ? 3_000 : 12_000),
});

export async function GET(request: Request) {
  const asset = new URL(request.url).searchParams.get("asset")?.toUpperCase() as Asset;
  if (!ASSETS.includes(asset)) return NextResponse.json({ error: "unknown_asset" }, { status: 400 });
  try {
    return feedResponse(request, await feeds.get(asset, after));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Options are unavailable";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

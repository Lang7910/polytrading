import { after, NextResponse } from "next/server";
import { ASSETS } from "@/lib/constants";
import { createFeedCache } from "@/lib/feed-cache";
import { feedResponse } from "@/lib/feed-response";
import { parseEvent, type GammaEvent } from "@/lib/gamma";
import { gamma, isGammaEnabled, loadSeries, type Series } from "@/lib/gamma-client";
import type { Asset, PredictionEvent, PredictionFeed } from "@/lib/types";

/** Younger than this is served as is. */
const FRESH_MS = 10_000;
/** Younger than this is served immediately while a refresh runs behind it. */
const STALE_MS = 2 * 60_000;

const eventCache = new Map<string, PredictionEvent[]>();

/** Enough upcoming events for the panel and the cone, and no more: each one is ~40 kB upstream. */
function eventLimit({ kind, cadence }: Series) {
  if (kind === "directional") return 4;
  if (kind === "hit") return 3;
  return cadence === "1w" ? 7 : 2;
}

/** One failing series keeps its last known events instead of taking the whole feed down. */
async function loadEvents(series: Series): Promise<{ ok: boolean; events: PredictionEvent[] }> {
  const now = Date.now();
  try {
    const params = new URLSearchParams({
      series_id: series.id,
      active: "true",
      closed: "false",
      order: "endDate",
      ascending: "true",
      end_date_min: new Date(now).toISOString(),
      limit: String(eventLimit(series)),
    });
    const payload = await gamma<GammaEvent>(`/events?${params}`);
    const type = { kind: series.kind, cadence: series.cadence };
    const events = payload.flatMap((event) => parseEvent(event, type, now) ?? []);
    eventCache.set(series.id, events);
    return { ok: true, events };
  } catch {
    return { ok: false, events: (eventCache.get(series.id) ?? []).filter((event) => event.endTime > now) };
  }
}

const feeds = createFeedCache<Asset, PredictionFeed>(
  async (asset) => {
    const results = await Promise.all((await loadSeries(asset)).map(loadEvents));
    if (!results.some((result) => result.ok)) throw new Error("Gamma is unreachable");
    return {
      asset,
      events: results.flatMap((result) => result.events).sort((a, b) => a.endTime - b.endTime),
      fetchedAt: Date.now(),
    };
  },
  { freshMs: FRESH_MS, staleMs: STALE_MS },
);

export async function GET(request: Request) {
  const asset = new URL(request.url).searchParams.get("asset")?.toUpperCase() as Asset;
  if (!ASSETS.includes(asset)) {
    return NextResponse.json({ error: "unknown_asset" }, { status: 400 });
  }
  if (!isGammaEnabled) {
    return NextResponse.json({ error: "gamma_disabled" }, { status: 503 });
  }

  try {
    return feedResponse(request, await feeds.get(asset, after));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gamma is unreachable";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

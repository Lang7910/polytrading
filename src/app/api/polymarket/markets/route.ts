import { after, NextResponse } from "next/server";
import { ASSETS } from "@/lib/constants";
import { classifySeries, parseEvent, seriesSlugs, type GammaEvent, type GammaSeries } from "@/lib/gamma";
import type { Asset, Cadence, EventKind, PredictionEvent, PredictionFeed } from "@/lib/types";

const GAMMA_URL = (process.env.NEXT_PUBLIC_POLYMARKET_GAMMA_URL || "https://gamma-api.polymarket.com")
  .replace(/[`'"]/g, "")
  .trim()
  .replace(/\/+$/, "");

const TIMEOUT_MS = 12_000;
/** Younger than this is served as is. */
const FRESH_MS = 10_000;
/** Younger than this is served immediately while a refresh runs behind it. */
const STALE_MS = 2 * 60_000;
/** Series are created a few times a year. */
const SERIES_TTL_MS = 6 * 60 * 60_000;

interface Series {
  id: string;
  kind: EventKind;
  cadence: Cadence;
}

const seriesCache = new Map<Asset, { at: number; series: Series[] }>();
const eventCache = new Map<string, PredictionEvent[]>();
const feedCache = new Map<Asset, PredictionFeed>();
const inFlight = new Map<Asset, Promise<PredictionFeed>>();

async function gamma<T>(path: string): Promise<T[]> {
  const response = await fetch(`${GAMMA_URL}${path}`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Gamma responded ${response.status}`);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error("Gamma returned an unexpected payload");
  return payload as T[];
}

async function loadSeries(asset: Asset): Promise<Series[]> {
  const cached = seriesCache.get(asset);
  if (cached && Date.now() - cached.at < SERIES_TTL_MS) return cached.series;
  const query = seriesSlugs(asset).map((slug) => `slug=${slug}`).join("&");
  try {
    const payload = await gamma<GammaSeries>(`/series?${query}&exclude_events=true&limit=100`);
    const series = payload.flatMap((item) => {
      const type = classifySeries(item.slug ?? "");
      return type && item.id !== undefined ? [{ id: String(item.id), ...type }] : [];
    });
    if (series.length === 0) throw new Error("Gamma listed no series");
    seriesCache.set(asset, { at: Date.now(), series });
    return series;
  } catch (error) {
    if (cached) return cached.series;
    throw error;
  }
}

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

function refresh(asset: Asset): Promise<PredictionFeed> {
  const running = inFlight.get(asset);
  if (running) return running;
  const request = (async () => {
    const results = await Promise.all((await loadSeries(asset)).map(loadEvents));
    if (!results.some((result) => result.ok)) throw new Error("Gamma is unreachable");
    const feed: PredictionFeed = {
      asset,
      events: results.flatMap((result) => result.events).sort((a, b) => a.endTime - b.endTime),
      fetchedAt: Date.now(),
    };
    feedCache.set(asset, feed);
    return feed;
  })().finally(() => inFlight.delete(asset));
  inFlight.set(asset, request);
  return request;
}

export async function GET(request: Request) {
  const asset = new URL(request.url).searchParams.get("asset")?.toUpperCase() as Asset;
  if (!ASSETS.includes(asset)) {
    return NextResponse.json({ error: "unknown_asset" }, { status: 400 });
  }
  if (process.env.NEXT_PUBLIC_ENABLE_GAMMA === "false") {
    return NextResponse.json({ error: "gamma_disabled" }, { status: 503 });
  }

  const cached = feedCache.get(asset);
  const age = cached ? Date.now() - cached.fetchedAt : Infinity;
  if (cached && age < STALE_MS) {
    if (age >= FRESH_MS) after(() => refresh(asset).catch(() => undefined));
    return NextResponse.json(cached);
  }

  try {
    return NextResponse.json(await refresh(asset));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gamma is unreachable";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

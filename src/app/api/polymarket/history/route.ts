import { NextResponse } from "next/server";
import { ASSETS } from "@/lib/constants";
import { feedResponse } from "@/lib/feed-response";
import { parseWindow, type GammaEvent } from "@/lib/gamma";
import { gamma, isGammaEnabled, loadSeries } from "@/lib/gamma-client";
import {
  CADENCE_SECONDS,
  HISTORY_WINDOWS,
  sampleStages,
  type DirectionalCadence,
  type OddsHistory,
  type OddsRecord,
  type PricePoint,
} from "@/lib/odds-history";
import type { Asset } from "@/lib/types";

const PRICES_URL = "https://data-api.polymarket.com/v2/prices-history";
const TIMEOUT_MS = 15_000;
/** Polymarket allows 20 requests a second to this endpoint; stay below that, however many people are asking. */
const GAP_MS = 62;
const WORKERS = 24;
const PAGE = 100;
/** Reading a whole history takes about two minutes. Pages ask every few seconds; it pauses once they stop. */
const ABANDONED_MS = 12_000;
const RECHECK_MS = 30_000;
const RESUME_MS = 3_000;
/** The first answer waits this long for something to show. */
const FIRST_WAIT_MS = 4_000;

interface Store {
  records: Map<number, OddsRecord>;
  /** Windows that were still running when they were read. */
  unfinished: Set<number>;
  isComplete: boolean;
  askedAt: number;
  checkedAt: number;
  running: Promise<void> | null;
  error: string | null;
}

const stores = new Map<string, Store>();

let nextSlot = 0;
async function takeSlot() {
  const slot = Math.max(Date.now(), nextSlot);
  nextSlot = slot + GAP_MS;
  await new Promise((resolve) => setTimeout(resolve, slot - Date.now()));
}

/** The coarsest prices that still have a point at every stage. Daily windows reach back past the fine ones. */
const BUCKETS: Record<DirectionalCadence, string | null> = {
  "5m": "60",
  "15m": "300",
  "1h": "300",
  "4h": "300",
  "1d": null,
};

async function readPrices(token: string, start: number, end: number, bucket: string | null): Promise<PricePoint[]> {
  await takeSlot();
  const params = new URLSearchParams({ token_id: token, start: String(start), end: String(end) });
  if (bucket) params.set("bucket_seconds", bucket);
  const response = await fetch(`${PRICES_URL}?${params}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Polymarket responded ${response.status}`);
  return ((await response.json()) as { data?: PricePoint[] }).data ?? [];
}

/** Reads from the newest window back, so that a partial history is a recent one. */
async function fill(store: Store, asset: Asset, cadence: DirectionalCadence) {
  const seconds = CADENCE_SECONDS[cadence];
  const now = Math.floor(Date.now() / 1000);
  const oldest = now - HISTORY_WINDOWS[cadence] * seconds;
  const limit = store.isComplete ? 6 : PAGE;
  const isAbandoned = () => Date.now() - store.askedAt > ABANDONED_MS;
  let failures = 0;

  const series = (await loadSeries(asset)).filter((item) => item.kind === "directional" && item.cadence === cadence);
  for (const { id } of series) {
    const list = (offset: number) => {
      const params = new URLSearchParams({
        series_id: id,
        order: "endDate",
        ascending: "false",
        end_date_min: new Date(oldest * 1000).toISOString(),
        end_date_max: new Date((now + seconds) * 1000).toISOString(),
        limit: String(limit),
        offset: String(offset),
      });
      return gamma<GammaEvent>(`/events?${params}`);
    };
    let upcoming = list(0);
    for (let offset = limit; ; offset += limit) {
      const page = await upcoming;
      const isLast = page.length < limit;
      if (!isLast && !store.isComplete) {
        // Listing takes a second or two, so the next page is asked for while this one is being read.
        upcoming = list(offset);
        upcoming.catch(() => undefined);
      }
      const wanted = page.flatMap((event) => {
        const window = parseWindow(event);
        if (!window || window.end - window.start !== seconds || window.start > now) return [];
        return !store.records.has(window.start) || store.unfinished.has(window.start) ? [window] : [];
      });

      const queue = wanted.values();
      const failuresBefore = failures;
      let lastError: unknown;
      const work = async () => {
        for (const { start, end, token } of queue) {
          if (isAbandoned()) return;
          try {
            // Enough before the opening for the coarsest prices that are kept.
            const points = await readPrices(
              token,
              start - Math.max(1200, seconds / 10),
              Math.min(end, now + 60),
              BUCKETS[cadence],
            );
            store.records.set(start, sampleStages(points, start, seconds, Date.now() / 1000));
            if (end * 1000 > Date.now()) store.unfinished.add(start);
            else store.unfinished.delete(start);
          } catch (error) {
            failures += 1;
            lastError = error;
          }
        }
      };
      await Promise.all(Array.from({ length: WORKERS }, work));

      // Not one answer: the source is down, and going through the older pages would only add to its load.
      if (wanted.length > 0 && failures - failuresBefore === wanted.length) throw lastError;
      if (isAbandoned()) return;
      if (isLast || (store.isComplete && wanted.length < limit)) break;
      if (store.isComplete) upcoming = list(offset);
    }
  }

  for (const start of store.records.keys()) if (start < oldest - seconds) store.records.delete(start);
  if (failures === 0) store.isComplete = true;
}

function refresh(store: Store, asset: Asset, cadence: DirectionalCadence) {
  store.running ??= fill(store, asset, cadence)
    .then(() => {
      store.error = null;
    })
    .catch((error) => {
      store.error = error instanceof Error ? error.message : "Polymarket is unreachable";
      console.error(`odds history: ${asset}:${cadence}:`, store.error);
    })
    .finally(() => {
      store.checkedAt = Date.now();
      store.running = null;
    });
  return store.running;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const asset = params.get("asset")?.toUpperCase() as Asset;
  const cadence = params.get("cadence") as DirectionalCadence;
  if (!ASSETS.includes(asset) || !Object.hasOwn(CADENCE_SECONDS, cadence)) {
    return NextResponse.json({ error: "unknown_market" }, { status: 400 });
  }
  if (!isGammaEnabled) return NextResponse.json({ error: "gamma_disabled" }, { status: 503 });

  const key = `${asset}:${cadence}`;
  let store = stores.get(key);
  if (!store) {
    store = {
      records: new Map(),
      unfinished: new Set(),
      isComplete: false,
      askedAt: 0,
      checkedAt: 0,
      running: null,
      error: null,
    };
    stores.set(key, store);
  }
  store.askedAt = Date.now();
  if (Date.now() - store.checkedAt > (store.isComplete ? RECHECK_MS : RESUME_MS)) refresh(store, asset, cadence);
  if (store.running && store.records.size === 0) {
    await Promise.race([store.running, new Promise((resolve) => setTimeout(resolve, FIRST_WAIT_MS))]);
  }
  if (store.records.size === 0 && store.error) return NextResponse.json({ error: store.error }, { status: 502 });

  const history: OddsHistory = {
    records: Array.from(store.records.values()).sort((a, b) => a.start - b.start),
    expected: store.isComplete ? store.records.size : HISTORY_WINDOWS[cadence],
    isComplete: store.isComplete,
    fetchedAt: Date.now(),
  };
  return feedResponse(request, history);
}

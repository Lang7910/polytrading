import { classifySeries, seriesSlugs, type GammaSeries } from "@/lib/gamma";
import type { Asset, Cadence, EventKind } from "@/lib/types";

const GAMMA_URL = (process.env.NEXT_PUBLIC_POLYMARKET_GAMMA_URL || "https://gamma-api.polymarket.com")
  .replace(/[`'"]/g, "")
  .trim()
  .replace(/\/+$/, "");

const TIMEOUT_MS = 12_000;
/** Series are created a few times a year. */
const SERIES_TTL_MS = 6 * 60 * 60_000;

export const isGammaEnabled = process.env.NEXT_PUBLIC_ENABLE_GAMMA !== "false";

export interface Series {
  id: string;
  kind: EventKind;
  cadence: Cadence;
}

const seriesCache = new Map<Asset, { at: number; series: Series[] }>();

export async function gamma<T>(path: string): Promise<T[]> {
  const response = await fetch(`${GAMMA_URL}${path}`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Gamma responded ${response.status}`);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error("Gamma returned an unexpected payload");
  return payload as T[];
}

export async function loadSeries(asset: Asset): Promise<Series[]> {
  const cached = seriesCache.get(asset);
  if (cached && Date.now() - cached.at < SERIES_TTL_MS) return cached.series;
  const query = seriesSlugs(asset)
    .map((slug) => `slug=${slug}`)
    .join("&");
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

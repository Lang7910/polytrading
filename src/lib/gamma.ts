import type { Asset, Cadence, EventKind, PredictionEvent, PredictionMarket } from "@/lib/types";

/** The subset of Gamma's payloads we read. Every field is optional because we do not control it. */
export interface GammaMarket {
  id?: string | number;
  groupItemTitle?: string;
  outcomes?: string[] | string;
  outcomePrices?: string[] | string;
  clobTokenIds?: string[] | string;
  eventStartTime?: string;
  bestBid?: number;
  bestAsk?: number;
  volume24hr?: number;
  active?: boolean;
  closed?: boolean;
  endDate?: string;
}

export interface GammaEvent {
  id?: string | number;
  slug?: string;
  title?: string;
  startTime?: string;
  endDate?: string;
  closed?: boolean;
  markets?: GammaMarket[];
}

export interface GammaSeries {
  id?: string | number;
  slug?: string;
}

const SERIES_NAMES: Record<Asset, string[]> = {
  BTC: ["btc", "bitcoin"],
  ETH: ["eth", "ethereum"],
  SOL: ["sol", "solana"],
  XRP: ["xrp"],
  DOGE: ["doge", "dogecoin"],
  BNB: ["bnb"],
};

const SERIES_KINDS: Record<string, { kind: EventKind; cadences: string[] }> = {
  "up-or-down": { kind: "directional", cadences: ["5m", "15m", "hourly", "4h", "daily"] },
  "multi-strikes": { kind: "above", cadences: ["hourly", "4h", "daily", "weekly"] },
  "neg-risk": { kind: "range", cadences: ["hourly", "4h", "daily", "weekly"] },
  "hit-price": { kind: "hit", cadences: ["daily", "weekly", "monthly"] },
};

const CADENCES: Record<string, Cadence> = {
  "5m": "5m",
  "15m": "15m",
  hourly: "1h",
  "4h": "4h",
  daily: "1d",
  weekly: "1w",
  monthly: "1M",
};

/** Polymarket lists the same asset under a short and a long name, so ask for both. */
export function seriesSlugs(asset: Asset): string[] {
  return SERIES_NAMES[asset].flatMap((name) =>
    Object.entries(SERIES_KINDS).flatMap(([type, { cadences }]) =>
      cadences.map((cadence) => `${name}-${type}-${cadence}`),
    ),
  );
}

export function classifySeries(slug: string): { kind: EventKind; cadence: Cadence } | null {
  const match = slug.match(/-(up-or-down|multi-strikes|neg-risk|hit-price)-(5m|15m|hourly|4h|daily|weekly|monthly)$/);
  return match ? { kind: SERIES_KINDS[match[1]].kind, cadence: CADENCES[match[2]] } : null;
}

function parseList(value: string[] | string | undefined): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

const PRICE = String.raw`\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([kKmM])?`;

function toPrice(digits: string, suffix?: string): number {
  const scale = suffix?.toLowerCase() === "k" ? 1e3 : suffix?.toLowerCase() === "m" ? 1e6 : 1;
  return Number(digits.replace(/,/g, "")) * scale;
}

/** Reads "48,000", "↑ 50,000", "<36,000", "36,000-38,000" or ">54,000". */
export function parseLevel(
  label: string,
  kind: EventKind,
): Pick<PredictionMarket, "strike" | "low" | "high" | "side"> | null {
  if (kind === "range") {
    const between = label.match(new RegExp(`${PRICE}\\s*(?:-|–|—|to)\\s*${PRICE}`));
    if (between) {
      const low = toPrice(between[1], between[2]);
      const high = toPrice(between[3], between[4]);
      return low > 0 && high > low ? { low, high } : null;
    }
  }

  const single = label.match(new RegExp(PRICE));
  if (!single) return null;
  const price = toPrice(single[1], single[2]);
  if (!(price > 0)) return null;

  if (kind === "range") {
    if (/[<≤↓]|below|less/i.test(label)) return { high: price };
    if (/[>≥↑+]|above|more/i.test(label)) return { low: price };
    return null;
  }
  if (kind === "hit") {
    if (/[↓]|below|dip/i.test(label)) return { strike: price, side: "down" };
    if (/[↑]|above|reach/i.test(label)) return { strike: price, side: "up" };
    return null;
  }
  return { strike: price };
}

function toProbability(value: unknown): number | undefined {
  const num = typeof value === "number" ? value : typeof value === "string" && value !== "" ? Number(value) : NaN;
  return num >= 0 && num <= 1 ? num : undefined;
}

function parseMarket(market: GammaMarket, kind: EventKind): PredictionMarket | null {
  if (market.closed || market.active === false || market.id === undefined) return null;

  const level = kind === "directional" ? {} : parseLevel(market.groupItemTitle ?? "", kind);
  if (!level) return null;

  const outcomes = parseList(market.outcomes).map((item) => item.toLowerCase());
  const yesIndex = Math.max(0, outcomes.findIndex((item) => item === "yes" || item === "up"));
  const yes = toProbability(parseList(market.outcomePrices)[yesIndex]);
  if (yes === undefined) return null;

  return {
    id: String(market.id),
    ...level,
    yes,
    // Gamma quotes the first outcome. If YES is not first the book would be inverted, so leave it out.
    bid: yesIndex === 0 ? toProbability(market.bestBid) : undefined,
    ask: yesIndex === 0 ? toProbability(market.bestAsk) : undefined,
    volume24h: Number(market.volume24hr) || 0,
    yesToken: parseList(market.clobTokenIds)[yesIndex],
  };
}

function levelKey(market: PredictionMarket) {
  return `${market.side ?? ""}:${market.strike ?? ""}:${market.low ?? ""}:${market.high ?? ""}`;
}

function sortValue(market: PredictionMarket) {
  return market.strike ?? market.low ?? (market.high !== undefined ? market.high - 1e-9 : 0);
}

/** The token that pays when a directional window closes higher, and when that window runs. */
export function parseWindow(event: GammaEvent): { start: number; end: number; token: string } | null {
  const market = event.markets?.[0];
  const start = Date.parse(market?.eventStartTime ?? event.startTime ?? "") / 1000;
  const end = Date.parse(market?.endDate ?? event.endDate ?? "") / 1000;
  const up = parseList(market?.outcomes).findIndex((item) => /^(up|yes)$/i.test(item));
  const token = parseList(market?.clobTokenIds)[up];
  return token && end > start ? { start, end, token } : null;
}

export function parseEvent(
  event: GammaEvent,
  series: { kind: EventKind; cadence: Cadence },
  now: number,
): PredictionEvent | null {
  const endTime = Date.parse(event.endDate ?? "");
  if (!event.slug || event.id === undefined || event.closed || !(endTime > now)) return null;

  // Long-running "hit" events relist a level after it has been touched; keep the busiest listing.
  const byLevel = new Map<string, PredictionMarket>();
  for (const raw of event.markets ?? []) {
    const market = parseMarket(raw, series.kind);
    if (!market) continue;
    const key = levelKey(market);
    const existing = byLevel.get(key);
    if (!existing || market.volume24h > existing.volume24h) byLevel.set(key, market);
  }
  if (byLevel.size === 0) return null;

  const startTime = Date.parse(event.startTime ?? event.markets?.[0]?.eventStartTime ?? "");
  return {
    id: String(event.id),
    slug: event.slug,
    title: event.title ?? event.slug,
    ...series,
    startTime: series.kind === "directional" && Number.isFinite(startTime) ? startTime : undefined,
    endTime,
    markets: Array.from(byLevel.values()).sort((a, b) => sortValue(a) - sortValue(b)),
  };
}

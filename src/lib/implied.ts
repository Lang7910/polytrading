import type { PredictionEvent, PredictionMarket } from "@/lib/types";

/**
 * Turns strike ladders into a price distribution.
 *
 * "Settles above K" at probability p is one point on the survival curve P(S > K). A whole ladder
 * gives the curve, and inverting it gives the median and the bands the market is pricing in.
 */

interface CurvePoint {
  price: number;
  /** P(settle > price) */
  above: number;
}

export interface ImpliedDistribution {
  endTime: number;
  curve: CurvePoint[];
}

export interface ImpliedBands {
  endTime: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

const MIN_PROBABILITY = 0.0005;
/** Quotes this close to certain are a price floor or ceiling, not a measured probability. */
const PINNED = 0.01;

function clampProbability(value: number) {
  return Math.min(1 - MIN_PROBABILITY, Math.max(MIN_PROBABILITY, value));
}

/** Acklam's rational approximation of the inverse normal CDF (relative error < 1.2e-9). */
export function probit(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - 0.02425) return -probit(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Standard normal CDF, via the Abramowitz-Stegun 7.1.26 erf approximation (error < 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** A tight book is better evidence than a wide or one-sided one. */
function quoteWeight(market: PredictionMarket) {
  const spread = market.bid !== undefined && market.ask !== undefined ? Math.max(0, market.ask - market.bid) : 0.2;
  return 1 / (spread + 0.01);
}

/**
 * Pool-adjacent-violators: the closest non-increasing curve to the quotes. Thin strikes are often
 * stale enough to claim that a higher price is more likely than a lower one, which cannot be true.
 */
export function enforceDecreasing(values: number[], weights: number[]): number[] {
  const blocks: Array<{ value: number; weight: number; size: number }> = [];
  values.forEach((value, index) => {
    let block = { value, weight: weights[index], size: 1 };
    while (blocks.length > 0 && blocks[blocks.length - 1].value < block.value) {
      const previous = blocks.pop()!;
      const weight = previous.weight + block.weight;
      block = {
        value: (previous.value * previous.weight + block.value * block.weight) / weight,
        weight,
        size: previous.size + block.size,
      };
    }
    blocks.push(block);
  });
  return blocks.flatMap((block) => Array<number>(block.size).fill(block.value));
}

function curveFromStrikes(event: PredictionEvent): CurvePoint[] {
  const markets = event.markets.filter((market) => market.strike !== undefined);
  const smoothed = enforceDecreasing(markets.map((market) => market.yes), markets.map(quoteWeight));
  return markets.map((market, index) => ({ price: market.strike!, above: clampProbability(smoothed[index]) }));
}

function curveFromBuckets(event: PredictionEvent): CurvePoint[] {
  // Buckets are mutually exclusive, so their prices should add to 1; normalise away the overround.
  const total = event.markets.reduce((sum, market) => sum + market.yes, 0);
  if (total <= 0) return [];
  let above = total;
  const curve: CurvePoint[] = [];
  for (const market of event.markets) {
    above -= market.yes;
    if (market.high !== undefined) curve.push({ price: market.high, above: clampProbability(above / total) });
  }
  return curve;
}

export function toDistribution(event: PredictionEvent): ImpliedDistribution | null {
  const curve = event.kind === "above" ? curveFromStrikes(event) : event.kind === "range" ? curveFromBuckets(event) : [];
  return curve.length >= 2 ? { endTime: event.endTime, curve } : null;
}

/**
 * With strikes far apart the curve can drop from "certain" to 20% in one step. The certain end only
 * says that the price is somewhere above it, so nothing in between can be read off.
 */
function isResolved(low: CurvePoint, high: CurvePoint) {
  return low.above > 1 - PINNED === high.above > 1 - PINNED && low.above < PINNED === high.above < PINNED;
}

/**
 * Between two strikes, interpolate as if log-price were normal. Strikes can be 4% apart, where
 * a straight line would put the median visibly off. Null where the ladder does not say.
 */
export function probabilityAbove(distribution: ImpliedDistribution, price: number): number | null {
  const { curve } = distribution;
  const next = curve.findIndex((point) => point.price >= price);
  if (next < 0) return null;
  if (curve[next].price === price) return curve[next].above;
  if (next === 0) return null;
  const low = curve[next - 1];
  const high = curve[next];
  if (!isResolved(low, high)) return null;
  const t = Math.log(price / low.price) / Math.log(high.price / low.price);
  return normalCdf(probit(low.above) + t * (probit(high.above) - probit(low.above)));
}

/** Price that the market expects to settle below with the given probability; null beyond the listed strikes. */
export function quantile(distribution: ImpliedDistribution, probabilityBelow: number): number | null {
  const target = 1 - probabilityBelow;
  const { curve } = distribution;
  for (let i = 1; i < curve.length; i += 1) {
    const low = curve[i - 1];
    const high = curve[i];
    if (low.above < target || high.above > target) continue;
    if (low.above === high.above) return Math.sqrt(low.price * high.price);
    const t = (probit(target) - probit(low.above)) / (probit(high.above) - probit(low.above));
    return low.price * Math.exp(t * Math.log(high.price / low.price));
  }
  return null;
}

/** The outer bands may lean on a pinned strike, which at worst makes them too wide; the median may not. */
export function toBands(distribution: ImpliedDistribution): ImpliedBands | null {
  const [p10, p25, p50, p75, p90] = [0.1, 0.25, 0.5, 0.75, 0.9].map((q) => quantile(distribution, q));
  if (p10 === null || p25 === null || p50 === null || p75 === null || p90 === null) return null;
  if (probabilityAbove(distribution, p50) === null) return null;
  return { endTime: distribution.endTime, p10, p25, p50, p75, p90 };
}

export interface Expiry {
  endTime: number;
  above?: PredictionEvent;
  range?: PredictionEvent;
  distribution: ImpliedDistribution;
  bands: ImpliedBands | null;
}

/** Groups settlement ladders by expiry. Strike ladders win over buckets because they carry more points. */
export function toExpiries(events: PredictionEvent[]): Expiry[] {
  const byEnd = new Map<number, { above?: PredictionEvent; range?: PredictionEvent }>();
  for (const event of events) {
    if (event.kind !== "above" && event.kind !== "range") continue;
    const group = byEnd.get(event.endTime) ?? {};
    const existing = group[event.kind];
    if (!existing || event.markets.length > existing.markets.length) group[event.kind] = event;
    byEnd.set(event.endTime, group);
  }
  return Array.from(byEnd, ([endTime, group]): Expiry | null => {
    const distribution = (group.above && toDistribution(group.above)) ?? (group.range && toDistribution(group.range));
    return distribution ? { endTime, ...group, distribution, bands: toBands(distribution) } : null;
  })
    .filter((item): item is Expiry => item !== null)
    .sort((a, b) => a.endTime - b.endTime);
}

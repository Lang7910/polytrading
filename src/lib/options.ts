import { normalCdf, type ImpliedBands } from "./implied.ts";

/**
 * Listed options, brought to one unit: prices in dollars, sizes in coins. A coin-settled option
 * pays max(S - K, 0) dollars' worth of coin, so in dollars it is the same contract as a
 * dollar-settled one and the two can be compared directly.
 *
 * Bybit is the exception. It settles in USDT against a USDT index, so when USDT trades at 0.999 its
 * 50,000 strike is really 49,950 dollars. Its prices are left in USDT and its smile is read against
 * its own index.
 */

export type OptionVenue = "deribit" | "deribit-usdc" | "bybit" | "okx";

export type OptionType = "call" | "put";

export interface VenueQuote {
  venue: OptionVenue;
  bid?: number;
  ask?: number;
  /** Implied volatility of the exchange's mark price; 0.6 is 60%. */
  iv?: number;
  openInterest: number;
  volume24h: number;
}

export interface OptionStrike {
  strike: number;
  call: VenueQuote[];
  put: VenueQuote[];
}

export interface OptionExpiry {
  /** Unix ms. */
  endTime: number;
  /** Price of the underlying future as each exchange sees it. */
  forwards: Partial<Record<OptionVenue, number>>;
  /** Ascending. */
  strikes: OptionStrike[];
}

export interface OptionFeed {
  asset: string;
  /** Index price that each exchange settles against. */
  indexes: Partial<Record<OptionVenue, number>>;
  venues: Array<{ venue: OptionVenue; status: "live" | "connecting" | "offline" }>;
  /** Ascending. */
  expiries: OptionExpiry[];
  fetchedAt: number;
}

/** One listed option on one exchange, before grouping. */
export interface OptionQuote extends VenueQuote {
  endTime: number;
  strike: number;
  type: OptionType;
  forward?: number;
}

/** Deepest book first. Decides whose volatilities the smile is read from. */
export const VENUES: OptionVenue[] = ["deribit", "deribit-usdc", "bybit", "okx"];

export const YEAR_MS = 365 * 86_400_000;

export function groupQuotes(quotes: OptionQuote[]): OptionExpiry[] {
  const byExpiry = new Map<number, { forwards: OptionExpiry["forwards"]; strikes: Map<number, OptionStrike> }>();
  for (const { endTime, strike, type, forward, ...quote } of quotes) {
    let expiry = byExpiry.get(endTime);
    if (!expiry) byExpiry.set(endTime, (expiry = { forwards: {}, strikes: new Map() }));
    if (forward) expiry.forwards[quote.venue] = forward;
    let row = expiry.strikes.get(strike);
    if (!row) expiry.strikes.set(strike, (row = { strike, call: [], put: [] }));
    row[type].push(quote);
  }
  return Array.from(byExpiry, ([endTime, { forwards, strikes }]) => ({
    endTime,
    forwards,
    strikes: Array.from(strikes.values()).sort((a, b) => a.strike - b.strike),
  })).sort((a, b) => a.endTime - b.endTime);
}

export interface BestQuote {
  price: number;
  venue: OptionVenue;
}

/** Highest bid or lowest ask across exchanges. */
export function bestQuote(quotes: VenueQuote[], side: "bid" | "ask"): BestQuote | null {
  let best: BestQuote | null = null;
  for (const quote of quotes) {
    const price = quote[side];
    if (price === undefined) continue;
    if (!best || (side === "bid" ? price > best.price : price < best.price)) best = { price, venue: quote.venue };
  }
  return best;
}

export function totalOpenInterest(quotes: VenueQuote[]) {
  return quotes.reduce((sum, quote) => sum + quote.openInterest, 0);
}

export function expiryOpenInterest({ strikes }: OptionExpiry) {
  return {
    call: strikes.reduce((sum, row) => sum + totalOpenInterest(row.call), 0),
    put: strikes.reduce((sum, row) => sum + totalOpenInterest(row.put), 0),
  };
}

/** The settlement price at which holders of all open options together would receive the least. */
export function maxPain({ strikes }: OptionExpiry): number | null {
  const rows = strikes.map((row) => ({
    strike: row.strike,
    call: totalOpenInterest(row.call),
    put: totalOpenInterest(row.put),
  }));
  if (!rows.some((row) => row.call + row.put > 0)) return null;
  let best = { strike: 0, payout: Infinity };
  for (const { strike } of rows) {
    const payout = rows.reduce(
      (sum, row) => sum + row.call * Math.max(0, strike - row.strike) + row.put * Math.max(0, row.strike - strike),
      0,
    );
    if (payout < best.payout) best = { strike, payout };
  }
  return best.strike;
}

// --- Volatility smile ---------------------------------------------------------

interface SmilePoint {
  strike: number;
  iv: number;
  /** ln(strike / forward) */
  x: number;
  /** d(iv) / dx */
  slope: number;
}

export interface Smile {
  endTime: number;
  venue: OptionVenue;
  /** The exchange's index price. */
  index: number;
  forward: number;
  points: SmilePoint[];
}

const MIN_SMILE_POINTS = 4;
/** Quotes further out than this many standard deviations are worth nothing, and so is their volatility. */
const MAX_DEVIATIONS = 5;

/** Fritsch-Carlson slopes: a smooth curve that never overshoots the quotes it passes through. */
function monotoneSlopes(xs: number[], ys: number[]): number[] {
  const secants = xs.slice(1).map((x, index) => (ys[index + 1] - ys[index]) / (x - xs[index]));
  return xs.map((_, index) => {
    if (index === 0 || index === xs.length - 1) return secants[index === 0 ? 0 : index - 1];
    const [before, after] = [secants[index - 1], secants[index]];
    if (before * after <= 0) return 0;
    const [left, right] = [xs[index] - xs[index - 1], xs[index + 1] - xs[index]];
    return (3 * (left + right)) / ((2 * right + left) / before + (right + 2 * left) / after);
  });
}

/** Reads the smile of one expiry from out-of-the-money options on the deepest exchange that lists it. */
export function buildSmile(
  { endTime, forwards, strikes }: OptionExpiry,
  indexes: OptionFeed["indexes"],
  now: number,
): Smile | null {
  const years = (endTime - now) / YEAR_MS;
  if (years <= 0) return null;
  for (const venue of VENUES) {
    const [index, forward] = [indexes[venue], forwards[venue]];
    if (!index || !forward) continue;
    const quotes = strikes.flatMap((row) => {
      const iv = row[row.strike >= forward ? "call" : "put"].find((quote) => quote.venue === venue)?.iv;
      return iv ? [{ strike: row.strike, iv, x: Math.log(row.strike / forward) }] : [];
    });
    if (quotes.length < MIN_SMILE_POINTS) continue;
    const center = quotes.reduce((best, quote) => (Math.abs(quote.x) < Math.abs(best.x) ? quote : best));
    const reach = MAX_DEVIATIONS * center.iv * Math.sqrt(years);
    const near = quotes.filter((quote) => Math.abs(quote.x) <= reach);
    // Close to expiry only a strike or two are in reach; keep their neighbours to have a curve at all.
    const kept =
      near.length >= MIN_SMILE_POINTS
        ? near
        : [...quotes]
            .sort((a, b) => Math.abs(a.x) - Math.abs(b.x))
            .slice(0, MIN_SMILE_POINTS)
            .sort((a, b) => a.x - b.x);
    const slopes = monotoneSlopes(
      kept.map((point) => point.x),
      kept.map((point) => point.iv),
    );
    return { endTime, venue, index, forward, points: kept.map((point, index) => ({ ...point, slope: slopes[index] })) };
  }
  return null;
}

/** Volatility and its slope at log-moneyness x; flat beyond the outermost quotes. */
function smileAt({ points }: Smile, x: number): { iv: number; slope: number } {
  const first = points[0];
  const last = points[points.length - 1];
  if (x <= first.x) return { iv: first.iv, slope: 0 };
  if (x >= last.x) return { iv: last.iv, slope: 0 };
  const next = points.findIndex((point) => point.x > x);
  const [a, b] = [points[next - 1], points[next]];
  const h = b.x - a.x;
  const t = (x - a.x) / h;
  const [t2, t3] = [t * t, t * t * t];
  return {
    iv:
      (2 * t3 - 3 * t2 + 1) * a.iv +
      (t3 - 2 * t2 + t) * h * a.slope +
      (3 * t2 - 2 * t3) * b.iv +
      (t3 - t2) * h * b.slope,
    slope: ((6 * t2 - 6 * t) * (a.iv - b.iv)) / h + (3 * t2 - 4 * t + 1) * a.slope + (3 * t2 - 2 * t) * b.slope,
  };
}

// --- Distribution at any moment -------------------------------------------------

/** What the options market implies for one moment in the future. */
export interface Slice {
  forward: number;
  /** Time left, in years. */
  years: number;
  at: (x: number) => { iv: number; slope: number };
  /** Before the first expiry, where volatility is an assumption rather than a quote. */
  isExtrapolated: boolean;
}

/** One smile per expiry, ascending. */
export function buildSurface({ indexes, expiries }: OptionFeed, now: number): Smile[] {
  return expiries.flatMap((expiry) => buildSmile(expiry, indexes, now) ?? []);
}

/**
 * Between two expiries total variance grows in a straight line, the usual assumption when nothing is
 * known about the days in between. Before the first expiry, and after the last, volatility stays put.
 *
 * Smiles are carried along with `spot`, which may be any price of the coin: an exchange's own index,
 * or the USDT pair on the chart.
 */
export function sliceAt(smiles: Smile[], spot: number, time: number, now: number): Slice | null {
  const years = (time - now) / YEAR_MS;
  if (smiles.length === 0 || years <= 0) return null;
  const next = smiles.findIndex((smile) => smile.endTime >= time);
  const later = smiles[next < 0 ? smiles.length - 1 : next];
  const earlier = next > 0 ? smiles[next - 1] : null;
  const carry = (smile: Smile) => smile.forward / smile.index;

  if (!earlier || later.endTime === time) {
    const laterYears = (later.endTime - now) / YEAR_MS;
    const share = Math.min(1, years / laterYears);
    return {
      forward: spot * (1 + (carry(later) - 1) * share),
      years,
      at: (x) => smileAt(later, x),
      isExtrapolated: later.endTime !== time,
    };
  }
  const t = (time - earlier.endTime) / (later.endTime - earlier.endTime);
  const [yearsA, yearsB] = [(earlier.endTime - now) / YEAR_MS, (later.endTime - now) / YEAR_MS];
  return {
    forward: spot * (carry(earlier) + (carry(later) - carry(earlier)) * t),
    years,
    at(x) {
      const [a, b] = [smileAt(earlier, x), smileAt(later, x)];
      const variance = (1 - t) * a.iv ** 2 * yearsA + t * b.iv ** 2 * yearsB;
      const iv = Math.sqrt(variance / years);
      return { iv, slope: ((1 - t) * a.iv * a.slope * yearsA + t * b.iv * b.slope * yearsB) / (years * iv) };
    },
    isExtrapolated: false,
  };
}

function d1At({ years }: Slice, x: number, iv: number) {
  return -x / (iv * Math.sqrt(years)) + (iv * Math.sqrt(years)) / 2;
}

const density = (z: number) => Math.exp(-(z * z) / 2) / Math.sqrt(2 * Math.PI);

/**
 * P(settle > strike), as the price of a digital option: N(d2) corrected for the slope of the smile,
 * without which every strike would be priced as if its own volatility held everywhere.
 */
export function digitalAbove(slice: Slice, strike: number): number {
  const x = Math.log(strike / slice.forward);
  const { iv, slope } = slice.at(x);
  const deviation = iv * Math.sqrt(slice.years);
  const d1 = d1At(slice, x, iv);
  // vega * d(iv)/d(strike), with both strike terms cancelled into exp(-x).
  const skew = Math.exp(-x) * density(d1) * Math.sqrt(slice.years) * slope;
  return Math.min(1, Math.max(0, normalCdf(d1 - deviation) - skew));
}

export function callDelta(slice: Slice, strike: number) {
  const x = Math.log(strike / slice.forward);
  return normalCdf(d1At(slice, x, slice.at(x).iv));
}

/** Finds where a function of log-moneyness that decreases from left to right passes `target`. */
function solveDecreasing(slice: Slice, value: (x: number) => number, target: number) {
  const reach = 8 * slice.at(0).iv * Math.sqrt(slice.years);
  let [low, high] = [-reach, reach];
  for (let step = 0; step < 50; step += 1) {
    const middle = (low + high) / 2;
    if (value(middle) > target) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export function sliceBands(slice: Slice, endTime: number): ImpliedBands {
  const quantile = (below: number) =>
    slice.forward *
    Math.exp(solveDecreasing(slice, (x) => digitalAbove(slice, slice.forward * Math.exp(x)), 1 - below));
  return {
    endTime,
    p10: quantile(0.1),
    p25: quantile(0.25),
    p50: quantile(0.5),
    p75: quantile(0.75),
    p90: quantile(0.9),
  };
}

export function atmIv(slice: Slice) {
  return slice.at(0).iv;
}

/** IV of the 25-delta call minus that of the 25-delta put: positive when upside costs more. */
export function riskReversal(slice: Slice) {
  const delta = (x: number) => normalCdf(d1At(slice, x, slice.at(x).iv));
  const call = solveDecreasing(slice, delta, 0.25);
  const put = solveDecreasing(slice, delta, 0.75);
  return slice.at(call).iv - slice.at(put).iv;
}

/** Annualised volatility of daily closes, around zero as is usual for short windows. */
export function realizedVolatility(closes: number[]): number | null {
  if (closes.length < 2) return null;
  const squares = closes.slice(1).map((close, index) => Math.log(close / closes[index]) ** 2);
  return Math.sqrt((365 * squares.reduce((sum, value) => sum + value, 0)) / squares.length);
}

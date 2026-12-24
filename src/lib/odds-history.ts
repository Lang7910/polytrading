import type { Cadence, KlinePoint, Timeframe } from "@/lib/types";

/**
 * What the up/down markets said about past windows, against what price then did.
 *
 * Right and wrong are judged by the candles on the chart, not by Polymarket's settlement. It settles
 * against a one-minute average, so when a window opens the odds already contain the last minute's move,
 * and judging them by the settlement would show a skill that no candle confirms.
 */

export type DirectionalCadence = Extract<Cadence, "5m" | "15m" | "1h" | "4h" | "1d">;

export const CADENCE_SECONDS: Record<DirectionalCadence, number> = {
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14_400,
  "1d": 86_400,
};

/** How many past windows are studied. Polymarket keeps five-minute prices for about 60 days. */
export const HISTORY_WINDOWS: Record<DirectionalCadence, number> = {
  "5m": 1152,
  "15m": 1344,
  "1h": 1440,
  "4h": 360,
  "1d": 90,
};

export function cadenceOf(timeframe: Timeframe): DirectionalCadence {
  return timeframe === "1m" ? "5m" : timeframe;
}

/** When the odds were read: before the window opened, or once part of it had passed. */
export const STAGES = ["before", "third", "twoThirds"] as const;
export type Stage = (typeof STAGES)[number];

/** Seconds between the reading taken "before" and the opening, clear of the settlement average. */
export function leadSeconds(seconds: number) {
  return seconds <= 300 ? 60 : 300;
}

/** Price of "up", 0..1, at each stage. */
export interface OddsRecord extends Record<Stage, number | null> {
  /** Unix seconds. */
  start: number;
}

export interface OddsHistory {
  records: OddsRecord[];
  /** Windows that will be there once everything has been read. */
  expected: number;
  isComplete: boolean;
  fetchedAt: number;
}

export interface PricePoint {
  timestamp: number;
  price: number;
}

/** Reads the stages off a price history sorted by time. A reading that is too old counts as missing. */
export function sampleStages(points: PricePoint[], start: number, seconds: number, now: number): OddsRecord {
  const tolerance = Math.max(60, seconds / 20);
  const at = (time: number) => {
    if (time > now) return null;
    const point = points.findLast(({ timestamp }) => timestamp <= time);
    return point && time - point.timestamp <= tolerance ? point.price : null;
  };
  return {
    start,
    before: at(start - leadSeconds(seconds)),
    third: at(start + seconds / 3),
    twoThirds: at(start + (seconds * 2) / 3),
  };
}

/** How many windows after its own each record is followed for. */
const FOLLOWED = 5;
/** Windows whose moves set the scale for the next one. */
const VOLATILITY_WINDOWS = 24;

export interface PricedRecord extends OddsRecord {
  /** Log price at the opening, at the close, and at the closes of the windows after it. */
  path: Array<number | null>;
  /** Typical move of one window at the time, from the windows before it. */
  volatility: number | null;
}

/** Joins odds with candles. The candles may be finer than the windows, whose edges need not be theirs. */
export function priceRecords(records: OddsRecord[], seconds: number, candles: KlinePoint[], candleSeconds: number) {
  const prices = new Map<number, number>();
  for (const candle of candles) prices.set(candle.time + candleSeconds, Math.log(candle.close));
  for (const candle of candles) prices.set(candle.time, Math.log(candle.open));
  // The last candle is still moving.
  const last = candles.at(-1);
  if (last) prices.delete(last.time + candleSeconds);
  const at = (time: number) => prices.get(time) ?? null;

  return records.map((record): PricedRecord => {
    let sum = 0;
    let count = 0;
    for (let index = 1; index <= VOLATILITY_WINDOWS; index += 1) {
      const from = at(record.start - index * seconds);
      const to = at(record.start - (index - 1) * seconds);
      if (from === null || to === null) continue;
      sum += (to - from) ** 2;
      count += 1;
    }
    return {
      ...record,
      path: Array.from({ length: FOLLOWED + 2 }, (_, index) => at(record.start + index * seconds)),
      volatility: count >= VOLATILITY_WINDOWS / 2 && sum > 0 ? Math.sqrt(sum / count) : null,
    };
  });
}

/** Whether the window closed higher; null while it runs. */
export function closedUp({ path: [open, close] }: PricedRecord): boolean | null {
  return open === null || close === null ? null : close >= open;
}

export interface Share {
  value: number;
  low: number;
  high: number;
  count: number;
}

/** 99%: the panel shows many shares at once, and at 95% one in twenty would look special by chance. */
const Z = 2.576;

/** A share with its Wilson interval, which stays sensible for small samples. */
export function share(hits: number, count: number): Share | null {
  if (count === 0) return null;
  const value = hits / count;
  const scale = 1 + Z ** 2 / count;
  const centre = (value + Z ** 2 / (2 * count)) / scale;
  const reach = (Z * Math.sqrt((value * (1 - value)) / count + Z ** 2 / (4 * count ** 2))) / scale;
  return { value, low: Math.max(0, centre - reach), high: Math.min(1, centre + reach), count };
}

function upShare(records: PricedRecord[]) {
  const results = records.map(closedUp).filter((up) => up !== null);
  return share(results.filter(Boolean).length, results.length);
}

/** Before a window opens the odds hardly leave 50, so those steps are finer. */
const EDGES: Record<Stage, number[]> = {
  before: [0, 0.47, 0.49, 0.51, 0.53, 1],
  third: [0, 0.1, 0.25, 0.4, 0.6, 0.75, 0.9, 1],
  twoThirds: [0, 0.1, 0.25, 0.4, 0.6, 0.75, 0.9, 1],
};

/** Index of the group that a reading falls in. The group in the middle includes both of its edges. */
export function groupOf(stage: Stage, odds: number) {
  const edges = EDGES[stage];
  const middle = edges.length / 2 - 1;
  if (odds >= edges[middle] && odds <= edges[middle + 1]) return middle;
  return odds < 0.5
    ? edges.findLastIndex((edge, index) => index <= middle && edge <= odds)
    : edges.findIndex((edge, index) => index > middle && odds <= edge) - 1;
}

export interface OddsGroup {
  low: number;
  high: number;
  /** Average odds of the group: the share of rises the market expected. */
  odds: number;
  up: Share;
}

export function groupByOdds(records: PricedRecord[], stage: Stage): OddsGroup[] {
  const edges = EDGES[stage];
  return edges.slice(1).flatMap((high, index) => {
    const members = records.filter(
      (record) => record[stage] !== null && closedUp(record) !== null && groupOf(stage, record[stage]) === index,
    );
    const up = upShare(members);
    if (!up) return [];
    const odds = members.reduce((sum, record) => sum + record[stage]!, 0) / members.length;
    return [{ low: edges[index], high, odds, up }];
  });
}

/** How often the side that was ahead before the opening turned out right. */
export function hitRate(records: PricedRecord[]) {
  const calls = records.filter(({ before }) => before !== null && Math.abs(before - 0.5) > 1e-9);
  const settled = calls.filter((record) => closedUp(record) !== null);
  return share(settled.filter((record) => record.before! > 0.5 === closedUp(record)).length, settled.length);
}

/** Average odds before windows that followed a rise, and before those that followed a fall. */
export function oddsAfter(records: PricedRecord[], seconds: number) {
  const byStart = new Map(records.map((record) => [record.start, record]));
  const average = (isUp: boolean) => {
    const odds = records.flatMap((record) => {
      const previous = byStart.get(record.start - seconds);
      return record.before !== null && previous && closedUp(previous) === isUp ? [record.before] : [];
    });
    return odds.length > 0 ? odds.reduce((sum, value) => sum + value, 0) / odds.length : null;
  };
  return { rise: average(true), fall: average(false) };
}

/** Past windows whose odds stood where they stand now, at the same stage. */
export function similar(records: PricedRecord[], stage: Stage, odds: number) {
  const group = groupOf(stage, odds);
  return records.filter((record) => record[stage] !== null && groupOf(stage, record[stage]) === group);
}

export function similarUpShare(records: PricedRecord[], stage: Stage, odds: number) {
  return upShare(similar(records, stage, odds));
}

export interface Outlook {
  /** Windows after the running one. */
  windows: number;
  /** How often price ended higher than where the matched window closed. */
  up: Share;
  /** Log moves that 80% of the similar cases stayed within, scaled to how much price moves now. */
  low: number;
  high: number;
}

const MIN_CASES = 30;

function quantile(sorted: number[], fraction: number) {
  const position = (sorted.length - 1) * fraction;
  const index = Math.floor(position);
  return sorted[index] + (sorted[Math.min(index + 1, sorted.length - 1)] - sorted[index]) * (position - index);
}

/**
 * What price did after windows like the running one.
 *
 * `remaining` is the part of the running window still to come. It adds to the time price has to move,
 * and moves grow with the square root of time.
 */
export function outlook(cases: PricedRecord[], volatility: number, remaining: number, windows: number): Outlook | null {
  const moves = cases.flatMap(({ path, volatility: then }) => {
    const [close, later] = [path[1], path[1 + windows]];
    return close === null || later === null || later === undefined || !then ? [] : [(later - close) / then];
  });
  const up = share(moves.filter((move) => move >= 0).length, moves.length);
  if (!up || up.count < MIN_CASES) return null;
  moves.sort((a, b) => a - b);
  const scale = volatility * Math.sqrt((windows + remaining) / windows);
  return { windows, up, low: quantile(moves, 0.1) * scale, high: quantile(moves, 0.9) * scale };
}

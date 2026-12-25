/**
 * History replayed: the stretches of the past whose shape comes closest to the latest candles, and what
 * price did after them.
 *
 * Tested on hourly candles of six coins from 2023 to December 2026: whether most of the twenty rose or
 * fell matched the next candle 51% of the time. Six and 24 hours ahead they were no better than twenty
 * stretches picked at random. What does hold is the spread: price ended between the second lowest and
 * the second highest about as often as it should, eight times in ten.
 */

import { share, type Share } from "./odds-history.ts";

/** Candles whose shape is compared. */
export const SHAPE = 48;
/** Candles followed afterwards. */
export const AHEAD = 24;
export const MATCHES = 20;
/** Matches start at least this far apart, so that one episode does not fill the list. */
const APART = SHAPE / 2;
/** Fewer candles than this leave too little to choose from. */
export const MIN_CANDLES = 600;

/** Running totals over the log closes, from which any window's mean, spread and pace follow at once. */
export interface Track {
  logs: Float64Array;
  sums: Float64Array;
  squares: Float64Array;
  moves: Float64Array;
}

export function toTrack(closes: number[]): Track {
  const count = closes.length;
  // Counted from the first close, which keeps the totals small and exact.
  const logs = Float64Array.from(closes, (close) => Math.log(close / closes[0]));
  const [sums, squares, moves] = [0, 1, 2].map(() => new Float64Array(count + 1));
  for (let index = 0; index < count; index += 1) {
    const move = index === 0 ? 0 : logs[index] - logs[index - 1];
    sums[index + 1] = sums[index] + logs[index];
    squares[index + 1] = squares[index] + logs[index] ** 2;
    moves[index + 1] = moves[index] + move ** 2;
  }
  return { logs, sums, squares, moves };
}

/** Typical move of one candle over the window that ends at `end`. */
function pace({ moves }: Track, end: number) {
  return Math.sqrt((moves[end + 1] - moves[end + 1 - SHAPE]) / SHAPE);
}

function spread({ sums, squares }: Track, end: number) {
  const sum = sums[end + 1] - sums[end + 1 - SHAPE];
  return Math.sqrt(Math.max(0, squares[end + 1] - squares[end + 1 - SHAPE] - sum ** 2 / SHAPE));
}

export interface Match {
  /** Index of the last candle that was compared. */
  end: number;
  /** Correlation of the two shapes, 1 for the same one. */
  similarity: number;
}

/**
 * The best matches for every window that ends from `first` to `last`, using only what was known by then.
 *
 * The products of one window with all earlier ones follow from those of the window before it, so
 * looking back on a thousand windows costs little more than on one.
 */
export function findMatches(track: Track, first: number, last: number): Match[][] {
  const { logs, sums } = track;
  const products = new Float64Array(logs.length);
  const totals = new Float64Array(logs.length);
  const inverse = new Float64Array(logs.length);
  for (let end = SHAPE - 1; end < logs.length; end += 1) {
    totals[end] = sums[end + 1] - sums[end + 1 - SHAPE];
    const size = spread(track, end);
    // A window without any movement has no shape; zero keeps it out of the list.
    inverse[end] = size > 1e-9 ? 1 / size : 0;
  }
  const found: Match[][] = [];

  /** From scratch, for the pairs that have none before them. */
  const multiply = (query: number, end: number) => {
    let sum = 0;
    for (let back = 0; back < SHAPE; back += 1) sum += logs[query - back] * logs[end - back];
    return sum;
  };
  const furthest = last - SHAPE;
  for (let end = SHAPE - 1; end <= furthest; end += 1) products[end] = multiply(first, end);

  for (let query = first; query <= last; query += 1) {
    if (query > first) {
      const [leaving, entering] = [logs[query - SHAPE], logs[query]];
      for (let end = furthest; end >= SHAPE; end -= 1) {
        products[end] = products[end - 1] - leaving * logs[end - SHAPE] + entering * logs[end];
      }
      products[SHAPE - 1] = multiply(query, SHAPE - 1);
    }

    const mean = totals[query] / SHAPE;
    // The best of each stretch of candles is enough to choose from, since matches have to lie apart.
    const best: Match[] = [];
    for (let start = SHAPE - 1; start <= query - SHAPE; start += APART) {
      const stop = Math.min(start + APART, query - SHAPE + 1);
      let end = -1;
      let highest = 0;
      for (let index = start; index < stop; index += 1) {
        const value = (products[index] - mean * totals[index]) * inverse[index];
        if (value > highest) {
          end = index;
          highest = value;
        }
      }
      if (end >= 0) best.push({ end, similarity: highest * inverse[query] });
    }
    best.sort((a, b) => b.similarity - a.similarity);
    const matches: Match[] = [];
    for (const match of best) {
      if (matches.length === MATCHES) break;
      if (matches.every(({ end }) => Math.abs(end - match.end) >= APART)) matches.push(match);
    }
    found.push(matches);
  }
  return found;
}

/** Log move from the end of a match to `ahead` candles later, stretched to how fast price moves at `query`. */
export function moveAfter(track: Track, query: number, end: number, ahead: number) {
  const then = pace(track, end);
  return then === 0 ? 0 : ((track.logs[end + ahead] - track.logs[end]) * pace(track, query)) / then;
}

/** +1 when more matches rose than fell on the next candle, -1 for the opposite, 0 for a tie. */
export function nextCandle(track: Track, matches: Match[]) {
  return Math.sign(matches.reduce((sum, { end }) => sum + Math.sign(track.logs[end + 1] - track.logs[end]), 0));
}

/** A match laid over the present: log distances from the latest close, stretched to today's pace. */
export interface Ghost extends Match {
  /** The closes that were compared, oldest first, ending with 0. */
  before: number[];
  after: number[];
}

/** Known by the open time of the last candle that was compared, which stays the same when older candles are added. */
export interface DatedGhost extends Ghost {
  /** Unix seconds. */
  time: number;
}

export function ghostsAt(track: Track, query: number): Ghost[] {
  return findMatches(track, query, query)[0].map((match) => ({
    ...match,
    before: Array.from({ length: SHAPE }, (_, index) => moveAfter(track, query, match.end, index + 1 - SHAPE)),
    after: Array.from({ length: AHEAD }, (_, index) => moveAfter(track, query, match.end, index + 1)),
  }));
}

/** Candles ahead that the panel sums up. */
export const HORIZONS = [1, 6, 24];

export interface Outcome {
  ahead: number;
  rose: number;
  median: number;
  /** Second lowest and second highest: of twenty, these hold the next one 17 times in 21. */
  low: number;
  high: number;
}

function sumUp(moves: number[], ahead: number): Outcome {
  const sorted = moves.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return {
    ahead,
    rose: moves.filter((move) => move > 0).length,
    median: (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2,
    low: sorted[1],
    high: sorted[sorted.length - 2],
  };
}

export const outcomes = (ghosts: Ghost[]) =>
  HORIZONS.map((ahead) =>
    sumUp(
      ghosts.map(({ after }) => after[ahead - 1]),
      ahead,
    ),
  );

export interface ReplayRecord {
  ahead: number;
  /** How often price went the way that most matches had gone. */
  right: Share | null;
  /** How often it ended between the second lowest and the second highest. */
  within: Share | null;
}

/** The same replay for each of the last `count` candles, judged by what followed. */
export function replayRecord(track: Track, count: number): ReplayRecord[] {
  const last = track.logs.length - 1;
  const first = Math.max(MIN_CANDLES, last - count);
  if (first >= last) return [];
  const matches = findMatches(track, first, last - 1);
  return HORIZONS.map((ahead) => {
    let [right, calls, within, cases] = [0, 0, 0, 0];
    // Stretches that overlap share their outcome, so only every `ahead`-th one is counted.
    for (let query = last - ahead; query >= first; query -= ahead) {
      const found = matches[query - first];
      if (found.length < MATCHES) continue;
      const { rose, low, high } = sumUp(
        found.map(({ end }) => moveAfter(track, query, end, ahead)),
        ahead,
      );
      const move = track.logs[query + ahead] - track.logs[query];
      cases += 1;
      within += Number(move >= low && move <= high);
      if (rose * 2 === MATCHES || move === 0) continue;
      calls += 1;
      right += Number(rose * 2 > MATCHES === move > 0);
    }
    return { ahead, right: share(right, calls), within: share(within, cases) };
  });
}

import { CADENCE_SECONDS, share, type DirectionalCadence, type Share } from "./odds-history.ts";
import { findMatches, MIN_CANDLES, nextCandle, toTrack } from "./replay.ts";
import type { Asset, KlinePoint, Timeframe } from "./types";

/**
 * A contest in guessing whether the next candle rises.
 *
 * Every guess follows from what was known when the candle opened: the candles closed by then and, for
 * the crowd, odds read a few minutes earlier. So past rounds can be played again at any time and always
 * end the same way, without a server that keeps score.
 */

export type Call = -1 | 0 | 1;

export const PLAYERS = ["crowd", "contrarian", "machine", "replay", "monkey"] as const;
export type Player = (typeof PLAYERS)[number];
export const CONTESTANTS = [...PLAYERS, "council"] as const;
export type Contestant = (typeof CONTESTANTS)[number];

/** Longer candles leave too few rounds to tell anyone from a monkey. */
export type ArenaCadence = Extract<DirectionalCadence, "5m" | "15m" | "1h">;

export function arenaCadence(timeframe: Timeframe): ArenaCadence {
  return timeframe === "1m" || timeframe === "5m" ? "5m" : timeframe === "15m" ? "15m" : "1h";
}

export const START_POINTS = 1000;
export const STAKE = 10;

// --- The machine -----------------------------------------------------------

/** Candles that the machine looks back on. */
export const LOOKBACK = 168;
const SPANS = [1, 2, 3, 6, 12, 24, 72, 168];

type Bar = Pick<KlinePoint, "high" | "low" | "close">;

export interface ArenaModel {
  trainedUntil: number;
  weights: Record<ArenaCadence, number[]>;
}

const clamp = (value: number) => Math.max(-5, Math.min(5, value));

/** What the machine sees once candle `index` has closed. The first entry is the constant. */
export function machineFeatures(bars: Bar[], logs: ArrayLike<number>, index: number): number[] {
  let [slow, fast] = [0, 0];
  let [high, low] = [-Infinity, Infinity];
  for (let back = 0; back < LOOKBACK; back += 1) {
    const move = (logs[index - back] - logs[index - back - 1]) ** 2;
    slow += move;
    if (back < 24) {
      fast += move;
      high = Math.max(high, bars[index - back].high);
      low = Math.min(low, bars[index - back].low);
    }
  }
  const pace = Math.sqrt(slow / LOOKBACK) || 1e-9;
  const moves = SPANS.map((span) => clamp((logs[index] - logs[index - span]) / (pace * Math.sqrt(span))));
  const { high: top, low: bottom, close } = bars[index];
  const within = top > bottom ? (close - bottom) / (top - bottom) - 0.5 : 0;
  const position = high > low ? (close - low) / (high - low) - 0.5 : 0;
  // Above zero when the last day of candles was wilder than the last week of them.
  const heat = clamp(0.5 * Math.log(Math.max(fast / 24, 1e-12) / pace ** 2));
  return [1, ...moves, moves[0] * Math.abs(moves[0]), moves[0] * heat, within, position, within * heat];
}

// --- The others --------------------------------------------------------------

/** A coin toss that comes out the same whenever the round is played again. */
export function monkeyCall(asset: Asset, start: number): Call {
  let hash = 2166136261;
  for (const character of `${asset}:${start}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return (hash ^ (hash >>> 13)) & 1 ? 1 : -1;
}

/**
 * How far back the council remembers who was right, and how strongly it favours them. On half a year of
 * unseen candles a shorter memory or a stronger preference made it worse: chasing the latest winner
 * mostly chases luck.
 */
const HALF_LIFE = 300;
const PREFERENCE = 0.05;

// --- The contest ---------------------------------------------------------------

export interface Round {
  /** Open time of the candle, unix seconds. */
  start: number;
  calls: Record<Contestant, Call>;
  /** What the candle did; null while it runs. */
  result: Call | null;
}

export interface Arena {
  /** Oldest first. The last one is still running. */
  rounds: Round[];
  /** How much the council listens to each player in the running round; adds up to 1. */
  say: Record<Player, number>;
}

/**
 * What the look-alikes say about each of the last `count` rounds and the running one, given the closed
 * candles. By far the slowest part of the contest, so it is kept apart from the odds, which arrive in bits.
 */
export function lookAlikeCalls(candles: KlinePoint[], count: number): Call[] {
  const running = candles.length;
  const first = Math.max(MIN_CANDLES, running - count);
  if (first > running) return [];
  const track = toTrack(candles.map(({ close }) => close));
  return findMatches(track, first - 1, running - 1).map((matches) => nextCandle(track, matches) as Call);
}

/** Plays one round for each look-alike call, the last of which belongs to the candle still running. */
export function playArena(
  asset: Asset,
  cadence: ArenaCadence,
  candles: KlinePoint[],
  lookAlikes: Call[],
  odds: Map<number, number>,
  model: ArenaModel,
): Arena | null {
  if (lookAlikes.length === 0) return null;
  const running = candles.length;
  const first = running + 1 - lookAlikes.length;
  const { logs } = toTrack(candles.map(({ close }) => close));
  const weights = model.weights[cadence];
  const scores = PLAYERS.map(() => 0);
  const sayOf = () => {
    const best = Math.max(...scores);
    const raw = scores.map((score) => Math.exp(PREFERENCE * (score - best)));
    const total = raw.reduce((sum, value) => sum + value, 0);
    return raw.map((value) => value / total);
  };

  const rounds: Round[] = [];
  for (let index = first; index <= running; index += 1) {
    const candle = index < running ? candles[index] : null;
    const start = candle?.time ?? candles[index - 1].time + CADENCE_SECONDS[cadence];
    const features = machineFeatures(candles, logs, index - 1);
    const crowd = Math.sign((odds.get(start) ?? 0.5) - 0.5) as Call;
    const players: Record<Player, Call> = {
      crowd,
      contrarian: crowd === 0 ? 0 : (-crowd as Call),
      machine: features.reduce((sum, value, feature) => sum + value * weights[feature], 0) > 0 ? 1 : -1,
      replay: lookAlikes[index - first],
      monkey: monkeyCall(asset, start),
    };
    const say = sayOf();
    const verdict = PLAYERS.reduce((sum, player, position) => sum + say[position] * players[player], 0);
    const council = (Math.abs(verdict) < 1e-9 ? 0 : Math.sign(verdict)) as Call;
    const result = candle && (Math.sign(candle.close - candle.open) as Call);
    rounds.push({ start, calls: { ...players, council }, result });
    if (result === null) break;
    PLAYERS.forEach((player, position) => {
      scores[position] = scores[position] * 0.5 ** (1 / HALF_LIFE) + players[player] * result;
    });
  }
  const say = sayOf();
  return { rounds, say: Object.fromEntries(PLAYERS.map((player, index) => [player, say[index]])) as Arena["say"] };
}

export interface Standing {
  contestant: Contestant;
  points: number;
  right: Share | null;
  /** Points after each finished round. */
  curve: number[];
  /** Of a thousand monkeys, how many would have done at least as well. */
  monkeys: number | null;
}

/** Chance that a normal variable exceeds `z`, after Abramowitz and Stegun 26.2.17. */
function upperTail(z: number): number {
  if (z < 0) return 1 - upperTail(-z);
  const t = 1 / (1 + 0.2316419 * z);
  const series = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return (Math.exp(-(z ** 2) / 2) / Math.sqrt(2 * Math.PI)) * series;
}

export function monkeysAsGood(right: number, count: number) {
  return Math.round(1000 * upperTail((right - 0.5 - count / 2) / Math.sqrt(count / 4)));
}

/** Best first. */
export function standings({ rounds }: Arena): Standing[] {
  const finished = rounds.filter(({ result }) => result !== null);
  return CONTESTANTS.map((contestant): Standing => {
    let [points, right, count] = [START_POINTS, 0, 0];
    const curve = finished.map(({ calls, result }) => {
      const outcome = calls[contestant] * result!;
      points += outcome * STAKE;
      right += Number(outcome > 0);
      count += Number(outcome !== 0);
      return points;
    });
    return {
      contestant,
      points,
      right: share(right, count),
      curve,
      monkeys: count === 0 ? null : monkeysAsGood(right, count),
    };
  }).sort((a, b) => Number(b.right !== null) - Number(a.right !== null) || b.points - a.points);
}

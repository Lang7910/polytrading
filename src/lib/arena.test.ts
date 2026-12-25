import assert from "node:assert/strict";
import { test } from "node:test";
import { ARENA_MODEL } from "./arena-model.ts";
import {
  arenaCadence,
  CONTESTANTS,
  LOOKBACK,
  lookAlikeCalls,
  machineFeatures,
  monkeyCall,
  monkeysAsGood,
  playArena,
  STAKE,
  standings,
  START_POINTS,
} from "./arena.ts";
import { toTrack } from "./replay.ts";
import type { Asset, KlinePoint } from "./types";

const HOUR = 3600;
const START = Date.UTC(2026, 0, 5) / 1000;

function market(count: number, seed = 3): KlinePoint[] {
  let state = seed;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5;
  let price = 100;
  return Array.from({ length: count }, (_, index) => {
    const open = price;
    price *= 1 + 0.01 * random();
    const [high, low] = [Math.max(open, price) * 1.001, Math.min(open, price) * 0.999];
    return { time: START + index * HOUR, open, high, low, close: price };
  });
}

const play = (asset: Asset, candles: KlinePoint[], odds: Map<number, number>, count: number) =>
  playArena(asset, "1h", candles, lookAlikeCalls(candles, count), odds, ARENA_MODEL);

/** Odds that are right about every candle. */
const oracle = (candles: KlinePoint[]) =>
  new Map(candles.map(({ time, open, close }) => [time, close > open ? 0.6 : 0.4]));

test("a round runs on after the last closed candle, with calls but no result", () => {
  const candles = market(1200);
  const arena = play("BTC", candles, new Map(), 400)!;
  assert.equal(arena.rounds.length, 401);
  const running = arena.rounds.at(-1)!;
  assert.equal(running.start, candles.at(-1)!.time + HOUR);
  assert.equal(running.result, null);
  assert.notEqual(running.calls.machine, 0);
  // Without odds the crowd and its opponent sit out.
  assert.equal(running.calls.crowd, 0);
  assert.equal(running.calls.contrarian, 0);
  assert.equal(play("BTC", candles.slice(0, 300), new Map(), 400), null);
});

test("calls are the same whatever happens afterwards", () => {
  const candles = market(1300);
  const later = play("BTC", candles, oracle(candles), 500)!;
  // The same past with 100 candles fewer: its running round is one that has long been decided in the other.
  const earlier = play("BTC", candles.slice(0, 1200), oracle(candles), 400)!;
  assert.equal(earlier.rounds[0].start, later.rounds[0].start);
  assert.deepEqual(
    earlier.rounds.map(({ calls }) => calls),
    later.rounds.slice(0, 401).map(({ calls }) => calls),
  );
});

test("points add up and the best comes first", () => {
  const candles = market(1200);
  const arena = play("ETH", candles, oracle(candles), 400)!;
  const table = standings(arena);
  assert.equal(table.length, CONTESTANTS.length);
  assert.equal(table[0].contestant, "crowd");
  assert.equal(table[0].points, START_POINTS + 400 * STAKE);
  assert.equal(table[0].monkeys, 0);
  assert.equal(table.at(-1)!.contestant, "contrarian");
  assert.equal(table.at(-1)!.points, START_POINTS - 400 * STAKE);
  assert.equal(table.at(-1)!.monkeys, 1000);
  for (const { points, curve } of table) assert.equal(curve.at(-1), points);
  // The council has learnt whom to listen to.
  assert.ok(arena.say.crowd > 0.8);
  assert.ok(Math.abs(Object.values(arena.say).reduce((sum, value) => sum + value) - 1) < 1e-9);
  assert.equal(arena.rounds.at(-1)!.calls.council, arena.rounds.at(-1)!.calls.crowd || 1);
});

test("the monkey is fair, and always tosses the same for the same round", () => {
  const calls = Array.from({ length: 10_000 }, (_, index) => monkeyCall("BTC", START + index * HOUR));
  const ups = calls.filter((call) => call === 1).length;
  assert.ok(Math.abs(ups - 5000) < 200, String(ups));
  const repeats = calls.slice(1).filter((call, index) => call === calls[index]).length;
  assert.ok(Math.abs(repeats - 5000) < 200, String(repeats));
  assert.equal(monkeyCall("BTC", START), monkeyCall("BTC", START));
});

test("monkeys do as well as the binomial distribution says", () => {
  assert.equal(monkeysAsGood(700, 1400), 511);
  // Exactly: P(X >= 60) for 100 tosses is 0.0284.
  assert.ok(Math.abs(monkeysAsGood(60, 100) - 28.4) <= 1);
  assert.equal(monkeysAsGood(900, 1400), 0);
});

test("the machine has a weight for everything it sees, and long candles are played hourly", () => {
  const candles = market(LOOKBACK + 10);
  const { logs } = toTrack(candles.map(({ close }) => close));
  const features = machineFeatures(candles, logs, LOOKBACK + 5);
  assert.ok(features.every(Number.isFinite));
  for (const weights of Object.values(ARENA_MODEL.weights)) assert.equal(weights.length, features.length);
  assert.deepEqual((["1m", "5m", "15m", "1h", "4h", "1d"] as const).map(arenaCadence), [
    "5m",
    "5m",
    "15m",
    "1h",
    "1h",
    "1h",
  ]);
});

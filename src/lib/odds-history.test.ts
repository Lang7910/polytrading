import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closedUp,
  groupByOdds,
  groupOf,
  hitRate,
  oddsAfter,
  outlook,
  priceRecords,
  sampleStages,
  share,
  type OddsRecord,
} from "./odds-history.ts";
import type { KlinePoint } from "./types";

const HOUR = 3600;
const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const record = (start: number, before: number | null): OddsRecord => ({ start, before, third: null, twoThirds: null });
/** Hourly candles whose closes are given; each opens where the last one closed. */
const candles = (closes: number[], first = 0): KlinePoint[] =>
  closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1];
    return { time: first + index * HOUR, open, high: Math.max(open, close), low: Math.min(open, close), close };
  });

test("stages never use a price from after the moment they describe", () => {
  const start = 10 * HOUR;
  const points = [-600, -300, 0, 300, 600, 900, 1200, 1500, 2100, 2400].map((offset) => ({
    timestamp: start + offset,
    price: (offset + 3600) / 10_000,
  }));
  const stages = sampleStages(points, start, HOUR, start + HOUR);
  assert.equal(stages.before, 0.33);
  assert.equal(stages.third, 0.48);
  assert.equal(stages.twoThirds, 0.6);
  assert.equal(sampleStages(points, start, HOUR, start + 1500).twoThirds, null, "not reached yet");
  assert.equal(sampleStages(points.slice(0, 1), start, HOUR, start + HOUR).before, null, "too old to count");
});

test("windows are judged by the price at their own edges, and the running candle does not count", () => {
  const rows = priceRecords(
    [record(HOUR, 0.6), record(2 * HOUR, 0.6), record(3 * HOUR, 0.6)],
    HOUR,
    candles([100, 110, 99, 120]),
    HOUR,
  );
  assert.deepEqual(rows.map(closedUp), [true, false, null]);
  near(rows[0].path[2]!, Math.log(99), 1e-12);
  // A two-hour window that starts between two-hour candles still finds its prices in hourly ones.
  const [wide] = priceRecords([record(HOUR, 0.6)], 2 * HOUR, candles([100, 110, 99, 120]), HOUR);
  near(wide.path[0]!, Math.log(100), 1e-12);
  near(wide.path[1]!, Math.log(99), 1e-12);
});

test("groups are symmetric around even odds", () => {
  for (const [odds, group] of [
    [0.2, 0],
    [0.47, 1],
    [0.48, 1],
    [0.49, 2],
    [0.5, 2],
    [0.51, 2],
    [0.52, 3],
    [0.53, 3],
    [0.54, 4],
    [1, 4],
  ]) {
    assert.equal(groupOf("before", odds), group, String(odds));
  }
  for (const odds of [0.05, 0.1, 0.2, 0.25, 0.33, 0.4, 0.5]) {
    assert.equal(groupOf("third", odds) + groupOf("third", 1 - odds), 6, String(odds));
  }
});

test("a share is only told apart from even odds when there are enough cases", () => {
  const small = share(12, 20)!;
  assert.ok(small.low < 0.5 && small.high > 0.5);
  const large = share(1200, 2000)!;
  assert.ok(large.low > 0.5);
  assert.equal(share(0, 0), null);
  near(share(0, 10)!.low, 0, 1e-12);
  assert.ok(share(0, 10)!.high > 0);
});

test("crowds that lean against the last move are found out", () => {
  // Price alternates in runs of two, and the odds always bet on a reversal.
  const closes = Array.from({ length: 401 }, (_, index) => (index % 4 < 2 ? 100 + (index % 4) : 101 - (index % 4) + 1));
  const prices = candles(closes);
  const starts = Array.from({ length: 398 }, (_, index) => (index + 2) * HOUR);
  const plain = priceRecords(
    starts.map((start) => record(start, null)),
    HOUR,
    prices,
    HOUR,
  );
  const rows = plain.map((row, index) => ({ ...row, before: index > 0 && closedUp(plain[index - 1]) ? 0.45 : 0.55 }));
  const { rise, fall } = oddsAfter(rows, HOUR);
  near(rise!, 0.45, 1e-9);
  near(fall!, 0.55, 1e-9);
  const hits = rows.filter((row) => row.before > 0.5 === closedUp(row)).length;
  near(hitRate(rows)!.value, hits / rows.length, 1e-9);
  assert.equal(
    groupByOdds(rows, "before").reduce((sum, group) => sum + group.up.count, 0),
    rows.length,
  );
});

test("the outlook covers about 80% of what a random walk does next", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  let price = 100;
  const prices = candles(Array.from({ length: 4000 }, () => (price *= Math.exp(0.01 * normal()))));
  const rows = priceRecords(
    prices.slice(30, -10).map(({ time }) => record(time, 0.5)),
    HOUR,
    prices,
    HOUR,
  );
  const view = outlook(rows, 0.01, 0, 3)!;
  near(view.high, 1.2816 * 0.01 * Math.sqrt(3), 0.003);
  near(view.low, -1.2816 * 0.01 * Math.sqrt(3), 0.003);
  assert.ok(view.up.low < 0.5 && view.up.high > 0.5);
  near(outlook(rows, 0.01, 1, 3)!.high / view.high, Math.sqrt(4 / 3), 1e-9);
  assert.equal(outlook(rows.slice(0, 10), 0.01, 0, 3), null, "too few cases to say anything");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AHEAD,
  findMatches,
  ghostsAt,
  MATCHES,
  moveAfter,
  nextCandle,
  outcomes,
  replayRecord,
  SHAPE,
  toTrack,
} from "./replay.ts";

function noise(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5;
}

function walk(count: number, seed = 5) {
  const random = noise(seed);
  let price = 100;
  return Array.from({ length: count }, () => (price *= 1 + 0.01 * random()));
}

/** The definition, worked out the slow way. */
function correlation(a: number[], b: number[]) {
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const [x, y] = [mean(a), mean(b)];
  let [xy, xx, yy] = [0, 0, 0];
  a.forEach((value, index) => {
    xy += (value - x) * (b[index] - y);
    xx += (value - x) ** 2;
    yy += (b[index] - y) ** 2;
  });
  return xy / Math.sqrt(xx * yy);
}

test("matches lie apart, know nothing of the present and carry the true similarity", () => {
  const closes = walk(2000);
  const track = toTrack(closes);
  const logs = closes.map(Math.log);
  const window = (end: number) => logs.slice(end + 1 - SHAPE, end + 1);
  const all = findMatches(track, 1500, 1999);
  assert.equal(all.length, 500);
  for (const query of [1500, 1501, 1777, 1999]) {
    const matches = all[query - 1500];
    assert.equal(matches.length, MATCHES);
    for (const { end, similarity } of matches) {
      assert.ok(end <= query - SHAPE);
      assert.ok(Math.abs(similarity - correlation(window(query), window(end))) < 1e-6);
    }
    const ends = matches.map(({ end }) => end).toSorted((a, b) => a - b);
    assert.ok(ends.slice(1).every((end, index) => end - ends[index] >= SHAPE / 2));
    // Going through many queries at once gives what each of them gives alone.
    assert.deepEqual(
      findMatches(track, query, query)[0].map(({ end }) => end),
      matches.map(({ end }) => end),
    );
  }
});

test("a stretch that really repeats comes first and is followed on", () => {
  const closes = walk(1500);
  // The last 48 candles copy an older stretch at twice the size.
  for (let index = 0; index < SHAPE; index += 1) {
    const at = closes.length - SHAPE + index;
    closes[at] = closes[at - 1] * (closes[700 + index] / closes[699 + index]) ** 2;
  }
  const track = toTrack(closes);
  const last = closes.length - 1;
  const [best] = ghostsAt(track, last);
  assert.equal(best.end, 700 + SHAPE - 1);
  assert.ok(best.similarity > 0.999);
  assert.equal(best.after.length, AHEAD);
  assert.equal(best.before.at(-1), 0);
  // Its aftermath is stretched by the same factor of two.
  const then = Math.log(closes[best.end + 1] / closes[best.end]);
  assert.ok(Math.abs(best.after[0] - 2 * then) < 1e-9);
  assert.ok(Math.abs(best.before[0] - Math.log(closes[last + 1 - SHAPE] / closes[last])) < 1e-9);
  assert.equal(moveAfter(track, last, best.end, 1), best.after[0]);
});

test("nothing that happens after a query changes its matches", () => {
  const closes = walk(1400);
  const changed = [...closes.slice(0, 1201), ...walk(199, 99)];
  assert.deepEqual(findMatches(toTrack(closes), 1200, 1200), findMatches(toTrack(changed), 1200, 1200));
});

test("a price that stood still has no look-alikes", () => {
  const flat = toTrack(Array.from({ length: 900 }, () => 5));
  assert.deepEqual(findMatches(flat, 899, 899), [[]]);
  assert.equal(nextCandle(flat, []), 0);
});

test("outcomes sum up the matches and the record keeps its promises on noise", () => {
  const track = toTrack(walk(6000));
  const [next, , day] = outcomes(ghostsAt(track, 5999));
  assert.equal(next.ahead, 1);
  assert.ok(next.low <= next.median && next.median <= next.high);
  assert.ok(day.high - day.low > next.high - next.low);

  const record = replayRecord(track, 1440);
  assert.deepEqual(
    record.map(({ within }) => within?.count),
    [1440, 240, 60],
  );
  // On a random walk the direction cannot be known, and 17 of 21 should fall within the range.
  assert.ok(record[0].right!.low < 0.5 && record[0].right!.high > 0.5);
  assert.ok(record[0].within!.low < 17 / 21 && record[0].within!.high > 17 / 21);
  assert.deepEqual(replayRecord(toTrack(walk(300)), 1440), []);
});

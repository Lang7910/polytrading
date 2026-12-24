import assert from "node:assert/strict";
import { test } from "node:test";
import { enforceDecreasing, normalCdf, probabilityAbove, probit, quantile, toBands, toDistribution, toExpiries } from "./implied.ts";
import type { PredictionEvent, PredictionMarket } from "./types.ts";

function market(partial: Partial<PredictionMarket>): PredictionMarket {
  return { id: "m", yes: 0.5, volume24h: 0, ...partial };
}

function event(kind: PredictionEvent["kind"], markets: PredictionMarket[], endTime = 1): PredictionEvent {
  return { id: "e", slug: "e", title: "e", kind, cadence: "1w", endTime, markets };
}

// Bitcoin above ___ on December 24, 2026, as quoted that morning with spot near 48,200.
const strikes = event(
  "above",
  [
    [42_000, 0.9995, 0.999, 1],
    [44_000, 0.9965, 0.996, 0.997],
    [46_000, 0.9775, 0.975, 0.98],
    [48_000, 0.61, 0.6, 0.62],
    [50_000, 0.0655, 0.065, 0.066],
    [52_000, 0.008, 0.006, 0.01],
  ].map(([strike, yes, bid, ask]) => market({ strike, yes, bid, ask })),
);

// "Bitcoin price on December 24": the same expiry, quoted as buckets.
const buckets = event("range", [
  market({ high: 44_000, yes: 0.0055 }),
  market({ low: 44_000, high: 46_000, yes: 0.017 }),
  market({ low: 46_000, high: 48_000, yes: 0.375 }),
  market({ low: 48_000, high: 50_000, yes: 0.549 }),
  market({ low: 50_000, high: 52_000, yes: 0.055 }),
  market({ low: 52_000, yes: 0.0075 }),
]);

test("probit inverts the normal CDF", () => {
  for (const p of [0.001, 0.02, 0.1, 0.5, 0.61, 0.9, 0.999]) {
    assert.ok(Math.abs(normalCdf(probit(p)) - p) < 1e-5, `p=${p}`);
  }
});

test("median sits where the ladder crosses 50%", () => {
  const median = quantile(toDistribution(strikes)!, 0.5)!;
  assert.ok(median > 48_000 && median < 48_600, `median ${median}`);
});

test("quantiles increase and round-trip through probabilityAbove", () => {
  const distribution = toDistribution(strikes)!;
  let previous = 0;
  for (const q of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const price = quantile(distribution, q)!;
    assert.ok(price > previous);
    assert.ok(Math.abs(probabilityAbove(distribution, price)! - (1 - q)) < 1e-4);
    previous = price;
  }
});

test("strike and bucket quotes for one expiry imply nearly the same median", () => {
  const a = quantile(toDistribution(strikes)!, 0.5)!;
  const b = quantile(toDistribution(buckets)!, 0.5)!;
  assert.ok(Math.abs(a - b) / a < 0.002, `${a} vs ${b}`);
});

test("a near-certain strike far below spot is not a bearish signal", () => {
  assert.ok(probabilityAbove(toDistribution(strikes)!, 48_200)! > 0.5);
});

test("does not extrapolate past the listed strikes", () => {
  const distribution = toDistribution(strikes)!;
  assert.equal(probabilityAbove(distribution, 30_000), null);
  assert.equal(probabilityAbove(distribution, 60_000), null);
  assert.equal(quantile(toDistribution(event("above", strikes.markets.slice(3)))!, 0.1), null);
});

test("strikes too far apart to locate the median give none", () => {
  // XRP on December 24, 2026, seven hours before expiry with spot at 0.7895. Interpolating from the
  // 99.3% strike put the median at 0.772 and the chance of settling above spot at 29%.
  const sparse = toDistribution(
    event("above", [[0.6, 0.995], [0.7, 0.993], [0.8, 0.191], [0.9, 0.005]].map(([strike, yes]) => market({ strike, yes }))),
  )!;
  assert.equal(toBands(sparse), null);
  assert.equal(probabilityAbove(sparse, 0.7895), null);
  assert.ok(toBands(toDistribution(strikes)!));
});

test("inconsistent thin quotes are pulled into a decreasing curve", () => {
  const smoothed = enforceDecreasing([0.9, 0.997, 0.6, 0.02, 0.06], [1, 50, 50, 50, 1]);
  smoothed.slice(1).forEach((value, index) => assert.ok(value <= smoothed[index]));
  assert.ok(smoothed[0] > 0.99, "the tight quote should dominate");
});

test("expiries merge both ladders and come out in time order", () => {
  const expiries = toExpiries([{ ...strikes, endTime: 20 }, { ...buckets, endTime: 10 }, { ...buckets, endTime: 20 }]);
  assert.deepEqual(expiries.map((item) => item.endTime), [10, 20]);
  assert.ok(expiries[1].above && expiries[1].range && expiries[1].bands);
});

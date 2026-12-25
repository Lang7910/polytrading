import assert from "node:assert/strict";
import { test } from "node:test";
import { STORM_MODEL } from "./storm-model.ts";
import {
  forecastDayFromOptions,
  forecastHours,
  forecastSpans,
  forecastVolatility,
  HOUR,
  pastForecasts,
  probabilityBelow,
  quantile,
  rangeFeatures,
  toSeries,
  trackRecord,
  typicalRange,
  type HourCandle,
} from "./storm.ts";

const START = Date.UTC(2026, 0, 5) / 1000;
const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

/** Candles whose size is given per hour, in shares of the price, with some noise that is the same every run. */
function market(count: number, sizeAt: (index: number) => number): HourCandle[] {
  let seed = 11;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  let price = 100;
  return Array.from({ length: count }, (_, index) => {
    const range = sizeAt(index) * (0.7 + 0.6 * random());
    const low = price * (1 - range * random());
    const high = low * (1 + range);
    price = low + (high - low) * random();
    return { time: START + index * HOUR, high, low, close: price };
  });
}

test("busy hours of the day are seen coming", () => {
  // Three times the usual size from 14:00 to 16:59 UTC, every day.
  const busy = (index: number) => (index % 24 >= 14 && index % 24 <= 16 ? 0.015 : 0.005);
  const hours = forecastHours(toSeries(market(24 * 40, busy)), STORM_MODEL);
  assert.equal(hours.length, 24);
  assert.equal(hours[0].start, START + 24 * 40 * HOUR, "starts where the last candle ends");
  const rough = hours.toSorted((a, b) => b.expected - a.expected).slice(0, 3);
  assert.deepEqual(rough.map(({ start }) => new Date(start * 1000).getUTCHours()).toSorted(), [14, 15, 16]);
  assert.ok(rough.every(({ chance, tier }) => chance > 0.6 && tier >= 4));
});

test("a storm raises the forecast, and calm lowers it", () => {
  const spans = (last: number) =>
    forecastSpans(toSeries(market(24 * 40, (index) => (index >= 24 * 39 ? last : 0.005))), STORM_MODEL);
  const [stormy, calm] = [spans(0.02), spans(0.001)];
  stormy.forEach((forecast, index) => {
    assert.ok(forecast.expected > 1.5 * calm[index].expected);
    assert.ok(forecast.tier > calm[index].tier);
    assert.ok(forecast.low < forecast.expected && forecast.expected < forecast.high);
  });
  assert.deepEqual(
    stormy.map(({ start, end }) => (end - start) / HOUR),
    [1, 4, 24],
  );
  assert.ok(stormy[0].expected < stormy[1].expected && stormy[1].expected < stormy[2].expected);
});

test("the hours that Wall Street takes off are expected to be quieter", () => {
  // The same candles, ending the evening before Christmas 2026 and the evening before an ordinary Friday.
  const ending = (day: number) => {
    const candles = market(24 * 40, (index) => (index % 24 >= 14 && index % 24 <= 20 ? 0.012 : 0.005));
    const shift = Date.UTC(2026, 11, day) / 1000 - (START + candles.length * HOUR);
    return forecastHours(toSeries(candles.map((candle) => ({ ...candle, time: candle.time + shift }))), STORM_MODEL);
  };
  const [christmas, ordinary] = [ending(25), ending(11)];
  assert.equal(new Date(christmas[15].start * 1000).toISOString(), "2026-12-25T15:00:00.000Z");
  assert.ok(christmas[15].expected < 0.9 * ordinary[15].expected);
});

test("forecasts know nothing of the candles they are about", () => {
  const candles = market(24 * 40, () => 0.005);
  const index = 24 * 35;
  const altered = candles.map((candle, at) => (at > index ? { ...candle, high: candle.high * 2, close: 1 } : candle));
  for (const [from, to] of [
    [1, 1],
    [24, 24],
    [1, 24],
  ]) {
    assert.deepEqual(
      rangeFeatures(toSeries(candles), index, from, to),
      rangeFeatures(toSeries(altered), index, from, to),
    );
  }
  assert.deepEqual(
    forecastHours(toSeries(candles), STORM_MODEL, index),
    forecastHours(toSeries(altered), STORM_MODEL, index),
  );
});

test("missing hours do not shift the time of day", () => {
  const candles = market(24 * 40, (index) => (index % 24 === 14 ? 0.02 : 0.005));
  const whole = forecastHours(toSeries(candles), STORM_MODEL);
  const holed = forecastHours(toSeries(candles.filter((_, index) => index < 700 || index > 702)), STORM_MODEL);
  assert.deepEqual(
    holed.map(({ start }) => start),
    whole.map(({ start }) => start),
  );
  holed.forEach((hour, index) => near(hour.expected / whole[index].expected, 1, 0.03));
});

test("the record compares each forecast with its own candle", () => {
  const candles = market(24 * 45, (index) => (index % 24 >= 12 ? 0.012 : 0.004));
  const series = toSeries(candles);
  const past = pastForecasts(series, STORM_MODEL, 24 * 10);
  assert.equal(past.length, 240);
  const last = candles[candles.length - 1];
  assert.equal(past[239].start, last.time);
  near(past[239].actual, last.high / last.low - 1, 1e-9);
  const record = trackRecord(past)!;
  assert.equal(
    record.tiers.reduce((sum, { count }) => sum + count, 0),
    240,
  );
  assert.ok(record.hitRate > 0.8);
  assert.equal(trackRecord([]), null);
});

test("a day priced by options is a day of one and a half standard deviations", () => {
  const series = toSeries(market(24 * 40, () => 0.005));
  const day = forecastDayFromOptions(series, 0.5);
  near(day.expected, 1.5 * (0.5 / Math.sqrt(365)), 0.001);
  assert.equal((day.end - day.start) / HOUR, 24);
  assert.ok(day.low < day.expected && day.expected < day.high);
  assert.ok(forecastDayFromOptions(series, 1).chance > day.chance);
});

test("tables of errors read the same in both directions", () => {
  const table = [-2, -1, 0, 1, 3];
  assert.equal(quantile(table, 0.5), 0);
  near(quantile(table, 0.875), 2, 1e-12);
  near(probabilityBelow(table, 2), 0.875, 1e-12);
  assert.equal(probabilityBelow(table, -5), 0);
  assert.equal(probabilityBelow(table, 5), 1);
  for (const { errors } of [...STORM_MODEL.hours, STORM_MODEL.spans[4], STORM_MODEL.spans[24]]) {
    assert.equal(errors.length, 21);
    assert.ok(errors.every((value, index) => index === 0 || value >= errors[index - 1]));
  }
});

test("volatility settles towards the monthly level the further ahead it is", () => {
  const series = toSeries(market(24 * 40, (index) => (index >= 24 * 39 ? 0.03 : 0.006)));
  // Each distance has weights of its own, so neighbours may differ by a little noise.
  const [half, one, four, month, quarter] = [0.5, 1, 4, 30, 90].map((days) =>
    forecastVolatility(series, STORM_MODEL, days),
  );
  assert.ok(one > 1.1 * four && four > month);
  assert.equal(half, one, "nothing shorter than a day");
  assert.equal(month, quarter, "nothing longer than a month");
  assert.ok(typicalRange(series, series.candles.length - 1, 24) > typicalRange(series, series.candles.length - 1, 1));
});

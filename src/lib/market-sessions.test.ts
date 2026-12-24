import assert from "node:assert/strict";
import { test } from "node:test";
import { calcSessionStats, sessionWindows, usTradingDay } from "./market-sessions.ts";

const at = (iso: string) => Date.parse(iso) / 1000;
const day = (iso: string) => {
  const [year, month, date] = iso.split("-").map(Number);
  return usTradingDay({ year, month, day: date });
};

test("US holidays and early closes", () => {
  const closed2026 = ["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"];
  for (const date of closed2026) assert.equal(day(date), "closed", date);
  assert.deepEqual(day("2026-11-27"), [13, 0]);
  assert.deepEqual(day("2026-12-24"), [13, 0]);
  assert.deepEqual(day("2025-07-03"), [13, 0]);
  assert.equal(day("2026-12-23"), null);
  assert.equal(day("2025-04-18"), "closed");
  assert.equal(day("2021-12-31"), null, "a Saturday New Year is not observed early");
});

test("windows follow daylight saving", () => {
  const [summer] = sessionWindows("nasdaq", at("2026-07-15T00:00Z"), at("2026-07-15T23:00Z"));
  const [winter] = sessionWindows("nasdaq", at("2026-12-23T00:00Z"), at("2026-12-23T23:59Z")).slice(-1);
  assert.equal(summer.open, at("2026-07-15T13:30Z"));
  assert.equal(winter.open, at("2026-12-23T14:30Z"));
  assert.equal(winter.close, at("2026-12-23T21:00Z"));
});

test("Asian sessions land on the right UTC day", () => {
  const [hongKong] = sessionWindows("hongKong", at("2026-12-22T00:00Z"), at("2026-12-22T12:00Z"));
  assert.deepEqual([hongKong.open, hongKong.close], [at("2026-12-22T01:30Z"), at("2026-12-22T08:00Z")]);
  const [tokyo] = sessionWindows("tokyo", at("2026-12-22T00:00Z"), at("2026-12-22T12:00Z"));
  assert.equal(tokyo.close, at("2026-12-22T06:30Z"));
});

test("stats skip holidays and use the early close", () => {
  const start = at("2026-11-25T00:00Z");
  const candles = Array.from({ length: 4 * 24 * 4 }, (_, index) => {
    const price = 100 + index;
    return { time: start + index * 900, open: price, high: price, low: price, close: price };
  });
  const stats = calcSessionStats(candles, "nasdaq");
  assert.deepEqual(stats.moves.map((move) => move.dayKey), ["2026-11-27", "2026-11-25"]);
  assert.equal(stats.moves[0].close, at("2026-11-27T18:00Z"));
  assert.equal(stats.up, 2);
});

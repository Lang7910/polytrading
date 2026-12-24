import assert from "node:assert/strict";
import { test } from "node:test";
import { calcSessionStats, clockChange, sessionWindows, usPhaseWindows, usTradingDay } from "./market-sessions.ts";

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

test("the same New York opening bell in other years and on both sides of a clock change", () => {
  const opening = (date: string) => new Date(sessionWindows("nasdaq", at(`${date}T12:00Z`), at(`${date}T20:00Z`))[0].open * 1000).toISOString().slice(11, 16);
  assert.equal(opening("2026-03-06"), "14:30");
  assert.equal(opening("2026-03-09"), "13:30");
  assert.equal(opening("2026-10-30"), "13:30");
  assert.equal(opening("2026-11-02"), "14:30");
  // Until 2006 summer time began in April, three weeks later than now.
  assert.equal(opening("2006-03-20"), "14:30");
  assert.equal(opening("2007-03-20"), "13:30");
});

test("US trading days have four phases since December 2026 and three before", () => {
  const phases = (from: string, to: string) =>
    usPhaseWindows(at(from), at(to)).map(({ phase, open, close }) =>
      [phase, new Date(open * 1000).toISOString().slice(5, 16), new Date(close * 1000).toISOString().slice(5, 16)].join(" "),
    );
  assert.deepEqual(phases("2026-12-04T05:00Z", "2026-12-07T09:00Z"), [
    "pre 12-04T09:00 12-04T14:30",
    "regular 12-04T14:30 12-04T21:00",
    "post 12-04T21:00 12-05T01:00",
    "overnight 12-07T02:00 12-07T09:00",
  ]);
  // Christmas Eve closes early and, with the next day a holiday, no night session follows.
  assert.deepEqual(phases("2026-12-24T10:00Z", "2026-12-27T00:00Z"), [
    "pre 12-24T09:00 12-24T14:30",
    "regular 12-24T14:30 12-24T18:00",
    "post 12-24T18:00 12-24T22:00",
  ]);
  // The evening of a Monday holiday does trade.
  assert.equal(phases("2027-01-18T00:00Z", "2027-01-19T05:00Z")[0], "overnight 01-19T02:00 01-19T09:00");
});

test("clock changes", () => {
  const winter = clockChange("America/New_York", Date.parse("2026-12-24T10:00Z"))!;
  assert.equal(winter.isSummer, false);
  assert.equal(new Date(winter.next).toISOString(), "2027-03-14T07:00:00.000Z");
  const summer = clockChange("Europe/London", Date.parse("2026-07-01T00:00Z"))!;
  assert.equal(summer.isSummer, true);
  assert.equal(new Date(summer.next).toISOString(), "2026-10-25T01:00:00.000Z");
  assert.equal(clockChange("Asia/Tokyo", Date.parse("2026-12-24T10:00Z")), null);
});

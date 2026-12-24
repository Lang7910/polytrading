import assert from "node:assert/strict";
import { test } from "node:test";
import { classifySeries, parseEvent, parseLevel, seriesSlugs } from "./gamma.ts";

const NOW = Date.parse("2026-12-24T09:40:00Z");

test("series slugs decide the kind and cadence", () => {
  assert.deepEqual(classifySeries("btc-multi-strikes-weekly"), { kind: "above", cadence: "1w" });
  assert.deepEqual(classifySeries("bitcoin-neg-risk-weekly"), { kind: "range", cadence: "1w" });
  assert.deepEqual(classifySeries("ethereum-hit-price-monthly"), { kind: "hit", cadence: "1M" });
  assert.deepEqual(classifySeries("sol-up-or-down-15m"), { kind: "directional", cadence: "15m" });
  assert.equal(classifySeries("bitcoin-dominance-weekly"), null);
  assert.ok(seriesSlugs("BTC").every((slug) => classifySeries(slug)));
});

test("level labels", () => {
  assert.deepEqual(parseLevel("48,000", "above"), { strike: 48_000 });
  assert.deepEqual(parseLevel("↑ 50,000", "hit"), { strike: 50_000, side: "up" });
  assert.deepEqual(parseLevel("↓ 1.85", "hit"), { strike: 1.85, side: "down" });
  assert.deepEqual(parseLevel("36,000-38,000", "range"), { low: 36_000, high: 38_000 });
  assert.deepEqual(parseLevel("<36,000", "range"), { high: 36_000 });
  assert.deepEqual(parseLevel(">54,000", "range"), { low: 54_000 });
  assert.deepEqual(parseLevel("$100k", "above"), { strike: 100_000 });
  assert.equal(parseLevel("January", "above"), null);
});

test("a weekly event's dates never become price levels", () => {
  const parsed = parseEvent(
    {
      id: "1",
      slug: "what-price-will-bitcoin-hit-december-21-27-2026",
      title: "What price will Bitcoin hit December 21-27?",
      endDate: "2026-12-28T05:00:00Z",
      markets: [
        { id: 1, groupItemTitle: "↑ 50,000", outcomes: '["Yes","No"]', outcomePrices: '["0.46","0.54"]', bestBid: 0.45, bestAsk: 0.47, clobTokenIds: '["y1","n1"]' },
        { id: 2, groupItemTitle: "↓ 44,000", outcomes: '["Yes","No"]', outcomePrices: '["0.1","0.9"]', clobTokenIds: '["y2","n2"]' },
      ],
    },
    { kind: "hit", cadence: "1w" },
    NOW,
  )!;
  assert.deepEqual(parsed.markets.map((market) => market.strike), [44_000, 50_000]);
  assert.equal(parsed.markets[1].ask, 0.47);
  assert.equal(parsed.markets[1].yesToken, "y1");
});

test("closed and relisted levels", () => {
  const level = { groupItemTitle: "↑ 70,000", outcomes: ["Yes", "No"], clobTokenIds: ["y", "n"] };
  const parsed = parseEvent(
    {
      id: "1",
      slug: "s",
      endDate: "2027-01-01T05:00:00Z",
      markets: [
        { ...level, id: 1, closed: true, outcomePrices: ["1", "0"], volume24hr: 9999 },
        { ...level, id: 2, outcomePrices: ["0.02", "0.98"], volume24hr: 1 },
        { ...level, id: 3, outcomePrices: ["0.004", "0.996"], volume24hr: 500 },
      ],
    },
    { kind: "hit", cadence: "1M" },
    NOW,
  )!;
  assert.deepEqual(parsed.markets.map((market) => market.id), ["3"]);
});

test("directional windows keep their start time; expired events are dropped", () => {
  const raw = {
    id: "1",
    slug: "btc-updown-15m-1798104600",
    endDate: "2026-12-24T09:45:00Z",
    markets: [{ id: 1, outcomes: ["Up", "Down"], outcomePrices: ["0.785", "0.215"], bestBid: 0.78, bestAsk: 0.79, eventStartTime: "2026-12-24T09:30:00Z", clobTokenIds: ["u", "d"] }],
  };
  const series = { kind: "directional", cadence: "15m" } as const;
  const parsed = parseEvent(raw, series, NOW)!;
  assert.equal(parsed.startTime, Date.parse("2026-12-24T09:30:00Z"));
  assert.equal(parsed.markets[0].yes, 0.785);
  assert.equal(parseEvent(raw, series, NOW + 10 * 60_000), null);
});

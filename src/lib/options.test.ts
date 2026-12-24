import assert from "node:assert/strict";
import { test } from "node:test";
import { normalCdf } from "./implied.ts";
import { parseBybit, parseDeribit, parseExpiry, parseOkx } from "./option-venues.ts";
import {
  atmIv,
  bestQuote,
  buildSmile,
  digitalAbove,
  groupQuotes,
  maxPain,
  realizedVolatility,
  riskReversal,
  sliceAt,
  sliceBands,
  YEAR_MS,
  type OptionExpiry,
} from "./options.ts";

const NOW = Date.UTC(2026, 11, 24, 10);
const DAY = 86_400_000;
const INDEX = { deribit: 48_000 };
const near = (actual: number, expected: number, tolerance: number, label = "") =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label} ${actual} vs ${expected}`);

/** An expiry whose mark volatility follows a given curve of log-moneyness. */
function expiry(days: number, forward: number, iv: (x: number) => number, step = 0.02): OptionExpiry {
  const strikes = Array.from({ length: 61 }, (_, index) => forward * Math.exp((index - 30) * step));
  return {
    endTime: NOW + days * DAY,
    forwards: { deribit: forward },
    strikes: strikes.map((strike) => {
      const quote = { venue: "deribit" as const, iv: iv(Math.log(strike / forward)), openInterest: 0, volume24h: 0 };
      return { strike, call: [quote], put: [quote] };
    }),
  };
}

function callPrice(forward: number, strike: number, iv: number, years: number) {
  const deviation = iv * Math.sqrt(years);
  const d1 = Math.log(forward / strike) / deviation + deviation / 2;
  return forward * normalCdf(d1) - strike * normalCdf(d1 - deviation);
}

test("a flat smile gives back the lognormal distribution", () => {
  const smile = buildSmile(
    expiry(30, 48_000, () => 0.6),
    INDEX,
    NOW,
  )!;
  const slice = sliceAt([smile], 48_000, smile.endTime, NOW)!;
  const deviation = 0.6 * Math.sqrt(30 / 365);
  near(atmIv(slice), 0.6, 1e-9);
  near(digitalAbove(slice, 52_000), normalCdf(Math.log(48 / 52) / deviation - deviation / 2), 1e-9);
  const bands = sliceBands(slice, smile.endTime);
  near(bands.p50, 48_000 * Math.exp(-(deviation ** 2) / 2), 1);
  near(Math.log(bands.p90 / bands.p10), 2 * 1.281552 * deviation, 1e-4);
  near(riskReversal(slice), 0, 1e-9);
});

test("a digital equals the slope of call prices along a skewed smile", () => {
  const skewed = (x: number) => 0.6 - 0.35 * x + 0.8 * x * x;
  const smile = buildSmile(expiry(20, 48_000, skewed), INDEX, NOW)!;
  const slice = sliceAt([smile], 48_000, smile.endTime, NOW)!;
  const years = (20 * DAY) / YEAR_MS;
  for (const strike of [40_000, 45_000, 48_000, 51_000, 56_000]) {
    const price = (k: number) => callPrice(48_000, k, skewed(Math.log(k / 48_000)), years);
    near(digitalAbove(slice, strike), (price(strike - 5) - price(strike + 5)) / 10, 0.002, `strike ${strike}`);
  }
  assert.ok(riskReversal(slice) < 0, "puts are dearer on this smile");
});

test("between expiries total variance is interpolated", () => {
  const smiles = [expiry(10, 48_000, () => 0.5), expiry(30, 48_600, () => 0.7)].map((item) =>
    buildSmile(item, INDEX, NOW)!,
  );
  const slice = sliceAt(smiles, 48_000, NOW + 20 * DAY, NOW)!;
  near(slice.at(0).iv, Math.sqrt((0.5 ** 2 * 10 + 0.7 ** 2 * 30) / 2 / 20), 1e-9);
  near(slice.forward, 48_300, 1e-6);
  // Before the first expiry volatility is unchanged, so the range shrinks with the square root of time.
  near(sliceAt(smiles, 48_000, NOW + 2.5 * DAY, NOW)!.at(0).iv, 0.5, 1e-9);
  near(sliceAt(smiles, 48_480, NOW + 20 * DAY, NOW)!.forward, 48_300 * 1.01, 1e-6, "follows spot");
  assert.equal(slice.isExtrapolated, false);
  assert.equal(sliceAt(smiles, 48_000, NOW + DAY, NOW)!.isExtrapolated, true);
  assert.equal(sliceAt(smiles, 48_000, NOW - 1, NOW), null);
  assert.equal(sliceAt([], 48_000, NOW + DAY, NOW), null);
});

test("an exchange that settles in USDT implies the same distribution as one in dollars", () => {
  const usdt = 0.999;
  const dollars = expiry(10, 48_100, () => 0.5);
  const tether: OptionExpiry = {
    endTime: dollars.endTime,
    forwards: { bybit: 48_100 / usdt },
    strikes: dollars.strikes.map(({ strike, call }) => {
      const quotes = [{ ...call[0], venue: "bybit" as const }];
      return { strike: strike / usdt, call: quotes, put: quotes };
    }),
  };
  const above = (item: OptionExpiry, indexes: Parameters<typeof buildSmile>[1]) =>
    digitalAbove(sliceAt([buildSmile(item, indexes, NOW)!], 48_050, item.endTime, NOW)!, 50_000);
  near(above(tether, { bybit: 48_000 / usdt }), above(dollars, INDEX), 1e-9);
});

test("max pain minimises what option holders receive", () => {
  const quote = (openInterest: number) => [{ venue: "okx" as const, openInterest, volume24h: 0 }];
  const item: OptionExpiry = {
    endTime: NOW + DAY,
    forwards: {},
    strikes: [
      { strike: 40, call: quote(0), put: quote(5) },
      { strike: 50, call: quote(1), put: quote(1) },
      { strike: 60, call: quote(10), put: quote(0) },
    ],
  };
  // At 40: 10 to puts. At 50: 0. At 60: 10 to calls.
  assert.equal(maxPain(item), 50);
  assert.equal(maxPain({ ...item, strikes: [{ strike: 40, call: quote(0), put: quote(0) }] }), null);
});

test("expiry codes", () => {
  assert.equal(parseExpiry("26MAR27"), Date.UTC(2027, 2, 26, 8));
  assert.equal(parseExpiry("1JAN27"), Date.UTC(2027, 0, 1, 8));
  assert.equal(parseExpiry("261225"), Date.UTC(2026, 11, 25, 8));
  assert.equal(parseExpiry("PERPETUAL"), null);
});

test("exchanges are converted to dollars and coins", () => {
  const deribit = parseDeribit(
    [
      {
        instrument_name: "BTC-26MAR27-50000-C",
        bid_price: 0.05,
        ask_price: null,
        mark_iv: 59.67,
        open_interest: 1323,
        volume: 2,
        underlying_price: 48_579,
        estimated_delivery_price: 48_190,
      },
      {
        instrument_name: "BTC_USDC-26MAR27-50000-C",
        bid_price: 1,
        ask_price: 2,
        mark_iv: 60,
        open_interest: 1,
        volume: 0,
        underlying_price: 48_579,
        estimated_delivery_price: 48_190,
      },
    ],
    "BTC",
  );
  assert.equal(deribit.quotes.length, 1, "the dollar-settled contract is a separate venue");
  near(deribit.quotes[0].bid!, 0.05 * 48_190, 0.01);
  assert.equal(deribit.quotes[0].ask, undefined);
  near(deribit.quotes[0].iv!, 0.5967, 1e-9);

  const ripple = parseDeribit(
    [
      {
        instrument_name: "XRP_USDC-25DEC26-0d8-P",
        bid_price: 0.003,
        ask_price: 0.004,
        mark_iv: 50,
        open_interest: 311_000,
        volume: 0,
        underlying_price: 0.79,
        estimated_delivery_price: 0.79,
      },
    ],
    "XRP_USDC",
  );
  assert.equal(ripple.quotes[0].strike, 0.8);
  assert.equal(ripple.quotes[0].type, "put");

  const bybit = parseBybit([
    {
      symbol: "BTC-26MAR27-50000-C-USDT",
      bid1Price: "2300",
      ask1Price: "0",
      markIv: "0.58",
      openInterest: "110.62",
      volume24h: "1.2",
      underlyingPrice: "48570",
      indexPrice: "48200",
    },
  ]);
  const okx = parseOkx(
    [{ instId: "BTC-USD-270326-50000-C", bidPx: "0.0495", askPx: "0.051", volCcy24h: "1.5" }],
    [{ instId: "BTC-USD-270326-50000-C", markVol: "0.59", fwdPx: "48575" }],
    [{ instId: "BTC-USD-270326-50000-C", oiCcy: "12" }],
    48_200,
  );
  const [group, ...rest] = groupQuotes([...deribit.quotes, ...bybit.quotes, ...okx.quotes]);
  assert.equal(rest.length, 0, "one expiry");
  assert.equal(group.strikes.length, 1, "one strike");
  assert.deepEqual(
    group.strikes[0].call.map((quote) => quote.venue),
    ["deribit", "bybit", "okx"],
  );
  assert.equal(bestQuote(group.strikes[0].call, "bid")!.venue, "deribit");
  assert.deepEqual(bestQuote(group.strikes[0].call, "ask"), { venue: "okx", price: 2458.2 });
  assert.equal(bestQuote(group.strikes[0].put, "ask"), null);
});

test("realised volatility of a constant daily move", () => {
  near(realizedVolatility([100, 101, 100, 101])!, Math.log(1.01) * Math.sqrt(365), 1e-12);
  assert.equal(realizedVolatility([100]), null);
});

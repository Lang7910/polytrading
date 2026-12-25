/**
 * Finds the weights in src/lib/storm-model.ts. Run with `npm run train:storm`.
 *
 * Hourly candles of all six coins since 2021 come from Binance. The last six months are kept out of
 * the training, and the report at the end is about those months only.
 */
import { writeFileSync } from "node:fs";
import {
  dot,
  HISTORY,
  HOUR,
  LEADS,
  probabilityBelow,
  rangeFeatures,
  realizedAfter,
  baseline,
  spanRange,
  toSeries,
  typicalRange,
  VOL_DAYS,
  volatilityFeatures,
  type Fit,
  type Series,
} from "../src/lib/storm.ts";
import { COINS, loadCandles } from "./candles.ts";
import { Regression } from "./regression.ts";

const FROM = Date.UTC(2021, 0, 1) / 1000;
const HOLDOUT = 183 * 24 * HOUR;
const RANGE_FEATURES = 12;
/** Hourly stretches overlap almost entirely, so for the longer ones a few a day carry the same information. */
const VOL_STEP = 6;
const OUTPUT = new URL("../src/lib/storm-model.ts", import.meta.url);
/** Optional folder of <coin>.json files with [time, open, high, low, close] rows, instead of downloading. */
const cache = process.argv[2];

function errorTable(errors: number[]) {
  errors.sort((a, b) => a - b);
  // The outermost entries stand for the largest errors seen, bar the one in a thousand that are freaks.
  return Array.from({ length: 21 }, (_, step) => {
    const share = Math.min(0.999, Math.max(0.001, step / 20));
    return errors[Math.round(share * (errors.length - 1))];
  });
}

const until = Math.floor(Date.now() / 1000 / HOUR) * HOUR;
const trainedUntil = until - HOLDOUT;
const all: Series[] = (await Promise.all(COINS.map((coin) => loadCandles(coin, "1h", FROM, until, cache)))).map(
  toSeries,
);

function indexes({ candles }: Series, step: number, ahead: number, isTraining: boolean) {
  const split = candles.findIndex(({ time }) => time >= trainedUntil);
  // What a training row is asked to predict must be over before the held-out months begin.
  const [first, end] = isTraining ? [HISTORY + 24, split - ahead] : [split, candles.length - ahead];
  return Array.from({ length: Math.max(0, Math.floor((end - first) / step)) }, (_, count) => first + count * step);
}

function fitRange(from: number, to: number): Fit {
  const target = (series: Series, index: number) =>
    (from === to ? series.logRange[index + from] : spanRange(series, index, to)) - baseline(series, index);
  const regression = new Regression(RANGE_FEATURES);
  const rows = all.flatMap((series) =>
    indexes(series, 1, to, true).map(
      (index) => [rangeFeatures(series, index, from, to), target(series, index)] as const,
    ),
  );
  for (const [features, value] of rows) regression.add(features, value);
  const weights = regression.solve();
  return { weights, errors: errorTable(rows.map(([features, value]) => value - dot(weights, features))) };
}

const hours = Array.from({ length: LEADS }, (_, index) => fitRange(index + 1, index + 1));
const spans = { 4: fitRange(1, 4), 24: fitRange(1, 24) };
const volatility = Object.fromEntries(
  VOL_DAYS.map((days) => {
    const regression = new Regression(6);
    for (const series of all) {
      for (const index of indexes(series, VOL_STEP, days * 24, true)) {
        regression.add(volatilityFeatures(series, index), realizedAfter(series, index, days));
      }
    }
    return [days, regression.solve()];
  }),
);

const round = (_: string, value: unknown) => (typeof value === "number" ? Number(value.toPrecision(5)) : value);
const table = (value: unknown) => JSON.stringify(value, round);
writeFileSync(
  OUTPUT,
  `import type { StormModel } from "./storm.ts";

/** Written by scripts/train-storm.ts. Do not edit by hand. */
export const STORM_MODEL: StormModel = {
  trainedUntil: ${trainedUntil},
  hours: [
${hours.map((fit) => `    ${table(fit)},`).join("\n")}
  ],
  spans: {
${Object.entries(spans)
  .map(([span, fit]) => `    ${span}: ${table(fit)},`)
  .join("\n")}
  },
  volatility: {
${Object.entries(volatility)
  .map(([days, weights]) => `    ${days}: ${table(weights)},`)
  .join("\n")}
  },
};
`,
);

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
console.log(
  `Trained until ${new Date(trainedUntil * 1000).toISOString()}. On the ${HOLDOUT / 86_400} days after that:`,
);
for (const [name, span, lead, fit] of [
  ["next hour", 1, 1, hours[0]],
  ["12th hour ahead", 1, 12, hours[11]],
  ["next 4 hours", 4, 1, spans[4]],
  ["next 24 hours", 24, 1, spans[24]],
] as const) {
  const tiers = Array.from({ length: 5 }, () => ({ count: 0, large: 0 }));
  let [hits, repeats, inside, count] = [0, 0, 0, 0];
  for (const series of all) {
    for (const index of indexes(series, span, lead - 1 + span, false)) {
      const expected = baseline(series, index) + dot(fit.weights, rangeFeatures(series, index, lead, lead - 1 + span));
      const actual = spanRange(series, index + lead - 1, span);
      const typical = typicalRange(series, index, span);
      const chance = 1 - probabilityBelow(fit.errors, typical - expected);
      const isLarge = actual > typical;
      const tier = tiers[Math.min(4, Math.floor(chance * 5))];
      tier.count += 1;
      tier.large += Number(isLarge);
      hits += Number(chance > 0.5 === isLarge);
      repeats += Number(spanRange(series, index - span, span) > typical === isLarge);
      inside += Number(actual > expected + fit.errors[2] && actual < expected + fit.errors[18]);
      count += 1;
    }
  }
  console.log(
    `${name}: ${percent(hits / count)} right (${percent(repeats / count)} by repeating the last), 80% range held ${percent(inside / count)}, larger than usual by tier: ${tiers.map((tier) => `${percent(tier.large / tier.count)} of ${tier.count}`).join(", ")}`,
  );
}
for (const days of VOL_DAYS) {
  let [error, repeat, bias, count] = [0, 0, 0, 0];
  for (const series of all) {
    for (const index of indexes(series, VOL_STEP, days * 24, false)) {
      const actual = realizedAfter(series, index, days);
      const difference = dot(volatility[days], volatilityFeatures(series, index)) - actual;
      error += Math.abs(difference);
      bias += difference;
      repeat += Math.abs(realizedAfter(series, index - days * 24, days) - actual);
      count += 1;
    }
  }
  console.log(
    `volatility over ${days} days: off by ${percent(error / count)} on average (${percent(repeat / count)} by repeating), bias ${percent(bias / count)}`,
  );
}

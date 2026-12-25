/**
 * Finds the weights of the machine in src/lib/arena-model.ts. Run with `npm run train:arena`.
 *
 * Candles of all six coins come from Binance: hourly ones since 2021, five-minute ones of the last two
 * years. The last six months are kept out of the training, and the report is about those months only.
 */
import { writeFileSync } from "node:fs";
import { LOOKBACK, machineFeatures, type ArenaCadence } from "../src/lib/arena.ts";
import { toTrack } from "../src/lib/replay.ts";
import { COINS, loadCandles, type Candle } from "./candles.ts";
import { Regression } from "./regression.ts";

const DAY = 86_400;
const HOLDOUT = 183 * DAY;
const OUTPUT = new URL("../src/lib/arena-model.ts", import.meta.url);
/** Optional folder with candles, see candles.ts. */
const cache = process.argv[2];

const until = Math.floor(Date.now() / 3_600_000) * 3600;
const trainedUntil = until - HOLDOUT;

/** Joins candles into longer ones. */
function join(candles: Candle[], seconds: number): Candle[] {
  const joined: Candle[] = [];
  for (const candle of candles) {
    const time = Math.floor(candle.time / seconds) * seconds;
    const last = joined.at(-1);
    if (last?.time !== time) joined.push({ ...candle, time });
    else {
      last.high = Math.max(last.high, candle.high);
      last.low = Math.min(last.low, candle.low);
      last.close = candle.close;
    }
  }
  return joined;
}

/** Features of every candle that has a next one, with the direction of that next one. */
function* rows(candles: Candle[], isTraining: boolean) {
  const { logs } = toTrack(candles.map(({ close }) => close));
  const split = candles.findIndex(({ time }) => time >= trainedUntil);
  const [first, end] = isTraining ? [LOOKBACK, split - 1] : [split, candles.length - 1];
  for (let index = first; index < end; index += 1) {
    const { open, close } = candles[index + 1];
    if (close !== open) yield [machineFeatures(candles, logs, index), Math.sign(close - open)] as const;
  }
}

const score = (weights: number[], features: number[]) =>
  features.reduce((sum, value, index) => sum + value * weights[index], 0);
const percent = (hits: number, count: number) => `${((100 * hits) / count).toFixed(1)}%`;

function train(cadence: ArenaCadence, all: Candle[][]) {
  let regression: Regression | null = null;
  for (const candles of all) {
    for (const [features, direction] of rows(candles, true)) {
      regression ??= new Regression(features.length);
      regression.add(features, direction);
    }
  }
  const weights = regression!.solve();
  const results = all.flatMap((candles, coin) =>
    Array.from(rows(candles, false), ([features, direction]) => {
      const value = score(weights, features);
      return { coin, sureness: Math.abs(value), right: value > 0 === direction > 0 };
    }),
  );
  const hits = (list: typeof results) => percent(list.filter(({ right }) => right).length, list.length);
  const surest = results.toSorted((a, b) => b.sureness - a.sureness).slice(0, results.length / 10);
  const coins = COINS.map((name, coin) => `${name} ${hits(results.filter((result) => result.coin === coin))}`);
  console.log(
    `${cadence}: ${hits(results)} of ${results.length} right, surest tenth ${hits(surest)}; ${coins.join(", ")}`,
  );
  return weights;
}

const load = (interval: "5m" | "1h", from: number) =>
  Promise.all(COINS.map((coin) => loadCandles(coin, interval, from, until, cache)));

console.log(`Trained until ${new Date(trainedUntil * 1000).toISOString()}. On the ${HOLDOUT / DAY} days after that:`);
const hourly = train("1h", await load("1h", Date.UTC(2021, 0, 1) / 1000));
const fine = await load("5m", until - 730 * DAY);
const quarterly = train(
  "15m",
  fine.map((candles) => join(candles, 900)),
);
const quick = train("5m", fine);

const table = (weights: number[]) => JSON.stringify(weights.map((weight) => Number(weight.toPrecision(5))));
writeFileSync(
  OUTPUT,
  `import type { ArenaModel } from "./arena.ts";

/** Written by scripts/train-arena.ts. Do not edit by hand. */
export const ARENA_MODEL: ArenaModel = {
  trainedUntil: ${trainedUntil},
  weights: {
    "5m": ${table(quick)},
    "15m": ${table(quarterly)},
    "1h": ${table(hourly)},
  },
};
`,
);

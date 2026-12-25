import { usTradingDay } from "./market-sessions.ts";

/**
 * How far price is going to move, whichever way.
 *
 * The size of candles is far more predictable than their direction: busy hours follow busy hours,
 * and every day has the same quiet and busy times. Each forecast is a weighted sum of what recent
 * candles and the same hour on earlier days looked like. scripts/train-storm.ts finds the weights,
 * using the functions in this file, and writes them to storm-model.ts.
 *
 * Everything is measured in logarithms relative to the coin's own last thirty days, so one set of
 * weights serves every coin and every price level.
 */

export interface HourCandle {
  /** Open time, unix seconds. */
  time: number;
  high: number;
  low: number;
  close: number;
}

export const HOUR = 3600;
const DAY = 24;
/** Hours of history that every forecast needs. */
export const HISTORY = 30 * DAY;
/** The forecast covers each of the next 24 hours, and the next 4 and 24 hours as a whole. */
export const LEADS = 24;
export const SPANS = [1, 4, 24] as const;
export type Span = (typeof SPANS)[number];

/** Days ahead for which volatility is forecast; those in between are interpolated. */
export const VOL_DAYS = [1, 2, 3, 5, 7, 10, 14, 21, 30] as const;

export interface Fit {
  weights: number[];
  /** What the weights left unexplained, at evenly spaced probabilities from 0 to 1. */
  errors: number[];
}

export interface StormModel {
  /** Unix seconds. Nothing after this was used to find the weights. */
  trainedUntil: number;
  /** The 1st to 24th hour ahead. */
  hours: Fit[];
  /** The next 4 and 24 hours as a whole. */
  spans: Record<4 | 24, Fit>;
  volatility: Record<(typeof VOL_DAYS)[number], number[]>;
}

/** Sums that make the average over any stretch of candles a subtraction. */
export interface Series {
  candles: HourCandle[];
  logRange: Float64Array;
  rangeSum: Float64Array;
  squareSum: Float64Array;
}

/** Exchanges close for maintenance now and then. Repeating the last candle keeps the hours aligned. */
function fillGaps(candles: HourCandle[]): HourCandle[] {
  return candles.flatMap((candle, index) => {
    const next = candles[index + 1];
    const missing = next ? Math.max(0, (next.time - candle.time) / HOUR - 1) : 0;
    return [
      candle,
      ...Array.from({ length: missing }, (_, step) => ({ ...candle, time: candle.time + (step + 1) * HOUR })),
    ];
  });
}

export function toSeries(source: HourCandle[]): Series {
  const candles = fillGaps(source);
  // A candle that never traded has no range; the logarithm needs something above zero.
  const logRange = Float64Array.from(candles, ({ high, low }) => Math.log(Math.max(Math.log(high / low), 1e-4)));
  const rangeSum = new Float64Array(candles.length + 1);
  const squareSum = new Float64Array(candles.length + 1);
  candles.forEach(({ close }, index) => {
    const move = index === 0 ? 0 : Math.log(close / candles[index - 1].close);
    rangeSum[index + 1] = rangeSum[index] + logRange[index];
    squareSum[index + 1] = squareSum[index] + move * move;
  });
  return { candles, logRange, rangeSum, squareSum };
}

/** Average over the `count` candles that end with `index`. */
const recent = (sums: Float64Array, index: number, count: number) =>
  (sums[index + 1] - sums[index + 1 - count]) / count;

/** The usual size of a candle over the last thirty days, as a logarithm. */
export const baseline = ({ rangeSum }: Series, index: number) => recent(rangeSum, index, HISTORY);

const holidays = new Map<number, boolean>();

/** A weekday on which the US stock market stays closed, given in days since 1970. Coins trade on, but more quietly. */
export function isUsHoliday(day: number) {
  let isClosed = holidays.get(day);
  if (isClosed === undefined) {
    const date = new Date(day * 86_400_000);
    const civil = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
    isClosed = date.getUTCDay() % 6 !== 0 && usTradingDay(civil) === "closed";
    holidays.set(day, isClosed);
  }
  return isClosed;
}

/** Weekend, US holiday, and an hour of a holiday in which the exchange would have been open. */
function calendar(time: number): [number, number, number] {
  const day = Math.floor(time / 86_400);
  const isWeekend = (day + 4) % 7 === 0 || (day + 4) % 7 === 6;
  const isHoliday = isUsHoliday(day);
  // 14:00 to 20:59 UTC lies within New York trading hours all year round, bar the first half hour in winter.
  const hour = (time / HOUR) % 24;
  return [Number(isWeekend), Number(isHoliday), Number(isHoliday && hour >= 14 && hour < 21)];
}

/** Average range at the hour `lead` ahead on the last `days` days. */
function sameHour({ logRange }: Series, index: number, lead: number, days: number) {
  let sum = 0;
  for (let day = 1; day <= days; day += 1) sum += logRange[index + lead - day * DAY];
  return sum / days;
}

/** What is known when candle `index` closes about the hours `from` to `to` after it. */
export function rangeFeatures(series: Series, index: number, from: number, to: number): number[] {
  const base = baseline(series, index);
  const { candles, logRange, rangeSum, squareSum } = series;
  let [week, month] = [0, 0];
  const days = [0, 0, 0];
  for (let lead = from; lead <= to; lead += 1) {
    week += sameHour(series, index, lead, 7);
    month += sameHour(series, index, lead, 28);
    calendar(candles[index].time + lead * HOUR).forEach((flag, kind) => (days[kind] += flag));
  }
  const hours = to - from + 1;
  const move = Math.abs(Math.log(candles[index].close / candles[index - 1].close));
  return [
    1,
    logRange[index] - base,
    recent(rangeSum, index, 3) - base,
    recent(rangeSum, index, 6) - base,
    recent(rangeSum, index, 24) - base,
    recent(rangeSum, index, 168) - base,
    week / hours - base,
    month / hours - base,
    ...days.map((count) => count / hours),
    Math.min(4, move / Math.sqrt(recent(squareSum, index, 168))),
  ];
}

/** Logarithm of the range that the candles after `index` cover together. */
export function spanRange({ candles }: Series, index: number, span: number) {
  let [high, low] = [-Infinity, Infinity];
  for (let step = 1; step <= span; step += 1) {
    high = Math.max(high, candles[index + step].high);
    low = Math.min(low, candles[index + step].low);
  }
  return Math.log(Math.max(Math.log(high / low), 1e-4));
}

/** Logarithm of the annualised volatility of `count` hourly moves. */
const logVolatility = (sums: Float64Array, end: number, count: number) =>
  0.5 * Math.log(Math.max(recent(sums, end, count), 1e-10) * 24 * 365);

export function volatilityFeatures({ squareSum, rangeSum }: Series, index: number): number[] {
  const month = logVolatility(squareSum, index, HISTORY);
  return [
    1,
    month,
    logVolatility(squareSum, index, DAY) - month,
    logVolatility(squareSum, index, 3 * DAY) - month,
    logVolatility(squareSum, index, 7 * DAY) - month,
    // Ranges see what happened inside each hour, which closing prices miss.
    recent(rangeSum, index, DAY) - recent(rangeSum, index, HISTORY),
  ];
}

/** What volatility over the `days` after candle `index` turned out to be. */
export const realizedAfter = ({ squareSum }: Series, index: number, days: number) =>
  logVolatility(squareSum, index + days * DAY, days * DAY);

export const dot = (weights: number[], values: number[]) =>
  weights.reduce((sum, weight, index) => sum + weight * values[index], 0);

/** Reads a table of values at evenly spaced probabilities. */
export function quantile(table: number[], probability: number) {
  const position = Math.min(1, Math.max(0, probability)) * (table.length - 1);
  const index = Math.min(table.length - 2, Math.floor(position));
  return table[index] + (table[index + 1] - table[index]) * (position - index);
}

/** The same table read the other way: the probability of staying below `value`. */
export function probabilityBelow(table: number[], value: number) {
  if (value <= table[0]) return 0;
  const next = table.findIndex((entry) => entry > value);
  if (next < 0) return 1;
  return (next - 1 + (value - table[next - 1]) / (table[next] - table[next - 1])) / (table.length - 1);
}

/** The middle of what each stretch of `span` hours covered over the last thirty days, as a logarithm. */
export function typicalRange(series: Series, index: number, span: number) {
  // Slices of typed arrays, because looking back on two months of forecasts does this 1,440 times.
  const ranges = (
    span === 1
      ? series.logRange.slice(index + 1 - HISTORY, index + 1)
      : Float64Array.from({ length: HISTORY }, (_, back) => spanRange(series, index - back - span, span))
  ).sort();
  return (ranges[HISTORY / 2 - 1] + ranges[HISTORY / 2]) / 2;
}

/** From very calm to very rough, by the chance that the hours will be larger than usual. */
export type Tier = 1 | 2 | 3 | 4 | 5;
const toTier = (chance: number) => Math.min(5, Math.floor(chance * 5) + 1) as Tier;

/** Ranges run from the lowest to the highest price, as a share of the price: 0.006 is 0.6%. */
export interface RangeForecast {
  /** Unix seconds. */
  start: number;
  end: number;
  expected: number;
  /** Eight in ten end up between these. */
  low: number;
  high: number;
  /** What this many hours usually cover. */
  typical: number;
  /** Chance of more than that. */
  chance: number;
  tier: Tier;
}

/** `expected` is where the table of errors starts from, `typical` the usual range; both are logarithms. */
function toForecast(start: number, span: number, expected: number, errors: number[], typical: number): RangeForecast {
  const chance = 1 - probabilityBelow(errors, typical - expected);
  const toShare = (logRange: number) => Math.expm1(Math.exp(logRange));
  return {
    start,
    end: start + span * HOUR,
    expected: toShare(expected + quantile(errors, 0.5)),
    low: toShare(expected + quantile(errors, 0.1)),
    high: toShare(expected + quantile(errors, 0.9)),
    typical: toShare(typical),
    chance,
    tier: toTier(chance),
  };
}

function forecastRange(series: Series, index: number, fit: Fit, from: number, to: number, typical: number) {
  const expected = baseline(series, index) + dot(fit.weights, rangeFeatures(series, index, from, to));
  return toForecast(series.candles[index].time + from * HOUR, to - from + 1, expected, fit.errors, typical);
}

/**
 * log(range of 24 hours / one day's worth of implied volatility) at evenly spaced probabilities, from
 * the same trades as option-value.ts. The middle, 0.406, is a range of 1.5 standard deviations.
 */
const DAY_ERRORS = [
  -0.458, -0.146, -0.024, 0.054, 0.111, 0.158, 0.207, 0.257, 0.305, 0.351, 0.406, 0.456, 0.505, 0.577, 0.637, 0.716,
  0.8, 0.903, 1.044, 1.215, 1.923,
];

/**
 * The next 24 hours as options that expire in a day see them. In 1,210 cases this was right about
 * "more or less than usual" 67.4% of the time and the model 64.2%; adding the model to it did not help.
 */
export function forecastDayFromOptions(series: Series, volatility: number): RangeForecast {
  const index = series.candles.length - 1;
  const start = series.candles[index].time + HOUR;
  return toForecast(start, DAY, Math.log(volatility / Math.sqrt(365)), DAY_ERRORS, typicalRange(series, index, DAY));
}

/** The next 1, 4 and 24 hours, counted from the close of candle `index`. */
export function forecastSpans(series: Series, model: StormModel, index = series.candles.length - 1): RangeForecast[] {
  return SPANS.map((span) =>
    forecastRange(
      series,
      index,
      span === 1 ? model.hours[0] : model.spans[span],
      1,
      span,
      typicalRange(series, index, span),
    ),
  );
}

/** Each of the next 24 hours. */
export function forecastHours(series: Series, model: StormModel, index = series.candles.length - 1): RangeForecast[] {
  const typical = typicalRange(series, index, 1);
  return model.hours.map((fit, lead) => forecastRange(series, index, fit, lead + 1, lead + 1, typical));
}

export interface PastForecast extends RangeForecast {
  actual: number;
}

/** What the model would have said an hour ahead of each of the last `count` candles, next to what they did. */
export function pastForecasts(series: Series, model: StormModel, count: number): PastForecast[] {
  const last = series.candles.length - 1;
  const first = Math.max(HISTORY, last - count);
  return Array.from({ length: Math.max(0, last - first) }, (_, step) => {
    const index = first + step;
    const forecast = forecastRange(series, index, model.hours[0], 1, 1, typicalRange(series, index, 1));
    return { ...forecast, actual: Math.expm1(Math.exp(series.logRange[index + 1])) };
  });
}

export interface TrackRecord {
  count: number;
  /** How often "larger than usual" or "smaller than usual" was right. */
  hitRate: number;
  tiers: Array<{ tier: Tier; count: number; larger: number }>;
}

export function trackRecord(past: PastForecast[]): TrackRecord | null {
  if (past.length === 0) return null;
  const isLarger = ({ actual, typical }: PastForecast) => actual > typical;
  return {
    count: past.length,
    hitRate: past.filter((item) => item.chance > 0.5 === isLarger(item)).length / past.length,
    tiers: ([1, 2, 3, 4, 5] as Tier[]).map((tier) => {
      const members = past.filter((item) => item.tier === tier);
      return { tier, count: members.length, larger: members.filter(isLarger).length / Math.max(1, members.length) };
    }),
  };
}

/** Annualised volatility expected over the next `days`; 0.6 is 60%. Beyond a month it stays where it is. */
export function forecastVolatility(series: Series, model: StormModel, days: number, index = series.candles.length - 1) {
  const features = volatilityFeatures(series, index);
  const at = (known: (typeof VOL_DAYS)[number]) => dot(model.volatility[known], features);
  const clamped = Math.min(VOL_DAYS[VOL_DAYS.length - 1], Math.max(VOL_DAYS[0], days));
  const next = VOL_DAYS.findIndex((known) => known >= clamped);
  if (next === 0 || VOL_DAYS[next] === clamped) return Math.exp(at(VOL_DAYS[next]));
  const [before, after] = [VOL_DAYS[next - 1], VOL_DAYS[next]];
  const position = Math.log(clamped / before) / Math.log(after / before);
  return Math.exp(at(before) * (1 - position) + at(after) * position);
}

import { LineStyle, type UTCTimestamp } from "lightweight-charts";
import { COLORS, STORM_COLORS } from "@/lib/constants";
import { calcDfmaIndicator, type DfmaSignal } from "@/lib/dfma-indicator";
import { calcBollingerBands, calcMACD, calcMovingAverage, calcRSI, type IndicatorPoint } from "@/lib/indicators";
import { closedUp, type PricedRecord } from "@/lib/odds-history";
import type { PastForecast, RangeForecast } from "@/lib/storm";
import type { ChartIndicators, KlinePoint } from "@/lib/types";

export type PaneGroup = "main" | "rsi" | "macd" | "odds" | "storm";

export interface LineSpec {
  id: string;
  group: PaneGroup;
  kind: "line" | "histogram";
  /** Name in the legend; lines without one are drawn but not listed. */
  label?: string;
  color: string;
  width?: 1 | 2;
  style?: LineStyle;
  data: IndicatorPoint[];
  /** Changes with the parameters behind the data. */
  version: string;
}

/** Bars are drawn in full where the crowd was right, and faintly where it was not. */
const LEANING = {
  up: { right: COLORS.up, wrong: "rgba(76,141,255,0.3)" },
  down: { right: COLORS.down, wrong: "rgba(255,93,93,0.3)" },
};

/**
 * How far the odds of each window leaned before it opened, in cents above or below even.
 *
 * Longer windows follow New York time, so each is drawn on the candle that starts closest to it.
 */
export function buildOddsSpec(
  records: PricedRecord[],
  upcoming: Array<{ start: number; odds: number }>,
  { first, interval }: { first: number; interval: number },
  label: string,
): LineSpec {
  const bars = records.flatMap((record) => {
    if (record.before === null) return [];
    const isUp = closedUp(record);
    const lean = record.before - 0.5;
    const color = isUp === null ? COLORS.forecast : LEANING[lean > 0 ? "up" : "down"][lean > 0 === isUp ? "right" : "wrong"];
    return [{ start: record.start, value: lean * 100, color }];
  });
  bars.push(...upcoming.map(({ start, odds }) => ({ start, value: (odds - 0.5) * 100, color: COLORS.forecast })));
  const data = new Map(
    bars.map(({ start, value, color }) => {
      const time = Math.round(start / interval) * interval;
      return [time, { time: time as UTCTimestamp, value, color }];
    }),
  );
  return {
    id: "odds",
    group: "odds",
    kind: "histogram",
    label,
    color: COLORS.forecast,
    // A bar without a candle would stretch the time axis.
    data: Array.from(data.values()).filter(({ time }) => time >= first).sort((a, b) => a.time - b.time),
    version: `${first}:${records.length}:${records.filter((record) => closedUp(record) !== null).length}:${upcoming.map(({ odds }) => odds).join()}`,
  };
}

/**
 * How far each hour travelled next to what had been forecast for it, in percent, and the hours to come.
 * On shorter candles an hour is drawn on the candle that opens it.
 */
export function buildStormSpecs(
  past: PastForecast[],
  hours: RangeForecast[],
  { first, until }: { first: number; until: number },
  labels: { actual: string; forecast: string },
): LineSpec[] {
  const known = past.filter(({ start }) => start >= first);
  const coming = hours.filter(({ start }) => start < until);
  const version = `${first}:${until}:${hours[0]?.start}`;
  const point = (start: number, value: number) => ({ time: start as UTCTimestamp, value: value * 100 });
  return [
    {
      id: "storm-range",
      group: "storm",
      kind: "histogram",
      label: labels.actual,
      color: "#8b96a5",
      data: [
        ...known.map(({ start, actual }) => ({ ...point(start, actual), color: "rgba(139,150,165,0.45)" })),
        ...coming.map(({ start, expected, tier }) => ({ ...point(start, expected), color: STORM_COLORS[tier - 1] })),
      ],
      version,
    },
    {
      id: "storm-forecast",
      group: "storm",
      kind: "line",
      label: labels.forecast,
      color: STORM_COLORS[3],
      data: [...known, ...coming].map(({ start, expected }) => point(start, expected)),
      version,
    },
  ];
}

export function buildLineSpecs(
  candles: KlinePoint[],
  { movingAverages, boll, rsi, macd, dfma }: ChartIndicators,
): { lines: LineSpec[]; signals: DfmaSignal[] } {
  const lines: LineSpec[] = [];
  let signals: DfmaSignal[] = [];

  for (const { id, enabled, type, period, color } of movingAverages) {
    if (!enabled) continue;
    lines.push({
      id,
      group: "main",
      kind: "line",
      label: `${type.toUpperCase()} ${period}`,
      color,
      data: calcMovingAverage(candles, period, type),
      version: `${type}:${period}`,
    });
  }

  if (boll.enabled) {
    const bands = calcBollingerBands(candles, boll.period, boll.stdDev);
    const base = { group: "main", kind: "line", version: `${boll.period}:${boll.stdDev}` } as const;
    lines.push(
      { ...base, id: "boll-middle", label: `BOLL ${boll.period}`, color: "#22b8cf", data: bands.middle },
      { ...base, id: "boll-upper", color: "rgba(34,184,207,0.6)", style: LineStyle.Dashed, data: bands.upper },
      { ...base, id: "boll-lower", color: "rgba(34,184,207,0.6)", style: LineStyle.Dashed, data: bands.lower },
    );
  }

  if (dfma.enabled) {
    const result = calcDfmaIndicator(candles);
    signals = result.signals;
    const base = { group: "main", kind: "line", version: "1" } as const;
    lines.push(
      { ...base, id: "dfma-20", label: "DFMA 20", color: "rgba(34,211,238,0.8)", data: result.ma20 },
      { ...base, id: "dfma-60", label: "DFMA 60", color: "#f59e0b", width: 2, data: result.ma60 },
      { ...base, id: "dfma-120", label: "DFMA 120", color: "rgba(168,85,247,0.75)", data: result.ma120 },
      { ...base, id: "dfma-stop", label: "DF止损", color: "rgba(239,68,68,0.85)", width: 2, style: LineStyle.Dashed, data: result.trailStop },
      { ...base, id: "dfma-add", label: "DF加仓", color: "rgba(16,185,129,0.8)", style: LineStyle.Dotted, data: result.nextAdd },
    );
  }

  if (rsi.enabled) {
    lines.push({
      id: "rsi",
      group: "rsi",
      kind: "line",
      label: `RSI ${rsi.period}`,
      color: "#f97316",
      data: calcRSI(candles, rsi.period),
      version: String(rsi.period),
    });
  }

  if (macd.enabled) {
    const result = calcMACD(candles, macd.fast, macd.slow, macd.signal);
    const base = { group: "macd", version: `${macd.fast}:${macd.slow}:${macd.signal}` } as const;
    lines.push(
      { ...base, id: "macd-histogram", kind: "histogram", color: "#64748b", data: result.histogram },
      { ...base, id: "macd-line", kind: "line", label: "MACD", color: "#22d3ee", data: result.macdLine },
      { ...base, id: "macd-signal", kind: "line", label: "Signal", color: "#f59e0b", data: result.signalLine },
    );
  }

  return { lines, signals };
}

import type { IChartApiBase, Logical, Time } from "lightweight-charts";

/** Anchors wall-clock time to the chart's bar index, including the space after the last candle. */
export interface TimeAnchor {
  /** Index and open time (unix seconds) of the last candle. */
  index: number;
  time: number;
  /** Seconds per candle. */
  interval: number;
}

/**
 * A candle drawn at index i covers [i - 0.5, i + 0.5], so an instant on a candle boundary falls
 * between two candles.
 */
export function timeToLogical(anchor: TimeAnchor, time: number) {
  return anchor.index + (time - anchor.time) / anchor.interval - 0.5;
}

/**
 * logicalToCoordinate() answers 0 for anything but whole indexes, so derive the scale from two of
 * them and extend it.
 */
export function createXScale(chart: IChartApiBase<Time>, anchor: TimeAnchor): ((time: number) => number) | null {
  const scale = chart.timeScale();
  const origin = scale.logicalToCoordinate(0 as Logical);
  const next = scale.logicalToCoordinate(1 as Logical);
  if (origin === null || next === null) return null;
  return (time) => origin + timeToLogical(anchor, time) * (next - origin);
}

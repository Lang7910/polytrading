import { LineStyle } from "lightweight-charts";
import { calcDfmaIndicator, type DfmaSignal } from "@/lib/dfma-indicator";
import { calcBollingerBands, calcMACD, calcMovingAverage, calcRSI, type IndicatorPoint } from "@/lib/indicators";
import type { ChartIndicators, KlinePoint } from "@/lib/types";

export type PaneGroup = "main" | "rsi" | "macd";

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

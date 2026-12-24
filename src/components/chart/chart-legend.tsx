"use client";

import type { LineSpec } from "@/components/chart/line-specs";
import { useI18n } from "@/components/i18n-provider";
import { changeTone, formatDateTime, formatLevel, formatPrice, formatSignedPercent, formatVolume } from "@/lib/format";
import type { ImpliedBands } from "@/lib/implied";
import type { Asset, KlinePoint } from "@/lib/types";

interface ChartLegendProps {
  asset: Asset;
  candles: KlinePoint[];
  lines: LineSpec[];
  cone: ImpliedBands[];
  /** Bar under the crosshair, unix seconds. */
  hoverTime: number | null;
}

/** MACD is in price units, so for a coin worth cents two decimals would read 0.00. */
function formatOscillator(value: number) {
  return Math.abs(value) >= 1 ? value.toFixed(2) : value.toPrecision(3);
}

function findByTime<T extends { time: number }>(points: readonly T[], time: number): T | undefined {
  let low = 0;
  let high = points.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (points[middle].time === time) return points[middle];
    if (points[middle].time < time) low = middle + 1;
    else high = middle - 1;
  }
  return undefined;
}

export function ChartLegend({ asset, candles, lines, cone, hoverTime }: ChartLegendProps) {
  const { t } = useI18n();
  const last = candles.at(-1);
  if (!last) return null;

  const isFuture = hoverTime !== null && hoverTime > last.time;
  const forecast = isFuture ? cone.find((bands) => bands.endTime / 1000 >= hoverTime) : undefined;
  const candle = (hoverTime !== null && findByTime(candles, hoverTime)) || last;
  const change = (candle.close / candle.open - 1) * 100;
  const tone = changeTone(change);

  return (
    <div className="pointer-events-none absolute left-3 top-2 z-10 max-w-[70%] space-y-1 text-[11px] leading-4 tabular-nums">
      {forecast ? (
        <div className="flex flex-wrap gap-x-3 text-forecast">
          <span>{t("chart.impliedAt", { time: formatDateTime(forecast.endTime) })}</span>
          <span>{t("chart.median")} {formatLevel(forecast.p50)}</span>
          <span>50% {formatLevel(forecast.p25)}–{formatLevel(forecast.p75)}</span>
          <span>80% {formatLevel(forecast.p10)}–{formatLevel(forecast.p90)}</span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-x-3 text-muted">
          {([["O", candle.open], ["H", candle.high], ["L", candle.low], ["C", candle.close]] as const).map(([name, value]) => (
            <span key={name}>
              {name} <span className={tone}>{formatPrice(value, asset)}</span>
            </span>
          ))}
          <span className={tone}>{formatSignedPercent(change)}</span>
          {candle.volume !== undefined && <span>V {formatVolume(candle.volume)}</span>}
        </div>
      )}
      <div className="flex flex-wrap gap-x-3">
        {lines.map((line) => {
          if (!line.label) return null;
          const point = findByTime(line.data as Array<{ time: number; value: number }>, candle.time);
          return (
            <span key={line.id} style={{ color: line.color }}>
              {line.label} {point && (line.group === "main" ? formatPrice(point.value, asset) : formatOscillator(point.value))}
            </span>
          );
        })}
      </div>
    </div>
  );
}

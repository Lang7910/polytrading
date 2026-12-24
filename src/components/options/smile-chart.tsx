"use client";

import { useState, type PointerEvent } from "react";
import { useI18n } from "@/components/i18n-provider";
import { VENUE_LABELS } from "@/components/options/venues";
import { formatLevel, formatVolatility } from "@/lib/format";
import { callDelta, type Slice, type Smile } from "@/lib/options";

const WIDTH = 340;
const HEIGHT = 132;
const PLOT = { left: 34, right: 6, top: 8, bottom: 18 };
const SAMPLES = 72;
/** Strikes further out than this trade too rarely to be worth the width. */
const DEVIATIONS = 2.5;

/** "Nice" values inside [low, high], about `count` of them. */
function ticks(low: number, high: number, count: number) {
  const raw = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((factor) => factor * power).find((value) => value >= raw) ?? raw;
  const first = Math.ceil(low / step);
  return Array.from({ length: Math.floor(high / step) - first + 1 }, (_, index) => (first + index) * step);
}

export function SmileChart({ smile, slice }: { smile: Smile; slice: Slice }) {
  const { t } = useI18n();
  const [hover, setHover] = useState<number | null>(null);

  const reach = DEVIATIONS * slice.at(0).iv * Math.sqrt(slice.years);
  const low = Math.max(-reach, smile.points[0].x);
  const high = Math.min(reach, smile.points[smile.points.length - 1].x);
  const curve = Array.from({ length: SAMPLES + 1 }, (_, index) => {
    const x = low + ((high - low) * index) / SAMPLES;
    return { x, iv: slice.at(x).iv };
  });
  const quotes = smile.points.filter((point) => point.x >= low && point.x <= high);
  const values = [...curve, ...quotes].map((point) => point.iv);
  const pad = Math.max(0.005, (Math.max(...values) - Math.min(...values)) * 0.12);
  const [minIv, maxIv] = [Math.min(...values) - pad, Math.max(...values) + pad];

  const strikeOf = (x: number) => slice.forward * Math.exp(x);
  const [minStrike, maxStrike] = [strikeOf(low), strikeOf(high)];
  const px = (strike: number) =>
    PLOT.left + ((strike - minStrike) / (maxStrike - minStrike)) * (WIDTH - PLOT.left - PLOT.right);
  const py = (iv: number) => PLOT.top + ((maxIv - iv) / (maxIv - minIv)) * (HEIGHT - PLOT.top - PLOT.bottom);

  const nearest =
    hover === null
      ? null
      : quotes.reduce((best, point) =>
          Math.abs(px(point.strike) - hover) < Math.abs(px(best.strike) - hover) ? point : best,
        );
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHover(((event.clientX - box.left) / box.width) * WIDTH);
  };

  return (
    <figure>
      <figcaption className="mb-1 flex justify-between gap-2 text-[11px] text-muted">
        <span>
          {t("options.smile")} · {VENUE_LABELS[smile.venue].name}
        </span>
        <span className="tabular-nums text-body">
          {nearest
            ? `${formatLevel(nearest.strike)}  IV ${formatVolatility(nearest.iv)}  Δ ${callDelta(slice, nearest.strike).toFixed(2)}`
            : `${t("options.forward")} ${formatLevel(slice.forward)}`}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full touch-pan-y select-none text-[10px] tabular-nums"
        role="img"
        aria-label={`${t("options.smile")}: ${quotes.map((point) => `${formatLevel(point.strike)} ${formatVolatility(point.iv)}`).join(", ")}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {ticks(minIv, maxIv, 3).map((iv) => (
          <g key={iv}>
            <line
              x1={PLOT.left}
              x2={WIDTH - PLOT.right}
              y1={py(iv)}
              y2={py(iv)}
              className="stroke-line"
              strokeWidth={1}
            />
            <text x={PLOT.left - 5} y={py(iv)} dy="0.32em" textAnchor="end" className="fill-muted">
              {Math.round(iv * 1000) / 10}%
            </text>
          </g>
        ))}
        {ticks(minStrike, maxStrike, 5).map((strike) => (
          <text key={strike} x={px(strike)} y={HEIGHT - 4} textAnchor="middle" className="fill-muted">
            {formatLevel(strike)}
          </text>
        ))}
        <line
          x1={px(slice.forward)}
          x2={px(slice.forward)}
          y1={PLOT.top}
          y2={HEIGHT - PLOT.bottom}
          className="stroke-muted"
          strokeDasharray="2 3"
        />
        <polyline
          points={curve.map((point) => `${px(strikeOf(point.x)).toFixed(1)},${py(point.iv).toFixed(1)}`).join(" ")}
          className="fill-none stroke-forecast"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {nearest && (
          <>
            <line
              x1={px(nearest.strike)}
              x2={px(nearest.strike)}
              y1={PLOT.top}
              y2={HEIGHT - PLOT.bottom}
              className="stroke-body"
              strokeWidth={1}
            />
            <circle
              cx={px(nearest.strike)}
              cy={py(nearest.iv)}
              r={4}
              className="fill-forecast stroke-panel"
              strokeWidth={2}
            />
          </>
        )}
      </svg>
    </figure>
  );
}

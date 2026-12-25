"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { START_POINTS, STAKE, type Contestant, type Standing } from "@/lib/arena";
import { formatDateTime } from "@/lib/format";

const WIDTH = 340;
const HEIGHT = 150;
/** 95 of 100 monkeys stay within this many standard deviations. */
const LUCK = 1.96;

interface PointsChartProps {
  standings: Standing[];
  selected: Contestant;
  /** Open time of each finished round, unix seconds. */
  starts: number[];
}

/** Points over all rounds: the selected contestant on top of the others, and the area that luck alone explains. */
export function PointsChart({ standings, selected, starts }: PointsChartProps) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState<number | null>(null);
  const count = starts.length;
  const luck = (rounds: number) => LUCK * STAKE * Math.sqrt(rounds);
  const all = standings.flatMap(({ curve }) => curve);
  const reach = 1.06 * Math.max(luck(count), ...all.map((points) => Math.abs(points - START_POINTS)));
  const x = (round: number) => (round / count) * WIDTH;
  const y = (points: number) => HEIGHT / 2 - ((points - START_POINTS) / reach) * (HEIGHT / 2);
  const path = (curve: number[]) =>
    [START_POINTS, ...curve].map((points, round) => `${x(round).toFixed(1)},${y(points).toFixed(1)}`).join(" ");
  const steps = Array.from({ length: 41 }, (_, step) => (step / 40) ** 2 * count);
  const funnel = [
    ...steps.map((round) => `${x(round).toFixed(1)},${y(START_POINTS + luck(round)).toFixed(1)}`),
    ...steps.toReversed().map((round) => `${x(round).toFixed(1)},${y(START_POINTS - luck(round)).toFixed(1)}`),
  ].join(" ");
  const chosen = standings.find(({ contestant }) => contestant === selected)!;
  const round = hovered ?? count - 1;
  const step = reach > 600 ? 500 : reach > 250 ? 200 : 100;
  const ticks = [START_POINTS + step, START_POINTS, START_POINTS - step];

  return (
    <div>
      <p className="mb-1 flex justify-between text-xs tabular-nums">
        <span className="font-medium text-bright">{t(`arena.${selected}`)}</span>
        <span className="text-muted">
          {formatDateTime(starts[round] * 1000)} <span className="text-bright">{chosen.curve[round]}</span>
        </span>
      </p>
      <div
        className="relative ml-8 touch-pan-y"
        onPointerMove={(event) => {
          const { left, width } = event.currentTarget.getBoundingClientRect();
          setHovered(Math.max(0, Math.min(count - 1, Math.round(((event.clientX - left) / width) * count) - 1)));
        }}
        onPointerLeave={() => setHovered(null)}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="block h-[150px] w-full"
          role="img"
          aria-label={t("arena.chart")}
        >
          <polygon points={funnel} className="fill-raised" />
          <line
            x1={0}
            x2={WIDTH}
            y1={HEIGHT / 2}
            y2={HEIGHT / 2}
            className="stroke-line"
            vectorEffect="non-scaling-stroke"
          />
          <g fill="none" strokeLinejoin="round">
            {standings
              .filter(({ contestant }) => contestant !== selected)
              .map(({ contestant, curve }) => (
                <polyline
                  key={contestant}
                  points={path(curve)}
                  className="stroke-muted/45"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            <polyline
              points={path(chosen.curve)}
              className="stroke-bright"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </g>
          {hovered !== null && (
            <line
              x1={x(hovered + 1)}
              x2={x(hovered + 1)}
              y1={0}
              y2={HEIGHT}
              className="stroke-muted/60"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <span
          className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-bright ring-2 ring-panel"
          style={{ left: `${((round + 1) / count) * 100}%`, top: y(chosen.curve[round]) }}
        />
        {ticks.map((points) => (
          <span
            key={points}
            className="pointer-events-none absolute right-full -translate-y-1/2 pr-1.5 text-[10px] tabular-nums text-muted"
            style={{ top: y(points) }}
          >
            {points}
          </span>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] leading-4 text-muted">
        <span className="mr-1.5 inline-block h-2.5 w-4 rounded-sm bg-raised align-[-1px]" />
        {t("arena.luck")}
      </p>
    </div>
  );
}

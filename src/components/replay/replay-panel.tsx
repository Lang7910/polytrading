"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { ShareBar } from "@/components/review/share-bar";
import { PanelSection } from "@/components/terminal/panel-section";
import type { Replay } from "@/hooks/use-replay";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import { changeTone, formatDateTime, formatDay, formatLevel, formatSignedPercent } from "@/lib/format";
import type { Share } from "@/lib/odds-history";
import { MATCHES, SHAPE, type Ghost } from "@/lib/replay";
import type { Timeframe } from "@/lib/types";
import { cn } from "@/lib/utils";

const percent = (value: number) => `${Math.round(value * 100)}%`;
const margin = ({ low, high }: Share) => `${percent(low)}–${percent(high)}`;
const toChange = (move: number) => Math.expm1(move) * 100;

const WIDTH = 96;
const HEIGHT = 22;

/** The stretch that was compared in grey, what came after it in the colour of its direction. */
function Sparkline({ before, after }: Ghost) {
  const moves = [...before, ...after];
  const [low, high] = [Math.min(...moves), Math.max(...moves)];
  const points = moves.map((move, index) => {
    const x = (index / (moves.length - 1)) * WIDTH;
    return `${x.toFixed(1)},${(HEIGHT - 2 - ((move - low) / (high - low || 1)) * (HEIGHT - 4)).toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-[22px] w-full" preserveAspectRatio="none" aria-hidden>
      <g fill="none" strokeWidth={1.5} strokeLinejoin="round">
        <polyline
          points={points.slice(0, before.length).join(" ")}
          className="stroke-muted"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={points.slice(before.length - 1).join(" ")}
          className={after[after.length - 1] >= 0 ? "stroke-up" : "stroke-down"}
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
}

const AHEAD_COLUMNS = "grid grid-cols-[52px_1fr_50px_112px] items-center gap-x-2";
const MATCH_COLUMNS = "grid grid-cols-[92px_1fr_38px_54px] items-center gap-x-2";
const RECORD_COLUMNS = "grid grid-cols-[52px_1fr_38px_72px_36px] items-center gap-x-2";

interface ReplayPanelProps {
  replay: Replay;
  timeframe: Timeframe;
  /** Whether older candles are still being read. */
  isComplete: boolean;
  /** Which match the chart picks out, by its `time`. */
  onFocus: (time: number | null) => void;
}

export function ReplayPanel({ replay, timeframe, isComplete, onFocus }: ReplayPanelProps) {
  const { t } = useI18n();
  const [pinned, setPinned] = useState<number | null>(null);
  const { ghosts, outcomes, record, price, from, count, since } = replay;
  const [next] = record;
  const isBetter = next?.right && next.right.low > 0.5;

  return (
    <>
      <PanelSection title={t("replay.title")} hint={t("replay.hint", { shape: SHAPE, matches: MATCHES })}>
        <div className={cn(AHEAD_COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
          <span className="text-left">{t("replay.after")}</span>
          <span className="text-left">{t("replay.rose", { matches: MATCHES })}</span>
          <span>{t("replay.median")}</span>
          <span>{t("replay.range80")}</span>
        </div>
        <ul className="space-y-1.5 text-right text-xs tabular-nums">
          {outcomes.map(({ ahead, rose, median, low, high }) => (
            <li
              key={ahead}
              className={AHEAD_COLUMNS}
              title={formatDateTime((from + ahead * TIMEFRAME_SECONDS[timeframe]) * 1000)}
            >
              <span className="text-left text-body">{t("replay.candles", { count: ahead })}</span>
              <span className="flex items-center gap-2">
                <span className="flex h-2 flex-1 gap-0.5" aria-hidden>
                  <span className="rounded-l-[3px] bg-up" style={{ width: percent(rose / MATCHES) }} />
                  <span className="flex-1 rounded-r-[3px] bg-down" />
                </span>
                <span className="w-4 text-bright">{rose}</span>
              </span>
              <span className={changeTone(toChange(median))}>{formatSignedPercent(toChange(median))}</span>
              <span className="text-body">
                {formatLevel(price * Math.exp(low))}–{formatLevel(price * Math.exp(high))}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2.5 rounded-md bg-raised px-3 py-2 text-xs leading-5 text-body">{t("replay.caution")}</p>
      </PanelSection>

      <PanelSection
        title={t("replay.matches", { matches: MATCHES })}
        hint={t("replay.matchesHint", {
          count: count.toLocaleString("en-US"),
          timeframe,
          since: formatDay(since * 1000),
        })}
      >
        {!isComplete && (
          <p className="mb-2 text-[11px] leading-4 text-muted" role="status">
            {t("replay.loadingOlder")}
          </p>
        )}
        <div className={cn(MATCH_COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
          <span className="text-left">{t("replay.when")}</span>
          <span className="text-left">{t("replay.path")}</span>
          <span>{t("replay.similarity")}</span>
          <span>{t("replay.later", { count: ghosts[0].after.length })}</span>
        </div>
        <ul className="-mx-2 text-xs tabular-nums" onPointerLeave={() => onFocus(pinned)}>
          {ghosts.map((ghost) => {
            const change = toChange(ghost.after[ghost.after.length - 1]);
            const isPinned = pinned === ghost.time;
            return (
              <li key={ghost.time}>
                <button
                  type="button"
                  aria-pressed={isPinned}
                  onPointerEnter={(event) => event.pointerType === "mouse" && onFocus(ghost.time)}
                  onClick={() => {
                    const time = isPinned ? null : ghost.time;
                    setPinned(time);
                    onFocus(time);
                  }}
                  className={cn(
                    MATCH_COLUMNS,
                    "w-full rounded px-2 py-0.5 text-right hover:bg-raised",
                    isPinned && "bg-raised",
                  )}
                >
                  <span className="text-left text-body">
                    {timeframe === "1d"
                      ? formatDay(ghost.time * 1000)
                      : `${formatDay(ghost.time * 1000).slice(2)} ${formatDateTime(ghost.time * 1000).slice(6)}`}
                  </span>
                  <Sparkline {...ghost} />
                  <span className="text-muted">{percent(ghost.similarity)}</span>
                  <span className={changeTone(change)}>{formatSignedPercent(change)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </PanelSection>

      {next?.right && (
        <PanelSection title={t("replay.record")} hint={t("replay.recordHint", { count: next.within?.count ?? 0 })}>
          <p className="mb-2.5 rounded-md bg-raised px-3 py-2 text-xs leading-5 text-body">
            {t("replay.hitRate", {
              count: next.right.count,
              share: percent(next.right.value),
              margin: margin(next.right),
            })}{" "}
            <span className="font-medium text-bright">
              {t(isBetter ? "replay.verdictBetter" : "replay.verdictCoin")}
            </span>
          </p>
          <div className={cn(RECORD_COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
            <span className="text-left">{t("replay.after")}</span>
            <span className="text-center">{t("replay.direction")}</span>
            <span />
            <span>{t("replay.within")}</span>
            <span>{t("review.cases")}</span>
          </div>
          <ul className="space-y-1 text-right text-xs tabular-nums">
            {record.map(({ ahead, right, within }) => (
              <li key={ahead} className={RECORD_COLUMNS} title={right ? margin(right) : undefined}>
                <span className="text-left text-body">{t("replay.candles", { count: ahead })}</span>
                {right ? <ShareBar share={right} /> : <span />}
                <span className="text-bright">{right ? percent(right.value) : "–"}</span>
                <span className="text-body">{within ? percent(within.value) : "–"}</span>
                <span className="text-muted">{within?.count ?? 0}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] leading-4 text-muted">{t("replay.recordNote")}</p>
        </PanelSection>
      )}
    </>
  );
}

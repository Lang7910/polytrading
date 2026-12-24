"use client";

import { useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n-provider";
import { ShareBar, shareTone } from "@/components/review/share-bar";
import type { DirectionalRow } from "@/components/terminal/directional-table";
import { PanelSection } from "@/components/terminal/panel-section";
import { SegmentedControl } from "@/components/terminal/segmented-control";
import { useNow } from "@/hooks/use-now";
import { formatCents, formatCountdown, formatLevel, formatProbability } from "@/lib/format";
import {
  CADENCE_SECONDS,
  groupByOdds,
  groupOf,
  hitRate,
  oddsAfter,
  outlook,
  similar,
  similarUpShare,
  STAGES,
  type DirectionalCadence,
  type PricedRecord,
  type Share,
  type Stage,
} from "@/lib/odds-history";
import { cn } from "@/lib/utils";

const HORIZONS = [1, 3, 5];
/** Fewer cases than this say nothing, whatever share they show. */
const MIN_CASES = 30;

interface ReviewPanelProps {
  cadence: DirectionalCadence;
  records: PricedRecord[];
  progress: { done: number; total: number } | null;
  /** The running window and the ones after it, with live odds. */
  row: DirectionalRow | null;
  spot: number | null;
}

/** The latest stage that the running window has reached. */
function stageAt(elapsed: number): Stage {
  return elapsed >= 2 / 3 ? "twoThirds" : elapsed >= 1 / 3 ? "third" : "before";
}

const percent = (value: number) => `${Math.round(value * 100)}%`;
const margin = ({ low, high }: Share) => `${percent(low)}–${percent(high)}`;

function Verdict({ children }: { children: ReactNode }) {
  return <p className="rounded-md bg-raised px-3 py-2 text-xs leading-5 text-body">{children}</p>;
}

const NOW_COLUMNS = "grid grid-cols-[64px_40px_1fr_38px_38px] items-center gap-x-2";
const GROUP_COLUMNS = "grid grid-cols-[64px_1fr_38px_38px] items-center gap-x-2";
const NEXT_COLUMNS = "grid grid-cols-[64px_1fr_38px_112px] items-center gap-x-2";

export function ReviewPanel({ cadence, records, progress, row, spot }: ReviewPanelProps) {
  const { t } = useI18n();
  const now = useNow(1000);
  const [stage, setStage] = useState<Stage>("before");
  const seconds = CADENCE_SECONDS[cadence];

  const hits = hitRate(records);
  const habit = oddsAfter(records, seconds);
  const groups = groupByOdds(records, stage);
  const verdict = !hits
    ? null
    : hits.low > 0.5
      ? "review.verdictBetter"
      : hits.high < 0.5
        ? "review.verdictWorse"
        : "review.verdictCoin";

  const remaining = row ? Math.min(1, Math.max(0, (row.current.endTime - now) / 1000 / seconds)) : 0;
  const currentStage = stageAt(1 - remaining);
  // Until a third has passed there is no past reading to compare the live odds with, so use the opening one.
  const opening = records.findLast((record) => row && record.start === row.current.endTime / 1000 - seconds)?.before;
  const currentOdds = currentStage === "before" ? opening : row?.current.markets[0].yes;
  const lines = row
    ? [
        {
          key: "current",
          label: t("review.current"),
          stage: currentStage,
          odds: currentOdds ?? null,
        },
        ...row.following.map((event, index) => ({
          key: event.id,
          label: t("review.next", { count: index + 1 }),
          stage: "before" as const,
          odds: event.markets[0].yes,
        })),
      ]
    : [];

  const volatility = records.findLast((record) => record.volatility !== null)?.volatility ?? null;
  const cases = currentOdds === undefined || currentOdds === null ? [] : similar(records, currentStage, currentOdds);
  const outlooks =
    volatility === null ? [] : HORIZONS.flatMap((count) => outlook(cases, volatility, remaining, count) ?? []);

  return (
    <>
      <PanelSection title={t("review.title", { cadence })} hint={t("review.hint", { count: records.length, cadence })}>
        {progress && (
          <div className="mb-2.5" role="status">
            <p className="text-[11px] tabular-nums text-muted">{t("review.loadingMore", progress)}</p>
            <span className="mt-1 block h-1 overflow-hidden rounded-full bg-raised">
              <span
                className="block h-full rounded-full bg-forecast transition-[width] duration-500"
                style={{ width: percent(progress.done / progress.total) }}
              />
            </span>
          </div>
        )}
        {hits && verdict && (
          <Verdict>
            {t("review.hitRate", { count: hits.count, share: percent(hits.value), margin: margin(hits) })}{" "}
            <span className="font-medium text-bright">{t(verdict)}</span>
          </Verdict>
        )}
        {seconds > 3600 && <p className="mt-2 text-[11px] leading-4 text-muted">{t("review.offset")}</p>}
      </PanelSection>

      {lines.length > 0 && (
        <PanelSection title={t("review.now")} hint={t("review.nowHint")}>
          <div className={cn(NOW_COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
            <span />
            <span>{t("review.odds")}</span>
            <span className="text-center">{t("review.similar")}</span>
            <span>{t("review.rose")}</span>
            <span>{t("review.cases")}</span>
          </div>
          <ul className="space-y-1 text-xs tabular-nums">
            {lines.map(({ key, label, stage: lineStage, odds }) => {
              const up = odds === null ? null : similarUpShare(records, lineStage, odds);
              const isUsable = up !== null && up.count >= MIN_CASES;
              return (
                <li key={key} className={cn(NOW_COLUMNS, "text-right")} title={up ? margin(up) : undefined}>
                  <span className="text-left text-body">{label}</span>
                  <span className="text-forecast">
                    {odds === null ? "–" : `${formatCents(Math.round(odds * 200) / 200)}¢`}
                  </span>
                  {isUsable ? (
                    <ShareBar share={up} />
                  ) : (
                    <span className="text-center text-[11px] text-muted">{t("review.tooFew")}</span>
                  )}
                  <span className={isUsable ? shareTone(up) : "text-muted"}>{isUsable ? percent(up.value) : "–"}</span>
                  <span className="text-muted">{up?.count ?? 0}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-1.5 text-[11px] leading-4 text-muted">
            {row && t("review.closesIn", { time: formatCountdown(row.current.endTime - now) })}{" "}
            {currentStage === "before"
              ? t("review.usesOpening")
              : t("review.usesLive", { stage: t(`review.${currentStage}`) })}
          </p>

          {outlooks.length > 0 && spot !== null && (
            <div className="mt-3 border-t pt-3 text-xs tabular-nums">
              <div className={cn(NEXT_COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
                <span className="text-left">{t("review.after")}</span>
                <span className="text-center">{t("review.similar")}</span>
                <span>{t("review.rose")}</span>
                <span>{t("review.range80")}</span>
              </div>
              <ul className="space-y-1">
                {outlooks.map(({ windows, up, low, high }) => (
                  <li key={windows} className={cn(NEXT_COLUMNS, "text-right")} title={margin(up)}>
                    <span className="text-left text-body">{t("review.windows", { count: windows })}</span>
                    <ShareBar share={up} />
                    <span className={shareTone(up)}>{percent(up.value)}</span>
                    <span className="text-body">
                      {formatLevel(spot * Math.exp(low))}–{formatLevel(spot * Math.exp(high))}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] leading-4 text-muted">{t("review.afterHint")}</p>
            </div>
          )}
        </PanelSection>
      )}

      <PanelSection title={t("review.accuracy")} hint={t("review.accuracyHint")}>
        <SegmentedControl
          className="mb-2"
          options={STAGES.map((value) => ({ value, label: t(`review.${value}`) }))}
          value={stage}
          onChange={setStage}
        />
        <div className={cn(GROUP_COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
          <span className="text-left">{t("review.odds")}</span>
          <span className="flex justify-between">
            <span>0%</span>
            <span>50%</span>
            <span>100%</span>
          </span>
          <span>{t("review.rose")}</span>
          <span>{t("review.cases")}</span>
        </div>
        <ul className="text-xs tabular-nums">
          {groups.toReversed().map(({ low, high, odds, up }) => {
            const isCurrent =
              stage === currentStage && currentOdds != null && groupOf(stage, currentOdds) === groupOf(stage, odds);
            return (
              <li
                key={low}
                className={cn(GROUP_COLUMNS, "-mx-2 rounded px-2 py-0.5 text-right", isCurrent && "bg-raised")}
                title={`${formatProbability(odds)} → ${percent(up.value)} (${margin(up)})`}
              >
                <span className="text-left text-body">
                  {low === 0 ? `< ${high * 100}¢` : high === 1 ? `> ${low * 100}¢` : `${low * 100}–${high * 100}¢`}
                </span>
                <ShareBar share={up} odds={odds} />
                <span className={up.count >= MIN_CASES ? shareTone(up) : "text-muted"}>{percent(up.value)}</span>
                <span className="text-muted">{up.count}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-[3px] rounded-sm bg-forecast" /> {t("review.legendOdds")}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-body" /> {t("review.legendActual")}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-4 rounded-full bg-body/35" /> {t("review.legendMargin")}
          </span>
        </p>
      </PanelSection>

      {habit.rise !== null && habit.fall !== null && (
        <PanelSection title={t("review.habit")} hint={t("review.habitHint")}>
          <dl className="grid grid-cols-2 gap-2">
            {(
              [
                ["review.afterRise", habit.rise],
                ["review.afterFall", habit.fall],
              ] as const
            ).map(([label, odds]) => (
              <div key={label}>
                <dt className="text-[11px] text-muted">{t(label)}</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-bright">{(odds * 100).toFixed(1)}¢</dd>
              </div>
            ))}
          </dl>
        </PanelSection>
      )}
    </>
  );
}

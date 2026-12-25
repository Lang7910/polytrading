"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import { PointsChart } from "@/components/arena/points-chart";
import { useI18n } from "@/components/i18n-provider";
import { PanelSection } from "@/components/terminal/panel-section";
import type { PlayedArena, PlayedOdds } from "@/hooks/use-arena";
import { useNow } from "@/hooks/use-now";
import { PLAYERS, STAKE, START_POINTS, type ArenaCadence, type Call, type Contestant } from "@/lib/arena";
import { ARENA_MODEL } from "@/lib/arena-model";
import { formatClock, formatCountdown, formatLevel } from "@/lib/format";
import { CADENCE_SECONDS } from "@/lib/odds-history";
import type { Timeframe } from "@/lib/types";
import { cn } from "@/lib/utils";

const percent = (value: number) => `${Math.round(value * 100)}%`;

const SIDES = [
  { call: 1, label: "arena.up", icon: ArrowUp, tone: "text-up", frame: "border-up/50 bg-up/10" },
  { call: -1, label: "arena.down", icon: ArrowDown, tone: "text-down", frame: "border-down/50 bg-down/10" },
] as const;

function CallMark({ call }: { call: Call }) {
  const { t } = useI18n();
  const side = SIDES.find((item) => item.call === call);
  if (!side) return <span className="text-muted">–</span>;
  return (
    <span className={cn("inline-flex items-center justify-end gap-0.5", side.tone)}>
      <side.icon className="h-3 w-3" /> {t(side.label)}
    </span>
  );
}

const ROW = "grid grid-cols-[16px_1fr_44px_44px_48px] items-center gap-x-2";

interface ArenaPanelProps {
  arena: PlayedArena;
  cadence: ArenaCadence;
  /** Timeframe of the chart, which can be longer than the rounds. */
  timeframe: Timeframe;
  spot: number | null;
  /** How far the crowd's past odds have been read. */
  odds: PlayedOdds;
}

export function ArenaPanel({ arena, cadence, timeframe, spot, odds }: ArenaPanelProps) {
  const { t } = useI18n();
  const now = useNow(1000);
  const [choice, setChoice] = useState<Contestant | null>(null);
  const { rounds, standings, say, open } = arena;
  const running = rounds[rounds.length - 1];
  const finished = rounds.slice(0, -1);
  const selected = standings.find(({ contestant }) => contestant === choice) ?? standings[0];
  const end = (running.start + CADENCE_SECONDS[cadence]) * 1000;
  const leading = spot === null ? 0 : Math.sign(spot - open);
  const idle = standings.filter(({ contestant }) => running.calls[contestant] === 0);

  return (
    <>
      <PanelSection
        title={t("arena.round", { from: formatClock(running.start * 1000), to: formatClock(end) })}
        hint={t("arena.roundHint", { open: formatLevel(open), time: formatCountdown(end - now) })}
      >
        <div className="grid grid-cols-2 gap-2">
          {SIDES.map(({ call, label, icon: Icon, tone, frame }) => (
            <div key={call} className={cn("rounded-md border px-3 py-2", leading === call ? frame : "border-line")}>
              <p className={cn("flex items-center gap-1 text-xs font-semibold", tone)}>
                <Icon className="h-3.5 w-3.5" /> {t(label)}
                {leading === call && <span className="ml-auto text-[11px] font-normal">{t("arena.leading")}</span>}
              </p>
              <ul className="mt-1 min-h-5 text-xs leading-5 text-body">
                {standings
                  .filter(({ contestant }) => running.calls[contestant] === call)
                  .map(({ contestant }) => (
                    <li key={contestant}>{t(`arena.${contestant}`)}</li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
        {idle.length > 0 && (
          <p className="mt-2 text-[11px] leading-4 text-muted">
            {t("arena.idle", { names: idle.map(({ contestant }) => t(`arena.${contestant}`)).join(t("arena.comma")) })}
          </p>
        )}
      </PanelSection>

      <PanelSection
        title={t("arena.title", { cadence })}
        hint={t("arena.hint", { count: finished.length, stake: STAKE, points: START_POINTS })}
      >
        {timeframe !== cadence && CADENCE_SECONDS[cadence] === 3600 && (
          <p className="mb-2 text-[11px] leading-4 text-muted">{t("arena.tooLong", { timeframe })}</p>
        )}
        {(odds.progress || !odds.records) && (
          <p className="mb-2 text-[11px] tabular-nums text-muted" role="status">
            {odds.progress
              ? t("arena.loadingOdds", odds.progress)
              : t(odds.error ? "arena.oddsError" : "arena.waitingOdds")}
          </p>
        )}
        <div className={cn(ROW, "mb-1 px-2 text-right text-[11px] text-muted")}>
          <span className="col-span-2 text-left">{t("arena.contestant")}</span>
          <span>{t("arena.call")}</span>
          <span>{t("arena.right")}</span>
          <span>{t("arena.points")}</span>
        </div>
        <ol className="mb-3 text-xs tabular-nums">
          {standings.map(({ contestant, points, right }, index) => (
            <li key={contestant}>
              <button
                type="button"
                aria-pressed={contestant === selected.contestant}
                onClick={() => setChoice(contestant)}
                className={cn(
                  ROW,
                  "h-7 w-full rounded px-2 text-right hover:bg-raised",
                  contestant === selected.contestant && "bg-raised",
                )}
              >
                <span className="text-left text-muted">{index + 1}</span>
                <span className="text-left font-medium text-bright">{t(`arena.${contestant}`)}</span>
                <CallMark call={running.calls[contestant]} />
                <span className="text-body">{right ? percent(right.value) : "–"}</span>
                <span className="font-semibold text-bright">{right ? points : "–"}</span>
              </button>
            </li>
          ))}
        </ol>

        <PointsChart standings={standings} selected={selected.contestant} starts={finished.map(({ start }) => start)} />

        <div className="mt-3 rounded-md bg-raised px-3 py-2 text-xs leading-5 text-body">
          <p>
            {t(`arena.${selected.contestant}About`, {
              until: new Date(ARENA_MODEL.trainedUntil * 1000).toISOString().slice(0, 7),
            })}
          </p>
          {selected.right && selected.monkeys !== null && (
            <p className="mt-1 text-bright">
              {t("arena.record", { count: selected.right.count, share: `${(selected.right.value * 100).toFixed(1)}%` })}{" "}
              {selected.monkeys === 0 ? t("arena.noMonkeys") : t("arena.monkeys", { count: selected.monkeys })}
            </p>
          )}
        </div>
        {selected.contestant === "council" && (
          <ul className="mt-2.5 space-y-1 text-xs tabular-nums" aria-label={t("arena.say")}>
            {PLAYERS.map((player) => (
              <li key={player} className="grid grid-cols-[72px_1fr_40px] items-center gap-x-2">
                <span className="text-body">{t(`arena.${player}`)}</span>
                <span className="h-2 overflow-hidden rounded-r-[3px] bg-raised">
                  <span className="block h-full rounded-r-[3px] bg-body" style={{ width: percent(say[player]) }} />
                </span>
                <span className="text-right text-muted">{percent(say[player])}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2.5 text-[11px] leading-4 text-muted">{t("arena.note")}</p>
      </PanelSection>
    </>
  );
}

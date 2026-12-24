"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Ladder } from "@/components/terminal/ladder";
import { changeTone, formatCountdown, formatDateTime, formatLevel, formatProbability } from "@/lib/format";
import { probabilityAbove, type Expiry } from "@/lib/implied";
import { sliceAt, type Smile } from "@/lib/options";
import { cn } from "@/lib/utils";

interface SettlementListProps {
  expiries: Expiry[];
  spot: number | null;
  surface: Smile[] | null;
  now: number;
  /** End time of the expanded expiry. */
  selected: number | null;
  onSelect: (endTime: number) => void;
}

const COLUMNS = "grid grid-cols-[76px_1fr_52px_40px] items-center gap-x-3";

/** With less time than this left, the volatility of options expiring a day later says little. */
const MIN_COMPARABLE_MS = 3_600_000;

export function SettlementList({ expiries, spot, surface, now, selected, onSelect }: SettlementListProps) {
  const { t } = useI18n();
  const [ladder, setLadder] = useState<"above" | "range">("above");

  // One shared scale, so that rows can be compared at a glance.
  const prices = expiries.flatMap(({ bands }) => (bands ? [bands.p10, bands.p90] : []));
  if (spot !== null) prices.push(spot);
  const low = Math.min(...prices);
  const span = Math.max(...prices) - low || 1;
  const percent = (price: number) => ((price - low) / span) * 100;

  return (
    <div>
      <div className={cn(COLUMNS, "mb-1 text-[11px] text-muted")}>
        <span>{t("panel.expiry")}</span>
        <span className="text-center">50% / 80%</span>
        <span className="text-right">{t("panel.median")}</span>
        <span className="text-right" title={t("panel.aboveSpotHint")}>&gt;{t("panel.spot")}</span>
      </div>
      <ul>
        {expiries.map((expiry) => {
          const { bands, endTime } = expiry;
          const isOpen = endTime === selected;
          const above = spot === null ? null : probabilityAbove(expiry.distribution, spot);
          const shown = expiry[ladder] ?? expiry.above ?? expiry.range!;
          const options =
            isOpen && surface && spot !== null && endTime - now > MIN_COMPARABLE_MS ? sliceAt(surface, spot, endTime, now) : null;
          return (
            <li key={endTime} className={cn("-mx-2 rounded-md px-2", isOpen && "bg-raised/60 pb-2")}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => onSelect(endTime)}
                className={cn(COLUMNS, "-mx-2 w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left text-xs tabular-nums hover:bg-raised")}
              >
                <span className={isOpen ? "font-medium text-bright" : "text-body"}>{formatDateTime(endTime)}</span>
                <span className="relative h-3" aria-hidden>
                  {bands && (
                    <>
                      <span
                        className="absolute top-1 h-1 rounded-full bg-forecast/25"
                        style={{ left: `${percent(bands.p10)}%`, width: `${percent(bands.p90) - percent(bands.p10)}%` }}
                      />
                      <span
                        className="absolute top-1 h-1 rounded-full bg-forecast/60"
                        style={{ left: `${percent(bands.p25)}%`, width: `${percent(bands.p75) - percent(bands.p25)}%` }}
                      />
                      <span
                        className="absolute top-0.5 h-2 w-0.5 -translate-x-1/2 rounded-full bg-forecast"
                        style={{ left: `${percent(bands.p50)}%` }}
                      />
                    </>
                  )}
                  {spot !== null && (
                    <span className="absolute inset-y-0 w-px bg-bright/50" style={{ left: `${percent(spot)}%` }} />
                  )}
                </span>
                <span className="text-right text-bright">{bands ? formatLevel(bands.p50) : "–"}</span>
                <span className={cn("text-right font-medium", above === null ? "text-muted" : changeTone(Math.round(above * 100) - 50))}>
                  {above === null ? "–" : formatProbability(above)}
                </span>
              </button>
              {isOpen && (
                <div className="pt-1">
                  <div className="mb-2 flex items-center justify-between text-[11px] text-muted">
                    <span className="tabular-nums">
                      {bands
                        ? `80%  ${formatLevel(bands.p10)}–${formatLevel(bands.p90)}`
                        : t("panel.sparse")}
                      <span className="ml-2">{formatCountdown(endTime - now)}</span>
                    </span>
                    {expiry.above && expiry.range && (
                      <span className="flex rounded-md bg-canvas p-0.5" role="group">
                        {(["above", "range"] as const).map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            aria-pressed={shown.kind === kind}
                            onClick={() => setLadder(kind)}
                            className={cn("rounded px-2 py-0.5", shown.kind === kind ? "bg-raised text-bright" : "hover:text-bright")}
                          >
                            {t(kind === "above" ? "panel.strikes" : "panel.buckets")}
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                  <Ladder event={shown} spot={spot} options={options} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

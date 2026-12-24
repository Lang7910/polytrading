"use client";

import { useI18n } from "@/components/i18n-provider";
import { Ladder } from "@/components/terminal/ladder";
import { formatDateTime, formatLevel, formatProbability } from "@/lib/format";
import type { PredictionEvent, PredictionMarket } from "@/lib/types";
import { cn } from "@/lib/utils";

interface TouchListProps {
  events: PredictionEvent[];
  spot: number | null;
  /** Id of the expanded event. */
  selected: string | null;
  onSelect: (id: string) => void;
}

const COLUMNS = "grid grid-cols-[76px_1fr_1fr] items-center gap-x-3";

function nearest(event: PredictionEvent, side: "up" | "down"): PredictionMarket | undefined {
  const levels = event.markets.filter((market) => market.side === side);
  // Markets are sorted by strike, so the closest one is at the end facing spot.
  return side === "up" ? levels[0] : levels.at(-1);
}

export function TouchList({ events, spot, selected, onSelect }: TouchListProps) {
  const { t } = useI18n();
  return (
    <div>
      <div className={cn(COLUMNS, "mb-1 text-[11px] text-muted")}>
        <span>{t("panel.expiry")}</span>
        <span>{t("panel.hitNearest")} ↓</span>
        <span>{t("panel.hitNearest")} ↑</span>
      </div>
      <ul>
        {events.map((event) => {
          const isOpen = event.id === selected;
          return (
            <li key={event.id} className={cn("-mx-2 rounded-md px-2", isOpen && "bg-raised/60 pb-2")}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => onSelect(event.id)}
                className={cn(COLUMNS, "-mx-2 w-[calc(100%+1rem)] gap-y-0.5 rounded-md px-2 py-1.5 text-left text-xs tabular-nums hover:bg-raised")}
              >
                <span className={isOpen ? "font-medium text-bright" : "text-body"}>{formatDateTime(event.endTime)}</span>
                {(["down", "up"] as const).map((side) => {
                  const market = nearest(event, side);
                  return (
                    <span key={side} className="text-body">
                      {market ? (
                        <>
                          {formatLevel(market.strike!)}{" "}
                          <span className={cn("font-medium", side === "up" ? "text-up" : "text-down")}>
                            {formatProbability(market.yes)}
                          </span>
                        </>
                      ) : (
                        "–"
                      )}
                    </span>
                  );
                })}
                {/* The monthly and yearly events end at the same moment; only the title tells them apart. */}
                <span className="col-span-3 truncate text-[11px] text-muted">{event.title}</span>
              </button>
              {isOpen && (
                <div className="pt-1.5">
                  <Ladder event={event} spot={spot} options={null} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

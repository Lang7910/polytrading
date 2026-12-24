"use client";

import { useI18n } from "@/components/i18n-provider";
import { MarketLink } from "@/components/terminal/panel-section";
import { formatCents, formatCountdown, formatOdds, formatProbability } from "@/lib/format";
import type { Cadence, PredictionEvent, Timeframe } from "@/lib/types";
import { cn } from "@/lib/utils";

const FOLLOWING = 3;

export interface DirectionalRow {
  cadence: Cadence;
  current: PredictionEvent;
  following: PredictionEvent[];
}

const CADENCE_ORDER: Cadence[] = ["5m", "15m", "1h", "4h", "1d"];

/** The window running now for each cadence, and the ones queued behind it. */
export function toDirectionalRows(events: PredictionEvent[], now: number): DirectionalRow[] {
  return CADENCE_ORDER.flatMap((cadence) => {
    const [current, ...following] = events
      .filter((event) => event.kind === "directional" && event.cadence === cadence && event.endTime > now)
      .sort((a, b) => a.endTime - b.endTime);
    return current ? [{ cadence, current, following: following.slice(0, FOLLOWING) }] : [];
  });
}

function withSign(price: number | undefined) {
  return price === undefined ? "–" : `${formatCents(price)}¢`;
}

export function DirectionalTable({ rows, timeframe, now }: { rows: DirectionalRow[]; timeframe: Timeframe; now: number }) {
  const { t } = useI18n();
  return (
    <ul className="-mx-2 space-y-0.5">
      {rows.map(({ cadence, current, following }) => {
        const market = current.markets[0];
        const [up, down] = formatOdds(market.yes);
        const isActive = cadence === timeframe;
        return (
          <li key={cadence} className={cn("rounded-md px-2 py-1.5", isActive && "bg-raised")}>
            <div className="flex items-center gap-2.5 text-xs tabular-nums">
              <span className={cn("w-7 shrink-0", isActive ? "font-semibold text-bright" : "text-body")}>{cadence}</span>
              <span className="w-9 shrink-0 text-right font-medium text-up">{up}</span>
              <span className="flex h-1.5 flex-1 gap-px overflow-hidden rounded-full" aria-hidden>
                <span className="bg-up transition-[width] duration-500" style={{ width: `${market.yes * 100}%` }} />
                <span className="flex-1 bg-down" />
              </span>
              <span className="w-9 shrink-0 font-medium text-down">{down}</span>
              <span className="w-14 shrink-0 text-right text-muted">{formatCountdown(current.endTime - now)}</span>
              <MarketLink slug={current.slug} label={t("panel.openMarket")} />
            </div>
            {isActive && (
              <div className="mt-1 flex justify-between pl-[38px] pr-8 text-[11px] tabular-nums text-muted">
                <span>
                  {t("panel.buyUp")} <span className="text-body">{withSign(market.ask)}</span>
                  <span className="mx-1.5">·</span>
                  {t("panel.buyDown")}{" "}
                  <span className="text-body">{withSign(market.bid === undefined ? undefined : 1 - market.bid)}</span>
                </span>
                {following.length > 0 && (
                  <span>
                    {t("panel.following")}{" "}
                    <span className="text-body">
                      {following.map((event) => formatProbability(event.markets[0].yes)).join("  ")}
                    </span>
                  </span>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

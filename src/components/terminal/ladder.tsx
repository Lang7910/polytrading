"use client";

import { Fragment } from "react";
import { useI18n } from "@/components/i18n-provider";
import { MarketLink } from "@/components/terminal/panel-section";
import { formatCents, formatLevel, formatProbability } from "@/lib/format";
import type { PredictionEvent, PredictionMarket } from "@/lib/types";

/** Levels this close to certain carry no information and would bury the ones that do. */
const NEGLIGIBLE = 0.01;

function levelLabel({ strike, low, high, side }: PredictionMarket) {
  if (strike !== undefined) return `${side === "down" ? "↓ " : side === "up" ? "↑ " : ""}${formatLevel(strike)}`;
  if (low === undefined) return `< ${formatLevel(high!)}`;
  if (high === undefined) return `> ${formatLevel(low)}`;
  return `${formatLevel(low)}–${formatLevel(high)}`;
}

/** Where a level sits relative to spot: a bucket counts as above only once it is entirely above. */
function floorOf({ strike, low }: PredictionMarket) {
  return strike ?? low ?? 0;
}

export function Ladder({ event, spot }: { event: PredictionEvent; spot: number | null }) {
  const { t } = useI18n();
  const shown = event.markets.filter((market) => market.yes >= NEGLIGIBLE && market.yes <= 1 - NEGLIGIBLE);
  const markets = (shown.length > 0 ? shown : event.markets).toReversed();
  const hidden = event.markets.length - markets.length;
  const spotIndex = spot === null ? -1 : markets.findIndex((market) => floorOf(market) <= spot);

  const spotRow = spot !== null && (
    <div className="col-span-4 flex items-center gap-2 py-0.5 text-[10px] text-bright">
      <span>{t("panel.spot")} {formatLevel(spot)}</span>
      <span className="h-px flex-1 bg-muted/50" />
    </div>
  );

  return (
    <div className="text-[11px] tabular-nums">
      <div className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-x-3 gap-y-1">
        <span className="text-muted">{t("panel.price")}</span>
        <span className="text-muted">{t("panel.probability")}</span>
        <span className="text-right text-muted" title={t("panel.buyHint")}>Yes ¢</span>
        <span className="text-right text-muted" title={t("panel.buyHint")}>No ¢</span>
        {markets.map((market, index) => (
          <Fragment key={market.id}>
            {index === spotIndex && spotRow}
            <span className="text-body">{levelLabel(market)}</span>
            <span className="flex items-center gap-2">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised" aria-hidden>
                <span
                  className="block h-full rounded-full bg-forecast/80 transition-[width] duration-500"
                  style={{ width: `${market.yes * 100}%` }}
                />
              </span>
              <span className="w-8 text-right font-medium text-bright">{formatProbability(market.yes)}</span>
            </span>
            <span className="text-right text-body">{formatCents(market.ask)}</span>
            <span className="text-right text-body">
              {formatCents(market.bid === undefined ? undefined : 1 - market.bid)}
            </span>
          </Fragment>
        ))}
        {spotIndex < 0 && spotRow}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-muted">
        <span>{hidden > 0 ? t("panel.hiddenLevels", { count: hidden }) : ""}</span>
        <MarketLink slug={event.slug} label={t("panel.openMarket")} />
      </div>
    </div>
  );
}

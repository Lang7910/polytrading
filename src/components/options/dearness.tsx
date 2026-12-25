"use client";

import { useI18n } from "@/components/i18n-provider";
import { PanelSection } from "@/components/terminal/panel-section";
import { formatDateTime, formatVolatility } from "@/lib/format";
import { atmIv, sliceAt, type Smile } from "@/lib/options";
import { dearness, isMeasured, MAX_DAYS, MIN_DAYS } from "@/lib/option-value";
import { forecastVolatility, type Series } from "@/lib/storm";
import { STORM_MODEL } from "@/lib/storm-model";
import type { Asset } from "@/lib/types";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;
const COLUMNS = "grid grid-cols-[76px_48px_48px_1fr_52px] items-center gap-x-2";
const percent = (value: number) => `${Math.round(value * 100)}%`;

interface DearnessProps {
  asset: Asset;
  surface: Smile[];
  series: Series;
  now: number;
}

/** Each expiry's implied volatility next to the one that the storm model expects until then. */
export function Dearness({ asset, surface, series, now }: DearnessProps) {
  const { t } = useI18n();
  const rows = surface.flatMap((smile) => {
    const days = (smile.endTime - now) / DAY_MS;
    const slice = days >= MIN_DAYS && days < MAX_DAYS ? sliceAt(surface, smile.index, smile.endTime, now) : null;
    if (!slice) return [];
    const [market, model] = [atmIv(slice), forecastVolatility(series, STORM_MODEL, days)];
    return [
      { endTime: smile.endTime, market, model, verdict: isMeasured(asset) ? dearness(market, model, days) : null },
    ];
  });
  if (rows.length === 0) return null;

  return (
    <PanelSection title={t("value.title")} hint={t("value.hint")}>
      <div className={cn(COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
        <span className="text-left">{t("panel.expiry")}</span>
        <span>{t("value.market")}</span>
        <span>{t("value.model")}</span>
        <span className="flex justify-between">
          <span>{t("value.cheap")}</span>
          <span>{t("value.dear")}</span>
        </span>
        <span title={t("value.lowerHint")}>{t("value.lower")}</span>
      </div>
      <ul className="space-y-1 text-right text-xs tabular-nums">
        {rows.map(({ endTime, market, model, verdict }) => (
          <li key={endTime} className={COLUMNS}>
            <span className="text-left text-body">{formatDateTime(endTime)}</span>
            <span className="text-bright">{formatVolatility(market)}</span>
            <span className="text-body">{formatVolatility(model)}</span>
            {verdict ? (
              <span
                className="relative block h-4"
                role="img"
                aria-label={percent(verdict.rank)}
                title={percent(verdict.rank)}
              >
                <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
                {/* Between these, the gap is one that is seen most of the time. */}
                <span className="absolute left-1/5 right-1/5 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-raised" />
                <span
                  className={cn(
                    "absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-panel",
                    verdict.level === "usual" ? "bg-body" : "bg-storm",
                  )}
                  style={{ left: percent(verdict.rank) }}
                />
              </span>
            ) : (
              <span className="text-center text-muted">–</span>
            )}
            <span
              className="text-muted"
              title={verdict ? `${percent(verdict.below.low)}–${percent(verdict.below.high)}` : undefined}
            >
              {verdict ? percent(verdict.below.share) : "–"}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2.5 text-[11px] leading-4 text-muted">
        {isMeasured(asset) ? t("value.note") : t("value.unmeasured", { asset })}
      </p>
    </PanelSection>
  );
}

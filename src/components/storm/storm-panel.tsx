"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { PanelSection } from "@/components/terminal/panel-section";
import type { Storm } from "@/hooks/use-storm";
import { useNow } from "@/hooks/use-now";
import { formatClock, formatDateTime, formatLevel, formatVolatility } from "@/lib/format";
import { STORM_COLORS } from "@/lib/constants";
import { forecastDayFromOptions, isUsHoliday, type RangeForecast, type Tier } from "@/lib/storm";
import { STORM_MODEL } from "@/lib/storm-model";
import type { KlinePoint } from "@/lib/types";
import { cn } from "@/lib/utils";

/** A distance in price: two digits are as much as a forecast can claim, however small the coin's price. */
const amount = (value: number) => (value >= 10 ? formatLevel(Math.round(value)) : String(Number(value.toPrecision(2))));
const percent = (value: number) => `${Math.round(value * 100)}%`;
const size = (value: number) => `${(value * 100).toFixed(value < 0.0995 ? 2 : 1)}%`;

function Meter({ tier }: { tier: Tier }) {
  return (
    <span className="flex gap-0.5" aria-hidden>
      {STORM_COLORS.map((color, index) => (
        <span
          key={color}
          className="h-1.5 flex-1 rounded-full bg-raised"
          style={index < tier ? { background: STORM_COLORS[tier - 1] } : undefined}
        />
      ))}
    </span>
  );
}

/** What the hours of a forecast that has already begun have covered so far, if the chart shows them. */
function coveredSince(start: number, candles: KlinePoint[]) {
  if (candles.length === 0 || candles[0].time > start) return null;
  const within = candles.filter(({ time }) => time >= start);
  if (within.length === 0) return null;
  return Math.max(...within.map(({ high }) => high)) / Math.min(...within.map(({ low }) => low)) - 1;
}

const HOURS_LABELLED = 6;

function HourStrip({ hours, spot, now }: { hours: RangeForecast[]; spot: number | null; now: number }) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState<number | null>(null);
  const roughest = hours.reduce((best, hour, index) => (hour.expected > hours[best].expected ? index : best), 0);
  const shown = hours[hovered ?? roughest];
  const top = Math.max(...hours.map(({ expected }) => expected));

  return (
    <div onPointerLeave={() => setHovered(null)}>
      <p className="mb-2 min-h-8 text-xs leading-4 tabular-nums text-body">
        <span className="text-muted">{hovered === null ? t("storm.roughest") : ""} </span>
        <span className="font-medium text-bright">
          {formatClock(shown.start * 1000)}–{formatClock(shown.end * 1000)} {t(`storm.tier${shown.tier}`)}
        </span>{" "}
        {t("storm.about", { size: size(shown.expected) })}
        {spot !== null && ` ≈ ${amount(spot * shown.expected)}`}
        <span className="text-muted"> · {t("storm.chance", { chance: percent(shown.chance) })}</span>
      </p>
      <ol className="flex h-24 items-end">
        {hours.map((hour, index) => (
          <li key={hour.start} className="h-full flex-1">
            <button
              type="button"
              aria-label={`${formatDateTime(hour.start * 1000)}: ${t(`storm.tier${hour.tier}`)}, ${size(hour.expected)}`}
              onPointerEnter={() => setHovered(index)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
              onClick={() => setHovered(index)}
              className="flex h-full w-full items-end px-px"
            >
              <span
                className={cn(
                  "block w-full rounded-t-[3px] transition-opacity",
                  hovered !== null && hovered !== index && "opacity-50",
                )}
                style={{ height: `${(hour.expected / top) * 100}%`, background: STORM_COLORS[hour.tier - 1] }}
              />
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-1 flex border-t pt-1 text-[11px] tabular-nums text-muted">
        {hours.map((hour, index) =>
          index % HOURS_LABELLED === 0 ? (
            <span key={hour.start} style={{ width: `${(HOURS_LABELLED / hours.length) * 100}%` }}>
              {hour.start * 1000 <= now ? t("storm.now") : formatClock(hour.start * 1000)}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

const RECORD_COLUMNS = "grid grid-cols-[84px_1fr_40px_44px] items-center gap-x-2";

interface StormPanelProps {
  storm: Storm;
  spot: number | null;
  /** Candles of the chart, to see how much of the range has been used up. */
  candles: KlinePoint[];
  /** Implied volatility of options that expire in a day, for coins where it is known to be the better forecast. */
  dayVolatility: number | null;
}

export function StormPanel({ storm, spot, candles, dayVolatility }: StormPanelProps) {
  const { t } = useI18n();
  const now = useNow(15_000);
  const { hours, record } = storm;
  const holidayStart = hours.find(({ start }) => isUsHoliday(Math.floor(start / 86_400)))?.start;
  const holiday = holidayStart === undefined ? null : new Date(holidayStart * 1000);
  const day = dayVolatility === null ? null : forecastDayFromOptions(storm.series, dayVolatility);
  const spans = day ? [...storm.spans.slice(0, 2), day] : storm.spans;

  return (
    <>
      <PanelSection title={t("storm.title")} hint={t("storm.hint")}>
        <ul className="space-y-3">
          {spans.map((forecast, index) => {
            const covered = coveredSince(forecast.start, candles);
            return (
              <li key={index} className="tabular-nums">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs text-muted">
                    {t("storm.next", { hours: (forecast.end - forecast.start) / 3600 })} ·{" "}
                    {formatClock(forecast.start * 1000)}–
                    {index === 2 ? formatDateTime(forecast.end * 1000) : formatClock(forecast.end * 1000)}
                  </span>
                  <span className="text-sm font-semibold text-bright">{t(`storm.tier${forecast.tier}`)}</span>
                </div>
                <div className="my-1.5">
                  <Meter tier={forecast.tier} />
                </div>
                <p className="text-xs leading-5 text-body">
                  {t("storm.about", { size: size(forecast.expected) })}
                  {spot !== null && ` ≈ ${amount(spot * forecast.expected)}`}
                  <span className="text-muted">
                    {" · "}
                    {t("storm.range80", { low: size(forecast.low), high: size(forecast.high) })}
                    {" · "}
                    {t("storm.usual", { size: size(forecast.typical) })}
                  </span>
                </p>
                <p className="text-[11px] leading-4 text-muted">
                  {t("storm.chance", { chance: percent(forecast.chance) })}
                  {covered !== null && ` · ${t("storm.covered", { size: size(covered) })}`}
                </p>
                {forecast === day && dayVolatility !== null && (
                  <p className="text-[11px] leading-4 text-muted">
                    {t("storm.fromOptions", {
                      iv: formatVolatility(dayVolatility),
                      size: size(storm.spans[2].expected),
                    })}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </PanelSection>

      <PanelSection title={t("storm.day")} hint={t("storm.dayHint")}>
        <HourStrip hours={hours} spot={spot} now={now} />
        {holiday && (
          <p className="mt-2 text-[11px] leading-4 text-muted">
            {t("storm.holiday", { date: `${holiday.getUTCMonth() + 1}/${holiday.getUTCDate()}` })}
          </p>
        )}
      </PanelSection>

      {record && (
        <PanelSection
          title={t("storm.record")}
          hint={t("storm.recordHint", {
            days: Math.round(record.count / 24),
            until: new Date(STORM_MODEL.trainedUntil * 1000).toISOString().slice(0, 7),
          })}
        >
          <p className="mb-2.5 rounded-md bg-raised px-3 py-2 text-xs leading-5 text-body">
            {t("storm.hitRate", { count: record.count, share: percent(record.hitRate) })}
          </p>
          <div className={cn(RECORD_COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
            <span className="text-left">{t("storm.forecast")}</span>
            <span className="text-left">{t("storm.larger")}</span>
            <span />
            <span>{t("review.cases")}</span>
          </div>
          <ul className="space-y-1 text-right text-xs tabular-nums">
            {record.tiers.toReversed().map(({ tier, count, larger }) => (
              <li key={tier} className={RECORD_COLUMNS}>
                <span className="text-left text-body">{t(`storm.tier${tier}`)}</span>
                <span className="h-2 overflow-hidden rounded-r-[3px] bg-raised">
                  <span
                    className="block h-full rounded-r-[3px]"
                    style={{ width: percent(larger), background: STORM_COLORS[tier - 1] }}
                  />
                </span>
                <span className="text-bright">{count > 0 ? percent(larger) : "–"}</span>
                <span className="text-muted">{count}</span>
              </li>
            ))}
          </ul>
        </PanelSection>
      )}
    </>
  );
}

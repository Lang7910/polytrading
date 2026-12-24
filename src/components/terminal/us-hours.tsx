"use client";

import { useI18n } from "@/components/i18n-provider";
import { PanelSection } from "@/components/terminal/panel-section";
import { useNow } from "@/hooks/use-now";
import { formatClock, formatCountdown, formatDateTime } from "@/lib/format";
import { clockChange, MARKET_SESSIONS, regularHours, usPhaseWindows } from "@/lib/market-sessions";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;

/** Which part of the US trading day it is, today's schedule, and how the seasons shift it. */
export function UsHours() {
  const { t } = useI18n();
  const now = useNow(1000);
  const minute = Math.floor(now / 60_000) * 60;

  // Long enough to reach past any holiday weekend.
  const windows = usPhaseWindows(minute, minute + 6 * 86_400);
  const current = windows.find((window) => window.open * 1000 <= now && now < window.close * 1000);
  const next = windows.find((window) => window.open * 1000 > now);
  const dayKey = (current ?? next)?.dayKey;
  // Include the phases of the day that are already over.
  const schedule = usPhaseWindows(minute - 86_400, minute + 6 * 86_400).filter((window) => window.dayKey === dayKey);

  const hours = (ms: number) => {
    const { open, close } = regularHours("nasdaq", ms);
    return `${formatClock(open)}–${formatClock(close)}`;
  };
  const change = clockChange(MARKET_SESSIONS.nasdaq.timezone, minute * 1000);
  const season = (isSummer: boolean) => t(isSummer ? "session.summer" : "session.winter");
  const isEarlyClose = (window: (typeof schedule)[number]) =>
    window.phase === "regular" && window.close - window.open < 6 * 3600;

  return (
    <PanelSection title={t("session.usHours")} hint={t("session.usHoursHint")}>
      <p className="flex items-baseline justify-between text-xs">
        <span className="text-sm font-semibold text-bright">{t(`session.${current?.phase ?? "closed"}`)}</span>
        {next && (
          <span className="tabular-nums text-body">
            {t("session.nextPhase", {
              phase: t(`session.${next.phase}`),
              time: formatCountdown(next.open * 1000 - now),
            })}
          </span>
        )}
      </p>
      <ul className="mt-2 space-y-0.5 text-xs tabular-nums">
        {schedule.map((window) => (
          <li
            key={window.phase}
            className={cn(
              "-mx-2 flex justify-between rounded px-2 py-1",
              window === current || window.open === current?.open
                ? "bg-raised text-bright"
                : window.close * 1000 <= now
                  ? "text-muted"
                  : "text-body",
            )}
          >
            <span>
              {t(`session.${window.phase}`)}
              {isEarlyClose(window) && (
                <span className="ml-2 text-[11px] text-amber-400">{t("session.earlyClose")}</span>
              )}
            </span>
            <span>
              {formatDateTime(window.open * 1000)}–{formatClock(window.close * 1000)}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] leading-4 text-muted">
        {change && t("session.nowSeason", { season: season(change.isSummer), hours: hours(now) })}{" "}
        {change &&
          t("session.changesTo", {
            date: formatDateTime(change.next).slice(0, 5),
            season: season(!change.isSummer),
            hours: hours(change.next + DAY_MS),
          })}{" "}
        {t("session.overnightNote")}
      </p>
    </PanelSection>
  );
}

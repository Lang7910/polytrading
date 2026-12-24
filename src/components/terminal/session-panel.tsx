"use client";

import { useMemo, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { PanelSection } from "@/components/terminal/panel-section";
import { SegmentedControl } from "@/components/terminal/segmented-control";
import { UsHours } from "@/components/terminal/us-hours";
import { useSessionHistory } from "@/hooks/use-session-history";
import { changeTone, formatSignedPercent } from "@/lib/format";
import {
  calcSessionStats,
  MARKET_SESSIONS,
  SESSION_KEYS,
  US_PHASES,
  type MarketSessionVisibility,
  type SessionStats,
  type UsPhase,
} from "@/lib/market-sessions";
import type { Asset, PriceSource } from "@/lib/types";
import { cn } from "@/lib/utils";

const RECENT_BARS = 20;
const RECENT_ROWS = 5;

function MoveBars({ moves }: { moves: SessionStats["moves"] }) {
  const recent = moves.slice(0, RECENT_BARS).reverse();
  const peak = Math.max(...recent.map((move) => Math.abs(move.changePct)), 0.01);
  return (
    <div className="flex h-16 items-stretch gap-[3px]">
      {recent.map((move) => {
        const height = `${(Math.abs(move.changePct) / peak) * 50}%`;
        return (
          <div key={move.dayKey} className="relative flex-1" title={`${move.dayKey}  ${formatSignedPercent(move.changePct)}`}>
            <span
              className={cn("absolute inset-x-0 rounded-[2px]", move.changePct >= 0 ? "bottom-1/2 bg-up" : "top-1/2 bg-down")}
              style={{ height }}
            />
          </div>
        );
      })}
    </div>
  );
}

interface SessionPanelProps {
  source: PriceSource;
  asset: Asset;
  visibility: MarketSessionVisibility;
}

export function SessionPanel({ source, asset, visibility }: SessionPanelProps) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<UsPhase>("regular");
  const keys = SESSION_KEYS.filter((key) => visibility[key]);
  const { candles, failed } = useSessionHistory(source, asset, keys.length > 0);
  const stats = useMemo(
    () =>
      candles
        ? SESSION_KEYS.map((key) => ({ key, ...calcSessionStats(candles, key, key === "nasdaq" ? phase : "regular") }))
        : [],
    [candles, phase],
  );

  if (keys.length === 0 || !candles) {
    const message = keys.length === 0 ? "session.enable" : failed ? "session.failed" : "session.loading";
    return (
      <>
        <UsHours />
        <p className="p-4 text-xs text-muted">{t(message)}</p>
      </>
    );
  }

  return (
    <>
      <UsHours />
      {stats
        .filter((item) => visibility[item.key])
        .map((item) => (
          <PanelSection key={item.key} title={MARKET_SESSIONS[item.key].label} hint={t("session.samples", { count: item.total })}>
            {item.key === "nasdaq" && (
              <SegmentedControl
                className="mb-3"
                options={US_PHASES.map((value) => ({ value, label: t(`session.${value}`) }))}
                value={phase}
                onChange={setPhase}
              />
            )}
            {item.total > 0 && (
              <>
                <MoveBars moves={item.moves} />
                <dl className="mt-3 grid grid-cols-5 gap-2 text-[11px] tabular-nums">
                  {[
                    { label: t("session.upRate"), text: `${Math.round((item.up / item.total) * 100)}%`, className: "text-bright" },
                    ...(
                      [
                        ["session.average", item.avgChangePct],
                        ["session.median", item.medianChangePct],
                        ["session.max", item.maxChangePct],
                        ["session.min", item.minChangePct],
                      ] as const
                    ).map(([key, value]) => ({ label: t(key), text: formatSignedPercent(value), className: changeTone(value) })),
                  ].map(({ label, text, className }) => (
                    <div key={label}>
                      <dt className="text-muted">{label}</dt>
                      <dd className={cn("mt-0.5 text-xs font-medium", className)}>{text}</dd>
                    </div>
                  ))}
                </dl>
                <ul className="mt-3 space-y-1 text-xs tabular-nums">
                  {item.moves.slice(0, RECENT_ROWS).map((move) => (
                    <li key={move.dayKey} className="flex justify-between">
                      <span className="text-body">{move.dayKey}</span>
                      <span className={changeTone(move.changePct)}>{formatSignedPercent(move.changePct)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </PanelSection>
        ))}
      <p className="px-4 py-3 text-[11px] leading-4 text-muted">{t("session.note")}</p>
    </>
  );
}

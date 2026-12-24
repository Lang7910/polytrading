"use client";

import { useEffect, useMemo, useState } from "react";
import type { Selection } from "@/components/chart/profile";
import { TradingChart } from "@/components/chart/trading-chart";
import { useI18n } from "@/components/i18n-provider";
import { toDirectionalRows } from "@/components/terminal/directional-table";
import { Header, type FeedStatus } from "@/components/terminal/header";
import { PredictionPanel, type Choice } from "@/components/terminal/prediction-panel";
import { SessionPanel } from "@/components/terminal/session-panel";
import { readSettings, writeSettings } from "@/components/terminal/settings";
import { Toolbar } from "@/components/terminal/toolbar";
import { useKlines } from "@/hooks/use-klines";
import { useLiveQuotes } from "@/hooks/use-live-quotes";
import { useNow } from "@/hooks/use-now";
import { usePredictions } from "@/hooks/use-predictions";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import { formatPrice } from "@/lib/format";
import { toExpiries, type Expiry, type ImpliedBands } from "@/lib/implied";
import { applyQuotes } from "@/lib/quotes";
import type { PredictionEvent, Timeframe } from "@/lib/types";
import { cn } from "@/lib/utils";

const HOUR_MS = 3_600_000;

/** How far ahead the cone reaches: far enough to matter at this zoom, without squeezing the candles. */
const CONE_HORIZON_MS: Record<Timeframe, number> = {
  "1m": 4 * HOUR_MS,
  "5m": 12 * HOUR_MS,
  "15m": 36 * HOUR_MS,
  "1h": 8 * 24 * HOUR_MS,
  "4h": 14 * 24 * HOUR_MS,
  "1d": 45 * 24 * HOUR_MS,
};

function toCone(expiries: Expiry[], timeframe: Timeframe, now: number): ImpliedBands[] {
  const bands = expiries.flatMap((expiry) => expiry.bands ?? []);
  // Expiries within a candle or two are too close together to draw.
  const drawable = bands.filter((item) => item.endTime - now > 2 * TIMEFRAME_SECONDS[timeframe] * 1000);
  const near = drawable.filter((item) => item.endTime - now <= CONE_HORIZON_MS[timeframe]);
  return near.length > 0 ? near : drawable.slice(0, 1);
}

function resolveSelection(choice: Choice | null, expiries: Expiry[], hits: PredictionEvent[], now: number): Selection | null {
  if (choice?.type === "hit") {
    const event = hits.find((item) => item.id === choice.id);
    if (event) return { type: "hit", event };
  }
  const chosen = choice?.type === "expiry" ? expiries.find((item) => item.endTime === choice.endTime) : undefined;
  // By default open the next daily ladder; the hourly ones are thin and gone within the hour.
  const expiry = chosen ?? expiries.find((item) => item.endTime - now > 4 * HOUR_MS) ?? expiries[0];
  return expiry ? { type: "expiry", expiry } : null;
}

function selectionTokens(selection: Selection | null) {
  if (!selection) return [];
  const events = selection.type === "hit" ? [selection.event] : [selection.expiry.above, selection.expiry.range];
  return events.flatMap((event) => event?.markets.flatMap((market) => market.yesToken ?? []) ?? []);
}

export function Terminal() {
  const { t } = useI18n();
  const [settings, setSettings] = useState(readSettings);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [tab, setTab] = useState<"predictions" | "sessions">("predictions");
  const [resetSignal, setResetSignal] = useState(0);
  const { asset, timeframe } = settings;

  const now = useNow(5000);
  const { candles, failed, status: priceStatus, loadOlder } = useKlines(asset, timeframe);
  const feed = usePredictions(asset);

  useEffect(() => writeSettings(settings), [settings]);

  const spot = candles.at(-1)?.close ?? null;
  const title = spot === null ? `${asset}/USDT` : `${formatPrice(spot, asset)} ${asset}/USDT`;
  useEffect(() => {
    document.title = `${title} | PolyTrading`;
  }, [title]);

  // Which events exist changes with the feed; what they are worth changes with every quote.
  const openEvents = useMemo(
    () => feed.events.filter((event) => event.endTime > now),
    [feed.events, now],
  );
  const tokens = useMemo(() => {
    const hits = openEvents.filter((event) => event.kind === "hit");
    const directional = toDirectionalRows(openEvents, now).map((row) => row.current.markets[0].yesToken ?? "");
    return [...directional, ...selectionTokens(resolveSelection(choice, toExpiries(openEvents), hits, now))].filter(Boolean);
  }, [choice, now, openEvents]);
  const { quotes, status: quoteStatus } = useLiveQuotes(tokens);

  const events = useMemo(() => applyQuotes(openEvents, quotes), [openEvents, quotes]);
  const expiries = useMemo(() => toExpiries(events), [events]);
  const hits = useMemo(() => events.filter((event) => event.kind === "hit"), [events]);
  const selection = useMemo(
    () => resolveSelection(choice, expiries, hits, now),
    [choice, expiries, hits, now],
  );
  const cone = useMemo(() => toCone(expiries, timeframe, now), [now, expiries, timeframe]);

  const quoteDetail = { live: "status.live", connecting: "status.connecting", offline: "status.polling" } as const;
  const updatedAt = feed.fetchedAt ? t("status.updated", { time: new Date(feed.fetchedAt).toLocaleTimeString() }) : "";
  const feeds: FeedStatus[] = [
    { label: t("status.price"), status: priceStatus, detail: t(`status.${priceStatus}`) },
    {
      label: t("status.prediction"),
      status: feed.error ? "offline" : feed.isLoading ? "connecting" : quoteStatus === "live" ? "live" : "connecting",
      detail: [
        feed.error ? t("panel.error") : t(quoteDetail[quoteStatus]),
        updatedAt,
      ]
        .filter(Boolean)
        .join(" · "),
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden">
      <Header
        asset={asset}
        feeds={feeds}
        onAssetChange={(next) => {
          setSettings((previous) => ({ ...previous, asset: next }));
          setChoice(null);
        }}
      />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="flex min-w-0 flex-col lg:min-h-0 lg:flex-1">
          <Toolbar settings={settings} onChange={setSettings} onResetView={() => setResetSignal((count) => count + 1)} />
          <div className="relative h-[62dvh] lg:h-auto lg:min-h-0 lg:flex-1">
            <TradingChart
              asset={asset}
              timeframe={timeframe}
              candles={candles}
              indicators={settings.indicators}
              sessions={settings.sessionVisibility}
              cone={cone}
              selection={selection}
              layers={settings.layers}
              resetSignal={resetSignal}
              onReachStart={loadOlder}
            />
            {candles.length === 0 && (
              <p className="absolute inset-0 flex items-center justify-center text-sm text-muted" role="status">
                {t(failed ? "chart.failed" : "chart.loading")}
              </p>
            )}
          </div>
        </main>

        <aside className="flex shrink-0 flex-col border-t bg-panel lg:min-h-0 lg:w-[372px] lg:border-l lg:border-t-0">
          <div role="tablist" className="flex shrink-0 border-b px-2">
            {(["predictions", "sessions"] as const).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={cn(
                  "relative h-11 px-2.5 text-[13px]",
                  tab === key
                    ? "font-semibold text-bright after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:bg-forecast"
                    : "text-muted hover:text-bright",
                )}
              >
                {t(`panel.${key}`)}
              </button>
            ))}
          </div>

          <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto" role="tabpanel">
            {tab === "sessions" ? (
              <SessionPanel asset={asset} visibility={settings.sessionVisibility} />
            ) : events.length === 0 ? (
              <p className="p-4 text-xs text-muted">
                {feed.error ? `${t("panel.error")} (${feed.error})` : feed.isLoading ? t("panel.loading") : t("panel.empty", { asset })}
              </p>
            ) : (
              <PredictionPanel
                asset={asset}
                timeframe={timeframe}
                spot={spot}
                events={events}
                expiries={expiries}
                hits={hits}
                selection={selection}
                onChoose={setChoice}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

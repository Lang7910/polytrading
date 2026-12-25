"use client";

import { useEffect, useMemo, useState } from "react";
import { ArenaPanel } from "@/components/arena/arena-panel";
import { buildOddsSpec, buildStormSpecs } from "@/components/chart/line-specs";
import type { Selection } from "@/components/chart/profile";
import type { ReplayOverlay } from "@/components/chart/replay-overlay";
import { TradingChart } from "@/components/chart/trading-chart";
import { useI18n } from "@/components/i18n-provider";
import { OptionsPanel } from "@/components/options/options-panel";
import { VENUE_LABELS } from "@/components/options/venues";
import { ReplayPanel } from "@/components/replay/replay-panel";
import { ReviewPanel } from "@/components/review/review-panel";
import { StormPanel } from "@/components/storm/storm-panel";
import { toDirectionalRows } from "@/components/terminal/directional-table";
import { Header, type FeedStatus } from "@/components/terminal/header";
import { PredictionPanel, type Choice } from "@/components/terminal/prediction-panel";
import { SessionPanel } from "@/components/terminal/session-panel";
import { readSettings, writeSettings } from "@/components/terminal/settings";
import { Toolbar } from "@/components/terminal/toolbar";
import { useArena } from "@/hooks/use-arena";
import { useKlines } from "@/hooks/use-klines";
import { useLiveQuotes } from "@/hooks/use-live-quotes";
import { useNow } from "@/hooks/use-now";
import { useOddsHistory } from "@/hooks/use-odds-history";
import { useOptions } from "@/hooks/use-options";
import { usePredictions } from "@/hooks/use-predictions";
import { useReplay } from "@/hooks/use-replay";
import { useStorm } from "@/hooks/use-storm";
import { arenaCadence } from "@/lib/arena";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import { formatPrice } from "@/lib/format";
import { toExpiries, type Expiry, type ImpliedBands } from "@/lib/implied";
import { EXCHANGE_NAMES, parseSource } from "@/lib/market-data";
import { atmIv, buildSurface, expiryOpenInterest, sliceAt, sliceBands, type OptionExpiry, type OptionFeed, type Smile } from "@/lib/options";
import { isMeasured } from "@/lib/option-value";
import { cadenceOf, CADENCE_SECONDS } from "@/lib/odds-history";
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

function toCone(bands: ImpliedBands[], timeframe: Timeframe, now: number): ImpliedBands[] {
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

/** By default the expiry that matters most: the one with the most open interest in the next two months. */
function resolveOptionExpiry(feed: OptionFeed | null, chosen: number | null, now: number): OptionExpiry | null {
  if (!feed) return null;
  const size = (expiry: OptionExpiry) => {
    const { call, put } = expiryOpenInterest(expiry);
    return call + put;
  };
  const near = feed.expiries.filter((expiry) => expiry.endTime > now && expiry.endTime - now < 60 * 24 * HOUR_MS);
  return (
    feed.expiries.find((expiry) => expiry.endTime === chosen) ??
    near.reduce<OptionExpiry | null>((best, expiry) => (!best || size(expiry) > size(best) ? expiry : best), null)
  );
}

function optionBands(surface: Smile[], spot: number, now: number): ImpliedBands[] {
  return surface.flatMap(({ endTime }) => {
    const slice = sliceAt(surface, spot, endTime, now);
    return slice ? [sliceBands(slice, endTime)] : [];
  });
}

const TABS = ["predictions", "options", "storm", "replay", "arena", "review", "sessions"] as const;

function selectionTokens(selection: Selection | null) {
  if (!selection || selection.type === "option") return [];
  const events = selection.type === "hit" ? [selection.event] : [selection.expiry.above, selection.expiry.range];
  return events.flatMap((event) => event?.markets.flatMap((market) => market.yesToken ?? []) ?? []);
}

export function Terminal() {
  const { t } = useI18n();
  const [settings, setSettings] = useState(readSettings);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [optionChoice, setOptionChoice] = useState<number | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("predictions");
  /** Whose view of the future the chart draws: that of the tab opened last that has one. The review shows Polymarket's. */
  const [forecast, setForecast] = useState<"predictions" | "options" | "replay">("predictions");
  const [focusedGhost, setFocusedGhost] = useState<number | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const { source, asset, timeframe } = settings;

  const now = useNow(5000);
  const { candles, failed, status: priceStatus, loadOlder } = useKlines(source, asset, timeframe);
  const feed = usePredictions(asset);
  const options = useOptions(asset);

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

  const surface = useMemo(() => options.feed && buildSurface(options.feed, now), [now, options.feed]);
  const optionExpiry = useMemo(() => resolveOptionExpiry(options.feed, optionChoice, now), [now, optionChoice, options.feed]);
  const chartSelection = useMemo<Selection | null>(
    () =>
      forecast === "replay" ? null : forecast === "predictions" ? selection : optionExpiry && { type: "option", expiry: optionExpiry },
    [forecast, optionExpiry, selection],
  );
  const cone = useMemo(() => {
    if (forecast === "replay") return [];
    const bands =
      forecast === "predictions" ? expiries.flatMap((expiry) => expiry.bands ?? []) : surface && spot ? optionBands(surface, spot, now) : [];
    return toCone(bands, timeframe, now);
  }, [expiries, forecast, now, spot, surface, timeframe]);

  const cadence = cadenceOf(timeframe);
  const review = useOddsHistory(source, asset, cadence, tab === "review");
  const directional = useMemo(
    () => toDirectionalRows(events, now).find((row) => row.cadence === cadence) ?? null,
    [cadence, events, now],
  );
  const firstTime = candles[0]?.time;
  const odds = useMemo(() => {
    if (tab !== "review" || !settings.layers.odds || !review.records || firstTime === undefined) return [];
    const upcoming = (directional?.following ?? []).map((event) => ({
      start: event.endTime / 1000 - CADENCE_SECONDS[cadence],
      odds: event.markets[0].yes,
    }));
    return [buildOddsSpec(review.records, upcoming, { first: firstTime, interval: TIMEFRAME_SECONDS[timeframe] }, t("chart.lean"))];
  }, [cadence, directional, firstTime, review.records, settings.layers.odds, t, tab, timeframe]);

  const { storm, error: stormError, isShort: isStormShort } = useStorm(source, asset, tab === "storm" || tab === "options");
  const stormLines = useMemo(() => {
    // Hours cannot be told apart on candles longer than one.
    if (tab !== "storm" || !settings.layers.storm || !storm || firstTime === undefined || TIMEFRAME_SECONDS[timeframe] > 3600) return [];
    const until = storm.hours[0].start + CONE_HORIZON_MS[timeframe] / 1000;
    return buildStormSpecs(storm.past, storm.hours, { first: firstTime, until }, { actual: t("chart.stormActual"), forecast: t("chart.stormForecast") });
  }, [firstTime, settings.layers.storm, storm, t, tab, timeframe]);

  const { replay, isComplete, error: replayError, isShort: isReplayShort } = useReplay(source, asset, timeframe, forecast === "replay");
  const replayOverlay = useMemo<ReplayOverlay | null>(
    () => (replay && settings.layers.replay ? { from: replay.from, price: replay.price, ghosts: replay.ghosts, focused: focusedGhost } : null),
    [focusedGhost, replay, settings.layers.replay],
  );
  const rounds = arenaCadence(timeframe);
  const contest = useArena(source, asset, rounds, tab === "arena");

  const dayVolatility = useMemo(() => {
    if (!isMeasured(asset) || !surface?.length) return null;
    const slice = sliceAt(surface, surface[0].index, now + 24 * HOUR_MS, now);
    return slice && !slice.isExtrapolated ? atmIv(slice) : null;
  }, [asset, now, surface]);

  const quoteDetail = { live: "status.live", connecting: "status.connecting", offline: "status.polling" } as const;
  const updated = (at: number | null | undefined) =>
    at ? t("status.updated", { time: new Date(at).toLocaleTimeString() }) : "";
  const [exchange, product] = parseSource(source);
  const downVenues = options.feed?.venues.filter(({ status }) => status !== "live") ?? [];
  const feeds: FeedStatus[] = [
    {
      label: t("status.price"),
      status: priceStatus,
      detail: `${EXCHANGE_NAMES[exchange]} ${t(`product.${product}`)} · ${t(`status.${priceStatus}`)}`,
    },
    {
      label: t("status.prediction"),
      status: feed.error ? "offline" : feed.isLoading ? "connecting" : quoteStatus === "live" ? "live" : "connecting",
      detail: [
        feed.error ? t("panel.error") : t(quoteDetail[quoteStatus]),
        updated(feed.fetchedAt),
      ]
        .filter(Boolean)
        .join(" · "),
    },
    ...(options.feed?.venues.length === 0
      ? []
      : [
          {
            label: t("status.options"),
            status: options.error ? "offline" : options.isLoading || downVenues.length > 0 ? "connecting" : "live",
            detail: [
              options.error ? t("options.error") : t("status.polled"),
              downVenues.map(({ venue, status }) => `${VENUE_LABELS[venue].name} ${t(`status.${status}`)}`).join(", "),
              updated(options.feed?.fetchedAt),
            ]
              .filter(Boolean)
              .join(" · "),
          } satisfies FeedStatus,
        ]),
  ];

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden">
      <Header
        source={source}
        asset={asset}
        feeds={feeds}
        onAssetChange={(next) => {
          setSettings((previous) => ({ ...previous, asset: next }));
          setChoice(null);
          setOptionChoice(null);
        }}
      />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="flex min-w-0 flex-col lg:min-h-0 lg:flex-1">
          <Toolbar settings={settings} onChange={setSettings} onResetView={() => setResetSignal((count) => count + 1)} />
          <div className="relative h-[62dvh] lg:h-auto lg:min-h-0 lg:flex-1">
            <TradingChart
              source={source}
              asset={asset}
              timeframe={timeframe}
              candles={candles}
              indicators={settings.indicators}
              panes={tab === "storm" ? stormLines : odds}
              sessions={settings.sessionVisibility}
              cone={cone}
              selection={chartSelection}
              replay={replayOverlay}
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
          <div role="tablist" className="no-scrollbar flex shrink-0 overflow-x-auto border-b px-2">
            {TABS.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => {
                  setTab(key);
                  setFocusedGhost(null);
                  if (key === "options" || key === "replay") setForecast(key);
                  else if (key === "predictions" || key === "review") setForecast("predictions");
                }}
                className={cn(
                  "relative h-11 shrink-0 px-2 text-[13px]",
                  tab === key
                    ? "font-semibold text-bright after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:bg-forecast"
                    : "text-muted hover:text-bright",
                )}
              >
                {t(`panel.${key}`)}
              </button>
            ))}
          </div>

          <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto" role="tabpanel">
            {tab === "sessions" ? (
              <SessionPanel source={source} asset={asset} visibility={settings.sessionVisibility} />
            ) : tab === "storm" ? (
              storm ? (
                <StormPanel key={asset} storm={storm} spot={spot} candles={candles} dayVolatility={dayVolatility} />
              ) : (
                <p className="p-4 text-xs text-muted">
                  {stormError ? `${t("storm.error")} (${stormError})` : t(isStormShort ? "storm.short" : "storm.loading")}
                </p>
              )
            ) : tab === "replay" ? (
              replay ? (
                <ReplayPanel key={`${source}:${asset}-${timeframe}`} replay={replay} timeframe={timeframe} isComplete={isComplete} onFocus={setFocusedGhost} />
              ) : (
                <p className="p-4 text-xs text-muted">
                  {replayError ? `${t("storm.error")} (${replayError})` : t(isReplayShort ? "replay.short" : "replay.loading")}
                </p>
              )
            ) : tab === "arena" ? (
              contest.arena ? (
                <ArenaPanel
                  key={`${asset}-${rounds}`}
                  arena={contest.arena}
                  cadence={rounds}
                  timeframe={timeframe}
                  spot={spot}
                  odds={contest.odds}
                />
              ) : (
                <p className="p-4 text-xs text-muted">
                  {contest.error ? `${t("storm.error")} (${contest.error})` : t(contest.isShort ? "replay.short" : "arena.loading")}
                </p>
              )
            ) : tab === "review" ? (
              review.records && review.records.length > 0 ? (
                <ReviewPanel
                  key={`${asset}-${cadence}`}
                  cadence={cadence}
                  records={review.records}
                  progress={review.progress}
                  row={directional}
                  spot={spot}
                />
              ) : (
                <p className="p-4 text-xs leading-5 text-muted">
                  {review.error
                    ? `${t("review.error")} (${review.error})`
                    : review.records && !review.progress
                      ? t("review.empty", { asset, cadence })
                      : t("review.loading")}
                </p>
              )
            ) : tab === "options" ? (
              options.feed && surface && options.feed.expiries.length > 0 ? (
                <OptionsPanel
                  source={source}
                  asset={asset}
                  spot={spot}
                  feed={options.feed}
                  surface={surface}
                  series={storm?.series ?? null}
                  selected={optionExpiry}
                  onSelect={setOptionChoice}
                />
              ) : (
                <p className="p-4 text-xs text-muted">
                  {options.error ? `${t("options.error")} (${options.error})` : options.isLoading ? t("options.loading") : t("options.empty", { asset })}
                </p>
              )
            ) : events.length === 0 ? (
              <p className="p-4 text-xs text-muted">
                {feed.error ? `${t("panel.error")} (${feed.error})` : feed.isLoading ? t("panel.loading") : t("panel.empty", { asset })}
              </p>
            ) : (
              <PredictionPanel
                asset={asset}
                timeframe={timeframe}
                spot={spot}
                surface={surface}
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

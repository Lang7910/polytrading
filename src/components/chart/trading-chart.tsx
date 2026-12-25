"use client";

import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ChartLegend } from "@/components/chart/chart-legend";
import { ForecastPrimitive } from "@/components/chart/forecast";
import { buildLineSpecs, type LineSpec, type PaneGroup } from "@/components/chart/line-specs";
import { selectionEndTime, toProfile, type Selection } from "@/components/chart/profile";
import { ReplayPrimitive, type ReplayOverlay } from "@/components/chart/replay-overlay";
import { createSeriesSync, type AnySeries } from "@/components/chart/series-sync";
import { SessionBandsPrimitive } from "@/components/chart/session-bands";
import { useI18n } from "@/components/i18n-provider";
import { COLORS, TIMEFRAME_SECONDS } from "@/lib/constants";
import type { DfmaSignal } from "@/lib/dfma-indicator";
import { PRICE_DECIMALS, toIntlLocale } from "@/lib/format";
import type { ImpliedBands } from "@/lib/implied";
import {
  MARKET_SESSIONS,
  SESSION_KEYS,
  sessionWindows,
  usPhaseWindows,
  type MarketSessionVisibility,
} from "@/lib/market-sessions";
import type { Asset, ChartIndicators, ForecastLayers, KlinePoint, PriceSource, Timeframe } from "@/lib/types";

interface TradingChartProps {
  source: PriceSource;
  asset: Asset;
  timeframe: Timeframe;
  candles: KlinePoint[];
  indicators: ChartIndicators;
  /** Lines in panes of their own below the indicators. They may reach past the last candle. */
  panes: LineSpec[];
  sessions: MarketSessionVisibility;
  cone: ImpliedBands[];
  selection: Selection | null;
  replay: ReplayOverlay | null;
  layers: ForecastLayers;
  /** Increment to return to the latest candles. */
  resetSignal: number;
  onReachStart: () => void;
}

const VIEW_STORAGE_PREFIX = "polytrading.chart-view.v2:";
const DEFAULT_BARS = 140;
/** Share of the default view given to the forecast. */
const MAX_DEFAULT_FUTURE = 0.35;
const MAX_FUTURE_BARS = 500;
const MIN_RESTORED_BARS = 10;
/** Early enough that the next page usually arrives before the user scrolls to the edge. */
const LOAD_OLDER_WITHIN = 300;

/** Which bars are on screen, counted from the last candle so it survives new candles and reloads. */
interface StoredView {
  left: number;
  right: number;
}

function readView(key: string): StoredView | null {
  try {
    const view = JSON.parse(window.localStorage.getItem(VIEW_STORAGE_PREFIX + key) ?? "null") as StoredView | null;
    return view && Number.isFinite(view.left) && Number.isFinite(view.right) && view.right > view.left ? view : null;
  } catch {
    return null;
  }
}

function writeView(key: string, view: StoredView) {
  try {
    window.localStorage.setItem(VIEW_STORAGE_PREFIX + key, JSON.stringify(view));
  } catch {
    // Private mode: the view simply is not remembered.
  }
}

function clearView(key: string) {
  try {
    window.localStorage.removeItem(VIEW_STORAGE_PREFIX + key);
  } catch {
    // Nothing was stored.
  }
}

interface ChartHandle {
  chart: IChartApi;
  candles: ISeriesApi<"Candlestick">;
  volume: ISeriesApi<"Histogram">;
  /** Holds only empty bars, so that the time axis continues past the last candle. */
  future: ISeriesApi<"Line">;
  lines: Map<string, { series: AnySeries; group: PaneGroup }>;
  markers: ISeriesMarkersPluginApi<Time>;
  forecast: ForecastPrimitive;
  replay: ReplayPrimitive;
  sessions: SessionBandsPrimitive;
  sync: ReturnType<typeof createSeriesSync>;
}

function createHandle(container: HTMLElement): ChartHandle {
  const chart = createChart(container, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: "transparent" },
      textColor: "#8b96a5",
      fontFamily: "system-ui, sans-serif",
      fontSize: 11,
      panes: { separatorColor: "#222936", separatorHoverColor: "rgba(139,150,165,0.2)" },
    },
    grid: { vertLines: { color: "rgba(139,150,165,0.06)" }, horzLines: { color: "rgba(139,150,165,0.06)" } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.14 } },
    timeScale: { borderColor: "#222936", timeVisible: true, secondsVisible: false },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: "rgba(139,150,165,0.45)", labelBackgroundColor: "#2a3342" },
      horzLine: { color: "rgba(139,150,165,0.45)", labelBackgroundColor: "#2a3342" },
    },
  });

  const volume = chart.addSeries(HistogramSeries, {
    priceScaleId: "volume",
    priceFormat: { type: "volume" },
    priceLineVisible: false,
    lastValueVisible: false,
  });
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.88, bottom: 0 } });

  const candles = chart.addSeries(CandlestickSeries, {
    upColor: COLORS.up,
    downColor: COLORS.down,
    wickUpColor: COLORS.up,
    wickDownColor: COLORS.down,
    borderVisible: false,
  });
  const future = chart.addSeries(LineSeries, { priceLineVisible: false, lastValueVisible: false });

  const sessions = new SessionBandsPrimitive();
  const forecast = new ForecastPrimitive();
  const replay = new ReplayPrimitive();
  candles.attachPrimitive(sessions);
  candles.attachPrimitive(forecast);
  candles.attachPrimitive(replay);

  return {
    chart,
    candles,
    volume,
    future,
    lines: new Map(),
    markers: createSeriesMarkers(candles, []),
    forecast,
    replay,
    sessions,
    sync: createSeriesSync(),
  };
}

function addLine(handle: ChartHandle, spec: LineSpec): AnySeries {
  const { chart, lines } = handle;
  const sibling = Array.from(lines.values()).find((line) => line.group === spec.group);
  const paneIndex = spec.group === "main" ? 0 : (sibling?.series.getPane().paneIndex() ?? chart.panes().length);
  const isNewPane = spec.group !== "main" && !sibling;

  const series =
    spec.kind === "histogram"
      ? chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, paneIndex)
      : chart.addSeries(
          LineSeries,
          {
            priceLineVisible: false,
            lastValueVisible: spec.group !== "main",
            crosshairMarkerVisible: false,
          },
          paneIndex,
        );
  if (isNewPane) {
    chart.panes()[0].setStretchFactor(4);
    series.getPane().setStretchFactor(1);
  }
  if (spec.group === "rsi") {
    for (const price of [30, 70]) {
      series.createPriceLine({
        price,
        color: "rgba(139,150,165,0.35)",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
      });
    }
  }
  return series as AnySeries;
}

function signalMarker(signal: DfmaSignal, time: Time): SeriesMarker<Time> {
  const isEntry = signal.kind.startsWith("entry") || signal.kind === "add";
  const isExit = signal.kind === "exit" || signal.kind === "warning";
  return {
    time,
    position: signal.side === "below" ? "belowBar" : "aboveBar",
    color:
      signal.kind === "exit" ? "#ef4444" : signal.kind === "warning" ? "#f59e0b" : isEntry ? "#22c55e" : "#94a3b8",
    shape: isEntry ? "arrowUp" : isExit ? "arrowDown" : "circle",
    text: signal.text,
  };
}

export const TradingChart = memo(function TradingChart({
  source,
  asset,
  timeframe,
  candles,
  indicators,
  panes,
  sessions,
  cone,
  selection,
  replay,
  layers,
  resetSignal,
  onReachStart,
}: TradingChartProps) {
  const { locale, t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<ChartHandle | null>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);

  const chartKey = `${source}:${asset}-${timeframe}`;
  // Shared by all sources, so that switching exchange keeps the view.
  const storageKey = `${asset}-${timeframe}`;
  const interval = TIMEFRAME_SECONDS[timeframe];
  // Daily candles belong to a UTC date; shifting them would label them with the wrong day.
  const timeOffset = timeframe === "1d" ? 0 : new Date().getTimezoneOffset() * -60;
  const last = candles.at(-1);
  const lastIndex = candles.length - 1;

  const { lines: indicatorLines, signals } = useMemo(() => buildLineSpecs(candles, indicators), [candles, indicators]);
  const lines = useMemo(() => [...indicatorLines, ...panes], [indicatorLines, panes]);

  const replayEnd = replay && replay.ghosts.length > 0 ? replay.from + replay.ghosts[0].after.length * interval : null;
  const futureBars = useMemo(() => {
    if (!last) return 0;
    const ends = [...(layers.cone ? cone : []).map((bands) => bands.endTime)];
    if (layers.profile && selection) ends.push(selectionEndTime(selection));
    for (const { data } of panes) if (data.length > 0) ends.push(Number(data[data.length - 1].time) * 1000);
    if (replayEnd !== null) ends.push(replayEnd * 1000);
    if (ends.length === 0) return 0;
    return Math.max(0, Math.min(MAX_FUTURE_BARS, Math.ceil((Math.max(...ends) / 1000 - last.time) / interval) + 1));
  }, [cone, interval, last, layers.cone, layers.profile, panes, replayEnd, selection]);

  // Read by chart callbacks, which outlive the render that created them.
  const latest = useRef({ chartKey, storageKey, lastIndex, onReachStart, timeOffset, viewKey: "", isDefaultView: false });
  useEffect(() => {
    Object.assign(latest.current, { chartKey, storageKey, lastIndex, onReachStart, timeOffset });
  });

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;
    const handle = createHandle(container);
    handleRef.current = handle;
    const { chart } = handle;
    const state = latest.current;

    let saveTimer = 0;
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      const { chartKey: key, storageKey: storage, viewKey, lastIndex: end, onReachStart: reachStart } = state;
      // Until this symbol's view has been set, the range still belongs to the previous one.
      if (!range || viewKey !== key) return;
      if (range.from < LOAD_OLDER_WITHIN) reachStart();
      window.clearTimeout(saveTimer);
      if (state.isDefaultView) return;
      saveTimer = window.setTimeout(() => writeView(storage, { left: range.from - end, right: range.to - end }), 400);
    });
    chart.subscribeCrosshairMove((param) => {
      setHoverTime(param.time === undefined ? null : Number(param.time) - state.timeOffset);
    });

    const takeOver = () => {
      state.isDefaultView = false;
    };
    const gestures = ["pointerdown", "wheel"] as const;
    for (const gesture of gestures) container.addEventListener(gesture, takeOver, { capture: true, passive: true });

    return () => {
      for (const gesture of gestures) container.removeEventListener(gesture, takeOver, { capture: true });
      window.clearTimeout(saveTimer);
      handleRef.current = null;
      state.viewKey = "";
      chart.remove();
    };
  }, []);

  useEffect(() => {
    const decimals = PRICE_DECIMALS[asset];
    handleRef.current?.candles.applyOptions({
      priceFormat: { type: "price", precision: decimals, minMove: 10 ** -decimals },
    });
  }, [asset]);

  useEffect(() => {
    handleRef.current?.chart.applyOptions({
      localization: { locale: toIntlLocale(locale), dateFormat: "yyyy-MM-dd" },
      timeScale: { timeVisible: timeframe !== "1d" },
    });
  }, [locale, timeframe]);

  // Candles, volume and the empty bars after them.
  useEffect(() => {
    const handle = handleRef.current;
    if (!handle) return;
    handle.sync(handle.candles, candles, chartKey, timeOffset);
    handle.sync(
      handle.volume,
      indicators.volume.enabled
        ? candles.map((candle) => ({
            time: candle.time,
            value: candle.volume ?? 0,
            color: candle.close >= candle.open ? "rgba(76,141,255,0.28)" : "rgba(255,93,93,0.28)",
          }))
        : [],
      chartKey,
      timeOffset,
    );
  }, [candles, chartKey, indicators.volume.enabled, timeOffset]);

  const lastTime = last?.time;
  useEffect(() => {
    const handle = handleRef.current;
    if (!handle) return;
    handle.future.setData(
      lastTime === undefined
        ? []
        : Array.from({ length: futureBars }, (_, index) => ({
            time: (lastTime + (index + 1) * interval + timeOffset) as UTCTimestamp,
          })),
    );
  }, [futureBars, interval, lastTime, timeOffset]);

  // Indicator lines, each in its own pane group.
  useEffect(() => {
    const handle = handleRef.current;
    if (!handle) return;
    const wanted = new Set(lines.map((line) => line.id));
    for (const [id, { series }] of handle.lines) {
      if (wanted.has(id)) continue;
      handle.chart.removeSeries(series);
      handle.lines.delete(id);
    }
    for (const spec of lines) {
      let line = handle.lines.get(spec.id);
      if (!line) {
        line = { series: addLine(handle, spec), group: spec.group };
        handle.lines.set(spec.id, line);
      }
      line.series.applyOptions({
        color: spec.color,
        ...(spec.kind === "line" ? { lineWidth: spec.width ?? 1, lineStyle: spec.style ?? LineStyle.Solid } : {}),
      });
      handle.sync(line.series, spec.data, `${chartKey}:${spec.version}`, timeOffset);
    }
  }, [chartKey, lines, timeOffset]);

  useEffect(() => {
    handleRef.current?.markers.setMarkers(
      signals.slice(-180).map((signal) => signalMarker(signal, (Number(signal.time) + timeOffset) as UTCTimestamp)),
    );
  }, [signals, timeOffset]);

  const firstTime = candles[0]?.time;
  const bands = useMemo(() => {
    if (firstTime === undefined || lastTime === undefined || interval >= 86_400) return [];
    const end = lastTime + futureBars * interval;
    const regular = SESSION_KEYS.filter((key) => sessions[key]).flatMap((key) =>
      sessionWindows(key, firstTime, end).map(({ open, close }) => ({
        open,
        close,
        color: MARKET_SESSIONS[key].color,
        label: MARKET_SESSIONS[key].label,
      })),
    );
    // On wider candles the phases are too short to tell apart.
    if (!sessions.nasdaq || interval > 3600) return regular;
    const extended = usPhaseWindows(firstTime, end)
      .filter(({ phase }) => phase !== "regular")
      .map(({ phase, open, close }) => ({
        open,
        close,
        color: MARKET_SESSIONS.nasdaq.color,
        label: t(`session.${phase}`),
        isExtended: true,
      }));
    return [...regular, ...extended];
  }, [firstTime, futureBars, interval, lastTime, sessions, t]);

  useEffect(() => {
    handleRef.current?.sessions.update(
      bands,
      lastTime === undefined ? null : { index: lastIndex, time: lastTime, interval },
    );
  }, [bands, interval, lastIndex, lastTime]);

  useEffect(() => {
    handleRef.current?.forecast.update(
      last
        ? {
            anchor: { index: lastIndex, time: last.time, interval },
            spot: last.close,
            cone: layers.cone ? cone : [],
            profile: layers.profile && selection ? toProfile(selection, last.close) : null,
          }
        : null,
    );
  }, [cone, interval, last, lastIndex, layers.cone, layers.profile, selection]);

  useEffect(() => {
    handleRef.current?.replay.update(
      lastTime === undefined || !replay ? null : { ...replay, anchor: { index: lastIndex, time: lastTime, interval } },
    );
  }, [interval, lastIndex, lastTime, replay]);

  // Each symbol and timeframe opens on the view it was left with, or on a default one. The default keeps
  // adjusting to the forecast, which may arrive after the candles, until the user moves the chart.
  const hasCandles = candles.length > 1;
  const appliedReset = useRef(resetSignal);
  useEffect(() => {
    const handle = handleRef.current;
    const state = latest.current;
    const isReset = appliedReset.current !== resetSignal;
    const isNewChart = state.viewKey !== chartKey;
    if (!handle || !hasCandles || !(isNewChart || isReset || state.isDefaultView)) return;
    appliedReset.current = resetSignal;
    const end = state.lastIndex;
    const bars = Math.min(DEFAULT_BARS, end);
    const defaultRight = Math.max(4, Math.min(futureBars + 2, Math.round(bars * MAX_DEFAULT_FUTURE)));
    const saved = isNewChart && !isReset ? readView(storageKey) : null;
    // A view further back than the first page of candles would open on empty space.
    const stored = saved && end + saved.right >= MIN_RESTORED_BARS ? saved : null;
    if (isReset) clearView(storageKey);
    const view = stored ?? { left: -bars, right: defaultRight };
    state.viewKey = chartKey;
    state.isDefaultView = !stored;
    handle.chart.timeScale().setVisibleLogicalRange({ from: end + view.left, to: end + view.right });
    handle.candles.priceScale().applyOptions({ autoScale: true });
  }, [chartKey, futureBars, hasCandles, resetSignal, storageKey]);

  return (
    <div className="relative h-full min-h-0 w-full">
      <div ref={containerRef} className="absolute inset-0" />
      <ChartLegend asset={asset} candles={candles} lines={lines} cone={layers.cone ? cone : []} hoverTime={hoverTime} />
    </div>
  );
});

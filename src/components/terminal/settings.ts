import { ASSETS, TIMEFRAMES } from "@/lib/constants";
import { PRICE_SOURCES } from "@/lib/market-data";
import { SESSION_KEYS, type MarketSessionVisibility } from "@/lib/market-sessions";
import type {
  Asset,
  ChartIndicators,
  ForecastLayers,
  MAType,
  MovingAverageConfig,
  PriceSource,
  Timeframe,
} from "@/lib/types";

const STORAGE_KEY = "polytrading.terminal-settings.v1";

export const MA_COLORS = ["#eab308", "#a855f7", "#06b6d4", "#f97316", "#22c55e", "#f43f5e"];
export const MA_TYPES: MAType[] = ["sma", "ema", "wma", "hma"];
export const MAX_AVERAGES = 8;
export const MIN_PERIOD = 2;
export const MAX_PERIOD = 200;

export interface TerminalSettings {
  source: PriceSource;
  asset: Asset;
  timeframe: Timeframe;
  indicators: ChartIndicators;
  sessionVisibility: MarketSessionVisibility;
  layers: ForecastLayers;
}

const DEFAULTS: TerminalSettings = {
  source: "binance-spot",
  asset: "BTC",
  timeframe: "15m",
  indicators: {
    movingAverages: [
      { id: "sma-60", enabled: true, type: "sma", period: 60, color: MA_COLORS[0] },
      { id: "ema-60", enabled: true, type: "ema", period: 60, color: MA_COLORS[1] },
    ],
    boll: { enabled: false, period: 20, stdDev: 2 },
    rsi: { enabled: false, period: 14 },
    macd: { enabled: false, fast: 12, slow: 26, signal: 9 },
    dfma: { enabled: false },
    volume: { enabled: true },
  },
  sessionVisibility: { nasdaq: true, london: false, tokyo: false, hongKong: false },
  layers: { cone: true, profile: true, odds: true, storm: true, replay: true },
};

type Unknown<T> = { [K in keyof T]?: unknown };

function asObject<T>(value: unknown): Unknown<T> {
  return value && typeof value === "object" ? (value as Unknown<T>) : {};
}

function oneOf<T>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

export function clampPeriod(value: unknown, fallback: number) {
  const period = Math.round(Number(value));
  return Number.isFinite(period) && period > 0 ? Math.min(MAX_PERIOD, Math.max(MIN_PERIOD, period)) : fallback;
}

/** Copies the fields of `defaults` that the stored value has with the same type. */
function merge<T extends object>(defaults: T, stored: unknown): T {
  const source = asObject<T>(stored);
  const result = { ...defaults };
  for (const key of Object.keys(defaults) as Array<keyof T>) {
    if (typeof source[key] === typeof defaults[key]) result[key] = source[key] as T[keyof T];
  }
  return result;
}

function readAverages(value: unknown): MovingAverageConfig[] {
  if (!Array.isArray(value)) return DEFAULTS.indicators.movingAverages;
  return value.slice(0, MAX_AVERAGES).map((item: unknown, index) => {
    const average = asObject<MovingAverageConfig>(item);
    return {
      id: typeof average.id === "string" && average.id ? average.id : `ma-${index}`,
      enabled: average.enabled !== false,
      type: oneOf(average.type, MA_TYPES, "sma"),
      period: clampPeriod(average.period, 60),
      color: typeof average.color === "string" ? average.color : MA_COLORS[index % MA_COLORS.length],
    };
  });
}

export function readSettings(): TerminalSettings {
  let stored: Unknown<TerminalSettings> = {};
  try {
    stored = asObject(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    // Unreadable settings are the same as none.
  }
  const indicators = asObject<ChartIndicators>(stored.indicators);
  const defaults = DEFAULTS.indicators;
  return {
    source: oneOf(stored.source, PRICE_SOURCES, DEFAULTS.source),
    asset: oneOf(stored.asset, ASSETS, DEFAULTS.asset),
    timeframe: oneOf(stored.timeframe, TIMEFRAMES, DEFAULTS.timeframe),
    indicators: {
      movingAverages: readAverages(indicators.movingAverages),
      boll: merge(defaults.boll, indicators.boll),
      rsi: merge(defaults.rsi, indicators.rsi),
      macd: merge(defaults.macd, indicators.macd),
      dfma: merge(defaults.dfma, indicators.dfma),
      volume: merge(defaults.volume, indicators.volume),
    },
    sessionVisibility: merge(
      Object.fromEntries(SESSION_KEYS.map((key) => [key, DEFAULTS.sessionVisibility[key]])) as MarketSessionVisibility,
      stored.sessionVisibility,
    ),
    layers: merge(DEFAULTS.layers, stored.layers),
  };
}

export function writeSettings(settings: TerminalSettings) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode: settings last for this visit only.
  }
}

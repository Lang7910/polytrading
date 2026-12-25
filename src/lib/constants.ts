import type { Asset, Timeframe } from "@/lib/types";

export const ASSETS: Asset[] = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB"];

export const TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "1h", "4h", "1d"];

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};

/** Blue/red carries price direction, emerald carries market-implied probability. */
export const COLORS = {
  up: "#4c8dff",
  down: "#ff5d5d",
  forecast: "#34d399",
} as const;

/** One hue from dim to bright: how much price is expected to move, from very calm to very rough. */
export const STORM_COLORS = ["#6b5426", "#8f6d28", "#b9892b", "#e2a832", "#ffcf6b"] as const;

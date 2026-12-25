export type Asset = "BTC" | "ETH" | "SOL" | "XRP" | "DOGE" | "BNB";

export type Timeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export type Exchange = "binance" | "okx" | "bybit";

/** Spot, or the USDT-margined perpetual. */
export type Product = "spot" | "perp";

/** Where candles and ticker prices come from. */
export type PriceSource = `${Exchange}-${Product}`;

export interface Ticker {
  price: number;
  /** Change over the last 24 hours, in percent. */
  changePct: number;
}

export interface KlinePoint {
  /** Open time, unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type ConnectionStatus = "connecting" | "live" | "offline";

// --- Prediction markets ---------------------------------------------------

/** How often Polymarket lists a new event of a series. */
export type Cadence = "5m" | "15m" | "1h" | "4h" | "1d" | "1w" | "1M";

/**
 * directional: closes higher or lower than it opened
 * above:       settles above a strike at expiry
 * range:       settles inside a bucket at expiry
 * hit:         touches a level at any time before expiry
 */
export type EventKind = "directional" | "above" | "range" | "hit";

export interface PredictionMarket {
  id: string;
  /** Strike for "above" and "hit". */
  strike?: number;
  /** Bucket bounds for "range"; an absent bound means open-ended. */
  low?: number;
  high?: number;
  /** For "hit": which way price has to travel to reach the strike. */
  side?: "up" | "down";
  /** Probability of YES (or Up), 0..1. */
  yes: number;
  /** Best bid / ask of the YES token. NO is the mirror image: 1 - ask / 1 - bid. */
  bid?: number;
  ask?: number;
  volume24h: number;
  yesToken?: string;
}

export interface PredictionEvent {
  id: string;
  slug: string;
  title: string;
  kind: EventKind;
  cadence: Cadence;
  /** Unix ms. Only set for directional windows. */
  startTime?: number;
  /** Unix ms. */
  endTime: number;
  markets: PredictionMarket[];
}

export interface PredictionFeed {
  asset: Asset;
  events: PredictionEvent[];
  /** Unix ms at which the upstream data was read. */
  fetchedAt: number;
}

export interface Quote {
  bid?: number;
  ask?: number;
}

// --- Chart settings -------------------------------------------------------

export type MAType = "sma" | "ema" | "wma" | "hma";

export interface MovingAverageConfig {
  id: string;
  enabled: boolean;
  type: MAType;
  period: number;
  color: string;
}

export interface ChartIndicators {
  movingAverages: MovingAverageConfig[];
  boll: { enabled: boolean; period: number; stdDev: number };
  rsi: { enabled: boolean; period: number };
  macd: { enabled: boolean; fast: number; slow: number; signal: number };
  dfma: { enabled: boolean };
  volume: { enabled: boolean };
}

export interface ForecastLayers {
  /** Implied price cone drawn to the right of the last candle. */
  cone: boolean;
  /** Probabilities of the selected event, drawn at its expiry. */
  profile: boolean;
  /** Which way the up/down odds leaned before each candle, in a pane below; drawn with the review panel. */
  odds: boolean;
  /** How far each hour moved and is expected to move, in a pane below; drawn with the storm panel. */
  storm: boolean;
  /** What followed similar stretches of the past, drawn after the last candle in place of the cone. */
  replay: boolean;
}

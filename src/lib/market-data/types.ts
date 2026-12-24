import type { Asset, KlinePoint, Ticker, Timeframe } from "@/lib/types";

/** Unix ms, both ends inclusive. */
export interface TimeRange {
  startTime?: number;
  endTime?: number;
}

export interface Stream<T> {
  urls: string[];
  /** Sent once the socket is open, for exchanges that do not take the topics in the URL. */
  subscribe?: object;
  /** Heartbeat text, for exchanges that drop silent clients. */
  ping?: string;
  /** Null for anything that is not data, such as subscription replies. */
  parse: (message: unknown) => T | null;
}

export type TickerMap = Partial<Record<Asset, Ticker>>;

/** One exchange and product, seen through the same small window. Volumes are in coins. */
export interface MarketData {
  /** Most candles one request returns; fewer means there are no more. */
  pageSize: number;
  /** Ascending. Without a range, the newest page. */
  fetchKlines: (asset: Asset, timeframe: Timeframe, range?: TimeRange, signal?: AbortSignal) => Promise<KlinePoint[]>;
  fetchTickers: (assets: Asset[], signal?: AbortSignal) => Promise<TickerMap>;
  klineStream: (asset: Asset, timeframe: Timeframe) => Stream<KlinePoint[]>;
  tickerStream: (assets: Asset[]) => Stream<TickerMap>;
}

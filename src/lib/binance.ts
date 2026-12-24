import type { Asset, KlinePoint, Timeframe } from "@/lib/types";

// The second host serves the same public market data where the main one is blocked.
const REST_HOSTS = ["https://api.binance.com", "https://data-api.binance.vision"];
const STREAM_HOSTS = ["wss://stream.binance.com:9443", "wss://data-stream.binance.vision"];

export const KLINE_PAGE = 1000;

let preferredHost = 0;

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  let failure: unknown;
  for (let i = 0; i < REST_HOSTS.length; i += 1) {
    const host = (preferredHost + i) % REST_HOSTS.length;
    try {
      const response = await fetch(`${REST_HOSTS[host]}${path}`, { cache: "no-store", signal });
      if (!response.ok) throw new Error(`Binance responded ${response.status}`);
      preferredHost = host;
      return (await response.json()) as T;
    } catch (error) {
      if (signal?.aborted) throw error;
      failure = error;
    }
  }
  throw failure;
}

type RestKline = [openTime: number, open: string, high: string, low: string, close: string, volume: string, ...unknown[]];

export async function fetchKlines(
  asset: Asset,
  interval: Timeframe,
  range: { startTime?: number; endTime?: number } = {},
  signal?: AbortSignal,
): Promise<KlinePoint[]> {
  const params = new URLSearchParams({ symbol: `${asset}USDT`, interval, limit: String(KLINE_PAGE) });
  if (range.startTime !== undefined) params.set("startTime", String(range.startTime));
  if (range.endTime !== undefined) params.set("endTime", String(range.endTime));
  const rows = await get<RestKline[]>(`/api/v3/klines?${params}`, signal);
  return rows.map(([openTime, open, high, low, close, volume]) => ({
    time: openTime / 1000,
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume),
  }));
}

export interface Ticker {
  price: number;
  /** Change over the last 24 hours, in percent. */
  changePct: number;
}

export async function fetchTickers(assets: Asset[], signal?: AbortSignal): Promise<Partial<Record<Asset, Ticker>>> {
  const symbols = encodeURIComponent(JSON.stringify(assets.map((asset) => `${asset}USDT`)));
  const rows = await get<Array<{ symbol: string; openPrice: string; lastPrice: string }>>(
    `/api/v3/ticker/24hr?type=MINI&symbols=${symbols}`,
    signal,
  );
  return Object.fromEntries(
    rows.map((row) => [row.symbol.replace(/USDT$/, ""), toTicker(Number(row.openPrice), Number(row.lastPrice))]),
  );
}

export function toTicker(open: number, price: number): Ticker {
  return { price, changePct: open > 0 ? (price / open - 1) * 100 : 0 };
}

export function streamUrls(streams: string[]) {
  return STREAM_HOSTS.map((host) => `${host}/stream?streams=${streams.join("/")}`);
}

import { baseAsset, createClient, toTicker } from "@/lib/market-data/http";
import type { MarketData, TickerMap } from "@/lib/market-data/types";
import type { Asset, KlinePoint, Timeframe } from "@/lib/types";

/** Without the suffix OKX starts its days at midnight in Hong Kong. */
const BARS: Record<Timeframe, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1H", "4h": "4H", "1d": "1Dutc" };

type Candle = [
  ts: string,
  open: string,
  high: string,
  low: string,
  close: string,
  vol: string,
  volCcy: string,
  ...unknown[],
];

interface Ticker {
  instId: string;
  last: string;
  open24h: string;
}

interface Reply<T> {
  code: string;
  msg: string;
  data: T[];
}

export function createOkx(product: "spot" | "perp"): MarketData {
  const isSpot = product === "spot";
  const request = createClient(["https://www.okx.com"]);
  const instrument = (asset: Asset) => `${asset}-USDT${isSpot ? "" : "-SWAP"}`;
  const pageSize = 300;

  async function get<T>(path: string, signal?: AbortSignal) {
    const reply = await request<Reply<T>>(path, signal);
    if (reply.code !== "0") throw new Error(`OKX: ${reply.msg || reply.code}`);
    return reply.data;
  }

  const toCandle = ([ts, open, high, low, close, vol, volCcy]: Candle): KlinePoint => ({
    time: Number(ts) / 1000,
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    // Swaps count contracts in `vol` and coins in `volCcy`; for spot `vol` is already coins.
    volume: Number(isSpot ? vol : volCcy),
  });

  return {
    pageSize,
    async fetchKlines(asset, timeframe, { startTime, endTime } = {}, signal) {
      const params = new URLSearchParams({ instId: instrument(asset), bar: BARS[timeframe], limit: String(pageSize) });
      // "before" means newer than, "after" means older than; both exclude the bound.
      if (startTime !== undefined) params.set("before", String(startTime - 1));
      if (endTime !== undefined) params.set("after", String(endTime + 1));
      // The first endpoint only reaches back 1,440 candles.
      const endpoint = endTime === undefined ? "candles" : "history-candles";
      const rows = await get<Candle>(`/api/v5/market/${endpoint}?${params}`, signal);
      return rows.map(toCandle).reverse();
    },
    async fetchTickers(assets, signal) {
      const rows = await get<Ticker>(`/api/v5/market/tickers?instType=${isSpot ? "SPOT" : "SWAP"}`, signal);
      const wanted = new Map(assets.map((asset) => [instrument(asset), asset]));
      return Object.fromEntries(
        rows.flatMap((row) => {
          const asset = wanted.get(row.instId);
          return asset ? [[asset, toTicker(Number(row.open24h), Number(row.last))]] : [];
        }),
      ) as TickerMap;
    },
    klineStream: (asset, timeframe) => ({
      urls: ["wss://ws.okx.com:8443/ws/v5/business"],
      subscribe: { op: "subscribe", args: [{ channel: `candle${BARS[timeframe]}`, instId: instrument(asset) }] },
      ping: "ping",
      parse(message) {
        const { data } = message as { data?: Candle[] };
        return data ? data.map(toCandle).reverse() : null;
      },
    }),
    tickerStream: (assets) => ({
      urls: ["wss://ws.okx.com:8443/ws/v5/public"],
      subscribe: { op: "subscribe", args: assets.map((asset) => ({ channel: "tickers", instId: instrument(asset) })) },
      ping: "ping",
      parse(message) {
        const ticker = (message as { data?: Ticker[] }).data?.[0];
        return ticker
          ? { [baseAsset(ticker.instId) as Asset]: toTicker(Number(ticker.open24h), Number(ticker.last)) }
          : null;
      },
    }),
  };
}

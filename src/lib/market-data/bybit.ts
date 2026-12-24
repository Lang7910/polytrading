import { baseAsset, createClient, toTicker } from "@/lib/market-data/http";
import type { MarketData, TickerMap } from "@/lib/market-data/types";
import type { Asset, Timeframe } from "@/lib/types";

const INTERVALS: Record<Timeframe, string> = { "1m": "1", "5m": "5", "15m": "15", "1h": "60", "4h": "240", "1d": "D" };

type Kline = [start: string, open: string, high: string, low: string, close: string, volume: string, turnover: string];

interface Ticker {
  symbol: string;
  lastPrice?: string;
  prevPrice24h?: string;
}

interface KlineUpdate {
  start: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

interface Reply<T> {
  retCode: number;
  retMsg: string;
  result: { list: T[] };
}

export function createBybit(product: "spot" | "perp"): MarketData {
  const category = product === "spot" ? "spot" : "linear";
  const request = createClient(["https://api.bybit.com"]);
  const stream = { urls: [`wss://stream.bybit.com/v5/public/${category}`], ping: '{"op":"ping"}' };
  const pageSize = 1000;

  async function get<T>(path: string, signal?: AbortSignal) {
    const reply = await request<Reply<T>>(path, signal);
    if (reply.retCode !== 0) throw new Error(`Bybit: ${reply.retMsg}`);
    return reply.result.list;
  }

  return {
    pageSize,
    async fetchKlines(asset, timeframe, { startTime, endTime } = {}, signal) {
      const params = new URLSearchParams({
        category,
        symbol: `${asset}USDT`,
        interval: INTERVALS[timeframe],
        limit: String(pageSize),
      });
      if (startTime !== undefined) params.set("start", String(startTime));
      if (endTime !== undefined) params.set("end", String(endTime));
      const rows = await get<Kline>(`/v5/market/kline?${params}`, signal);
      return rows
        .map(([start, open, high, low, close, volume]) => ({
          time: Number(start) / 1000,
          open: Number(open),
          high: Number(high),
          low: Number(low),
          close: Number(close),
          volume: Number(volume),
        }))
        .reverse();
    },
    async fetchTickers(assets, signal) {
      const rows = await Promise.all(
        assets.map((asset) => get<Ticker>(`/v5/market/tickers?category=${category}&symbol=${asset}USDT`, signal)),
      );
      return Object.fromEntries(
        rows.flat().map((row) => [baseAsset(row.symbol), toTicker(Number(row.prevPrice24h), Number(row.lastPrice))]),
      ) as TickerMap;
    },
    klineStream: (asset, timeframe) => ({
      ...stream,
      subscribe: { op: "subscribe", args: [`kline.${INTERVALS[timeframe]}.${asset}USDT`] },
      parse(message) {
        const { topic, data } = message as { topic?: string; data?: KlineUpdate[] };
        if (!topic?.startsWith("kline") || !data) return null;
        return data.map((kline) => ({
          time: kline.start / 1000,
          open: Number(kline.open),
          high: Number(kline.high),
          low: Number(kline.low),
          close: Number(kline.close),
          volume: Number(kline.volume),
        }));
      },
    }),
    tickerStream(assets) {
      // After the first message, perpetuals only send the fields that changed.
      const known = new Map<string, Ticker>();
      return {
        ...stream,
        subscribe: { op: "subscribe", args: assets.map((asset) => `tickers.${asset}USDT`) },
        parse(message) {
          const { topic, data } = message as { topic?: string; data?: Ticker };
          if (!topic?.startsWith("tickers") || !data) return null;
          const ticker = { ...known.get(data.symbol), ...data };
          known.set(data.symbol, ticker);
          if (!ticker.lastPrice || !ticker.prevPrice24h) return null;
          return { [baseAsset(data.symbol) as Asset]: toTicker(Number(ticker.prevPrice24h), Number(ticker.lastPrice)) };
        },
      };
    },
  };
}

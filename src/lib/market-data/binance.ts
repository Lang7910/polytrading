import { baseAsset, createClient, toTicker } from "@/lib/market-data/http";
import type { MarketData, TickerMap } from "@/lib/market-data/types";
import type { Asset } from "@/lib/types";

type Kline = [openTime: number, open: string, high: string, low: string, close: string, volume: string, ...unknown[]];

interface Ticker24h {
  symbol: string;
  openPrice: string;
  lastPrice: string;
}

interface StreamMessage {
  data?: {
    s?: string;
    c?: string;
    o?: string;
    k?: { t: number; o: string; h: string; l: string; c: string; v: string };
  };
}

export function createBinance(product: "spot" | "perp"): MarketData {
  const isSpot = product === "spot";
  const prefix = isSpot ? "/api/v3" : "/fapi/v1";
  // The second spot host serves the same public data where the main one is blocked.
  const get = createClient(
    isSpot ? ["https://api.binance.com", "https://data-api.binance.vision"] : ["https://fapi.binance.com"],
  );
  // The futures host still accepts connections on its old /stream path but no longer sends anything there.
  const sockets = isSpot
    ? ["wss://stream.binance.com:9443", "wss://data-stream.binance.vision"]
    : ["wss://fstream.binance.com/market"];
  const urls = (streams: string[]) => sockets.map((host) => `${host}/stream?streams=${streams.join("/")}`);
  const pageSize = 1000;

  return {
    pageSize,
    async fetchKlines(asset, timeframe, range = {}, signal) {
      const params = new URLSearchParams({ symbol: `${asset}USDT`, interval: timeframe, limit: String(pageSize) });
      if (range.startTime !== undefined) params.set("startTime", String(range.startTime));
      if (range.endTime !== undefined) params.set("endTime", String(range.endTime));
      const rows = await get<Kline[]>(`${prefix}/klines?${params}`, signal);
      return rows.map(([openTime, open, high, low, close, volume]) => ({
        time: openTime / 1000,
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume),
      }));
    },
    async fetchTickers(assets, signal) {
      const rows = await Promise.all(
        assets.map((asset) => get<Ticker24h>(`${prefix}/ticker/24hr?symbol=${asset}USDT`, signal)),
      );
      return Object.fromEntries(
        rows.map((row) => [baseAsset(row.symbol), toTicker(Number(row.openPrice), Number(row.lastPrice))]),
      ) as TickerMap;
    },
    klineStream: (asset, timeframe) => ({
      urls: urls([`${asset.toLowerCase()}usdt@kline_${timeframe}`]),
      parse(message) {
        const kline = (message as StreamMessage).data?.k;
        if (!kline) return null;
        return [
          {
            time: kline.t / 1000,
            open: Number(kline.o),
            high: Number(kline.h),
            low: Number(kline.l),
            close: Number(kline.c),
            volume: Number(kline.v),
          },
        ];
      },
    }),
    tickerStream: (assets) => ({
      urls: urls(assets.map((asset) => `${asset.toLowerCase()}usdt@miniTicker`)),
      parse(message) {
        const { s, c, o } = (message as StreamMessage).data ?? {};
        return s && c && o ? { [baseAsset(s) as Asset]: toTicker(Number(o), Number(c)) } : null;
      },
    }),
  };
}

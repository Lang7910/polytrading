import { existsSync, readFileSync } from "node:fs";

export const COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB"] as const;

export interface Candle {
  /** Open time, unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

function toCandle(row: Array<string | number>, unit: number): Candle {
  const [time, open, high, low, close] = row.map(Number);
  return { time: time / unit, open, high, low, close };
}

/**
 * Binance spot candles from `from` up to `until`, both unix seconds. `cache` is an optional folder with
 * [time, open, high, low, close] rows in <coin>-<interval>.json, or <coin>.json for hourly ones.
 */
export async function loadCandles(
  coin: string,
  interval: "5m" | "1h",
  from: number,
  until: number,
  cache?: string,
): Promise<Candle[]> {
  const file = `${cache}/${coin}${interval === "1h" ? "" : `-${interval}`}.json`;
  if (cache && existsSync(file)) {
    const rows = JSON.parse(readFileSync(file, "utf8")) as number[][];
    return rows.map((row) => toCandle(row, 1)).filter(({ time }) => time >= from && time < until);
  }
  const page = 1000 * (interval === "1h" ? 3600 : 300);
  const starts: number[] = [];
  for (let start = from; start < until; start += page) starts.push(start);
  const pages: Candle[][] = [];
  for (let first = 0; first < starts.length; first += 5) {
    const batch = starts.slice(first, first + 5).map(async (start) => {
      const end = Math.min(start + page, until) * 1000 - 1;
      const url = `https://data-api.binance.vision/api/v3/klines?symbol=${coin}USDT&interval=${interval}&startTime=${start * 1000}&endTime=${end}&limit=1000`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Binance responded ${response.status}`);
      return ((await response.json()) as string[][]).map((row) => toCandle(row, 1000));
    });
    pages.push(...(await Promise.all(batch)));
  }
  return pages.flat();
}

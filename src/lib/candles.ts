import type { KlinePoint } from "@/lib/types";

/** Merges two ascending runs of candles; where both have a candle, `next` wins. */
export function mergeCandles(previous: KlinePoint[], next: KlinePoint[]): KlinePoint[] {
  if (next.length === 0) return previous;
  if (previous.length === 0) return next;
  const from = next[0].time;
  const to = next[next.length - 1].time;
  const before = previous.filter((candle) => candle.time < from);
  const after = previous.filter((candle) => candle.time > to);
  return [...before, ...next, ...after];
}

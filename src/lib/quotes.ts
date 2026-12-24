import type { PredictionEvent, Quote } from "@/lib/types";

/** Beyond this the midpoint says more about an empty book than about the odds. */
const MAX_SPREAD = 0.1;

/** Overlays streamed quotes; events without one keep their identity so memoised work is not repeated. */
export function applyQuotes(events: PredictionEvent[], quotes: Record<string, Quote>): PredictionEvent[] {
  return events.map((event) => {
    if (!event.markets.some((market) => market.yesToken && quotes[market.yesToken])) return event;
    return {
      ...event,
      markets: event.markets.map((market) => {
        const quote = market.yesToken ? quotes[market.yesToken] : undefined;
        if (!quote) return market;
        const { bid, ask } = quote;
        const tight = bid !== undefined && ask !== undefined && ask - bid <= MAX_SPREAD;
        return { ...market, bid, ask, yes: tight ? (bid + ask) / 2 : market.yes };
      }),
    };
  });
}

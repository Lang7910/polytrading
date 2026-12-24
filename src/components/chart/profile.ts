import type { ForecastProfile } from "@/components/chart/forecast";
import { formatDateTime, formatLevel, formatProbability } from "@/lib/format";
import type { Expiry } from "@/lib/implied";
import { maxPain, totalOpenInterest, type OptionExpiry } from "@/lib/options";
import type { PredictionEvent } from "@/lib/types";

const MIN_PROBABILITY = 0.005;

/** What the side panel has selected: a settlement expiry, a "will it touch" event, or an option expiry. */
export type Selection =
  | { type: "expiry"; expiry: Expiry }
  | { type: "hit"; event: PredictionEvent }
  | { type: "option"; expiry: OptionExpiry };

export function selectionEndTime(selection: Selection) {
  return selection.type === "hit" ? selection.event.endTime : selection.expiry.endTime;
}

export function toProfile(selection: Selection, spot: number): ForecastProfile {
  const endTime = selectionEndTime(selection) / 1000;
  const label = formatDateTime(endTime * 1000);
  if (selection.type === "option") {
    return {
      kind: "interest",
      endTime,
      label,
      maxPain: maxPain(selection.expiry),
      levels: selection.expiry.strikes.map((row) => ({
        price: row.strike,
        call: totalOpenInterest(row.call),
        put: totalOpenInterest(row.put),
      })),
    };
  }
  if (selection.type === "expiry") {
    const { curve } = selection.expiry.distribution;
    return {
      kind: "distribution",
      endTime,
      label,
      buckets: curve.slice(1).map((point, index) => ({
        low: curve[index].price,
        high: point.price,
        probability: curve[index].above - point.above,
      })),
    };
  }
  return {
    kind: "touch",
    endTime,
    label,
    levels: selection.event.markets
      .filter((market) => market.strike !== undefined && market.yes >= MIN_PROBABILITY)
      .sort((a, b) => Math.abs(a.strike! - spot) - Math.abs(b.strike! - spot))
      .map((market) => ({
        price: market.strike!,
        probability: market.yes,
        text: `${market.side === "down" ? "↓" : "↑"} ${formatLevel(market.strike!)}  ${formatProbability(market.yes)}`,
      })),
  };
}

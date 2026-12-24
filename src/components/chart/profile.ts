import type { ForecastProfile } from "@/components/chart/forecast";
import { formatDateTime, formatLevel, formatProbability } from "@/lib/format";
import type { Expiry } from "@/lib/implied";
import type { PredictionEvent } from "@/lib/types";

const MIN_PROBABILITY = 0.005;

/** What the side panel has selected: a settlement expiry, or a "will it touch" event. */
export type Selection = { type: "expiry"; expiry: Expiry } | { type: "hit"; event: PredictionEvent };

export function selectionEndTime(selection: Selection) {
  return selection.type === "expiry" ? selection.expiry.endTime : selection.event.endTime;
}

export function toProfile(selection: Selection, spot: number): ForecastProfile {
  const endTime = selectionEndTime(selection) / 1000;
  const label = formatDateTime(endTime * 1000);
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

"use client";

import { useMemo } from "react";
import { useHistory } from "@/hooks/use-history";
import { TIMEFRAME_SECONDS } from "@/lib/constants";
import { ghostsAt, MATCHES, MIN_CANDLES, outcomes, replayRecord, toTrack, type DatedGhost } from "@/lib/replay";
import type { Asset, PriceSource, Timeframe } from "@/lib/types";

/** Past replays that show how far to trust this one. */
const JUDGED = 1440;

export function useReplay(source: PriceSource, asset: Asset, timeframe: Timeframe, enabled: boolean) {
  const { candles, isComplete, error } = useHistory(source, asset, timeframe, enabled);

  const replay = useMemo(() => {
    if (!enabled || !candles || candles.length < MIN_CANDLES) return null;
    const track = toTrack(candles.map(({ close }) => close));
    const last = candles.length - 1;
    const ghosts = ghostsAt(track, last).map((ghost): DatedGhost => ({ ...ghost, time: candles[ghost.end].time }));
    if (ghosts.length < MATCHES) return null;
    return {
      ghosts,
      outcomes: outcomes(ghosts),
      record: replayRecord(track, JUDGED),
      /** Where the replay starts from: the latest close, unix seconds. */
      from: candles[last].time + TIMEFRAME_SECONDS[timeframe],
      price: candles[last].close,
      count: candles.length,
      since: candles[0].time,
    };
  }, [candles, enabled, timeframe]);
  return { replay, isComplete, error, isShort: candles !== null && !replay };
}

export type Replay = NonNullable<ReturnType<typeof useReplay>["replay"]>;

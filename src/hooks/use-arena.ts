"use client";

import { useMemo } from "react";
import { useHistory } from "@/hooks/use-history";
import { useOdds } from "@/hooks/use-odds-history";
import { lookAlikeCalls, playArena, standings, type ArenaCadence } from "@/lib/arena";
import { ARENA_MODEL } from "@/lib/arena-model";
import { HISTORY_WINDOWS } from "@/lib/odds-history";
import type { Asset, PriceSource } from "@/lib/types";

export function useArena(source: PriceSource, asset: Asset, cadence: ArenaCadence, enabled: boolean) {
  const { candles, error } = useHistory(source, asset, cadence, enabled);
  // The contest goes on without the crowd while its odds are missing.
  const odds = useOdds(asset, cadence, enabled);
  const { records } = odds;

  const lookAlikes = useMemo(
    () => (enabled && candles ? lookAlikeCalls(candles, HISTORY_WINDOWS[cadence]) : null),
    [cadence, candles, enabled],
  );
  const arena = useMemo(() => {
    if (!candles || !lookAlikes) return null;
    const before = new Map(
      (records ?? []).flatMap((record) => (record.before === null ? [] : [[record.start, record.before]])),
    );
    const played = playArena(asset, cadence, candles, lookAlikes, before, ARENA_MODEL);
    const last = candles.at(-1);
    return played && last ? { ...played, standings: standings(played), open: last.close } : null;
  }, [asset, cadence, candles, lookAlikes, records]);
  return { arena, odds, error, isShort: candles !== null && !arena };
}

export type PlayedArena = NonNullable<ReturnType<typeof useArena>["arena"]>;
export type PlayedOdds = ReturnType<typeof useArena>["odds"];

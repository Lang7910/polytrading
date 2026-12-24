"use client";

import { selectionEndTime, type Selection } from "@/components/chart/profile";
import { useI18n } from "@/components/i18n-provider";
import { DirectionalTable, toDirectionalRows } from "@/components/terminal/directional-table";
import { PanelSection } from "@/components/terminal/panel-section";
import { SettlementList } from "@/components/terminal/settlement-list";
import { TouchList } from "@/components/terminal/touch-list";
import { useNow } from "@/hooks/use-now";
import type { Expiry } from "@/lib/implied";
import type { Smile } from "@/lib/options";
import type { Asset, PredictionEvent, Timeframe } from "@/lib/types";

/** Remembered as an id, since the events themselves are replaced on every refresh. */
export type Choice = { type: "expiry"; endTime: number } | { type: "hit"; id: string };

interface PredictionPanelProps {
  asset: Asset;
  timeframe: Timeframe;
  spot: number | null;
  surface: Smile[] | null;
  events: PredictionEvent[];
  expiries: Expiry[];
  hits: PredictionEvent[];
  selection: Selection | null;
  onChoose: (choice: Choice) => void;
}

export function PredictionPanel({ asset, timeframe, spot, surface, events, expiries, hits, selection, onChoose }: PredictionPanelProps) {
  const { t } = useI18n();
  // Countdowns tick here, so that a passing second does not re-render the chart.
  const now = useNow(1000);
  const rows = toDirectionalRows(events, now);
  const empty = <p className="text-xs text-muted">{t("panel.empty", { asset })}</p>;

  return (
    <>
      <PanelSection title={t("panel.directional")} hint={t("panel.directionalHint")}>
        {rows.length > 0 ? <DirectionalTable rows={rows} timeframe={timeframe} now={now} /> : empty}
      </PanelSection>
      <PanelSection title={t("panel.settlement")} hint={t("panel.settlementHint")}>
        {expiries.length > 0 ? (
          <SettlementList
            expiries={expiries}
            spot={spot}
            surface={surface}
            now={now}
            selected={selection?.type === "expiry" ? selectionEndTime(selection) : null}
            onSelect={(endTime) => onChoose({ type: "expiry", endTime })}
          />
        ) : (
          empty
        )}
      </PanelSection>
      <PanelSection title={t("panel.hit")} hint={t("panel.hitHint")}>
        {hits.length > 0 ? (
          <TouchList
            events={hits}
            spot={spot}
            selected={selection?.type === "hit" ? selection.event.id : null}
            onSelect={(id) => onChoose({ type: "hit", id })}
          />
        ) : (
          empty
        )}
      </PanelSection>
    </>
  );
}

"use client";

import { useI18n } from "@/components/i18n-provider";
import { Dearness } from "@/components/options/dearness";
import { OptionChain } from "@/components/options/option-chain";
import { SmileChart } from "@/components/options/smile-chart";
import { PanelSection } from "@/components/terminal/panel-section";
import { useNow } from "@/hooks/use-now";
import { useRealizedVolatility } from "@/hooks/use-options";
import {
  changeTone,
  formatCountdown,
  formatDateTime,
  formatLevel,
  formatVolatility,
  formatVolPoints,
  formatVolume,
} from "@/lib/format";
import {
  atmIv,
  expiryOpenInterest,
  maxPain,
  riskReversal,
  sliceAt,
  sliceBands,
  type OptionExpiry,
  type OptionFeed,
  type Smile,
} from "@/lib/options";
import type { Series } from "@/lib/storm";
import type { Asset, PriceSource } from "@/lib/types";
import { cn } from "@/lib/utils";

const COLUMNS = "grid grid-cols-[76px_1fr_1fr_1fr_60px] items-center gap-x-2";
const MONTH_MS = 30 * 86_400_000;

interface OptionsPanelProps {
  source: PriceSource;
  asset: Asset;
  spot: number | null;
  feed: OptionFeed;
  surface: Smile[];
  /** Hourly candles for the volatility forecast, once they have loaded. */
  series: Series | null;
  selected: OptionExpiry | null;
  onSelect: (endTime: number) => void;
}

function Stat({
  label,
  hint,
  value,
  tone = "text-bright",
}: {
  label: string;
  hint?: string;
  value: string;
  tone?: string;
}) {
  return (
    <div title={hint}>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={cn("mt-0.5 text-sm font-semibold tabular-nums", tone)}>{value}</dd>
    </div>
  );
}

export function OptionsPanel({ source, asset, spot, feed, surface, series, selected, onSelect }: OptionsPanelProps) {
  const { t } = useI18n();
  const now = useNow(15_000);
  const realized = useRealizedVolatility(source, asset);
  const index = Object.values(feed.indexes)[0] ?? spot ?? 0;
  const month = sliceAt(surface, index, now + MONTH_MS, now);
  const implied = month && atmIv(month);
  const premium = implied !== null && realized !== null ? implied - realized : null;

  const smileOf = (endTime: number) => surface.find((item) => item.endTime === endTime);
  // In the units of the exchange that the smile comes from, to line up with its strikes.
  const sliceOf = (endTime: number) => {
    const smile = smileOf(endTime);
    return smile ? sliceAt(surface, smile.index, endTime, now) : null;
  };
  const smile = selected && smileOf(selected.endTime);
  const selectedSlice = selected && sliceOf(selected.endTime);

  return (
    <>
      <PanelSection title={t("options.volatility")}>
        <dl className="grid grid-cols-3 gap-2">
          <Stat
            label={t("options.iv30")}
            hint={t("options.iv30Hint")}
            value={implied === null ? "–" : formatVolatility(implied)}
          />
          <Stat
            label={t("options.rv30")}
            hint={t("options.rv30Hint")}
            value={realized === null ? "–" : formatVolatility(realized)}
          />
          <Stat
            label={t("options.premium")}
            hint={t("options.premiumHint")}
            value={premium === null ? "–" : formatVolPoints(premium)}
          />
        </dl>
      </PanelSection>

      {series && <Dearness asset={asset} surface={surface} series={series} now={now} />}

      <PanelSection title={t("options.expiries")} hint={t("options.expiriesHint")}>
        <div className={cn(COLUMNS, "mb-1 text-right text-[11px] text-muted")}>
          <span className="text-left">{t("panel.expiry")}</span>
          <span>{t("options.atm")}</span>
          <span title={t("options.moveHint")}>{t("options.move")}</span>
          <span title={t("options.skewHint")}>{t("options.skew")}</span>
          <span>{t("options.interest")} $</span>
        </div>
        <ul>
          {feed.expiries.map((expiry) => {
            const { endTime } = expiry;
            const slice = sliceOf(endTime);
            const isOpen = endTime === selected?.endTime;
            const interest = expiryOpenInterest(expiry);
            const skew = slice ? riskReversal(slice) : null;
            return (
              <li key={endTime} className={cn("-mx-2 rounded-md px-2", isOpen && "bg-raised/60 pb-2.5")}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => onSelect(endTime)}
                  className={cn(
                    COLUMNS,
                    "-mx-2 w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-right text-xs tabular-nums text-body hover:bg-raised",
                  )}
                >
                  <span className={cn("text-left", isOpen && "font-medium text-bright")}>
                    {formatDateTime(endTime)}
                  </span>
                  <span className="text-bright">{slice ? formatVolatility(atmIv(slice)) : "–"}</span>
                  <span>{slice ? `${(atmIv(slice) * Math.sqrt(slice.years) * 100).toFixed(1)}%` : "–"}</span>
                  <span className={skew === null ? "text-muted" : changeTone(Number((skew * 100).toFixed(1)))}>
                    {skew === null ? "–" : formatVolPoints(skew)}
                  </span>
                  <span>{formatVolume((interest.call + interest.put) * index)}</span>
                </button>
                {isOpen && (
                  <div className="space-y-3 pt-1.5">
                    <dl className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                      {[
                        [t("options.maxPain"), formatLevelOrDash(maxPain(expiry))],
                        [t("options.putCall"), interest.call > 0 ? (interest.put / interest.call).toFixed(2) : "–"],
                        [t("options.range80"), slice ? rangeText(slice, endTime) : "–"],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt className="text-muted">{label}</dt>
                          <dd className="mt-0.5 text-bright">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {smile && selectedSlice && <SmileChart smile={smile} slice={selectedSlice} />}
                    <p className="text-[11px] tabular-nums text-muted">
                      {t("options.timeLeft", { time: formatCountdown(endTime - now) })}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </PanelSection>

      {selected && (
        <PanelSection
          title={`${t("options.chain")} · ${formatDateTime(selected.endTime)}`}
          hint={t("options.chainHint")}
        >
          <OptionChain
            key={`${asset}-${selected.endTime}`}
            expiry={selected}
            indexes={feed.indexes}
            slice={selectedSlice}
            spot={spot ?? index}
          />
        </PanelSection>
      )}
    </>
  );
}

function formatLevelOrDash(value: number | null) {
  return value === null ? "–" : formatLevel(value);
}

function rangeText(slice: NonNullable<ReturnType<typeof sliceAt>>, endTime: number) {
  const bands = sliceBands(slice, endTime);
  return `${formatLevel(bands.p10)}–${formatLevel(bands.p90)}`;
}

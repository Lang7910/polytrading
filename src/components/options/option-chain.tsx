"use client";

import { Fragment, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { VENUE_LABELS } from "@/components/options/venues";
import { SegmentedControl } from "@/components/terminal/segmented-control";
import { formatLevel, formatPremium, formatVolatility, formatVolume } from "@/lib/format";
import {
  bestQuote,
  callDelta,
  totalOpenInterest,
  VENUES,
  type OptionExpiry,
  type OptionFeed,
  type OptionStrike,
  type OptionType,
  type Slice,
  type VenueQuote,
} from "@/lib/options";
import { cn } from "@/lib/utils";

type Mode = "price" | "greeks" | "interest";

const NEAR_STRIKES = 7;
const COLUMNS = "grid grid-cols-[1fr_1fr_64px_1fr_1fr] items-center gap-x-1";
const SIDES: OptionType[] = ["call", "put"];

function Price({ quotes, side }: { quotes: VenueQuote[]; side: "bid" | "ask" }) {
  const best = bestQuote(quotes, side);
  if (!best) return <span className="text-muted">–</span>;
  return (
    <span>
      {formatPremium(best.price)}
      <sup className="ml-0.5 text-[8px] text-muted">{VENUE_LABELS[best.venue].tag}</sup>
    </span>
  );
}

/** Mark volatility from the deepest exchange that lists the option. */
function markIv(quotes: VenueQuote[]) {
  return VENUES.map((venue) => quotes.find((quote) => quote.venue === venue)?.iv).find((iv) => iv !== undefined);
}

/** The two cells of one option, outer one first. */
function Cells({ type, row, mode, slice }: { type: OptionType; row: OptionStrike; mode: Mode; slice: Slice | null }) {
  const quotes = row[type];
  if (mode === "price") {
    return (["bid", "ask"] as const).map((side) => (
      <span key={side} className="text-right">
        <Price quotes={quotes} side={side} />
      </span>
    ));
  }
  const iv = markIv(quotes);
  const delta = slice && callDelta(slice, row.strike) - (type === "put" ? 1 : 0);
  const cells =
    mode === "greeks"
      ? [iv === undefined ? "–" : formatVolatility(iv), delta === null ? "–" : delta.toFixed(2)]
      : [
          formatVolume(totalOpenInterest(quotes)),
          formatVolume(quotes.reduce((sum, quote) => sum + quote.volume24h, 0)),
        ];
  return cells.map((text, index) => (
    <span key={index} className={cn("text-right", text === "0" && "text-muted")}>
      {text}
    </span>
  ));
}

function VenueTable({ row }: { row: OptionStrike }) {
  const { t } = useI18n();
  return (
    <table className="mb-1 w-full rounded bg-canvas text-[10px]">
      <thead className="text-muted">
        <tr>
          <th className="px-2 py-1 text-left font-normal">{t("options.venue")}</th>
          {SIDES.flatMap((type) => [
            <th key={`${type}-price`} className="py-1 text-right font-normal">
              {type === "call" ? "Call" : "Put"}
            </th>,
            <th key={`${type}-iv`} className="px-2 py-1 text-right font-normal">
              IV
            </th>,
          ])}
        </tr>
      </thead>
      <tbody>
        {VENUES.filter((venue) => SIDES.some((type) => row[type].some((quote) => quote.venue === venue))).map(
          (venue) => (
            <tr key={venue}>
              <td className="px-2 py-1 text-body">{VENUE_LABELS[venue].name}</td>
              {SIDES.flatMap((type) => {
                const quote = row[type].find((item) => item.venue === venue);
                return [
                  <td key={`${type}-price`} className="py-1 text-right text-bright">
                    {quote ? `${formatPremium(quote.bid)} / ${formatPremium(quote.ask)}` : "–"}
                  </td>,
                  <td key={`${type}-iv`} className="px-2 py-1 text-right">
                    {quote?.iv ? formatVolatility(quote.iv) : "–"}
                  </td>,
                ];
              })}
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

interface OptionChainProps {
  expiry: OptionExpiry;
  indexes: OptionFeed["indexes"];
  slice: Slice | null;
  spot: number;
}

/** How far Bybit's USDT index is from the dollar index the others settle against. */
function tetherBasis(indexes: OptionFeed["indexes"]) {
  const dollar = indexes.deribit ?? indexes["deribit-usdc"] ?? indexes.okx;
  return dollar && indexes.bybit ? indexes.bybit / dollar - 1 : null;
}

export function OptionChain({ expiry, indexes, slice, spot }: OptionChainProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>("price");
  const [showAll, setShowAll] = useState(false);
  const [openStrike, setOpenStrike] = useState<number | null>(null);

  const above = expiry.strikes.findIndex((row) => row.strike > spot);
  const split = above < 0 ? expiry.strikes.length : above;
  const start = showAll ? 0 : Math.max(0, split - NEAR_STRIKES);
  const rows = expiry.strikes.slice(start, showAll ? undefined : split + NEAR_STRIKES);
  const venues = VENUES.filter((venue) => expiry.forwards[venue] !== undefined);
  const basis = venues.includes("bybit") && venues.length > 1 ? tetherBasis(indexes) : null;
  const headings = {
    price: [t("options.bestBid"), t("options.bestAsk")],
    greeks: ["IV", t("options.delta")],
    interest: [t("options.interest"), t("options.volume")],
  }[mode];

  return (
    <div className="text-[11px] tabular-nums">
      <SegmentedControl
        className="mb-2"
        value={mode}
        onChange={setMode}
        options={[
          { value: "price", label: t("options.modePrice") },
          { value: "greeks", label: t("options.modeGreeks") },
          { value: "interest", label: t("options.modeInterest") },
        ]}
      />
      <div className={cn(COLUMNS, "text-muted")}>
        <span className="col-span-2 text-center text-up">Call</span>
        <span />
        <span className="col-span-2 text-center text-down">Put</span>
        {headings.map((text) => (
          <span key={text} className="text-right">
            {text}
          </span>
        ))}
        <span className="text-center">{t("options.strike")}</span>
        {headings.map((text) => (
          <span key={text} className="text-right">
            {text}
          </span>
        ))}
      </div>
      <ul className="mt-1">
        {rows.map((row, index) => (
          <Fragment key={row.strike}>
            {start + index === split && (
              <li className="flex items-center gap-2 py-0.5 text-[10px] text-bright" aria-hidden>
                <span className="h-px flex-1 bg-muted/50" />
                {t("panel.spot")} {formatLevel(spot)}
                <span className="h-px flex-1 bg-muted/50" />
              </li>
            )}
            <li>
              <button
                type="button"
                aria-expanded={openStrike === row.strike}
                onClick={() => setOpenStrike((open) => (open === row.strike ? null : row.strike))}
                className={cn(
                  COLUMNS,
                  "-mx-2 w-[calc(100%+1rem)] rounded px-2 py-1 text-body hover:bg-raised",
                  openStrike === row.strike && "bg-raised",
                )}
              >
                <Cells type="call" row={row} mode={mode} slice={slice} />
                <span className="text-center font-medium text-bright">{formatLevel(row.strike)}</span>
                <Cells type="put" row={row} mode={mode} slice={slice} />
              </button>
              {openStrike === row.strike && <VenueTable row={row} />}
            </li>
          </Fragment>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-muted">
        <span className="flex flex-wrap gap-x-2 text-[10px]">
          {venues.map((venue) => (
            <span key={venue}>
              <span className="text-body">{VENUE_LABELS[venue].tag}</span> {VENUE_LABELS[venue].name}
            </span>
          ))}
        </span>
        {expiry.strikes.length > 2 * NEAR_STRIKES && (
          <button
            type="button"
            onClick={() => setShowAll((all) => !all)}
            className="text-body underline-offset-2 hover:text-bright hover:underline"
          >
            {showAll ? t("options.showNear") : t("options.showAll", { count: expiry.strikes.length })}
          </button>
        )}
      </div>
      {basis !== null && Math.abs(basis) >= 0.0003 && (
        <p className="mt-2 leading-4 text-muted">
          {t(basis > 0 ? "options.basisAbove" : "options.basisBelow", {
            percent: `${Math.abs(basis * 100).toFixed(2)}%`,
            gap: formatPremium(Math.abs(basis) * spot),
          })}
        </p>
      )}
    </div>
  );
}

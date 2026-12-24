import type { OptionQuote, OptionVenue } from "./options.ts";

/** Turns each exchange's public option tickers into quotes in dollars and coins. */

export interface VenueData {
  /** Dollar index price, where the exchange includes one. */
  spot?: number;
  quotes: OptionQuote[];
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "26MAR27" or "261225". Options expire at 08:00 UTC on all three exchanges. */
export function parseExpiry(text: string): number | null {
  const named = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(text);
  if (named) {
    const month = MONTHS.indexOf(named[2]);
    return month < 0 ? null : Date.UTC(2000 + Number(named[3]), month, Number(named[1]), 8);
  }
  const digits = /^(\d{2})(\d{2})(\d{2})$/.exec(text);
  return digits ? Date.UTC(2000 + Number(digits[1]), Number(digits[2]) - 1, Number(digits[3]), 8) : null;
}

/** Exchanges write "no quote" as null, "" or 0. */
function positive(value: string | number | null | undefined, scale = 1): number | undefined {
  const number = Number(value);
  // Six digits are finer than any tick size, and keep the payload small.
  return number > 0 && Number.isFinite(number) ? Number((number * scale).toPrecision(6)) : undefined;
}

function contract(expiry: string, strike: string, side: string) {
  const endTime = parseExpiry(expiry);
  // Deribit writes 0.8 as "0d8".
  const price = Number(strike.replace("d", "."));
  if (endTime === null || !(price > 0) || (side !== "C" && side !== "P")) return null;
  return { endTime, strike: price, type: side === "C" ? ("call" as const) : ("put" as const) };
}

export interface DeribitSummary {
  instrument_name: string;
  bid_price: number | null;
  ask_price: number | null;
  mark_iv: number | null;
  open_interest: number | null;
  volume: number | null;
  underlying_price: number | null;
  estimated_delivery_price: number | null;
}

/** `prefix` is "BTC" for coin-settled options and "BTC_USDC" for dollar-settled ones. */
export function parseDeribit(rows: DeribitSummary[], prefix: string): VenueData {
  const isInverse = !prefix.includes("_");
  const venue: OptionVenue = isInverse ? "deribit" : "deribit-usdc";
  const own = rows.filter((row) => row.instrument_name.startsWith(`${prefix}-`));
  const spot = positive(own[0]?.estimated_delivery_price);
  const quotes = own.flatMap((row): OptionQuote[] => {
    const [, expiry, strike, side] = row.instrument_name.split("-");
    const option = contract(expiry, strike, side);
    // Coin premiums cost what the coins are worth today, so they convert at the index, not the future.
    const scale = isInverse ? spot : 1;
    if (!option || scale === undefined) return [];
    return [
      {
        ...option,
        venue,
        bid: positive(row.bid_price, scale),
        ask: positive(row.ask_price, scale),
        iv: positive(row.mark_iv, 0.01),
        openInterest: positive(row.open_interest) ?? 0,
        volume24h: positive(row.volume) ?? 0,
        forward: positive(row.underlying_price),
      },
    ];
  });
  return { spot, quotes };
}

export interface BybitTicker {
  symbol: string;
  bid1Price: string;
  ask1Price: string;
  markIv: string;
  openInterest: string;
  volume24h: string;
  underlyingPrice: string;
  indexPrice: string;
}

export function parseBybit(rows: BybitTicker[]): VenueData {
  const quotes = rows.flatMap((row): OptionQuote[] => {
    const [, expiry, strike, side] = row.symbol.split("-");
    const option = contract(expiry, strike, side);
    if (!option) return [];
    return [
      {
        ...option,
        venue: "bybit",
        bid: positive(row.bid1Price),
        ask: positive(row.ask1Price),
        iv: positive(row.markIv),
        openInterest: positive(row.openInterest) ?? 0,
        volume24h: positive(row.volume24h) ?? 0,
        forward: positive(row.underlyingPrice),
      },
    ];
  });
  return { spot: positive(rows[0]?.indexPrice), quotes };
}

export interface OkxTicker {
  instId: string;
  bidPx: string;
  askPx: string;
  volCcy24h: string;
}

export interface OkxSummary {
  instId: string;
  markVol: string;
  fwdPx: string;
}

export interface OkxInterest {
  instId: string;
  oiCcy: string;
}

export function parseOkx(
  tickers: OkxTicker[],
  summaries: OkxSummary[],
  interest: OkxInterest[],
  index: number,
): VenueData {
  const summaryOf = new Map(summaries.map((row) => [row.instId, row]));
  const interestOf = new Map(interest.map((row) => [row.instId, row.oiCcy]));
  const quotes = tickers.flatMap((row): OptionQuote[] => {
    const [, , expiry, strike, side] = row.instId.split("-");
    const option = contract(expiry, strike, side);
    if (!option) return [];
    const summary = summaryOf.get(row.instId);
    return [
      {
        ...option,
        venue: "okx",
        bid: positive(row.bidPx, index),
        ask: positive(row.askPx, index),
        iv: positive(summary?.markVol),
        openInterest: positive(interestOf.get(row.instId)) ?? 0,
        volume24h: positive(row.volCcy24h) ?? 0,
        forward: positive(summary?.fwdPx),
      },
    ];
  });
  return { spot: index, quotes };
}

import type { Locale } from "@/lib/i18n";
import type { Asset } from "@/lib/types";

/** Tick size of each USDT pair on Binance. */
export const PRICE_DECIMALS: Record<Asset, number> = { BTC: 2, ETH: 2, BNB: 2, SOL: 2, XRP: 4, DOGE: 5 };

export function formatPrice(value: number, asset: Asset) {
  const decimals = PRICE_DECIMALS[asset];
  return value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Implied prices and strikes: no more precision than the ladder supports. */
export function formatLevel(value: number) {
  const maximumFractionDigits = value >= 1000 ? 0 : value >= 100 ? 1 : value >= 10 ? 2 : value >= 1 ? 3 : 4;
  return value.toLocaleString("en-US", { maximumFractionDigits });
}

export function formatProbability(value: number) {
  if (value < 0.01) return "<1%";
  if (value > 0.99) return ">99%";
  return `${Math.round(value * 100)}%`;
}

/** Both sides of a two-way market, rounded together so that they always add to 100%. */
export function formatOdds(yes: number): [yes: string, no: string] {
  if (yes < 0.01 || yes > 0.99) return [formatProbability(yes), formatProbability(1 - yes)];
  const percent = Math.round(yes * 100);
  return [`${percent}%`, `${100 - percent}%`];
}

/** Share price in cents without the sign, keeping the tenth that Polymarket quotes near 0 and 100. */
export function formatCents(value: number | undefined) {
  if (value === undefined) return "–";
  const cents = Math.round(value * 1000) / 10;
  return Number.isInteger(cents) ? String(cents) : cents.toFixed(1);
}

export function formatSignedPercent(value: number) {
  const text = value.toFixed(2);
  if (Number(text) === 0) return "0.00%";
  return `${value > 0 ? "+" : ""}${text}%`;
}

/** Text colour for a signed change; a change that rounds to zero is neither up nor down. */
export function changeTone(percent: number) {
  const rounded = Number(percent.toFixed(2));
  return rounded > 0 ? "text-up" : rounded < 0 ? "text-down" : "text-body";
}

export function formatVolume(value: number) {
  return value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
}

export function formatCountdown(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const pad = (value: number) => String(value).padStart(2, "0");
  if (days > 0) return `${days}d ${pad(hours)}h`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m`;
  return `${pad(minutes)}:${pad(seconds % 60)}`;
}

const LOCALES: Record<Locale, string> = { zh: "zh-CN", en: "en-US" };

export function toIntlLocale(locale: Locale) {
  return LOCALES[locale];
}

/** Option premium in dollars, with about as many digits as exchanges quote. */
export function formatPremium(value: number | undefined) {
  if (value === undefined) return "–";
  const digits = value >= 1000 ? 0 : value >= 100 ? 1 : value >= 1 ? 2 : value >= 0.01 ? 4 : 5;
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 0.597 as "59.7%". */
export function formatVolatility(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

/** Volatility points, signed: 0.021 as "+2.1". */
export function formatVolPoints(value: number) {
  const text = (value * 100).toFixed(1);
  return Number(text) === 0 ? "0.0" : `${value > 0 ? "+" : ""}${text}`;
}

/** "22:30" in the viewer's own timezone. */
export function formatClock(ms: number) {
  const date = new Date(ms);
  return [date.getHours(), date.getMinutes()].map((value) => String(value).padStart(2, "0")).join(":");
}

/** "2026/12/25" in the viewer's own timezone. */
export function formatDay(ms: number) {
  const date = new Date(ms);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((value) => String(value).padStart(2, "0"))
    .join("/");
}

/** "12/25 01:00" in the viewer's own timezone. */
export function formatDateTime(ms: number) {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

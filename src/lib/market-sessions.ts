import type { KlinePoint } from "@/lib/types";

export type MarketSessionKey = "nasdaq" | "london" | "tokyo" | "hongKong";

export type MarketSessionVisibility = Record<MarketSessionKey, boolean>;

export const SESSION_KEYS: MarketSessionKey[] = ["nasdaq", "london", "tokyo", "hongKong"];

type ClockTime = [hour: number, minute: number];

interface CivilDate {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
}

interface SessionDefinition {
  label: string;
  timezone: string;
  open: ClockTime;
  close: ClockTime;
  color: string;
  /** Exchange calendar. Without one, every weekday counts as a full trading day. */
  calendar?: (date: CivilDate) => "closed" | ClockTime | null;
}

export const MARKET_SESSIONS: Record<MarketSessionKey, SessionDefinition> = {
  nasdaq: {
    label: "NASDAQ",
    timezone: "America/New_York",
    open: [9, 30],
    close: [16, 0],
    color: "#38bdf8",
    calendar: usTradingDay,
  },
  london: { label: "London", timezone: "Europe/London", open: [8, 0], close: [16, 30], color: "#a78bfa" },
  // Tokyo has closed at 15:30 since 2024-11-05.
  tokyo: { label: "Tokyo", timezone: "Asia/Tokyo", open: [9, 0], close: [15, 30], color: "#f59e0b" },
  hongKong: { label: "Hong Kong", timezone: "Asia/Hong_Kong", open: [9, 30], close: [16, 0], color: "#f472b6" },
};

export interface SessionWindow {
  /** YYYY-MM-DD in the exchange's own timezone. */
  dayKey: string;
  /** Unix seconds. */
  open: number;
  close: number;
}

export interface SessionMove extends SessionWindow {
  changePct: number;
}

export interface SessionStats {
  total: number;
  up: number;
  avgChangePct: number;
  medianChangePct: number;
  maxChangePct: number;
  minChangePct: number;
  /** Newest first. */
  moves: SessionMove[];
}

// --- US exchange calendar ---------------------------------------------------

const DAY_MS = 86_400_000;

function weekday({ year, month, day }: CivilDate) {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function nthWeekday(year: number, month: number, dayOfWeek: number, nth: number) {
  const first = weekday({ year, month, day: 1 });
  return 1 + ((dayOfWeek - first + 7) % 7) + (nth - 1) * 7;
}

/** Anonymous Gregorian algorithm, minus two days. */
function goodFriday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  const date = new Date(Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1) - 2 * DAY_MS);
  return { month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** Fixed-date holidays move to the nearest weekday. */
function isObserved(date: CivilDate, month: number, day: number) {
  const holiday = weekday({ year: date.year, month, day });
  const shift = holiday === 6 ? -1 : holiday === 0 ? 1 : 0;
  return date.month === month && date.day === day + shift;
}

export function usTradingDay(date: CivilDate): "closed" | ClockTime | null {
  const { year, month, day } = date;
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  const easter = goodFriday(year);
  const newYear = weekday({ year, month: 1, day: 1 });
  const closed =
    // Unlike the other fixed holidays, a Saturday New Year is not observed on the Friday before.
    (month === 1 && day === (newYear === 0 ? 2 : 1)) ||
    (month === 1 && day === nthWeekday(year, 1, 1, 3)) ||
    (month === 2 && day === nthWeekday(year, 2, 1, 3)) ||
    (month === easter.month && day === easter.day) ||
    (month === 5 && day + 7 > 31 && weekday(date) === 1) ||
    isObserved(date, 6, 19) ||
    isObserved(date, 7, 4) ||
    (month === 9 && day === nthWeekday(year, 9, 1, 1)) ||
    (month === 11 && day === thanksgiving) ||
    isObserved(date, 12, 25);
  if (closed) return "closed";
  const early =
    (month === 7 && day === 3) || (month === 11 && day === thanksgiving + 1) || (month === 12 && day === 24);
  return early ? [13, 0] : null;
}

// --- Session windows ----------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string) {
  let format = formatters.get(timezone);
  if (!format) {
    // Building one of these costs far more than using it.
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });
    formatters.set(timezone, format);
  }
  return format;
}

function wallClock(ms: number, timezone: string) {
  const parts: Record<string, number> = {};
  for (const part of formatter(timezone).formatToParts(ms)) parts[part.type] = Number(part.value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

function toUnixSeconds(dayStart: number, [hour, minute]: ClockTime, timezone: string) {
  const wall = dayStart + (hour * 60 + minute) * 60_000;
  const guess = wall - (wallClock(wall, timezone) - wall);
  // The offset was read at the wrong instant; read it again at the guess to be right across DST changes.
  return (wall - (wallClock(guess, timezone) - guess)) / 1000;
}

/** Trading sessions that overlap [from, to], both unix seconds. */
export function sessionWindows(session: MarketSessionKey, from: number, to: number): SessionWindow[] {
  const { timezone, open, close, calendar } = MARKET_SESSIONS[session];
  const windows: SessionWindow[] = [];
  const firstDay = Math.floor(wallClock(from * 1000, timezone) / DAY_MS) * DAY_MS;
  const lastDay = wallClock(to * 1000, timezone);

  for (let dayStart = firstDay; dayStart <= lastDay; dayStart += DAY_MS) {
    const day = new Date(dayStart);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    const special = calendar?.({ year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() });
    if (special === "closed") continue;
    const window = {
      dayKey: day.toISOString().slice(0, 10),
      open: toUnixSeconds(dayStart, open, timezone),
      close: toUnixSeconds(dayStart, special ?? close, timezone),
    };
    if (window.close > from && window.open < to) windows.push(window);
  }
  return windows;
}

// --- US extended hours ----------------------------------------------------------

export type UsPhase = "overnight" | "pre" | "regular" | "post";

export const US_PHASES: UsPhase[] = ["overnight", "pre", "regular", "post"];

export interface UsPhaseWindow extends SessionWindow {
  phase: UsPhase;
}

/**
 * US exchanges trade 23 hours a day since the evening of Sunday, 6 December 2026. The night session
 * belongs to the trading day it leads into, so there is none before a holiday.
 */
const FIRST_OVERNIGHT_DAY = "2026-12-07";

/** Each trading day split into its phases, in order. All but the night session apply to earlier years too. */
export function usPhaseWindows(from: number, to: number): UsPhaseWindow[] {
  const { timezone, open } = MARKET_SESSIONS.nasdaq;
  // The last trading day in view may be tomorrow's, which begins at 21:00 tonight.
  return sessionWindows("nasdaq", from - 86_400, to + 86_400)
    .flatMap(({ dayKey, close }): UsPhaseWindow[] => {
      const dayStart = Date.parse(`${dayKey}T00:00:00Z`);
      const at = (hour: number, minute = 0) => toUnixSeconds(dayStart, [hour, minute], timezone);
      const isEarlyClose = close < at(16);
      return [
        ...(dayKey >= FIRST_OVERNIGHT_DAY
          ? [{ phase: "overnight" as const, dayKey, open: toUnixSeconds(dayStart - DAY_MS, [21, 0], timezone), close: at(4) }]
          : []),
        { phase: "pre", dayKey, open: at(4), close: at(...open) },
        { phase: "regular", dayKey, open: at(...open), close },
        { phase: "post", dayKey, open: close, close: at(isEarlyClose ? 17 : 20) },
      ];
    })
    .filter((window) => window.close > from && window.open < to);
}

/** Minutes that a timezone is ahead of UTC at a given moment. */
export function utcOffset(timezone: string, ms: number) {
  const minute = Math.floor(ms / 60_000) * 60_000;
  return (wallClock(minute, timezone) - minute) / 60_000;
}

/** Whether clocks are on summer time, and when they next change. Null where they never do. */
export function clockChange(timezone: string, ms: number): { isSummer: boolean; next: number } | null {
  const offset = utcOffset(timezone, ms);
  let changed = 0;
  for (let day = 1; day <= 366 && !changed; day += 1) {
    if (utcOffset(timezone, ms + day * DAY_MS) !== offset) changed = day;
  }
  if (!changed) return null;
  let [low, high] = [ms + (changed - 1) * DAY_MS, ms + changed * DAY_MS];
  while (high - low > 60_000) {
    const middle = (low + high) / 2;
    if (utcOffset(timezone, middle) === offset) low = middle;
    else high = middle;
  }
  return { isSummer: utcOffset(timezone, high) < offset, next: Math.floor(high / 60_000) * 60_000 };
}

/** Regular hours of a session on the day of `ms`, as if that day traded normally. Unix ms. */
export function regularHours(session: MarketSessionKey, ms: number) {
  const { timezone, open, close } = MARKET_SESSIONS[session];
  const dayStart = Math.floor(wallClock(ms, timezone) / DAY_MS) * DAY_MS;
  return { open: toUnixSeconds(dayStart, open, timezone) * 1000, close: toUnixSeconds(dayStart, close, timezone) * 1000 };
}

// --- Statistics -------------------------------------------------------------------

/** A move smaller than this is noise, not an up day. */
const FLAT_PCT = 0.02;

/** Needs candles fine enough to have one opening exactly at each session boundary (15m works for all). */
export function calcSessionStats(candles: KlinePoint[], session: MarketSessionKey, phase: UsPhase = "regular"): SessionStats {
  const priceAt = new Map(candles.map((candle) => [candle.time, candle.open]));
  const [from, to] = [candles[0]?.time ?? 0, candles.at(-1)?.time ?? 0];
  const windows =
    phase === "regular"
      ? sessionWindows(session, from, to)
      : usPhaseWindows(from, to).filter((window) => window.phase === phase);
  const moves = windows.flatMap((window): SessionMove[] => {
    const open = priceAt.get(window.open);
    const close = priceAt.get(window.close);
    return open && close ? [{ ...window, changePct: (close / open - 1) * 100 }] : [];
  });

  const sorted = moves.map((move) => move.changePct).sort((a, b) => a - b);
  const total = sorted.length;
  const middle = Math.floor(total / 2);
  return {
    total,
    up: sorted.filter((value) => value > FLAT_PCT).length,
    avgChangePct: total ? sorted.reduce((sum, value) => sum + value, 0) / total : 0,
    medianChangePct: total ? (total % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2) : 0,
    maxChangePct: total ? sorted[total - 1] : 0,
    minChangePct: total ? sorted[0] : 0,
    moves: moves.reverse(),
  };
}

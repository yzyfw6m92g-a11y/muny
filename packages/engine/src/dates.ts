// Calendar and time-zone arithmetic on plain epoch milliseconds. Zone rules come from the
// platform's Intl data; fixed offsets (`UTC+05:30`) are handled here so they work everywhere.

export interface Wall {
  y: number;
  mo: number; // 1–12
  d: number;
  h: number;
  mi: number;
  s: number;
  ms: number;
  /** 0 = Sunday. */
  dow: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
}

export function isValidZone(zone: string): boolean {
  if (fixedOffset(zone) !== undefined) return true;
  try {
    partsFormatter(zone);
    return true;
  } catch {
    return false;
  }
}

function fixedOffset(zone: string): number | undefined {
  if (zone === "UTC") return 0;
  const m = /^UTC([+-])(\d{2}):(\d{2})$/.exec(zone);
  if (!m) return undefined;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/** Minutes east of UTC that `zone` keeps at instant `t`. */
export function offsetMinutes(zone: string, t: number): number {
  const fixed = fixedOffset(zone);
  if (fixed !== undefined) return fixed;
  const parts: Record<string, number> = {};
  for (const p of partsFormatter(zone).formatToParts(new Date(t))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return Math.round((asUtc - Math.floor(t / 1000) * 1000) / 60000);
}

/** The wall-clock reading of instant `t` in `zone`. */
export function toWall(zone: string, t: number): Wall {
  const dt = new Date(t + offsetMinutes(zone, t) * 60000);
  return {
    y: dt.getUTCFullYear(),
    mo: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
    h: dt.getUTCHours(),
    mi: dt.getUTCMinutes(),
    s: dt.getUTCSeconds(),
    ms: dt.getUTCMilliseconds(),
    dow: dt.getUTCDay(),
  };
}

/** The instant at which `zone` shows the given wall-clock reading. Fields may overflow. */
export function fromWall(
  zone: string,
  y: number,
  mo: number,
  d: number,
  h = 0,
  mi = 0,
  s = 0,
  ms = 0,
): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  const first = guess - offsetMinutes(zone, guess) * 60000;
  // A second pass lands on the right side of a daylight-saving change.
  return guess - offsetMinutes(zone, first) * 60000;
}

export function startOfDay(zone: string, t: number): number {
  const w = toWall(zone, t);
  return fromWall(zone, w.y, w.mo, w.d);
}

export function daysInMonth(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** Add calendar years, months and days on the wall clock of `zone`, keeping the time of day. */
export function addCalendar(
  zone: string,
  t: number,
  delta: { years?: number; months?: number; days?: number },
): number {
  const w = toWall(zone, t);
  let y = w.y + (delta.years ?? 0);
  let mo = w.mo + (delta.months ?? 0);
  y += Math.floor((mo - 1) / 12);
  mo = ((((mo - 1) % 12) + 12) % 12) + 1;
  const day = Math.min(w.d, daysInMonth(y, mo)) + (delta.days ?? 0);
  return fromWall(zone, y, mo, day, w.h, w.mi, w.s, w.ms);
}

/** Whole calendar days from the date of `a` to the date of `b`, both read in `zone`. */
export function calendarDaysBetween(zone: string, a: number, b: number): number {
  const wa = toWall(zone, a);
  const wb = toWall(zone, b);
  return Math.round((Date.UTC(wb.y, wb.mo - 1, wb.d) - Date.UTC(wa.y, wa.mo - 1, wa.d)) / 86400000);
}

// ── names ──────────────────────────────────────────────────────────────────────────────────

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const MONTH_WORDS: Record<string, number> = {};
[
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
].forEach((name, i) => {
  MONTH_WORDS[name] = i + 1;
  MONTH_WORDS[name.slice(0, 3)] = i + 1;
});
MONTH_WORDS.sept = 9;

const WEEKDAY_WORDS: Record<string, number> = {};
["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].forEach(
  (name, i) => {
    WEEKDAY_WORDS[name] = i;
    WEEKDAY_WORDS[name.slice(0, 3)] = i;
  },
);
Object.assign(WEEKDAY_WORDS, { tues: 2, thur: 4, thurs: 4 });

export const monthNumber = (word: string): number | undefined => MONTH_WORDS[word.toLowerCase()];
export const weekdayNumber = (word: string): number | undefined =>
  WEEKDAY_WORDS[word.toLowerCase()];

/** The date of the given weekday relative to today: strictly after (`next`) or before (`last`). */
export function relativeWeekday(
  zone: string,
  now: number,
  dow: number,
  which: "next" | "last" | "this",
): number {
  const today = toWall(zone, now);
  let delta = dow - today.dow;
  if (which === "next" && delta <= 0) delta += 7;
  if (which === "last" && delta >= 0) delta -= 7;
  if (which === "this" && delta < 0) delta += 7;
  return fromWall(zone, today.y, today.mo, today.d + delta);
}

// ── formatting ─────────────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

export function formatDatePart(w: Wall, withYear = true): string {
  return `${WEEKDAYS[w.dow]}, ${w.d} ${MONTHS[w.mo - 1]}${withYear ? ` ${w.y}` : ""}`;
}

export function formatTimePart(w: Wall, style: "12h" | "24h"): string {
  const seconds = w.s ? `:${pad(w.s)}` : "";
  if (style === "24h") return `${pad(w.h)}:${pad(w.mi)}${seconds}`;
  const hour = w.h % 12 === 0 ? 12 : w.h % 12;
  return `${hour}:${pad(w.mi)}${seconds} ${w.h < 12 ? "am" : "pm"}`;
}

export function formatIso(w: Wall, withTime: boolean): string {
  const date = `${String(w.y).padStart(4, "0")}-${pad(w.mo)}-${pad(w.d)}`;
  return withTime ? `${date} ${pad(w.h)}:${pad(w.mi)}:${pad(w.s)}` : date;
}

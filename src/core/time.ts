import type { LocalDate, LocalTime } from './types.ts';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

export function monthNumber(name: string): number | null {
  const i = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  return i < 0 ? null : i + 1;
}

export function makeDate(year: number, month: number, day: number): LocalDate | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function todayIn(timeZone: string, now = new Date()): LocalDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Accepts 07:00, 7:00, 0700, 7:00 AM, 7am. Returns null for anything else. */
export function parseTime(text: string): LocalTime | null {
  const m = /^(\d{1,2})(?::?(\d{2}))?(?::\d{2})?\s*([ap])?\.?(?:m\.?)?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[2] === undefined && !m[3]) return null; // a bare "7" is not a time
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  }
  return h > 23 || min > 59 ? null : `${pad(h)}:${pad(min)}`;
}

/**
 * Parses a date. Assumes US month/day order.
 * With no year, picks the year that puts the date closest to `near`.
 */
export function parseDate(text: string, near: LocalDate): LocalDate | null {
  const t = text.trim().replace(/^(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+/i, '');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return makeDate(+m[1]!, +m[2]!, +m[3]!);
  let month: number | null = null, day = 0, year: string | undefined;
  if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(t))) {
    month = +m[1]!; day = +m[2]!; year = m[3];
  } else if ((m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i.exec(t))) {
    month = monthNumber(m[1]!); day = +m[2]!; year = m[3];
  }
  if (!month) return null;
  if (year) return makeDate(year.length === 2 ? 2000 + +year : +year, month, day);
  const base = Number(near.slice(0, 4));
  const at = Date.parse(near);
  return [base - 1, base, base + 1]
    .map((y) => makeDate(y, month!, day))
    .filter((d): d is LocalDate => d !== null)
    .sort((a, b) => Math.abs(Date.parse(a) - at) - Math.abs(Date.parse(b) - at))[0] ?? null;
}

export const toMinutes = (t: LocalTime) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** Wall-clock addition, wrapping at midnight. */
export function addMinutes(t: LocalTime, minutes: number): LocalTime {
  const total = (((toMinutes(t) + Math.round(minutes)) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** An end at or before the start is on the next day. */
export function endDateFor(date: LocalDate, start: LocalTime, end: LocalTime): LocalDate {
  return toMinutes(end) <= toMinutes(start) ? addDays(date, 1) : date;
}

function offsetMs(utc: number, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(utc).map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - utc;
}

/** Converts a wall-clock time in a zone to an instant. Skipped times move forward; repeated times use the first. */
export function toInstant(date: LocalDate, time: LocalTime, timeZone: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const before = offsetMs(wall - 86_400_000, timeZone);
  const after = offsetMs(wall + 86_400_000, timeZone);
  for (const off of [before, after]) {
    if (offsetMs(wall - off, timeZone) === off) return new Date(wall - off);
  }
  return new Date(wall - before);
}

import { shiftId } from './id.ts';
import { toInstant } from './time.ts';
import type { CalendarShift } from './types.ts';

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const escape = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

/** RFC 5545: lines are at most 75 octets, continued with a leading space. */
export function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '', size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 75) { out.push(cur); cur = ' '; size = 1; }
    cur += ch; size += n;
  }
  return [...out, cur].join('\r\n');
}

/** Times are written in UTC, which needs no VTIMEZONE block and displays correctly in any zone. */
export async function toIcs(shifts: CalendarShift[], timeZone: string, now = new Date()): Promise<string> {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//shift-to-calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const s of shifts) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${await shiftId(s.key)}@shift-to-calendar`,
      `DTSTAMP:${stamp(now)}`,
      `LAST-MODIFIED:${stamp(now)}`,
      // Grows over time, so a calendar that honours SEQUENCE accepts a later export as newer.
      `SEQUENCE:${Math.floor(now.getTime() / 60_000) - 29_000_000}`,
      `DTSTART:${stamp(toInstant(s.start.date, s.start.time, timeZone))}`,
      `DTEND:${stamp(toInstant(s.end.date, s.end.time, timeZone))}`,
      `SUMMARY:${escape(s.title)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

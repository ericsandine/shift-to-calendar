import { addMinutes, endDateFor, toInstant, toMinutes } from './time.ts';
import type { CalendarShift, ParseResult, PlannedShift, RawEntry, Rules } from './types.ts';

/** One question per distinct pattern: the user answers "when does this end?" once. */
export const ruleKeyFor = (e: RawEntry) => [e.code.toUpperCase(), e.start, e.hours ?? ''].join('|');

/** 0700-12 is a common code shape meaning "starts 07:00, 12 paid hours", not "07:00 to 12:00". */
export function hoursFromCode(code: string, start: string): number | undefined {
  const m = /^(\d{4})-(\d{1,2}(?:\.\d+)?)$/.exec(code);
  if (!m || `${m[1]!.slice(0, 2)}:${m[1]!.slice(2)}` !== start) return undefined;
  const h = Number(m[2]);
  return h > 0 && h <= 24 ? h : undefined;
}

/** A starting guess the user must confirm. Paid hours leave out an unpaid lunch, usually 30 minutes. */
export function suggestEnd(e: RawEntry): string | null {
  const hours = e.hours ?? hoursFromCode(e.code, e.start);
  if (!hours) return null;
  const minutes = hours * 60 + (hours >= 6 ? 30 : 0);
  return minutes < 1440 ? addMinutes(e.start, minutes) : null; // a clock time cannot express a longer shift
}

const order = (e: RawEntry) => [e.date, e.start, e.code.toUpperCase(), e.status === 'cancelled' ? 1 : 0].join('|');

export function plan(result: ParseResult, rules: Rules, timeZone: string): PlannedShift[] {
  const seen = new Map<string, number>();
  // Some views never mention status. Then "unknown" says nothing, so rows start ticked.
  const statesStatus = result.entries.some((e) => e.status !== 'unknown');
  return [...result.entries]
    // A cancelled copy comes after a live one, so the live shift keeps the first key and its event.
    .sort((a, b) => order(a).localeCompare(order(b), 'en'))
    .map((entry) => {
      // The position suffix separates two identical entries on one day.
      const base = `${entry.date}|${entry.start}|${entry.code.toUpperCase()}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);

      const ruleKey = ruleKeyFor(entry);
      const end = entry.end ?? rules[ruleKey]?.end ?? null;
      const endDate = end && endDateFor(entry.date, entry.start, end);
      const flags: string[] = [];
      if (n > 0 && entry.status !== 'cancelled') flags.push('Looks like a duplicate');
      if (entry.status === 'pending') flags.push('Not published yet');
      if (entry.status === 'cancelled') flags.push('Cancelled');
      if (entry.status === 'unknown' && statesStatus) flags.push('Page does not say if this is published');
      if (end && endDate) {
        const wall = (Date.parse(endDate) - Date.parse(entry.date)) / 60_000 + toMinutes(end) - toMinutes(entry.start);
        const real = (toInstant(endDate, end, timeZone).getTime() - toInstant(entry.date, entry.start, timeZone).getTime()) / 60_000;
        if (wall !== real) flags.push('Clocks change during this shift');
        if (wall > 16 * 60) flags.push('Longer than 16 hours');
        const paid = entry.hours ?? hoursFromCode(entry.code, entry.start);
        if (paid && wall < paid * 60) flags.push('Shorter than its paid hours. Check the end time');
        else if (wall < 2 * 60) flags.push('Very short. Check the end time');
      }
      return {
        key: `${base}|${n}`, ruleKey, entry, end, endDate,
        endSource: entry.end ? 'page' : end ? 'rule' : null,
        suggestedEnd: end ? null : suggestEnd(entry),
        include: entry.kind === 'shift' && (entry.status === 'published' || (entry.status === 'unknown' && !statesStatus)) && n === 0,
        flags,
      } satisfies PlannedShift;
    });
}

/** Drops everything except times and the user's own title. Throws rather than invent an end. */
export function toCalendarShift(p: PlannedShift, title: string): CalendarShift {
  if (!p.end || !p.endDate) throw new Error('Shift has no confirmed end time');
  return {
    key: p.key, title: title.trim() || 'Work',
    start: { date: p.entry.date, time: p.entry.start },
    end: { date: p.endDate, time: p.end },
  };
}

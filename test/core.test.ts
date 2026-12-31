import { describe, expect, it } from 'vitest';
import { fold, toIcs } from '../src/core/ics.ts';
import { shiftId } from '../src/core/id.ts';
import { hoursFromCode, plan, suggestEnd, toCalendarShift } from '../src/core/plan.ts';
import { addMinutes, endDateFor, parseDate, parseTime, toInstant } from '../src/core/time.ts';
import type { ParseResult, RawEntry } from '../src/core/types.ts';

const LA = 'America/Los_Angeles';
const entry = (o: Partial<RawEntry> = {}): RawEntry => ({ date: '2027-01-06', code: 'D', start: '07:00', hours: 12, kind: 'shift', status: 'published', ...o });
const page = (...entries: RawEntry[]): ParseResult => ({ source: 't', entries, range: null, warnings: [], notes: [] });

describe('time', () => {
  it.each([['07:00', '07:00'], ['0700', '07:00'], ['7:00 AM', '07:00'], ['7p', '19:00'], ['12:00 am', '00:00'], ['12pm', '12:00'], ['24:00', null], ['7', null], ['0760', null], ['13pm', null]])('parses %s', (a, b) => expect(parseTime(a)).toBe(b));
  it.each([['Wed 03/16/2016', '2016-03-16'], ['1/5', '2027-01-05'], ['Dec 28', '2026-12-28'], ['January 5, 2028', '2028-01-05'], ['2027-02-30', null], ['Feb 30', null], ['hello', null]])('parses date %s', (a, b) => expect(parseDate(a, '2026-12-30')).toBe(b));
  it('wraps at midnight', () => {
    expect(addMinutes('19:00', 750)).toBe('07:30');
    expect(endDateFor('2026-12-31', '19:00', '07:30')).toBe('2027-01-01');
    expect(endDateFor('2027-01-01', '07:00', '19:30')).toBe('2027-01-01');
  });
  it('handles clock changes', () => {
    expect(toInstant('2027-01-06', '07:00', LA).toISOString()).toBe('2027-01-06T15:00:00.000Z');
    expect(toInstant('2027-03-14', '07:00', LA).toISOString()).toBe('2027-03-14T14:00:00.000Z');
    expect(toInstant('2027-03-14', '02:30', LA).toISOString()).toBe('2027-03-14T10:30:00.000Z'); // skipped hour
    expect(toInstant('2027-11-07', '01:30', LA).toISOString()).toBe('2027-11-07T08:30:00.000Z'); // repeated hour, first one
  });
});

describe('plan', () => {
  it('never guesses an end from paid hours', () => {
    const [s] = plan(page(entry()), {}, LA);
    expect(s).toMatchObject({ end: null, suggestedEnd: '19:30' });
    expect(() => toCalendarShift(s!, 'Work')).toThrow();
  });
  it('applies a remembered end, overnight', () => {
    const e = entry({ code: 'N12', start: '19:00' });
    const [s] = plan(page(e), { 'N12|19:00|12': { end: '07:30' } }, LA);
    expect(s).toMatchObject({ end: '07:30', endDate: '2027-01-07', endSource: 'rule', include: true });
  });
  it('asks again when the same code has different hours', () => {
    expect(plan(page(entry({ hours: 8 })), { 'D|07:00|12': { end: '19:30' } }, LA)[0]!.end).toBeNull();
  });
  it('reads 0700-12 as start plus length', () => {
    expect(hoursFromCode('0700-12', '07:00')).toBe(12);
    expect(hoursFromCode('0700-1530', '07:00')).toBeUndefined();
    expect(suggestEnd(entry({ code: '0700-4', hours: undefined }))).toBe('11:00');
  });
  it('starts everything but published work shifts unticked', () => {
    const r = plan(page(entry(), entry({ code: 'PTO', kind: 'timeoff' }), entry({ code: 'X', status: 'pending' }), entry({ code: 'Y', status: 'unknown' })), {}, LA);
    expect(r.filter((s) => s.include).map((s) => s.entry.code)).toEqual(['D']);
  });
  it('ticks shifts when the page never mentions status', () => {
    expect(plan(page(entry({ status: 'unknown' })), {}, LA)[0]).toMatchObject({ include: true, flags: [] });
  });
  it('does not suggest a wrapped end for a 24-hour shift, and flags ends that are too early', () => {
    expect(suggestEnd(entry({ hours: 24 }))).toBeNull();
    expect(plan(page(entry()), { 'D|07:00|12': { end: '07:30' } }, LA)[0]!.flags[0]).toContain('Shorter');
  });
  it('gives a live shift the first key even when a cancelled copy comes first on the page', () => {
    const r = plan(page(entry({ status: 'cancelled' }), entry()), {}, LA);
    expect(r.map((s) => [s.entry.status, s.key.at(-1), s.include, s.flags])).toEqual([['published', '0', true, []], ['cancelled', '1', false, ['Cancelled']]]);
  });
  it('flags a shift that is probably a typing slip', () => {
    expect(plan(page(entry({ hours: undefined, end: '07:30' })), {}, LA)[0]!.flags).toEqual(['Very short. Check the end time']);
  });
  it('flags clock changes and duplicates', () => {
    const e = entry({ date: '2027-03-13', start: '19:00', end: '07:30' });
    const r = plan(page(e, e), {}, LA);
    expect(r[0]!.flags).toContain('Clocks change during this shift');
    expect(r[1]).toMatchObject({ include: false });
    expect(r[0]!.key).not.toBe(r[1]!.key);
  });
});

describe('ics', () => {
  const shift = { key: 'k', title: 'Work; nights, 3S', start: { date: '2027-01-08', time: '19:00' }, end: { date: '2027-01-09', time: '07:30' } };
  it('writes valid UTC events with stable UIDs', async () => {
    const a = await toIcs([shift], LA, new Date('2027-01-01T00:00:00Z'));
    expect(a).toContain('DTSTART:20270109T030000Z\r\n');
    expect(a).toContain('DTEND:20270109T153000Z\r\n');
    expect(a).toContain('SUMMARY:Work\\; nights\\, 3S\r\n');
    const uid = /UID:(.*)/.exec(a)![1];
    expect(await toIcs([{ ...shift, title: 'x' }], LA)).toContain(`UID:${uid}`);
    expect(a.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
  });
  it('keeps SEQUENCE a valid, growing integer', async () => {
    const seq = async (d: string) => Number(/SEQUENCE:(-?\d+)/.exec(await toIcs([shift], LA, new Date(d)))![1]);
    expect(await seq('2026-12-30')).toBeGreaterThan(0);
    expect(await seq('2027-01-02')).toBeGreaterThan(await seq('2027-01-01'));
    expect(await seq('2040-01-01')).toBeLessThan(2 ** 31);
  });
  it('folds at 75 octets without splitting characters', () => {
    const line = 'SUMMARY:' + 'é'.repeat(100);
    expect(fold(line).split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(fold(line).replaceAll('\r\n ', '')).toBe(line);
  });
  it('makes IDs Google accepts', async () => expect(await shiftId('a')).toMatch(/^[a-v0-9]{5,1024}$/));
});

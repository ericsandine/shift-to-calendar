import { describe, expect, it, vi } from 'vitest';
import type { CalendarShift } from '../src/core/types.ts';
import { CalendarClient, explain, GoogleError } from '../src/google/client.ts';
import { planMove, planSync, type Choice, type GEvent, type SyncInput, type SyncPlan } from '../src/google/sync.ts';

const LA = 'America/Los_Angeles';
const NOW = new Date('2027-01-05T12:00:00Z');
const shift = (day: string, start = '07:00', end = '19:30', title = 'Work'): CalendarShift => ({ key: `2027-01-${day}|${start}|D|0`, title, start: { date: `2027-01-${day}`, time: start }, end: { date: `2027-01-${day}`, time: end } });
const sync = (o: Partial<SyncInput>) => planSync({ wanted: [], held: [], drop: [], existing: [], range: { from: '2027-01-01', to: '2027-01-31' }, complete: true, timeZone: LA, owner: '1', now: NOW, ...o });
/** As Google returns it: an explicit offset rather than local time plus zone. */
const asStored = (e: GEvent): GEvent => ({ ...e, start: { dateTime: `${e.start.dateTime}-08:00` }, end: { dateTime: `${e.end.dateTime}-08:00` } });
const stored = async (s: CalendarShift, owner = '1') => asStored((await sync({ wanted: [s], owner })).insert[0]!.event);
const all = (...s: CalendarShift[]) => Promise.all(s.map((x) => stored(x)));
const counts = (p: SyncPlan) => ({ add: p.insert.length, change: p.update.length, remove: p.remove.length, same: p.unchanged.length });
const mine = (s: CalendarShift, summary = 'Hospital'): GEvent => ({ id: `user${s.start.date.replaceAll('-', '')}`, summary, start: { dateTime: `${s.start.date}T${s.start.time}:00-08:00` }, end: { dateTime: `${s.end.date}T${s.end.time}:00-08:00` } });

describe('checking the calendar', () => {
  it('adds, changes, removes and leaves alone', async () => {
    const p = await sync({ wanted: [shift('10'), shift('11', '07:00', '15:30'), shift('12')], existing: await all(shift('10'), shift('11'), shift('20')) });
    expect(counts(p)).toEqual({ add: 1, change: 1, remove: 1, same: 1 });
  });
  it('moves a rescheduled shift in place, then recognises it next time', async () => {
    const [old] = await all(shift('10'));
    const p = await sync({ wanted: [shift('10', '19:00', '23:30')], existing: [old!] });
    expect(p).toMatchObject({ insert: [], remove: [], update: [{ why: 'moved', old: { id: old!.id } }] });
    const after = { ...asStored({ ...old!, ...p.update[0]!.patch } as GEvent) };
    expect(counts(await sync({ wanted: [shift('10', '19:00', '23:30')], existing: [after] }))).toEqual({ add: 0, change: 0, remove: 0, same: 1 });
    // The original shift coming back must not overwrite the moved one, whose event still has its ID.
    const both = await sync({ wanted: [shift('10'), shift('10', '19:00', '23:30')], existing: [after] });
    expect(counts(both)).toEqual({ add: 1, change: 0, remove: 0, same: 1 });
    expect(both.insert[0]!.event.id).not.toBe(old!.id);
  });
  it('does not pair up shifts when a day is ambiguous', async () => {
    const p = await sync({ wanted: [shift('10', '09:00', '12:00'), shift('10', '13:00', '17:00')], existing: await all(shift('10')) });
    expect(counts(p)).toEqual({ add: 2, change: 0, remove: 1, same: 0 });
  });
  it('keeps a title the user changed, but applies a new default to the rest', async () => {
    const [a, b] = await all(shift('10'), shift('11'));
    const p = await sync({ wanted: [shift('10', '07:00', '15:30', 'Shift'), shift('11', '07:00', '19:30', 'Shift')], existing: [{ ...a!, summary: 'With Ana' }, b!] });
    expect(p.update.map((u) => [u.why, u.patch.summary])).toEqual([['time', undefined], ['title', 'Shift']]);
  });
  it('does not duplicate a shift she typed in herself, and can take it over', async () => {
    const p = await sync({ wanted: [shift('10'), shift('11')], existing: [mine(shift('10', '07:00', '19:30')), mine(shift('11', '12:00', '13:00'), 'Lunch')] });
    expect(p.matches.map((m) => m.old.summary)).toEqual(['Hospital']);
    expect(p.matches[0]!.patch.summary).toBeUndefined();
    expect(counts(p)).toEqual({ add: 1, change: 0, remove: 0, same: 0 });
  });
  it('never removes shifts that are still on the page, past, outside the dates read, or not ours', async () => {
    const feb = { ...(await stored(shift('10'))), id: 'feb', extendedProperties: { private: { s2c: '1', k: 'feb' } }, start: { dateTime: '2027-02-01T07:00:00-08:00' } };
    const p = await sync({ held: [shift('21').key], existing: [...await all(shift('02'), shift('21')), mine(shift('22')), feb] });
    expect(p.remove).toEqual([]);
    expect(p.kept).toEqual([shift('21').key]);
  });
  it('removes a shift the user unticked', async () => {
    expect((await sync({ drop: [shift('21').key], existing: await all(shift('21')) })).remove).toMatchObject([{ why: 'unticked' }]);
  });
  it.each<[Partial<SyncInput>, number]>([[{ range: null }, 0], [{ complete: false }, 1]])('after an incomplete read, removes nothing and lists what to check', async (o, stale) => {
    const p = await sync({ ...o, existing: await all(shift('20')) });
    expect([p.remove.length, p.stale.length, Boolean(p.removalsBlocked)]).toEqual([0, stale, true]);
  });
  it('keeps two people apart on a shared calendar', async () => {
    const hers = await stored(shift('10'), 'anna');
    const p = await sync({ wanted: [shift('11')], existing: [hers], owner: 'ben' });
    expect(counts(p)).toEqual({ add: 1, change: 0, remove: 0, same: 0 });
    expect((await stored(shift('10'), 'ben')).id).not.toBe(hers.id);
  });
  it('clears the old calendar of moved and dropped shifts, but not held or past ones', async () => {
    const old = await all(shift('10'), shift('11'), shift('12'), shift('02'));
    const base = { wanted: [shift('10'), shift('02')], held: [shift('12').key], range: { from: '2027-01-01', to: '2027-01-31' }, timeZone: LA, now: NOW };
    expect((await planMove({ ...base, complete: true }, old, '1')).clear.map((e) => e.id)).toEqual([old[0]!.id, old[1]!.id]);
    const partial = await planMove({ ...base, complete: false }, old, '1');
    expect([partial.clear, partial.check].map((l) => l.map((e) => e.id))).toEqual([[old[0]!.id], [old[1]!.id]]);
    // The 11th now starts at another time that is still waiting for an end.
    expect((await planMove({ ...base, held: [shift('11', '19:00').key], complete: true }, [old[1]!], '1'))).toMatchObject({ clear: [], check: [{}] });
  });
  it('keeps the event of a rescheduled shift that is still waiting for its end time', async () => {
    const p = await sync({ held: [shift('10', '19:00').key], existing: await all(shift('10')) });
    expect([p.remove.length, p.waiting.length]).toEqual([0, 1]);
  });
  it('asks about a hand-typed 7 to 7, and never deletes an event she made', async () => {
    const typed = mine(shift('10', '07:00', '19:00'), 'Work 7a-7p');
    const p = await sync({ wanted: [shift('10')], existing: [typed] });
    expect([p.insert.length, p.matches.length]).toEqual([0, 1]);
    const taken = { ...typed, ...p.matches[0]!.patch, start: typed.start, end: typed.end } as GEvent;
    const later = await sync({ existing: [taken] }), unticked = await sync({ drop: [shift('10').key], existing: [taken] });
    expect([later, unticked].map((x) => [x.remove.length, x.stale.length])).toEqual([[0, 1], [0, 1]]);
    expect(await planMove({ wanted: [shift('10')], held: [], range: null, complete: true, timeZone: LA, now: NOW }, [taken], '1')).toMatchObject({ clear: [], check: [{}] });
  });
  it('points out later events beyond the dates read, and removes nothing from an old reading', async () => {
    const existing = await all(shift('20'), shift('28')), range = { from: '2027-01-10', to: '2027-01-21' };
    const p = await sync({ range, existing });
    expect([p.remove.length, p.outside.length]).toEqual([1, 1]);
    expect(await sync({ range, existing, blocked: 'old' })).toMatchObject({ remove: [], stale: [{}], removalsBlocked: 'old' });
  });
});

describe('talking to Google', () => {
  const setup = (...replies: [number, unknown?][]) => {
    const calls: string[] = [], bodies: any[] = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${String(url).replace('https://www.googleapis.com/calendar/v3', '')}`);
      if (init.body) bodies.push(JSON.parse(String(init.body)));
      const [status, body] = replies.shift() ?? [200, {}];
      return new Response(status === 204 ? null : JSON.stringify(body ?? {}), { status });
    });
    const auth = { token: vi.fn(async () => 't'), invalidate: vi.fn(async () => {}) };
    return { calls, bodies, auth, client: new CalendarClient(auth, fetchFn as unknown as typeof fetch, async () => {}) };
  };
  it('brings back an event whose ID was used before', async () => {
    const p = await sync({ wanted: [shift('10')] }), id = p.insert[0]!.event.id;
    const a = setup([409], [200]);
    await a.client.apply('c', p, new Map(), [], () => {});
    expect(a.calls).toEqual(['POST /calendars/c/events', `PATCH /calendars/c/events/${id}`]);
    const b = setup([409], [404], [200]);
    await b.client.apply('c', p, new Map(), [], () => {});
    expect(b.calls.at(-1)).toBe(`PUT /calendars/c/events/${id}`);
  });
  it('clears the old calendar last, treats already deleted as done, and reports progress', async () => {
    const p = await sync({ wanted: [shift('10')], existing: await all(shift('20')) });
    const { calls, client } = setup([200], [410], [204]);
    const steps: number[] = [];
    await client.apply('new', p, new Map(), [{ calendarId: 'old', events: await all(shift('10')) }], (n) => steps.push(n));
    expect(calls.map((c) => c.split('/').slice(0, 3).join('/'))).toEqual(['POST /calendars/new', 'DELETE /calendars/new', 'DELETE /calendars/old']);
    expect(steps).toEqual([1, 2, 3]);
  });
  it('takes over her own events only when asked', async () => {
    const p = await sync({ wanted: [shift('10')], existing: [mine(shift('10'))] });
    const run = async (c?: Choice) => { const s = setup(); await s.client.apply('c', p, new Map(c ? [[shift('10').key, c]] : []), [], () => {}); return s.calls.map((x) => x.split(' ')[0]); };
    expect([await run(), await run('leave'), await run('mine'), await run('add')]).toEqual([[], [], ['PATCH'], ['POST']]);
  });
  it('clears an all-day date, carries on past one bad event, and then removes nothing', async () => {
    const [a] = await all(shift('10'));
    const p = await sync({ wanted: [shift('10'), shift('12')], existing: [{ ...a!, start: { date: '2027-01-10' }, end: { date: '2027-01-11' } }, ...await all(shift('20'))] });
    expect(counts(p)).toEqual({ add: 1, change: 1, remove: 1, same: 0 });
    const { calls, bodies, client } = setup([400], [200]);
    await expect(client.apply('c', p, new Map(), [], () => {})).rejects.toBeInstanceOf(GoogleError);
    expect(calls.map((c) => c.split(' ')[0])).toEqual(['PATCH', 'POST']);
    expect(bodies[0].start).toMatchObject({ date: null, dateTime: '2027-01-10T07:00:00' });
    expect(bodies[1].start).not.toHaveProperty('date');
  });
  it('refreshes a rejected token once, even after a retry', async () => {
    const { auth, client } = setup([503], [401], [200]);
    expect(await client.exists('c')).toBe(true);
    expect(auth.invalidate).toHaveBeenCalledTimes(1);
    await expect(setup([401], [401]).client.exists('c')).rejects.toBeInstanceOf(GoogleError);
  });
  it('lists calendars with the main one first, over several pages', async () => {
    const { client } = setup([429], [200, { items: [{ id: 'f', summary: 'Family' }], nextPageToken: 'p' }], [200, { items: [{ id: 'me', summary: 'Me', primary: true }] }]);
    expect((await client.calendars()).map((c) => c.id)).toEqual(['me', 'f']);
  });
  it('explains failures in plain words', () => {
    expect(explain(new GoogleError(403, 'forbidden'))).toContain('permission');
    expect(explain(new TypeError('Failed to fetch'))).toContain('offline');
    expect(explain(new Error('The user did not approve access.'))).toContain('Allow');
  });
});

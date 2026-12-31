import { shiftId } from '../core/id.ts';
import { addDays, toInstant, todayIn } from '../core/time.ts';
import type { CalendarShift, DateRange } from '../core/types.ts';

export interface GEvent {
  id: string;
  status?: string;
  summary?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  extendedProperties?: { private?: Record<string, string> };
}
export type Patch = Partial<Omit<GEvent, 'id'>>;

/**
 * Private properties on events we manage.
 * s2c: who manages it, so two people sharing a calendar never touch each other's shifts.
 * k: which shift it holds. It can differ from the event's ID after a shift is rescheduled.
 * a: the user made this event and asked us to look after it. We may move it but never delete it.
 * t: the title we last wrote. If the event's title differs, the user renamed it and we leave it.
 */
const props = (e: GEvent) => e.extendedProperties?.private ?? {};

export interface SyncInput {
  wanted: CalendarShift[];
  /** On the page but not being written: unticked, or waiting for an end time. Never removed. */
  held: string[];
  /** Explicitly unticked in this session, or shown as cancelled. Removed if present. */
  drop: string[];
  existing: GEvent[];
  /** Null when the source does not say which dates it covers. */
  range: DateRange | null;
  /** The page was read with no warnings and had at least one entry. */
  complete: boolean;
  /** Why removals are off, when it is not about the page itself. */
  blocked?: string;
  timeZone: string;
  owner: string;
  now?: Date;
}
export interface SyncPlan {
  insert: { shift: CalendarShift; event: GEvent }[];
  update: { shift: CalendarShift; old: GEvent; patch: Patch; why: 'time' | 'title' | 'moved' }[];
  remove: { old: GEvent; why: 'gone' | 'unticked' }[];
  /** Untagged events at about the same time as a shift. Only the user knows whether they are the same thing. */
  matches: { shift: CalendarShift; old: GEvent; patch: Patch; event: GEvent }[];
  unchanged: CalendarShift[];
  /** Keys in `held` that are on the calendar and were left as they are. */
  kept: string[];
  /** Not found on the page, but not safe to remove. For the user to check. */
  stale: GEvent[];
  /** Same day as a shift that is unticked or waiting for an end time, so probably that shift before it moved. */
  waiting: GEvent[];
  /** Our later events outside the dates the page shows. */
  outside: GEvent[];
  removalsBlocked: string | null;
}

const at = (e: GEvent['start']) => Date.parse(e.dateTime ?? '');
/** The start, counting an event the user made all-day as midnight. */
const begins = (e: GEvent, timeZone: string) => (e.start.dateTime ? at(e.start) : e.start.date ? toInstant(e.start.date, '00:00', timeZone).getTime() : NaN);
const isAdopted = (e: GEvent) => props(e).a === '1';
const START_GAP = 15 * 60_000;
/** People often type "7 to 7" for a shift that ends at 19:30. */
const END_GAP = 60 * 60_000;
/** What the user said about a match: it is their shift (update it, or leave it), or add ours as well. */
export type Choice = 'mine' | 'leave' | 'add';

/** The same shift gets a different ID per person, so shared calendars do not collide. */
export const idFor = (key: string, owner: string) => shiftId(owner === '1' ? key : `${owner}|${key}`);

export function windowFor(range: DateRange, timeZone: string) {
  return { timeMin: toInstant(range.from, '00:00', timeZone), timeMax: toInstant(addDays(range.to, 1), '00:00', timeZone) };
}

export async function planSync(input: SyncInput): Promise<SyncPlan> {
  const { wanted, existing, timeZone, owner, range } = input;
  const now = (input.now ?? new Date()).getTime();
  const live = existing.filter((e) => e.status !== 'cancelled');
  const owned = live.filter((e) => props(e).s2c === owner);
  const foreign = live.filter((e) => !props(e).s2c && !Number.isNaN(at(e.start)));
  const byKey = new Map(owned.map((e) => [props(e).k ?? e.id, e]));
  const ids = new Set(live.map((e) => e.id));
  const plan: SyncPlan = { insert: [], update: [], remove: [], matches: [], unchanged: [], kept: [], stale: [], waiting: [], outside: [], removalsBlocked: null };
  const used = new Set<GEvent>();

  const patchFor = (s: CalendarShift, k: string): Patch => ({
    status: 'confirmed', summary: s.title,
    start: { dateTime: `${s.start.date}T${s.start.time}:00`, timeZone },
    end: { dateTime: `${s.end.date}T${s.end.time}:00`, timeZone },
    extendedProperties: { private: { s2c: owner, k, t: s.title } },
  });
  /** Leaves the title alone if the user renamed the event. */
  const changeTo = (old: GEvent, s: CalendarShift, k: string): Patch => {
    const p = patchFor(s, k), last = props(old).t;
    if (last !== undefined && old.summary !== last) { delete p.summary; p.extendedProperties!.private!.t = last; }
    return p;
  };
  const times = (s: CalendarShift) => [toInstant(s.start.date, s.start.time, timeZone).getTime(), toInstant(s.end.date, s.end.time, timeZone).getTime()] as const;

  const fresh: { shift: CalendarShift; k: string }[] = [];
  for (const shift of wanted) {
    const k = await idFor(shift.key, owner), old = byKey.get(k);
    if (!old) { fresh.push({ shift, k }); continue; }
    used.add(old);
    const [start, end] = times(shift), patch = changeTo(old, shift, k);
    if (at(old.start) !== start || at(old.end) !== end) plan.update.push({ shift, old, patch, why: 'time' });
    else if (patch.summary !== undefined && patch.summary !== old.summary) plan.update.push({ shift, old, patch, why: 'title' });
    else plan.unchanged.push(shift);
  }
  const heldDays = new Set<string>(); // days with a shift that has no event yet
  for (const key of input.held) {
    const old = byKey.get(await idFor(key, owner));
    if (old) { used.add(old); plan.kept.push(key); } else heldDays.add(key.slice(0, 10));
  }
  for (const key of input.drop) {
    const old = byKey.get(await idFor(key, owner));
    if (old && !used.has(old)) { used.add(old); if (begins(old, timeZone) > now) { if (isAdopted(old)) plan.stale.push(old); else plan.remove.push({ old, why: 'unticked' }); } }
  }

  let gone: GEvent[] = [];
  if (range) {
    const { timeMin, timeMax } = windowFor(range, timeZone);
    const left = owned.filter((e) => !used.has(e) && begins(e, timeZone) > now);
    gone = left.filter((e) => begins(e, timeZone) >= timeMin.getTime() && begins(e, timeZone) < timeMax.getTime());
    plan.outside = left.filter((e) => !gone.includes(e));
  }
  if (!range) plan.removalsBlocked = 'this page does not say which dates it covers';
  else if (input.blocked) plan.removalsBlocked = input.blocked;
  else if (!input.complete) plan.removalsBlocked = 'part of the page could not be read';
  if (plan.removalsBlocked) { plan.stale.push(...gone); gone = []; }

  // One shift gone and one new on the same day is a reschedule: move the event, keeping its reminders and notes.
  const dayOf = (e: GEvent) => todayIn(timeZone, new Date(begins(e, timeZone)));
  const rest = fresh.filter(({ shift, k }) => {
    const day = shift.start.date, g = gone.filter((e) => dayOf(e) === day);
    if (g.length !== 1 || fresh.filter((f) => f.shift.start.date === day).length !== 1) return true;
    plan.update.push({ shift, old: g[0]!, patch: changeTo(g[0]!, shift, k), why: 'moved' });
    gone = gone.filter((e) => e !== g[0]);
    return false;
  });
  for (const old of gone) {
    if (heldDays.has(dayOf(old))) plan.waiting.push(old);
    else if (isAdopted(old)) plan.stale.push(old);
    else plan.remove.push({ old, why: 'gone' });
  }

  const taken = new Set<GEvent>();
  for (const { shift, k } of rest) {
    const [start, end] = times(shift);
    const off = (e: GEvent) => Math.abs(at(e.start) - start) + Math.abs(at(e.end) - end);
    const match = foreign.filter((e) => !taken.has(e) && Math.abs(at(e.start) - start) <= START_GAP && Math.abs(at(e.end) - end) <= END_GAP).sort((a, b) => off(a) - off(b))[0];
    let id = k;
    while (ids.has(id)) id += '0'; // the ID now belongs to a shift that was rescheduled
    const event = { id, ...patchFor(shift, k) } as GEvent;
    if (match) {
      taken.add(match);
      const patch = patchFor(shift, k);
      delete patch.summary; // keep the user's wording
      patch.extendedProperties!.private!.a = '1';
      plan.matches.push({ shift, old: match, patch, event });
      continue;
    }
    plan.insert.push({ shift, event });
  }
  return plan;
}

/**
 * After the user picks another calendar: which of our future events to clear from the old one, and which to point out.
 * Cleared are those now in the new calendar and, after a complete read, those no longer on the schedule.
 */
export async function planMove(input: Pick<SyncInput, 'wanted' | 'held' | 'range' | 'complete' | 'blocked' | 'timeZone' | 'now'>, old: GEvent[], oldOwner: string): Promise<{ clear: GEvent[]; check: GEvent[] }> {
  const { timeZone } = input, now = (input.now ?? new Date()).getTime();
  const keysOf = async (list: string[]) => new Set(await Promise.all(list.map((k) => idFor(k, oldOwner))));
  const wanted = await keysOf(input.wanted.map((s) => s.key)), held = await keysOf(input.held);
  const ours = old.filter((e) => props(e).s2c === oldOwner && e.status !== 'cancelled' && begins(e, timeZone) > now);
  const keyOf = (e: GEvent) => props(e).k ?? e.id, present = new Set(ours.map(keyOf));
  const heldDays = new Set<string>();
  for (const k of input.held) if (!present.has(await idFor(k, oldOwner))) heldDays.add(k.slice(0, 10));
  const span = input.range && windowFor(input.range, timeZone), sure = input.complete && !input.blocked;
  const clear: GEvent[] = [], check: GEvent[] = [];
  for (const e of ours) {
    const start = begins(e, timeZone), inSpan = span !== null && start >= span.timeMin.getTime() && start < span.timeMax.getTime();
    if (wanted.has(keyOf(e))) (isAdopted(e) ? check : clear).push(e);
    else if (held.has(keyOf(e)) || !inSpan) continue;
    else if (sure && !isAdopted(e) && !heldDays.has(todayIn(timeZone, new Date(start)))) clear.push(e);
    else check.push(e);
  }
  return { clear, check };
}

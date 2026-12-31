import { parseText } from '../adapters/text.ts';
import type { ScanRecord } from '../background.ts';
import { toIcs } from '../core/ics.ts';
import { shiftId } from '../core/id.ts';
import { plan, suggestEnd, toCalendarShift } from '../core/plan.ts';
import { addDays, todayIn } from '../core/time.ts';
import type { ParseResult, PlannedShift } from '../core/types.ts';
import { CalendarClient, chromeAuth, explain, GoogleError, isGone, PlainError, type CalendarInfo } from '../google/client.ts';
import { planMove, planSync, windowFor, type Choice, type GEvent, type SyncPlan } from '../google/sync.ts';
import { forget, load, OWN, update, type Settings, type Target } from './settings.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const h = (tag: string, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
const niceDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const KIND = { shift: '', oncall: 'On call', timeoff: 'Time off', class: 'Class or training', unavailable: 'Unavailable' };

let settings: Settings;
let source: ParseResult | null = null;
let shifts: PlannedShift[] = [];
let pending: { target: Target; plan: SyncPlan; moved: { target: Target; clear: GEvent[]; check: GEvent[] }[]; unreadable: string[] } | null = null;
/** When the schedule was read. */
let readAt = 0;
let calendars: CalendarInfo[] = [];
/** Goes up on every change, so a slow Google check can tell that it is out of date. */
let revision = 0;
let working = false;
const choice = new Map<string, boolean>(); // the user's own ticks
const drafts = new Map<string, string>(); // end times typed but not saved
const editing = new Set<string>(); // saved end times being changed
const matchChoice = new Map<string, Choice>(); // what the user said about events already there
const HOURS = 3_600_000;
const statusCells = new Map<string, HTMLElement>();

const mode = { wide: false, interactive: true };
const client = new CalendarClient(chromeAuth(mode));

const ticked = (s: PlannedShift) => choice.get(s.key) ?? s.include;
const ready = () => shifts.filter((s) => s.end && ticked(s));
const chosen = () => ready().map((s) => toCalendarShift(s, settings.title));
const when = (e: GEvent) => !e.start.dateTime ? `${niceDate(e.start.date ?? '')} (all day)` : new Date(e.start.dateTime!).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: settings.timeZone });
const say = (text: string, warn = false, cls = '') => $('messages').append(h('li', text, `${warn ? 'warn' : ''} ${cls}`));

const named = (e: GEvent) => `"${e.summary ?? 'Untitled'}"`;
const OUTDATED = 'A newer reading of your schedule has been added since this page was opened. Close this tab, go back to your schedule and press the button again.';
const outdated = (s: Settings) => Boolean(source?.range && s.applied.some((a) => a.at > readAt && a.from <= source!.range!.to && a.to >= source!.range!.from));

function show(result: ParseResult, at: number) {
  source = result;
  readAt = at;
  choice.clear(); matchChoice.clear(); drafts.clear(); editing.clear();
  $('messages').replaceChildren();
  $('summary').textContent = `Found ${plural(result.entries.length, 'item')} (${result.source.toLowerCase()}${result.range ? `, ${niceDate(result.range.from)} to ${niceDate(result.range.to)}` : ''}). Read ${new Date(at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`;
  result.warnings.forEach((w) => say(w, true));
  result.notes.forEach((n) => say(n));
  if (!result.entries.length) {
    say('Nothing to add from this page. Open the month you want and press the button again, or type your shifts below. Shifts already on your calendar were left alone.');
    $<HTMLDetailsElement>('manual').open = true;
  }
  render();
}

/** Forget any Google comparison, because something it was based on has changed. */
function changed() {
  revision++;
  pending = null;
  $('sync-plan').hidden = true;
  $('status-head').hidden = true;
  statusCells.forEach((c) => { c.hidden = true; c.textContent = ''; });
}

function render() {
  changed();
  shifts = source ? plan(source, settings.rules, settings.timeZone) : [];
  $('shifts').hidden = !shifts.length;
  statusCells.clear();
  $('rows').replaceChildren(...shifts.map((s) => {
    const tr = document.createElement('tr');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: ticked(s) });
    box.setAttribute('aria-label', `Add ${niceDate(s.entry.date)} ${s.entry.start}`);
    box.addEventListener('change', () => { choice.set(s.key, box.checked); changed(); renderEnds(); renderCount(); });
    const tick = document.createElement('td');
    tick.append(box);
    const time = h('td', s.end ? `${s.entry.start} to ${s.end}${s.endDate !== s.entry.date ? ' next day' : ''}` : `${s.entry.start}, end time needed`, s.end ? '' : 'warn');
    if (s.endSource === 'rule') {
      const edit = h('button', 'Change', 'link');
      edit.setAttribute('aria-label', `Change end time for ${s.entry.code} at ${s.entry.start}`);
      edit.addEventListener('click', () => { editing.add(s.ruleKey); renderEnds(); $('end-rows').querySelector<HTMLInputElement>(`[data-rule="${CSS.escape(s.ruleKey)}"]`)?.focus(); });
      time.append(' ', edit);
    }
    const status = h('td');
    status.hidden = true;
    statusCells.set(s.key, status);
    tr.append(tick, h('td', niceDate(s.entry.date)), time, h('td', s.entry.code), h('td', [KIND[s.entry.kind], ...s.flags].filter(Boolean).join('. ')), status);
    return tr;
  }));
  renderEnds();
  renderCount();
  renderCalendar();
}

function renderEnds() {
  const asks = new Map(shifts.filter((s) => editing.has(s.ruleKey) || (!s.end && (s.entry.kind === 'shift' || ticked(s)))).map((s) => [s.ruleKey, s]));
  $('ends').hidden = !asks.size;
  $('end-rows').replaceChildren(...[...asks.values()].map((s) => {
    const row = h('label', '', 'end-row');
    const input = Object.assign(document.createElement('input'), { type: 'time', value: drafts.get(s.ruleKey) ?? s.end ?? suggestEnd(s.entry) ?? '' });
    input.dataset.rule = s.ruleKey;
    input.addEventListener('input', () => drafts.set(s.ruleKey, input.value));
    row.append(h('span', `${s.entry.code} starts ${s.entry.start}${s.entry.hours ? ` (${s.entry.hours} paid hours)` : ''}, ends`), input);
    return row;
  }));
}

function renderCount() {
  const n = ready().length, waiting = shifts.filter((s) => !s.end && ticked(s)).length;
  $('count').textContent = `${plural(n, 'shift')} ready${waiting ? `, ${waiting} waiting for an end time` : ''}`;
  $<HTMLButtonElement>('download').disabled = !n;
  // With nothing ticked, checking still helps when shifts were cancelled or became time off.
  for (const id of ['sync', 'apply', 'choose', 'calendar']) $<HTMLButtonElement>(id).disabled = working;
  if (!n && !source?.range) $<HTMLButtonElement>('sync').disabled = true;
}

function renderCalendar() {
  const t = settings.target, select = $<HTMLSelectElement>('calendar');
  const list = calendars.filter((c) => c.id !== settings.ownId).map((c) => ({ value: c.id, label: c.primary ? `${c.name} (main)` : c.name }));
  if (t.mode === 'picked' && !list.some((c) => c.value === t.id)) list.push({ value: t.id!, label: t.name });
  select.replaceChildren(...[{ value: '', label: settings.ownId ? 'Work shifts' : 'Work shifts (new, made for you)' }, ...list].map((c) => Object.assign(document.createElement('option'), { value: c.value, textContent: c.label })));
  select.value = t.mode === 'own' ? '' : t.id!;
  $('choose').hidden = calendars.length > 0;
  const from = settings.previous.filter((p) => p.id !== t.id).map((p) => `"${p.name}"`).join(' and ');
  $('calendar-note').textContent = from ? `When you add these shifts, they will move here from ${from}.`
    : t.mode === 'own' ? 'A separate calendar keeps work easy to hide or share.' : 'Only events this extension added will ever be changed, unless you say otherwise.';
}

async function busy(work: () => Promise<void>) {
  if (working) return;
  working = true;
  renderCount();
  document.querySelectorAll('.action-error').forEach((e) => e.remove());
  try { await work(); } catch (e) {
    say(explain(e), true, 'action-error');
    $('messages').scrollIntoView({ block: 'center' });
  } finally { working = false; renderCount(); }
}

/** Compares the page with the calendar and shows what would change. Writes nothing. */
async function compare(): Promise<boolean> {
  if (!source) return false;
  settings = await load();
  if (outdated(settings)) throw new PlainError(OUTDATED);
  const rev = revision, src = source, target = settings.target, now = new Date();
  mode.wide = target.mode === 'picked' || settings.previous.some((p) => p.mode === 'picked');
  const wanted = chosen(), keys = new Set(wanted.map((s) => s.key));
  const drop = shifts.filter((s) => !keys.has(s.key) && (choice.get(s.key) === false || s.entry.status === 'cancelled')).map((s) => s.key);
  const held = shifts.filter((s) => !keys.has(s.key) && !drop.includes(s.key)).map((s) => s.key);
  const dates = shifts.map((s) => s.entry.date).sort();
  const span = src.range ?? { from: dates[0]!, to: dates.at(-1)! }, today = todayIn(settings.timeZone);
  // A list does not say how far it goes, so also look for our events around it.
  const look = src.range && src.inferredRange ? { from: today < span.from ? today : span.from, to: addDays(span.to, 60) } : span;
  const window = windowFor(look, settings.timeZone);

  let id = target.id ?? settings.ownId;
  if (id && target.mode === 'own' && !(await client.exists(id))) id = undefined;
  const existing = id ? await client.events(id, window.timeMin, window.timeMax) : [];
  const input = { wanted, held, drop, existing, range: src.range, complete: !src.warnings.length && src.entries.length > 0, timeZone: settings.timeZone, owner: target.owner, now,
    ...(now.getTime() - readAt > 6 * HOURS && { blocked: 'this reading is more than 6 hours old' }) };
  const p = await planSync(input);
  const moved = [], unreadable: string[] = [];
  for (const old of settings.previous.filter((o) => o.id && o.id !== id)) {
    try {
      moved.push({ target: old, ...(await planMove(input, await client.events(old.id!, window.timeMin, window.timeMax), old.owner)) });
    } catch (e) {
      if (!(e instanceof GoogleError)) throw e;
      if (!isGone(e)) unreadable.push(old.name); // a deleted calendar needs nothing
    }
  }
  if (rev !== revision) { say('Something changed while checking. Press the button again.', false, 'action-error'); return false; }
  pending = { target: { ...target, id }, plan: p, moved, unreadable };
  showPlan();
  return true;
}

function showPlan() {
  const { plan: p, moved, unreadable } = pending!;
  const set = (key: string, text: string) => { const c = statusCells.get(key); if (c) c.textContent = text; };
  $('status-head').hidden = false;
  statusCells.forEach((c) => { c.hidden = false; c.textContent = 'Not added'; });
  p.unchanged.forEach((s) => set(s.key, 'Up to date'));
  p.insert.forEach((i) => set(i.shift.key, 'Will be added'));
  p.update.forEach((u) => set(u.shift.key, u.why === 'title' ? 'Name will change' : `Will change from ${when(u.old)}`));
  p.matches.forEach((m) => set(m.shift.key, matchChoice.get(m.shift.key) === 'leave' ? `Already there as ${named(m.old)}` : `Not added yet: ${named(m.old)} is at this time`));
  p.kept.forEach((k) => set(k, 'On your calendar, left as it is'));

  const movedCount = moved.reduce((n, m) => n + m.clear.length, 0);
  const waiting = shifts.filter((s) => !s.end && ticked(s)).length;
  const parts = [[p.insert.length, 'to add'], [p.update.length, 'to change'], [p.remove.length, 'to remove'], [movedCount, 'to clear from the old calendar'], [p.unchanged.length, 'already up to date'], [p.matches.length, 'to decide']] as const;
  const some = parts.filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', ');
  const writes = p.insert.length + p.update.length + p.remove.length + movedCount;
  $('sync-text').textContent = [
    some ? `${some}.` : 'Nothing to change.',
    waiting ? `${plural(waiting, 'shift')} still ${waiting === 1 ? 'needs' : 'need'} an end time and will not be added yet.` : '',
    ...unreadable.map((n) => `Could not check "${n}", so some shifts may appear twice.`),
    p.removalsBlocked ? `Nothing will be removed, because ${p.removalsBlocked}.` : '',
  ].filter(Boolean).join(' ');
  $('sync-list').replaceChildren(
    ...p.matches.map(askMatch),
    ...p.remove.map((r) => h('li', `Remove ${named(r.old)}, ${when(r.old)}: ${r.why === 'gone' ? 'no longer on your schedule' : 'you unticked it, or it was cancelled'}`)),
    ...p.waiting.map((e) => h('li', `Kept ${named(e)}, ${when(e)}: its time seems to have changed. Tick the new shift and set its end time to update it.`, 'warn')),
    ...moved.flatMap((m) => m.check.map((e) => h('li', `Check ${named(e)}, ${when(e)}, in "${m.target.name}": delete it yourself if it is out of date or now appears twice.`, 'warn'))),
    ...(p.outside.length && source?.inferredRange ? [h('li', `Check ${p.outside.map(when).join('; ')}: on your calendar, but outside the dates this list shows. Open your monthly schedule to compare them.`, 'warn')] : []),
    ...p.stale.map((e) => h('li', `Check ${named(e)}, ${when(e)}: it is on your calendar but was not found on this page. Delete it yourself if it is out of date.`, 'warn')),
  );
  $('apply').hidden = !writes && !p.matches.length;
  $('sync-plan').hidden = false;
}

/** Only the user knows whether an event at the same time is this shift or something else. */
function askMatch(m: SyncPlan['matches'][number]) {
  const li = h('li', `${named(m.old)}, ${when(m.old)}, is already there. `), select = document.createElement('select');
  const options: [string, string][] = [['', 'Choose what to do'], ['mine', 'This is my shift. Keep it up to date'], ['leave', 'This is my shift. Leave it alone'], ['add', 'This is something else. Add my shift too']];
  select.append(...options.map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })));
  select.value = matchChoice.get(m.shift.key) ?? '';
  select.setAttribute('aria-label', `What to do about ${m.old.summary ?? 'Untitled'}, ${when(m.old)}`);
  select.addEventListener('change', () => { if (select.value) matchChoice.set(m.shift.key, select.value as Choice); else matchChoice.delete(m.shift.key); });
  li.append(select);
  return li;
}

const latest = () => pending;

async function apply() {
  if (!pending) return;
  const { target, plan: p, moved } = pending;
  const chosenMatches = p.matches.filter((m) => /mine|add/.test(matchChoice.get(m.shift.key) ?? '')).length;
  const total = p.insert.length + p.update.length + p.remove.length + chosenMatches + moved.reduce((n, m) => n + m.clear.length, 0);
  let done = 0;
  // Checked and recorded in one step, so two tabs cannot both think they are the newest.
  settings = await update((s) => {
    if (outdated(s)) throw new PlainError(OUTDATED);
    s.synced = true;
    const r = source?.range, today = todayIn(s.timeZone);
    if (r) s.applied = [...s.applied.filter((a) => a.to >= today && !(a.from >= r.from && a.to <= r.to)), { ...r, at: readAt }].slice(-20);
  });
  try {
    // Made under the settings lock, so two tabs cannot each make one.
    if (!target.id) {
      settings = await update(async (s) => {
        if (s.ownId === undefined || s.ownId === settings.ownId) s.ownId = await client.create(s.timeZone);
        target.id = s.ownId;
      });
    }
    await client.apply(target.id!, p, matchChoice, moved.map((m) => ({ calendarId: m.target.id!, events: m.clear })), (n) => { done = n; });
  } catch (e) {
    pending = null;
    $('sync-plan').hidden = true;
    throw new PlainError(`${explain(e)} ${done} of ${total} changes were saved. Press Add to Google Calendar to finish the rest.`);
  }
  pending = null;
  await compare(); // read back what Google really has
  const left = latest();
  if (!left) return;
  const { plan: after, unreadable } = left;
  const missing = after.insert.length + after.update.length + after.remove.length + left.moved.reduce((n, m) => n + m.clear.length, 0);
  const undecided = after.matches.filter((m) => matchChoice.get(m.shift.key) !== 'leave');
  const waiting = shifts.filter((s) => !s.end && ticked(s)).length;
  $('sync-text').textContent = missing ? `${plural(missing, 'change')} did not go through. Press Make these changes to try again.`
    : `${unreadable.length ? 'Added' : 'Done and checked'}: ${plural(after.unchanged.length, 'shift')} on "${target.name}".${unreadable.map((n) => ` Could not check "${n}", so some shifts may appear twice.`).join('')}${undecided.length ? ` Not added: ${undecided.map((m) => `${when(m.old)}, because ${named(m.old)} is at that time`).join('; ')}. Choose what to do below.` : ''}${waiting ? ` ${plural(waiting, 'shift')} still ${waiting === 1 ? 'needs' : 'need'} an end time.` : ''}`;
  if (!missing) $('apply').hidden = !undecided.length;
  renderCalendar();
}

function download(name: string, type: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function pick(id: string) {
  const c = calendars.find((x) => x.id === id);
  // The main calendar's ID is the account's address. Hashed, it marks this person's shifts on shared calendars.
  const me = calendars.find((x) => x.primary)?.id;
  const next: Target | undefined = !id ? { ...OWN } : c && me ? { mode: 'picked', id, name: c.name, owner: (await shiftId(`owner:${me}`)).slice(0, 16) } : undefined;
  if (!next) return;
  settings = await update((s) => {
    const last = { ...s.target, id: s.target.id ?? s.ownId };
    if (s.synced && last.id) s.previous = [...s.previous.filter((p) => p.id !== last.id), last];
    s.previous = s.previous.filter((p) => p.id !== (next.id ?? s.ownId));
    s.target = next;
  });
  changed();
  renderCalendar();
}

function renderZones() {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  $('zone').replaceChildren(...[...new Set([settings.timeZone, ...Intl.supportedValuesOf('timeZone')])].map((z) => Object.assign(document.createElement('option'), { value: z, textContent: z.replaceAll('_', ' ') })));
  $<HTMLSelectElement>('zone').value = settings.timeZone;
  $('zone-note').hidden = here === settings.timeZone;
  $('zone-note').textContent = `This computer is set to ${here.replaceAll('_', ' ')}. Shifts will still use the hospital's time zone above.`;
}

function wire() {
  $('save-ends').addEventListener('click', async () => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>('[data-rule]')].filter((i) => i.value);
    settings = await update((s) => { for (const i of inputs) s.rules[i.dataset.rule!] = { end: i.value }; });
    drafts.clear(); editing.clear();
    render();
    $('shifts-heading').focus();
  });
  $('tick-all').addEventListener('click', () => {
    shifts.filter((s) => s.entry.kind === 'shift' && s.entry.status !== 'cancelled').forEach((s) => choice.set(s.key, true));
    render();
  });
  const title = $<HTMLInputElement>('title');
  title.addEventListener('change', async () => { settings = await update((s) => { s.title = title.value.trim() || 'Work'; }); changed(); });
  $('zone').addEventListener('change', async () => { settings = await update((s) => { s.timeZone = $<HTMLSelectElement>('zone').value; }); renderZones(); render(); });
  $('download').addEventListener('click', async () => download('work-shifts.ics', 'text/calendar;charset=utf-8', await toIcs(chosen(), settings.timeZone)));
  $('use-text').addEventListener('click', () => show(parseText($<HTMLTextAreaElement>('text').value, todayIn(settings.timeZone)), Date.now()));
  $('save-capture').addEventListener('click', () => download('page-layout-redacted.html', 'text/plain', $<HTMLTextAreaElement>('capture-text').value));
  $('forget').addEventListener('click', async () => {
    settings = await forget();
    title.value = settings.title;
    renderZones();
    render();
    say('End times, event name and time zone were forgotten. Your calendar choice and events were kept.');
  });

  $('choose').addEventListener('click', () => busy(async () => {
    mode.wide = true;
    calendars = await client.calendars();
    renderCalendar();
    $('calendar').focus();
  }));
  $('calendar').addEventListener('change', () => pick($<HTMLSelectElement>('calendar').value));
  $('sync').addEventListener('click', () => busy(async () => {
    if (!(await compare()) || !pending) return;
    const { plan: p, moved, unreadable } = pending;
    // Only new shifts, just reviewed above: add them straight away. Anything else is shown first.
    const onlyAdds = p.insert.length && !p.update.length && !p.remove.length && !p.matches.length && !p.stale.length && !p.waiting.length && !unreadable.length && !moved.some((m) => m.clear.length || m.check.length);
    if (onlyAdds) await apply();
  }));
  $('apply').addEventListener('click', () => busy(apply));
  // Another tab changed something: pick it up.
  chrome.storage.onChanged.addListener(async (c, area) => {
    if (area !== 'local' || !c.settings || working) return;
    const next = await load();
    if (JSON.stringify(next) === JSON.stringify(settings)) return;
    settings = next;
    title.value = settings.title;
    renderZones();
    render();
  });
}

async function start() {
  settings = await load();
  settings = await update((s) => { s.timeZone = settings.timeZone; }); // remember the zone from first use
  const google = Boolean(chrome.runtime.getManifest().oauth2);
  $('google').hidden = !google;
  $<HTMLInputElement>('title').value = settings.title;
  renderZones();
  wire();

  const id = location.hash.slice(1);
  const scan = id ? ((await chrome.storage.session.get(id))[id] as ScanRecord | undefined) : undefined;
  if (scan?.captures.length) {
    $('capture').hidden = false;
    $<HTMLTextAreaElement>('capture-text').value = scan.captures.join('\n<!-- next frame -->\n');
  }
  if (scan?.result) show(scan.result, scan.at);
  else {
    $<HTMLDetailsElement>('manual').open = true;
    if (!scan) {
      $('summary').textContent = 'This reading is no longer available.';
      say('Go back to your schedule and press the button again. You can also type your shifts below.');
    } else {
      $('summary').textContent = 'No schedule was found on that page.';
      if (scan.error) {
        say('Chrome did not let the extension read that page. If this is a work computer, it may block extensions. You can type your shifts below.', true);
        say(`Details for whoever is helping you: ${scan.error}`);
      } else say('Open your monthly schedule, then press the button again. You can also type your shifts below.');
    }
  }
  if (scan?.blockedFrames) say('Part of that page comes from another site and could not be read. Check that every shift is listed.', true);

  // Once set up, check the calendar without being asked. Stays quiet if that needs a sign-in.
  if (google && settings.synced && source?.entries.length && !working) {
    working = true; mode.interactive = false; renderCount();
    try { await compare(); } catch { /* the button still works */ } finally { working = false; mode.interactive = true; renderCount(); }
  }
}
void start();

import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';

let ctx: BrowserContext, server: Server, base: string;
/** The made-up shifts are in January 2027, so the tests always run "just before" it. */
let clock = Date.parse(process.env.TEST_NOW ?? '2026-12-30T22:00:00Z');
/** Pictures for the README. `pnpm screenshots` saves them; a normal run only checks they can be taken. */
const picture = async (p: Page, name: string, upTo: string) => {
  const before = p.viewportSize();
  await p.setViewportSize({ width: 1000, height: 800 });
  const bottom = await p.locator(upTo).evaluate((e) => Math.ceil(e.getBoundingClientRect().bottom + scrollY + 12));
  // The window must hold the whole picture. A taller-than-window capture repeats the top of the page.
  await p.setViewportSize({ width: 1000, height: bottom });
  await p.evaluate(() => scrollTo(0, 0));
  await p.screenshot({ path: `${process.env.SCREENSHOTS ? 'docs/images' : 'test-results'}/${name}.png` });
  if (before) await p.setViewportSize(before);
};
/** Lets a test change the page between readings. */
let edit = (html: string) => html;

interface Ev { id: string; summary?: string; status?: string; start: { dateTime: string }; end: { dateTime: string }; extendedProperties?: { private: Record<string, string> }; [k: string]: unknown }
/** A small stand-in for Google Calendar. */
const google = { cals: new Map<string, Map<string, Ev>>(), scopes: [] as string[][], failAfter: Infinity, forbidden: '' };
const work = () => [...(google.cals.get('own1')?.values() ?? [])];
const zoned = (t: { dateTime: string }) => ({ dateTime: /Z|[+-]\d\d:\d\d$/.test(t.dateTime) ? t.dateTime : `${t.dateTime}-08:00` });

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const name = req.url!.slice(1);
    res.setHeader('content-type', 'text/html');
    if (name === 'framed') return void res.end('<!doctype html><h1>Portal</h1><iframe width=900 height=600 src="/month-grid"></iframe>');
    try { res.end(edit(readFileSync(`test/fixtures/${name}.html`, 'utf8'))); } catch { res.end('<!doctype html><p>Nothing here'); }
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dir = resolve('dist-test');
  ctx = await chromium.launchPersistentContext('', { channel: 'chromium', timezoneId: 'America/Los_Angeles', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`] });
  await ctx.clock.setFixedTime(clock + 60_000);
  await ctx.exposeFunction('__scopes', (s: string[]) => { google.scopes.push(s); });
  await ctx.addInitScript(() => {
    if (!globalThis.chrome?.identity) return;
    chrome.identity.getAuthToken = (async (d: { scopes: string[] }) => { await (globalThis as unknown as { __scopes(s: string[]): Promise<void> }).__scopes(d.scopes); return { token: 't', grantedScopes: d.scopes }; }) as never;
    chrome.identity.removeCachedAuthToken = (async () => {}) as never;
  });
  await ctx.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request(), url = new URL(req.url()), parts = url.pathname.replace('/calendar/v3/', '').split('/').map(decodeURIComponent);
    const reply = (status: number, body?: unknown) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, ...(body !== undefined && { json: body }) });
    if (parts[0] === 'users') return reply(200, { items: [{ id: 'fam', summary: 'Family' }, { id: 'me@example.com', summary: 'Me', primary: true }] });
    if (parts.length === 1) { const id = `own${google.cals.size + 1}`; google.cals.set(id, new Map()); return reply(200, { id }); }
    if (['fam', 'me@example.com'].includes(parts[1]!) && !google.cals.has(parts[1]!)) google.cals.set(parts[1]!, new Map());
    const cal = google.cals.get(parts[1]!);
    if (!cal) return reply(404, {});
    if (parts[1] === google.forbidden) return reply(403, {});
    if (parts.length === 2) return reply(200, { id: parts[1] });
    const method = req.method(), body = method === 'GET' || method === 'DELETE' ? null : req.postDataJSON();
    if (method === 'GET') {
      const min = Date.parse(url.searchParams.get('timeMin')!), max = Date.parse(url.searchParams.get('timeMax')!);
      return reply(200, { items: [...cal.values()].filter((e) => e.status !== 'cancelled' && Date.parse(e.end.dateTime) > min && Date.parse(e.start.dateTime) < max) });
    }
    if (google.failAfter-- <= 0) return reply(400, {});
    if (method === 'POST') { if (cal.has(body.id)) return reply(409, {}); cal.set(body.id, { ...body, start: zoned(body.start), end: zoned(body.end) }); return reply(200, body); }
    const old = cal.get(parts[3]!);
    if (!old) return reply(404, {});
    if (method === 'DELETE') { old.status = 'cancelled'; return reply(204); }
    cal.set(old.id, { ...old, ...body, id: old.id, ...(body.start && { start: zoned(body.start), end: zoned(body.end) }), extendedProperties: { private: { ...old.extendedProperties?.private, ...body.extendedProperties?.private } } });
    return reply(200, {});
  });
});
test.afterAll(async () => { await ctx?.close(); server?.close(); });
test.beforeEach(() => { edit = (s) => s; google.failAfter = Infinity; google.forbidden = ''; });

/** Runs the toolbar button's own handler. The press itself, and activeTab, need a manual check. */
async function scan(path: string): Promise<Page> {
  const page = await ctx.newPage();
  await page.goto(`${base}/${path}`);
  const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const opened = ctx.waitForEvent('page');
  clock += 1000;
  await worker.evaluate(async ({ url, now }) => {
    Date.now = () => now;
    const tabs = await chrome.tabs.query({ url });
    await (globalThis as unknown as { handleClick(id: number): Promise<void> }).handleClick(tabs.at(-1)!.id!);
  }, { url: `${base}/${path}`, now: clock });
  const review = await opened;
  await expect(review.locator('#summary')).not.toBeEmpty();
  await page.close();
  return review;
}
const row = (p: Page, code: string) => p.locator('#rows tr', { has: p.locator('td:nth-child(4)', { hasText: new RegExp(`^${code}$`) }) });

test('month view in a frame, through to a calendar file', async () => {
  const p = await scan('framed');
  await expect(p.locator('#summary')).toContainText('Found 5 items');
  await expect(p.locator('#count')).toContainText('1 shift ready, 2 waiting');
  await picture(p, 'review', '#shifts .scroll');
  const end = (code: string) => p.locator('.end-row', { hasText: code }).locator('input');
  await expect(end('N12')).toHaveValue('07:30');
  await end('D2').fill('15:30');
  await end('LP4').fill('19:30');
  // Typed times survive other changes, and ticking keeps keyboard focus.
  await row(p, 'LP4').locator('input').focus();
  await p.keyboard.press('Space');
  await expect(row(p, 'LP4').locator('input')).toBeFocused();
  await p.keyboard.press('Space');
  await expect(end('LP4')).toHaveValue('19:30');
  await p.click('#save-ends');
  await expect(p.locator('#ends')).toBeHidden();
  // A wrong end time can be corrected later.
  await row(p, 'LP4').getByRole('button').click();
  await end('LP4').fill('19:00');
  await p.click('#save-ends');
  await expect(row(p, 'LP4')).toContainText('15:00 to 19:00');
  const saved = p.waitForEvent('download');
  await p.click('#download');
  const ics = readFileSync(await (await saved).path(), 'utf8');
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
  expect(ics).toContain('DTSTART:20270107T030000Z');
  expect(ics).toContain('DTEND:20270107T153000Z');
  expect(ics).not.toMatch(/N12|3S|1005/); // no codes or units leave the page
  await expect(p.locator('#capture-text')).toHaveValue(/19:00N12/);
  await p.close();
});

test('adds to a new calendar, then checks, updates and removes', async () => {
  let p = await scan('month-grid');
  await p.click('#sync');
  await expect(p.locator('#sync-text')).toContainText('Done and checked: 3 shifts');
  expect(google.scopes.flat().every((s) => s.endsWith('calendar.app.created'))).toBe(true);
  expect(work().map((e) => e.summary)).toEqual(['Work', 'Work', 'Work']);
  Object.assign(work().find((e) => e.start.dateTime.startsWith('2027-01-06'))!, { reminders: 'mine' });
  await p.close();

  // The night shift starts later, the 4th is gone, the 9th is untouched.
  edit = (s) => s.replace(/Time: 19:00(.*?)19:00N12/s, 'Time: 20:00$120:00N12').replace(/<div class="ev" title="Activity: 0700-8.*?<\/div>/s, '');
  p = await scan('month-grid');
  const n12 = p.locator('.end-row', { hasText: 'N12' }).locator('input');
  await expect(n12).toHaveValue('08:30');
  await p.click('#save-ends');
  await p.click('#sync');
  await expect(p.locator('#sync-text')).toContainText('1 to change, 1 to remove, 1 already up to date');
  await expect(p.locator('#sync-list')).toContainText('Remove "Work", Mon, Jan 4');
  await expect(row(p, 'N12')).toContainText('Will change from Wed, Jan 6, 7:00 PM');
  await expect(row(p, 'D')).toContainText('Up to date');
  await expect(p.locator('#sync-list select')).toHaveCount(0); // nothing matches, so nothing to ask
  await picture(p, 'changes', '#sync-plan');
  expect(work().filter((e) => e.status !== 'cancelled')).toHaveLength(3); // nothing written yet
  await p.click('#apply');
  await expect(p.locator('#sync-text')).toContainText('Done and checked: 2 shifts');
  expect(work().find((e) => e.reminders)?.start.dateTime).toBe('2027-01-06T20:00:00-08:00');
  await p.close();

  // Next time it checks by itself.
  p = await scan('month-grid');
  await expect(p.locator('#sync-text')).toContainText('2 already up to date');
  await expect(p.locator('#apply')).toBeHidden();
  await p.close();
});

test('moves to a calendar she picks and respects what is already there', async () => {
  google.cals.set('fam', new Map([['hers', { id: 'hers', summary: 'Hospital day', start: { dateTime: '2027-01-09T07:00:00-08:00' }, end: { dateTime: '2027-01-09T15:30:00-08:00' } }]]));
  const p = await scan('month-grid');
  await p.click('#choose');
  await expect(p.locator('#calendar option')).toHaveText(['Work shifts', 'Me (main)', 'Family']);
  await p.selectOption('#calendar', 'fam');
  await expect(p.locator('#calendar-note')).toContainText('move here from "Work shifts"');
  await p.click('#sync');
  await expect(row(p, 'D')).toContainText('Not added yet: "Hospital day" is at this time');
  // Not deciding is reported, not hidden.
  await p.click('#apply');
  await expect(p.locator('#sync-text')).toContainText('Not added: Sat, Jan 9');
  await picture(p, 'already-there', '#sync-plan');
  await p.locator('#sync-list select').selectOption('mine');
  await p.click('#apply');
  await expect(p.locator('#sync-text')).toContainText('Done and checked');
  await expect(p.locator('#sync-text')).not.toContainText('Not added');
  const fam = [...google.cals.get('fam')!.values()];
  expect(fam.filter((e) => e.start.dateTime.startsWith('2027-01-09'))).toHaveLength(1);
  expect(fam.find((e) => e.id === 'hers')?.summary).toBe('Hospital day');
  expect(work().filter((e) => e.status !== 'cancelled')).toEqual([]);
  await p.close();
});

test('an older tab cannot undo a newer reading', async () => {
  const older = await scan('month-grid');
  await expect(older.locator('#sync')).toBeEnabled();
  const newer = await scan('month-grid');
  await expect(newer.locator('#sync')).toBeEnabled();
  await row(newer, 'LP4').locator('input').check();
  await newer.click('#sync');
  await expect(newer.locator('#sync')).toBeEnabled();
  if (await newer.locator('#apply').isVisible()) await newer.click('#apply');
  await expect(newer.locator('#sync-text')).toContainText('Done and checked');
  await older.click('#sync');
  await expect(older.locator('.action-error')).toContainText('newer reading');
  await older.close();
  await newer.close();
});

test('says so when the old calendar cannot be checked', async () => {
  const p = await scan('month-grid');
  await p.click('#choose');
  await p.selectOption('#calendar', '');
  google.forbidden = 'fam';
  await p.click('#sync');
  await expect(p.locator('#sync-text')).toContainText('Could not check "Family"');
  await p.click('#apply');
  await expect(p.locator('#sync-text')).toContainText(/^Added: .*may appear twice/);
  google.forbidden = '';
  await p.click('#sync');
  await expect(p.locator('#sync-text')).toContainText('to clear from the old calendar');
  await p.close();
});

test('says how far it got when Google fails, and finishes on a second try', async () => {
  const p = await scan('list-table');
  for (const i of await p.locator('.end-row input').all()) if (!(await i.inputValue())) await i.fill('19:30');
  await p.click('#save-ends');
  const sync = async () => {
    await p.click('#sync');
    await expect(p.locator('#sync')).toBeEnabled();
    if (await p.locator('#apply').isVisible()) await p.click('#apply');
  };
  google.failAfter = 1;
  await sync();
  await expect(p.locator('.action-error')).toContainText('1 of');
  google.failAfter = Infinity;
  await sync();
  await expect(p.locator('#sync-text')).toContainText('Done and checked');
  await p.close();
});

test('offers typing when no schedule is found, and explains an expired reading', async () => {
  const p = await scan('nothing');
  await expect(p.locator('#summary')).toHaveText('No schedule was found on that page.');
  await p.fill('#text', 'Jan 5 0700-1930');
  await p.click('#use-text');
  await expect(p.locator('#count')).toHaveText('1 shift ready');
  await p.goto(p.url().replace(/#.*/, '#old'));
  await p.reload();
  await expect(p.locator('#summary')).toHaveText('This reading is no longer available.');
});

import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { parsePage } from '../src/adapters/index.ts';
import { parseMonthGrids } from '../src/adapters/month-grid.ts';
import { parseText } from '../src/adapters/text.ts';

const TODAY = '2026-12-30';
const html = (n: string) => readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');
const doc = (s: string) => new JSDOM(s).window.document;
const brief = (r: ReturnType<typeof parsePage>) => r?.entries.map((e) => [e.date, e.code, e.start, e.end ?? e.hours ?? null, e.kind, e.status].join(' '));

describe('page readers (synthetic pages)', () => {
  it('reads the schedule list', () => {
    const r = parsePage(doc(html('list-table')), TODAY);
    expect(brief(r)).toEqual([
      '2027-01-06 0700-12 07:00 12 shift published', '2027-01-08 N12 19:00 12 shift published',
      '2027-01-11 PTO 07:00 8 timeoff published', '2027-01-13 CPR 10:00 5 class published',
      '2027-01-16 CALL DAY 07:00 12 oncall published',
    ]);
    expect(r).toMatchObject({ warnings: [], range: { from: '2027-01-06', to: '2027-01-16' } });
  });
  it('reads the month calendar', () => {
    const r = parsePage(doc(html('month-grid')), TODAY);
    expect(brief(r)).toEqual([
      '2027-01-04 0700-8 07:00 15:30 shift published', '2027-01-06 N12 19:00 12 shift published',
      '2027-01-09 D 07:00 8 shift published', '2027-01-09 LP4 15:00 4 shift pending',
      '2027-01-20 D2 07:00  shift unknown',
    ]);
    expect(r).toMatchObject({ warnings: [], range: { from: '2027-01-01', to: '2027-01-31' }, notes: ['Ignored 2 clock punches', 'Ignored 1 day-off marker'] });
  });
  it('reads the report across a year end', () => {
    expect(brief(parsePage(doc(html('report')), TODAY))).toEqual([
      '2026-12-28 D8 07:00 8 shift unknown', '2026-12-31 E8 15:00 8 shift unknown',
      '2027-01-05 OC 16:00 12 oncall unknown', '2027-01-08 D8 07:00 8 shift unknown',
    ]);
  });
  it('reads a month built from ARIA roles and AM/PM ranges', () => {
    const d = doc(html('month-grid').replace(/<(\/?)table[^>]*>/g, (_, c) => (c ? '</div>' : '<div role="grid">')).replace(/<tr>/g, '<div role="row">').replace(/<\/tr>/g, '</div>')
      .replace(/<th>/g, '<div role="columnheader">').replace(/<td[^>]*>/g, '<div role="gridcell">').replace(/<\/t[hd]>/g, '</div>').replace('07:00D2', '7:00 AM - 7:30 PM D2'));
    expect(brief(parseMonthGrids(d))?.at(-1)).toBe('2027-01-20 D2 07:00 19:30 shift unknown');
  });
  it('refuses to guess the month', () => {
    const r = parseMonthGrids(doc(html('month-grid').replace('<span>January 2027</span>', '')));
    expect(r).toMatchObject({ entries: [], range: null, warnings: ['Could not tell which month is showing'] });
  });
  it('warns rather than drops what it cannot read', () => {
    expect(parseMonthGrids(doc(html('month-grid').replace('07:00D2', 'Float pool')))?.warnings).toEqual(['Day 20 has an item that was not understood']);
  });
  const jan = (cells: Record<number, string>, title = '<h2>January 2027</h2>') => {
    const days = Array.from({ length: 35 }, (_, i) => i - 4).map((d) => `<td>${d < 1 ? 31 + d : d > 31 ? d - 31 : d}${d > 0 && d < 32 ? `<div>${cells[d] ?? ''}</div>` : ''}</td>`);
    const week = (i: number) => `<tr>${days.slice(i * 7, i * 7 + 7).join('')}</tr>`;
    return `<div>${title}<table><tr>${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<th>${d}</th>`).join('')}</tr>${[0, 1, 2, 3, 4].map(week).join('')}<tr><td>31<div>${cells[31] ?? ''}</div></td>${[1, 2, 3, 4, 5, 6].map((d) => `<td>${d}</td>`).join('')}</tr></table></div>`;
  };
  const tip = (code: string, extra = '') => `title="Activity: ${code}&#10;${extra}Published Schedule"`;
  const read = (s: string) => parsePage(doc(s), TODAY);

  // Each case once lost, moved or invented a shift without saying so.
  it.each<[string, Record<number, string>, string[], number]>([
    ['button chips', { 5: '<input type="button" value="07:00 D2">' }, ['2027-01-05 07:00 D2'], 0],
    ['image chips', { 5: '<img alt="07:00 D2">' }, ['2027-01-05 07:00 D2'], 0],
    ['details only in a tooltip', { 5: '<i title="Activity: D2 Time: 07:00"></i>' }, [], 1],
    ['one-letter pm', { 5: '7:00P N12' }, ['2027-01-05 19:00 N12'], 0],
    ['code P after a 24-hour time', { 5: '07:00P' }, ['2027-01-05 07:00 P'], 0],
    ['possible 11 pm', { 5: '11:00P' }, ['2027-01-05 11:00 P'], 1],
    ['range over two lines', { 5: '07:00 -<br>19:30 D2' }, ['2027-01-05 07:00-19:30 D2'], 0],
    ['unknown symbol', { 5: '07:00 #' }, [], 1],
    ['hidden chip', { 5: '<p style="display:none">07:00 D2</p><p hidden>08:00 D3</p>' }, [], 0],
    ['code that is a time', { 5: `<span ${tip('12:00')}>07:00 12:00</span>` }, ['2027-01-05 07:00 12:00'], 0],
    ['punches on one line', { 5: 'IN 18:52 OUT 07:41' }, [], 0],
    ['last day of the month', { 31: '19:00 N12' }, ['2027-01-31 19:00 N12'], 0],
  ])('month view: %s', (_, cells, want, warnings) => {
    const r = read(jan(cells))!;
    expect(r.entries.map((e) => `${e.date} ${e.start}${e.end ? `-${e.end}` : ''} ${e.code}`)).toEqual(want);
    expect(r.warnings).toHaveLength(warnings);
  });
  it('gives inline chips their own tooltips', () => {
    const r = read(jan({ 5: `<span ${tip('D2', 'Hours: 8.00&#10;')}>07:00 D2</span> <span title="Activity: LP4&#10;Hours: 4.00&#10;Pending Schedule">15:00 LP4</span>` }))!;
    expect(r.entries.map((e) => [e.code, e.hours, e.status])).toEqual([['D2', 8, 'published'], ['LP4', 4, 'pending']]);
  });
  it('notices cancelled shifts and ignores department names', () => {
    const r = read(jan({ 5: `<b title="Activity: D2&#10;Cancelled&#10;Published Schedule">07:00 D2</b>`, 6: `<b ${tip('D2', 'Department: 1005 - Education&#10;')}>07:00 D2</b>` }))!;
    expect(r.entries.map((e) => [e.kind, e.status])).toEqual([['shift', 'cancelled'], ['shift', 'published']]);
  });
  it('looks past a date picker, a hidden month and a separate header table', () => {
    const real = jan({ 5: '07:00 D2' });
    expect(read(jan({}) + real)?.entries).toHaveLength(1);
    expect(read(`<div style="display:none">${jan({ 9: '07:00 X' })}</div>${real}`)?.entries.map((e) => e.date)).toEqual(['2027-01-05']);
    expect(read(real.replace('</th></tr>', '</th></tr></table><table>'))?.entries).toHaveLength(1);
  });
  it('trusts the grid over a nearby wrong month, and live values over attributes', () => {
    expect(read(`<h2>January 2027</h2><div>${jan({ 5: '07:00 D2' }, '')}<p>Requests open for March 2027</p></div>`)?.entries[0]?.date).toBe('2027-01-05');
    const d = doc(jan({ 5: '07:00 D2' }, '<input value="December 2026">'));
    d.querySelector('input')!.value = 'January 2027';
    expect(parsePage(d, TODAY)?.entries[0]?.date).toBe('2027-01-05');
  });
  it('reads chips inside an open shadow root', () => {
    const d = doc(jan({ 5: '<shift-chip></shift-chip>' }));
    d.querySelector('shift-chip')!.attachShadow({ mode: 'open' }).innerHTML = '<b>19:00 N12</b>';
    expect(parsePage(d, TODAY)?.entries).toHaveLength(1);
  });
  it('reads every list table without claiming to cover the gap between them', () => {
    const t = (d: string) => `<table><tr><th>Date</th><th>Code</th><th>Time</th></tr><tr><td>${d}</td><td>D2</td><td>07:00</td></tr></table>`;
    expect(read(t('1/6/2027') + t('1/13/2027'))).toMatchObject({ range: null, entries: [{ date: '2027-01-06' }, { date: '2027-01-13' }] });
  });
  it('reports shifts that only another view shows', () => {
    const list = '<table><tr><th>Date</th><th>Code</th><th>Time</th></tr><tr><td>2/9/2027</td><td>D2</td><td>07:00</td></tr></table>';
    expect(read(jan({ 5: '07:00 D2', 6: '07:00 D2' }) + list)?.warnings[0]).toContain('2027-02-09');
  });

  const rep = (...rows: string[][]) => `<p>from 03/01/2027 to 03/31/2027</p><table>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
  it('report: accepts other time styles, noted headings and two entries on a line', () => {
    const r = read(rep(['Mar 01<br>D8 - 0700 8.00 LAB'], ['Mar 08 Holiday<br>N8 - 7:00 PM 8.5'], ['Mar 15*<br>D8 -<br>07:00 8.00 LAB E4 - 15:00 4.00 LAB']))!;
    expect(r.entries.map((e) => `${e.date} ${e.code} ${e.start} ${e.hours}`)).toEqual(['2027-03-01 D8 07:00 8', '2027-03-08 N8 19:00 8.5', '2027-03-15 D8 07:00 8', '2027-03-15 E4 15:00 4']);
    expect(r.warnings).toEqual(['The report shows only part of its period']); // most of March is missing
  });
  it('report: trusts the period only when every date is on the page', () => {
    const week = (end: string) => `<p>from 03/01/2027 to ${end}</p><table><tr>${[1, 2, 3, 4, 5, 6, 7].map((d) => `<td>Mar 0${d}${d === 2 ? '<br>D8 - 07:00 8.00' : ''}</td>`).join('')}</tr></table>`;
    expect(read(week('03/07/2027'))?.warnings).toEqual([]);
    expect(read(week('03/31/2027'))?.warnings).toEqual(['The report shows only part of its period']);
  });
  it('report: warns when entries do not line up or cannot be read', () => {
    expect(read(rep(['Mar 01', 'Mar 02', 'Mar 03'], ['Week 1', 'D8 - 07:00 8.00', '', '']))).toMatchObject({ entries: [], warnings: ['A row did not line up with its dates'] });
    expect(read(rep(['Mar 01<br>D8 at 07:00']))?.warnings).toHaveLength(1);
  });

  const row = (d: string, code = 'D12', extra = '') => `<tr><td>${d}</td><td>${code}</td><td>07:00</td>${extra}</tr>`;
  const card = (title: string, ...rows: string[]) => `<div><h3>${title}</h3><table><tr><th>Date</th><th>Code</th><th>Time</th></tr>${rows.join('')}</table></div>`;
  it.each([[0], [1]])('leaves out open shifts next to her own, in either order', (flip) => {
    const cards = [card('My Schedule', row('1/6/2027')), card('Open Shifts', row('1/7/2027'), row('1/8/2027'))];
    const r = read(`<div>${(flip ? cards.reverse() : cards).join('')}</div>`)!;
    expect(brief(r)).toEqual(['2027-01-06 D12 07:00  shift published']);
    expect(r).toMatchObject({ warnings: [], notes: [expect.stringContaining('Open Shifts')], inferredRange: true });
  });
  it('leaves out a lone list of open shifts', () => {
    expect(read(card('Open Shifts', row('1/7/2027')))).toMatchObject({ entries: [], range: null, notes: [expect.stringContaining('Open Shifts')] });
  });
  it('list: ignores a total row and links that only offer an action', () => {
    const r = read(card('My Schedule', row('1/6/2027', 'D12', '<td><a title="Request cancellation">x</a></td>'), '<tr><td>Total</td><td></td><td></td></tr>'));
    expect(r).toMatchObject({ warnings: [], entries: [{ status: 'published', kind: 'shift' }] });
  });

  const TIP = (code: string, time: string, status = 'Published Schedule') => `Activity: ${code}&#10;Time: ${time}&#10;${status}`;
  it('month: an unrelated request does not change the shift beside it', () => {
    const r = read(jan({ 5: `<div title="${TIP('D2', '07:00')}">07:00 D2</div><img title="Time off request denied">` }));
    expect(r).toMatchObject({ warnings: [], entries: [{ kind: 'shift', status: 'published' }] });
  });
  it('month: uses a status icon beside the shift, and warns when two disagree', () => {
    expect(read(jan({ 5: '07:00 D2<img title="Cancelled">' }))?.entries).toMatchObject([{ code: 'D2', status: 'cancelled' }]);
    expect(read(jan({ 5: `<div title="${TIP('D2', '07:00')}">07:00 D2</div><img title="Cancelled">` }))?.warnings[0]).toContain('two different statuses');
  });
  it('month: a visible "Cancelled" wins and is not part of the code', () => {
    expect(read(jan({ 5: `<div title="${TIP('D2', '07:00')}">07:00 D2 Cancelled</div>` }))).toMatchObject({ entries: [{ code: 'D2', status: 'cancelled' }] });
  });
  it.each(['07:00PMN12', '7:00PMN12', '07:00P N12', '7:00 P N12'])('month: warns that %s may be an evening time', (chip) => {
    expect(read(jan({ 5: chip }))?.warnings[0]).toContain('evening');
  });
  it('month: warns when a chip and its details give different times, and trusts them when they agree', () => {
    expect(read(jan({ 5: `<div title="${TIP('N12', '19:00')}">07:00PMN12</div>` }))?.warnings[0]).toContain('19:00');
    expect(read(jan({ 5: `<div title="${TIP('PMC', '07:00')}">07:00 PMC</div>` }))?.warnings).toEqual([]);
  });
  it.each(['07:00 D2', 'IN 06:52 OUT 15:40'])('month: reports a second shift shown only as an icon beside "%s"', (text) => {
    expect(read(jan({ 5: `${text}<img title="${TIP('E4', '19:00')}">` }))?.warnings).toEqual(['Day 5 has details that could not be read']);
  });
  it('month: ordinary calendar labels are not unread shifts, but other text is', () => {
    expect(read(jan({ 1: "<div>New Year's Day</div><button>Add</button>", 5: '07:00 D2' }))).toMatchObject({ warnings: [], notes: ['Ignored 2 calendar labels'] });
    expect(read(jan({ 1: 'Float pool', 5: '07:00 D2' }))?.warnings).toHaveLength(1);
  });
  it('reports a calendar that failed beside a list that worked, but not a date picker', () => {
    const list = card('My Schedule', row('1/5/2027'), row('1/12/2027'));
    const failed = jan({ 5: '07:00 D2', 7: '07:00 D2' }).replace(/January 2027/g, '01/2027');
    expect(read(failed + list)?.warnings[0]).toContain('Could not tell which month');
    expect(read(jan({}).replace(/January 2027/g, '01/2027') + list)).toMatchObject({ warnings: [], entries: [{}, {}] });
  });

  it('finds nothing on other pages', () => {
    expect(parsePage(doc('<table><tr><th>Date</th><th>Amount</th></tr><tr><td>1/1/2027</td><td>5</td></tr></table>'), TODAY)).toBeNull();
    expect(parsePage(doc(''), TODAY)).toBeNull();
  });
});

describe('typed shifts', () => {
  it('accepts common styles', () => {
    const r = parseText('Jan 5 0700-1930\n1/6/2027, 7p-7:30a N\nWed Jan 7 7:00 AM to 3:30 PM Day\n2027-01-08 19:00 - 07:30\n\nnonsense', TODAY);
    expect(r.entries.map((e) => `${e.date} ${e.start} ${e.end} ${e.code}`)).toEqual([
      '2027-01-05 07:00 19:30 Shift', '2027-01-06 19:00 07:30 N', '2027-01-07 07:00 15:30 Day', '2027-01-08 19:00 07:30 Shift',
    ]);
    expect(r.warnings).toEqual(['Line 6 was not understood']);
    for (const line of ['Jan 5 7a-3p Jan 6 7a-3p', 'Jan 5 7a-11a 3p-7p', 'Jan 5 0700-1930 and Jan 6']) expect(parseText(line, TODAY)).toMatchObject({ entries: [], warnings: [expect.stringContaining('two shifts')] });
    expect(parseText('Jan 5 0700-1930 MAR', TODAY).entries).toHaveLength(1);
    expect(parseText('Jan 5 0700-1930 Jan 6 0700-1930', TODAY)).toMatchObject({ entries: [], warnings: [expect.stringContaining('two shifts')] });
  });
});

import { addDays, makeDate, monthNumber, parseTime } from '../core/time.ts';
import type { DateRange, ParseResult, RawEntry } from '../core/types.ts';
import { classify, splitStatus, statusFrom } from './classify.ts';
import { bodyRows, clean, grids, hintList, hintsNear, hintsOf, joinBroken, linesOf, ownerAt, parentOf, textOf, weekday, type Line } from './dom.ts';

const TITLE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(20\d{2})\b/gi;
/**
 * A clock time. A bare a/p counts only after a one-digit hour ("7:00P"), because
 * "07:00P" is how some sites write activity code P at 07:00.
 */
const T = String.raw`(?:\d{1,2}:\d{2}(?::\d{2})?\s*[ap]\.?m\.?(?![a-z0-9])|(?<!\d)\d:\d{2}[ap](?![a-z0-9])|\d{1,2}:\d{2}(?::\d{2})?)`;
const DASH = String.raw`\s*(?:-|–|—|\bto\b)\s*`;
const CHIP = new RegExp(`^(${T})(?:${DASH}(${T}))?\\s*(.*)$`, 'i');
const PUNCH = new RegExp(String.raw`\b(?:in|out)\b:?\s*${T}`, 'gi');
const timesIn = (s: string) => [...s.matchAll(new RegExp(T, 'gi'))];
const DETAILS = /activity:/i;
/** Ordinary calendar furniture. Only an exact match counts. */
const LABEL = /^(today|add|request|new year'?s (day|eve)|martin luther king,? jr\.? day|mlk day|presidents'? ?day|memorial day|juneteenth|independence day|labor day|columbus day|indigenous peoples'? day|veterans'? day|thanksgiving( day)?|christmas( day| eve)?|easter( sunday)?|holiday)$/i;
const timeOf = (hint: string) => parseTime(new RegExp(String.raw`time:\s*(${T})`, 'i').exec(hint)?.[1] ?? '');
const blank = (s: string) => ' '.repeat(s.length);

interface Month { range: DateRange | null; entries: RawEntry[]; warnings: string[]; punches: number; placeholders: number; labels: number; hasTimes: boolean }

/** Finds the month from the nearest title that agrees with the grid's own weekdays and length. */
function findMonth(grid: Element, firstWeekday: number, lastDay: number): string | null {
  for (let el: Element | null = grid; el; el = parentOf(el)) {
    const fits = new Set<string>();
    for (const { text } of linesOf(el)) {
      if (text.length > 80) continue;
      for (const m of text.matchAll(TITLE)) {
        const month = monthNumber(m[1]!)!, first = new Date(Date.UTC(+m[2]!, month - 1, 1));
        if (first.getUTCDay() === firstWeekday && new Date(Date.UTC(+m[2]!, month, 0)).getUTCDate() === lastDay) fits.add(makeDate(+m[2]!, month, 1)!);
      }
    }
    if (fits.size === 1) return [...fits][0]!;
    if (fits.size > 1) return null; // ambiguous: refuse rather than file shifts under the wrong month
  }
  return null;
}

/** The tooltip that covers an element, if it describes exactly one activity. */
function tooltipScope(el: Element, cell: Element): Element | null {
  for (let e: Element | null = el; e && e !== cell; e = parentOf(e)) {
    if ([...e.attributes].some((a) => (a.value.match(/activity:/gi) ?? []).length === 1)) return e;
  }
  return null;
}

/** Splits a line at each start time, keeping ranges and time-like codes whole. */
function splitChips(line: Line, cell: Element): { text: string; el: Element }[] {
  const starts: number[] = [];
  let prevEnd = -1;
  for (const m of timesIn(line.text)) {
    const isEnd = prevEnd >= 0 && new RegExp(`^${DASH}$`, 'i').test(line.text.slice(prevEnd, m.index));
    const scope = tooltipScope(ownerAt(line, m.index), cell);
    const sameChip = starts.length > 0 && scope !== null && scope === tooltipScope(ownerAt(line, starts.at(-1)!), cell);
    if (!isEnd && !sameChip) starts.push(m.index);
    prevEnd = m.index + m[0].length;
  }
  const lead = line.text.slice(0, starts[0] ?? line.text.length).trim();
  return [
    ...(lead ? [{ text: lead, el: ownerAt(line, 0) }] : []),
    ...starts.map((at, i) => ({ text: line.text.slice(at, starts[i + 1]).trim(), el: ownerAt(line, at) })),
  ];
}

function readCell(cell: Element, day: number, date: string, out: Month) {
  const count = () => out.entries.length + out.punches + out.placeholders + out.labels + out.warnings.length;
  const before = count();
  const lines = joinBroken(linesOf(cell));
  if (lines[0]) lines[0].text = lines[0].text.replace(/^(?:[a-z]{3,9}\s+)?\d{1,2}(?!\d|:)/i, blank);
  const chips = lines.flatMap((l) => {
    l.text = l.text.replace(PUNCH, (p) => { out.punches++; return blank(p); });
    return splitChips(l, cell);
  });
  const timed = chips.filter((c) => CHIP.test(c.text)).length;

  const all = [...new Set(hintList(cell))], used = new Set<string>();
  /** The tooltip that describes one chip, and any other hints around it, such as status icons. */
  const hintsFor = (el: Element, text: string, start: string): { details: string[]; others: string[] } => {
    const chipTimes = timesIn(text).length;
    const own = hintsNear(el, cell, (e) => timesIn(textOf(e)).length <= chipTimes);
    const near = [...new Set(timed === 1 ? [...own, ...all] : own)];
    const code = (h: string) => clean(/activity:\s*(\S+)/i.exec(h)?.[1]);
    // Details with another time and another code belong to a different shift. They stay unused, which is reported.
    let details = near.filter((h) => DETAILS.test(h) && (!timeOf(h) || timeOf(h) === start || (code(h) && text.includes(code(h)))));
    const exact = details.filter((h) => timeOf(h) === start);
    if (details.length > 1 && exact.length) details = exact;
    const others = near.filter((h) => !DETAILS.test(h));
    [...details, ...others].forEach((h) => used.add(h));
    return { details, others };
  };

  for (const { text, el } of chips) {
    const m = CHIP.exec(text), start = m && parseTime(m[1]!);
    if (!m || !start) {
      if (LABEL.test(text.replace(/’/g, "'"))) out.labels++;
      else if (/[a-z0-9]/i.test(text)) out.warnings.push(`Day ${day} has an item that was not understood`);
      continue;
    }
    const { details, others } = hintsFor(el, text, start);
    const shown = splitStatus(clean(m[3]));
    let code = shown.code, end = m[2] ? parseTime(m[2]) : null;
    if (code && !/[a-z0-9]/i.test(code)) {
      if (start === '00:00') out.placeholders++; // "00:00 /" marks a day off
      else out.warnings.push(`Day ${day} has an item that was not understood`);
      continue;
    }
    // A chip's own description decides. Icons around it only fill in what it leaves out.
    const hints = (details.length ? details : others).join('\n');
    const nearby = statusFrom(others.join('\n')), mine = statusFrom(details.join('\n'));
    let status = mine === 'unknown' ? nearby : mine;
    if (mine !== 'unknown' && nearby !== 'unknown' && nearby !== mine) out.warnings.push(`Day ${day} shows two different statuses. Check it`);
    if (shown.status !== 'unknown' && status !== 'cancelled') status = shown.status;
    const told = timeOf(hints);
    if (told && told !== start) out.warnings.push(`Day ${day}: "${text}" does not match the time in its details (${told})`);
    const activity = clean(/activity:\s*(\S+)/i.exec(hints)?.[1]);
    const range = CHIP.exec(code);
    if (range?.[2] && parseTime(range[1]!) === start) end ??= parseTime(range[2]); // "07:00 07:00-19:30"
    else if (timesIn(code).length && code !== activity) out.warnings.push(`Day ${day} has more than one time in an item. Check it`);
    const looksPm = /^[ap]$/i.test(code) ? /^1[0-2]:/.test(start) : /^[ap](?:m[a-z0-9]|\s+\S)/i.test(code) && start >= '01:00' && start < '13:00';
    if (looksPm && !told) out.warnings.push(`Day ${day}: "${text}" could be a morning or an evening time`);
    code ||= activity;
    if (!code) { out.warnings.push(`Day ${day} has a time with no code`); continue; }
    const hours = Number.parseFloat(/hours:\s*([\d.]+)/i.exec(hints)?.[1] ?? '');
    // The code's own description sometimes holds the true range: "0700-8 - 0700-1530".
    const described = [...hints.matchAll(/\b([0-2]\d[0-5]\d)\s*-\s*([0-2]\d[0-5]\d)\b/g)].find((r) => parseTime(r[1]!) === start);
    end ??= described ? parseTime(described[2]!) : null;
    out.entries.push({
      date, code, start, ...(end && { end }), ...(hours > 0 && { hours }),
      kind: classify(code, hints), status,
    });
  }
  if (all.some((h) => DETAILS.test(h) && !used.has(h))) out.warnings.push(`Day ${day} has details that could not be read`);
  else if (count() === before && /\d{1,2}:\d{2}|activity:/i.test(hintsOf(cell))) out.warnings.push(`Day ${day} has details that could not be read`);
}

function readGrid(rows: (Element | null)[][], el: Element, offset: number, width: number, firstCol: number): Month | null {
  const cells = rows.filter((r) => r.length === width).flatMap((r) => r.slice(offset, offset + 7));
  const days = cells.map((c) => Number(/^(?:[a-z]{3,9}\s+)?(\d{1,2})(?!\d|:)/i.exec(c ? linesOf(c)[0]?.text ?? '' : '')?.[1] ?? NaN));
  const first = days.indexOf(1);
  if (first < 0 || first > 6) return null;
  let last = 1;
  while (days[first + last] === last + 1) last++;
  const out: Month = { range: null, entries: [], warnings: [], punches: 0, placeholders: 0, labels: 0, hasTimes: rows.some((r) => r.some((c) => c && (timesIn(textOf(c)).length || DETAILS.test(hintsOf(c))))) };
  const from = last >= 28 ? findMonth(el, (firstCol + first) % 7, last) : null;
  if (!from) { out.warnings.push('Could not tell which month is showing'); return out; }
  out.range = { from, to: addDays(from, last - 1) };
  for (let day = 1; day <= last; day++) readCell(cells[first + day - 1]!, day, addDays(from, day - 1), out);
  return out;
}

/** A month calendar: chips such as "07:00 D2" with details in a tooltip. */
export function parseMonthGrids(doc: Document): ParseResult | null {
  const all = grids(doc);
  const months: Month[] = [];
  all.forEach(({ rows }, index) => {
    for (const [r, row] of rows.entries()) {
      if (row.length < 7 || row.length > 9) continue;
      const names = row.map((c) => weekday(textOf(c)));
      const offset = names.findIndex((_, i) => i + 7 <= names.length && names.slice(i, i + 7).every((d, j) => d >= 0 && d === (names[i]! + j) % 7));
      if (offset < 0) continue;
      const body = bodyRows(all, index, r);
      const m = readGrid(body.rows, body.el, offset, row.length, names[offset]!);
      if (m) months.push(m);
      return;
    }
  });
  if (!months.length) return null;

  if (months.every((m) => !m.range && !m.hasTimes)) return null; // only date pickers

  // A date picker is a month grid too. Empty grids only matter when nothing else was found.
  const full = months.filter((m) => m.entries.length || (m.warnings.length && m.hasTimes));
  const use = (full.length ? full : months.slice(0, 1))
    .filter((m, i, a) => a.findIndex((o) => JSON.stringify([o.range, o.entries]) === JSON.stringify([m.range, m.entries])) === i)
    .sort((a, b) => ((a.range?.from ?? '') < (b.range?.from ?? '') ? -1 : 1));
  const warnings = use.flatMap((m) => m.warnings);
  const contiguous = use.every((m, i) => m.range && (i === 0 || m.range.from === addDays(use[i - 1]!.range!.to, 1)));
  if (new Set(use.map((m) => m.range?.from)).size < use.length) warnings.push('The same month appears twice with different shifts. Check each one');
  const punches = use.reduce((n, m) => n + m.punches, 0), placeholders = use.reduce((n, m) => n + m.placeholders, 0);
  const labels = use.reduce((n, m) => n + m.labels, 0);
  return {
    source: 'Monthly view', entries: use.flatMap((m) => m.entries), warnings,
    range: contiguous ? { from: use[0]!.range!.from, to: use.at(-1)!.range!.to } : null,
    notes: [
      ...(punches ? [`Ignored ${punches} clock punch${punches > 1 ? 'es' : ''}`] : []),
      ...(placeholders ? [`Ignored ${placeholders} day-off marker${placeholders > 1 ? 's' : ''}`] : []),
      ...(labels ? [`Ignored ${labels} calendar label${labels > 1 ? 's' : ''}`] : []),
    ],
  };
}

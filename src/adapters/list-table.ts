import { parseDate, parseTime } from '../core/time.ts';
import type { ParseResult, RawEntry } from '../core/types.ts';
import { classify, splitStatus, statusFrom } from './classify.ts';
import { bodyRows, grids, hintsOf, parentOf, textOf } from './dom.ts';

const HEADERS = {
  date: /^(start )?date$/i,
  code: /^(activity( code)?|code|shift)$/i,
  start: /^((start )?time|start)$/i,
  end: /^(end( time)?|stop( time)?)$/i,
  hours: /^(hours|hrs|length)$/i,
  status: /^status$/i,
} as const;
type Col = keyof typeof HEADERS;
const COLS = Object.keys(HEADERS) as Col[];

const isList = (rows: (Element | null)[][]) => rows.findIndex((r) => {
  const t = r.map(textOf);
  return (['date', 'code', 'start'] as Col[]).every((k) => t.some((x) => HEADERS[k].test(x)));
});
/** Lists of shifts that belong to nobody yet, or to other people. */
const NOT_MINE = /\b(open|available|vacant|unfilled|offered|team|unit|department|staff|coworkers?|swaps?|trades?)\b/i;
const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role=heading],legend';

/** The title just above a table. Stops at any other list, so a neighbour's title is never used. */
function titleOf(table: Element, lists: Element[]): string {
  const caption = table.querySelector('caption');
  if (caption) return textOf(caption);
  for (let e: Element | null = table, i = 0; e && i < 6; e = parentOf(e), i++) {
    for (let s = e.previousElementSibling; s; s = s.previousElementSibling) {
      if (lists.some((l) => l !== table && s!.contains(l))) return '';
      const heading = s.matches(HEADINGS) ? s : [...s.querySelectorAll(HEADINGS)].at(-1);
      const text = textOf(heading ?? s);
      if (heading || (text.length < 60 && (/^my schedule\b/i.test(text) || NOT_MINE.test(text)))) return text;
    }
  }
  return '';
}

/** A schedule list: one row per entry with Date, Code, Time and Hours columns. */
export function parseListTables(doc: Document, today: string): ParseResult | null {
  const all = grids(doc);
  const lists = all.filter((g) => isList(g.rows) >= 0).map((g) => g.el), notes: string[] = [];
  const tables: { entries: RawEntry[]; warnings: string[] }[] = [];
  all.forEach(({ el, rows }, index) => {
    const headerAt = isList(rows);
    if (headerAt < 0) return;
    const title = titleOf(el, lists);
    if (!/^my\b/i.test(title) && NOT_MINE.test(title)) { notes.push(`Left out the list "${title.slice(0, 60)}", because it does not look like your own schedule`); return; }
    const labels = rows[headerAt]!.map(textOf);
    const col = Object.fromEntries(COLS.map((k) => [k, labels.findIndex((l) => HEADERS[k].test(l))])) as Record<Col, number>;
    // A "My Schedule" list shows published schedules only.
    const published = /^my schedule\b/i.test(title);
    const entries: RawEntry[] = [], warnings: string[] = [];
    bodyRows(all, index, headerAt).rows.forEach((cells, i) => {
      const at = (k: Col) => (col[k] < 0 ? '' : textOf(cells[col[k]]));
      const hints = cells.map((c) => (c ? hintsOf(c) : '')).join('\n');
      if (!cells.some((c) => textOf(c)) && !hints.trim()) return;
      const date = parseDate(at('date'), today), start = parseTime(at('start')), shown = splitStatus(at('code')), code = shown.code;
      if (!date && !start && /^(grand )?totals?:?$/i.test(cells.map(textOf).find(Boolean) ?? '')) return;
      if (!date || !start || !code) { warnings.push(`Row ${i + 1} of the list was not understood`); return; }
      // In its own column, "Request denied" is about this row.
      const column = /cancell?ed|denied|declined/i.test(at('status')) ? 'cancelled' : statusFrom(at('status'));
      const stated = [shown.status, column, statusFrom(hints)].find((s) => s !== 'unknown') ?? 'unknown';
      const hours = Number.parseFloat(at('hours')), end = parseTime(at('end'));
      entries.push({
        date, code, start, ...(end && { end }), ...(hours > 0 && { hours }),
        kind: classify(code, hints), status: stated === 'unknown' && published ? 'published' : stated,
      });
    });
    const same = JSON.stringify(entries);
    if ((entries.length || warnings.length) && !tables.some((t) => JSON.stringify(t.entries) === same)) tables.push({ entries, warnings });
  });
  const entries = tables.flatMap((t) => t.entries);
  if (!tables.length && !notes.length) return null;
  const dates = entries.map((e) => e.date).sort();
  return {
    source: 'Schedule list', entries, warnings: tables.flatMap((t) => t.warnings), notes, inferredRange: true,
    // Several tables may leave gaps between them, so the covered dates are not known.
    range: tables.length === 1 && dates.length ? { from: dates[0]!, to: dates.at(-1)! } : null,
  };
}

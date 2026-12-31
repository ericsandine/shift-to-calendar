import { addDays, monthNumber, parseDate, parseTime } from '../core/time.ts';
import type { ParseResult, RawEntry } from '../core/types.ts';
import { classify, statusFrom } from './classify.ts';
import { grids, joinBroken, linesOf, textOf } from './dom.ts';

const HEADING = /^([A-Z][a-z]{2,8})\.? (\d{1,2})(?!\d|:)/;
const ENTRY = /\s-\s+(\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?(?![a-z]))?|[0-2]\d[0-5]\d)\s+(\d{1,2}(?:\.\d+)?)(?![\d:])/gi;
const isHeading = (s: string) => { const m = HEADING.exec(s); return m !== null && monthNumber(m[1]!) !== null; };

/** A printable schedule calendar: "D8 - 07:00 8.00 LAB TECH" under "Mar 01" headings. */
export function parseReport(doc: Document): ParseResult | null {
  const period = /from\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*(?:-|to|through)\s*(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(textOf(doc.body));
  const from = period && parseDate(period[1]!, '2000-01-01');
  const to = period && parseDate(period[2]!, '2000-01-01');
  if (!from || !to) return null;
  const inPeriod = (heading: string) => [from, to].map((near) => parseDate(heading, near)).find((d) => d && d >= from && d <= to) ?? null;

  const withHeadings = grids(doc).filter(({ el }) => linesOf(el).some((l) => isHeading(l.text)));
  const calendars = withHeadings.filter((g) => !withHeadings.some((o) => o !== g && g.el.contains(o.el))); // innermost only
  const entries: RawEntry[] = [], warnings: string[] = [], seen = new Set<string>();

  for (const { rows } of calendars) {
    const current: (string | null)[] = []; // latest date heading in each column
    let width = 0;
    for (const row of rows) {
      const lines = row.map((c) => (c ? joinBroken(linesOf(c)) : []));
      if (lines.some((ls) => ls.some((l) => isHeading(l.text)))) width = row.length;
      else if (width && row.length !== width) {
        if (lines.some((ls) => ls.some((l) => /\d/.test(l.text)))) warnings.push('A row did not line up with its dates');
        continue;
      }
      lines.forEach((ls, c) => ls.forEach(({ text }) => {
        let rest = text;
        if (isHeading(text)) {
          const heading = HEADING.exec(text)![0], date = inPeriod(heading), before = current[c];
          if (date && before && ((Date.parse(date) - Date.parse(before)) / 86_400_000) % 7 !== 0) warnings.push(`${heading} is not in the expected column`);
          current[c] = date;
          if (date) seen.add(date);
          rest = text.slice(heading.length);
        }
        const found = [...rest.matchAll(ENTRY)];
        if (!found.length) {
          if (/\d/.test(rest) && current[c]) warnings.push(`Something on ${current[c]} was not understood`);
          return;
        }
        let used = 0;
        found.forEach((m, i) => {
          // Text before a later entry also holds the previous entry's profile name.
          const lead = rest.slice(used, m.index).trim();
          const code = i === 0 ? lead : lead.split(' ').at(-1)!;
          used = m.index + m[0].length;
          const date = current[c], start = parseTime(m[1]!);
          if (!date || !start || !code) { warnings.push('An entry had no clear date, time or code'); return; }
          const tail = rest.slice(used, found[i + 1]?.index);
          entries.push({ date, code, start, hours: Number(m[2]), kind: classify(code), status: statusFrom(tail) });
        });
        if (/\d{1,2}:\d{2}/.test(rest.slice(used))) warnings.push(`Something on ${current[c]} was not understood`);
      }));
    }
  }
  // A long report can be split into pages. Dates that are not shown are not empty.
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (!seen.has(d)) { if (entries.length) warnings.push('The report shows only part of its period'); break; }
  }
  return entries.length || warnings.length ? { source: 'My Schedule report', entries, range: { from, to }, warnings, notes: [] } : null;
}

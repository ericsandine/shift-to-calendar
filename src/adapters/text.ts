import { parseDate, parseTime } from '../core/time.ts';
import type { ParseResult, RawEntry } from '../core/types.ts';
import { classify } from './classify.ts';

const TIME = String.raw`\d{1,2}(?::?\d{2})?\s*(?:[ap]\.?m?\.?)?`;
const LINE = new RegExp(String.raw`^(.+?)[\s,:]+(${TIME})\s*(?:-|–|—|to)\s*(${TIME})(?:\s+(.*))?$`, 'i');
/** A second time range or date left over on the line. */
const SECOND = new RegExp(String.raw`(?<!\w)${TIME}\s*(?:-|–|—|\bto\b)\s*\d|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b`, 'i');

/** Typed or pasted lines such as "Jan 5 0700-1930". Reads no web page at all. */
export function parseText(text: string, today: string): ParseResult {
  const entries: RawEntry[] = [];
  const warnings: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const m = LINE.exec(line);
    const date = m && parseDate(m[1]!, today);
    const start = m && parseTime(m[2]!);
    const end = m && parseTime(m[3]!);
    if (!date || !start || !end) { warnings.push(`Line ${i + 1} was not understood`); return; }
    const code = m[4]?.trim() || 'Shift';
    if (SECOND.test(code)) { warnings.push(`Line ${i + 1} seems to hold two shifts. Put each on its own line`); return; }
    entries.push({ date, code, start, end, kind: classify(code), status: 'published' });
  });
  return { source: 'Typed shifts', entries, range: null, warnings, notes: [] };
}

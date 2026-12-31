import type { ParseResult } from '../core/types.ts';

/**
 * Picks the most complete of several readings (views on one page, or frames).
 * Anything only another reading has, or could not read, is reported. That also switches removals off.
 */
export function combine(results: ParseResult[]): ParseResult | null {
  const [best, ...rest] = [...results].sort((a, b) => b.entries.length - a.entries.length);
  if (!best) return null;
  const have = new Set(best.entries.map((e) => `${e.date}|${e.start}`));
  const warnings = [...best.warnings], notes = [...best.notes];
  for (const r of rest) {
    const missing = r.entries.filter((e) => !have.has(`${e.date}|${e.start}`));
    if (missing.length) warnings.push(`${missing.length} more item${missing.length > 1 ? 's' : ''} in another part of the page (${r.source.toLowerCase()}) not included: ${[...new Set(missing.map((e) => e.date))].join(', ')}`);
    warnings.push(...r.warnings.map((w) => `In another part of the page (${r.source.toLowerCase()}): ${w}`));
    notes.push(...r.notes);
  }
  return { ...best, warnings: [...new Set(warnings)], notes: [...new Set(notes)] };
}

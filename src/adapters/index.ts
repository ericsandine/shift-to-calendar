import type { ParseResult } from '../core/types.ts';
import { combine } from './combine.ts';
import { parseListTables } from './list-table.ts';
import { parseMonthGrids } from './month-grid.ts';
import { parseReport } from './report.ts';

/** Tries every page reader. Pages are recognised by content, never by URL. */
export function parsePage(doc: Document, today: string): ParseResult | null {
  return combine([parseMonthGrids(doc), parseReport(doc), parseListTables(doc, today)].filter((r) => r !== null));
}

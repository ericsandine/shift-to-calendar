import type { EntryKind, EntryStatus } from '../core/types.ts';

/** Department and profile names contain words like "Education" that say nothing about the shift. */
const ABOUT_PLACE = /(department|profile|job class|unit|facility)\s*:.*?(?=\n|$|\b(?:activity|time|hours)\s*:|\b(?:published|pending)\b)/gi;
/** Links that offer an action, and requests that were turned down. Neither changes the shift. */
const NOT_STATE = /\brequest (?:an? |to |for )?(?:cancel\w*|change|swap|trade|time ?off|day off|leave)\b|\b(?:(?:time|day) ?off |pto |leave |vacation |swap |trade )?requests? (?:was |were |has been )?(?:denied|declined|cancell?ed)\b/gi;
const strip = (s: string) => s.replace(ABOUT_PLACE, ' ').replace(NOT_STATE, ' ');

/** Best-effort type from the code plus any icon or tooltip words. It only decides which rows start ticked. */
export function classify(code: string, hints = ''): EntryKind {
  const t = `${code} ${strip(hints)}`;
  if (/unavail/i.test(t)) return 'unavailable';
  if (/\b(pto|vac(ation)?|sick|hol(iday)?|lve|leave|fmla|bereave\w*|jury)\b|non-?productive|time ?off/i.test(t)) return 'timeoff';
  if (/\b(oc|on-?call|call)\b(?! ?ed\b| off)/i.test(t)) return 'oncall';
  if (/\b(cpr|acls|bls|pals|class|edu\w*|train\w*|mtg|meeting)\b|orient/i.test(t)) return 'class';
  return 'shift';
}

export function statusFrom(text: string): EntryStatus {
  const t = strip(text);
  if (/\bcancell?ed\b|\bcancellation\b|called off|call(ed)?-off|declined|denied|\bremoved\b/i.test(t)) return 'cancelled';
  if (/pending|request|offer|unpublished|not published/i.test(t)) return 'pending';
  return /published/i.test(t) ? 'published' : 'unknown';
}

/** Splits a status word shown beside the code: "D2 Cancelled". */
export function splitStatus(code: string): { code: string; status: EntryStatus } {
  const m = /(?:^|\s+)[([]?(cancell?ed|called[ -]off|declined|denied|pending|unpublished|published)[)\]]?$/i.exec(code);
  return m ? { code: code.slice(0, m.index).trim(), status: statusFrom(m[1]!) } : { code, status: 'unknown' };
}

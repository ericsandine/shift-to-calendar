import { parsePage } from './adapters/index.ts';
import { redactPage } from './capture/redact.ts';
import { todayIn } from './core/time.ts';
import type { ParseResult } from './core/types.ts';

export interface FrameScan {
  result: ParseResult | null;
  /** Redacted structure. Held in memory and shown to the user; never sent anywhere. */
  capture: string;
  /** Frames from another site, which we cannot read without extra permission. */
  blockedFrames: number;
}

/** Runs inside the page, once per click. Reads only; makes no requests and changes nothing. */
export function run(): FrameScan {
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const blockedFrames = [...document.querySelectorAll('iframe,frame')].filter((f) => {
    if (f.clientWidth < 100 || f.clientHeight < 100) return false; // trackers and helpers
    try { return !(f as HTMLIFrameElement).contentDocument; } catch { return true; }
  }).length;
  return { result: parsePage(document, today), capture: redactPage(document.documentElement).slice(0, 3_000_000), blockedFrames };
}

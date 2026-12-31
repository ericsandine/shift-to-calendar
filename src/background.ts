import { combine } from './adapters/combine.ts';
import type { FrameScan } from './scan.ts';
import type { ParseResult } from './core/types.ts';

export interface ScanRecord {
  result: ParseResult | null;
  captures: string[];
  blockedFrames: number;
  error: string | null;
  at: number;
  reviewTab?: number;
}

async function scanTab(tabId: number): Promise<ScanRecord> {
  try {
    const frames = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['scan.js'] });
    const scans = frames.map((f) => f.result as FrameScan | null).filter((r) => r != null);
    return {
      result: combine(scans.map((s) => s.result).filter((r) => r !== null)), captures: scans.map((s) => s.capture),
      blockedFrames: scans.reduce((n, s) => n + s.blockedFrames, 0), error: null, at: Date.now(),
    };
  } catch (e) {
    // Expected on chrome:// pages, the Web Store, and sites blocked by a work policy.
    return { result: null, captures: [], blockedFrames: 0, error: e instanceof Error ? e.message : String(e), at: Date.now() };
  }
}

const scanning = new Set<number>();

async function handleClick(tabId: number | undefined): Promise<void> {
  if (tabId === undefined || scanning.has(tabId)) return; // ignore a double click
  scanning.add(tabId);
  try {
    const scan = await scanTab(tabId);
    const id = crypto.randomUUID();
    const tab = await chrome.tabs.create({ url: 'about:blank' });
    const record = { ...scan, reviewTab: tab.id };
    // Session storage lives in memory and is cleared when Chrome closes.
    const old = Object.entries(await chrome.storage.session.get() as Record<string, ScanRecord>).sort((a, b) => b[1].at - a[1].at);
    await chrome.storage.session.remove(old.slice(4).map(([k]) => k));
    try {
      await chrome.storage.session.set({ [id]: record });
    } catch {
      // Out of room: older page layouts go first, then this one. Shifts matter more.
      for (const [k, v] of old.slice(0, 4)) await chrome.storage.session.set({ [k]: { ...v, captures: [] } });
      await chrome.storage.session.set({ [id]: record }).catch(() => chrome.storage.session.set({ [id]: { ...record, captures: [] } }));
    }
    await chrome.tabs.update(tab.id!, { url: chrome.runtime.getURL(`review.html#${id}`) });
  } finally { scanning.delete(tabId); }
}

chrome.action.onClicked.addListener((tab) => { void handleClick(tab.id); });
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const all = await chrome.storage.session.get() as Record<string, ScanRecord>;
  await chrome.storage.session.remove(Object.keys(all).filter((k) => all[k]!.reviewTab === tabId));
});
// Used by the end-to-end test, which cannot press the toolbar button.
Object.assign(globalThis, { handleClick });

import type { DateRange, Rules } from '../core/types.ts';

export interface Target {
  /** "own" is the calendar we create. "picked" is one of the user's. */
  mode: 'own' | 'picked';
  id?: string;
  name: string;
  /** Marks our events. "1" in our own calendar, otherwise specific to this person. */
  owner: string;
}
/** When a reading of the schedule was last written, so an older tab cannot undo it. */
export type Applied = DateRange & { at: number };
export interface Settings { rules: Rules; title: string; timeZone: string; target: Target; ownId?: string; synced: boolean; previous: Target[]; applied: Applied[] }

export const OWN: Target = { mode: 'own', name: 'Work shifts', owner: '1' };
const defaults = (): Settings => ({ rules: {}, title: 'Work', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, target: OWN, synced: false, previous: [], applied: [] });

export async function load(): Promise<Settings> {
  return { ...defaults(), ...((await chrome.storage.local.get('settings')).settings as Partial<Settings> | undefined) };
}
/** Re-reads before writing, under a lock, so two open tabs cannot erase each other's changes. */
export function update(change: (s: Settings) => void | Promise<void>): Promise<Settings> {
  return navigator.locks.request('settings', async () => {
    const s = await load();
    await change(s);
    await chrome.storage.local.set({ settings: s });
    return s;
  });
}
/** Clears preferences but remembers which calendars hold our events, so they are not duplicated. */
export const forget = () => update((s) => { Object.assign(s, { ...defaults(), target: s.target, ownId: s.ownId, synced: s.synced, previous: s.previous, applied: s.applied }); });

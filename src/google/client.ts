import type { Choice, GEvent, Patch, SyncPlan } from './sync.ts';

const API = 'https://www.googleapis.com/calendar/v3';
const SCOPE = 'https://www.googleapis.com/auth/calendar';
/** Lets us make one calendar and manage only that. */
export const NARROW = [`${SCOPE}.app.created`];
/** Asked for only if the user wants to use one of their own calendars. */
export const WIDE = [...NARROW, `${SCOPE}.calendarlist.readonly`, `${SCOPE}.events`];

export interface Auth {
  token(): Promise<string>;
  /** Forget a token Google rejected, so the next call gets a fresh one. */
  invalidate(token: string): Promise<void>;
}
export interface CalendarInfo { id: string; name: string; primary: boolean }

export class GoogleError extends Error {
  constructor(readonly status: number, readonly reason: string) {
    super(`Google Calendar said ${status}${reason ? ` (${reason})` : ''}`);
  }
}
export const isGone = (e: unknown) => e instanceof GoogleError && (e.status === 404 || e.status === 410);

export class CalendarClient {
  constructor(
    private auth: Auth,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
    private sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.auth.token();
      const res = await this.fetchFn(API + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
      const reason: string = (await res.json().catch(() => null))?.error?.errors?.[0]?.reason ?? '';
      if (res.status === 401 && !refreshed) { refreshed = true; await this.auth.invalidate(token); continue; }
      const retryable = res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason);
      if (retryable && attempt < 4) { await this.sleep(500 * 2 ** attempt); continue; }
      throw new GoogleError(res.status, reason);
    }
  }

  private async pages<T>(path: string, query: Record<string, string>): Promise<T[]> {
    const items: T[] = [];
    let pageToken = '';
    do {
      const page = await this.call<{ items?: T[]; nextPageToken?: string }>('GET', `${path}?${new URLSearchParams({ ...query, ...(pageToken && { pageToken }) })}`);
      items.push(...(page.items ?? []));
      pageToken = page.nextPageToken ?? '';
    } while (pageToken);
    return items;
  }

  /** Calendars the user can add events to, main one first. */
  async calendars(): Promise<CalendarInfo[]> {
    const all = await this.pages<{ id: string; summary: string; summaryOverride?: string; primary?: boolean }>('/users/me/calendarList', { minAccessRole: 'writer', maxResults: '250' });
    return all.map((c) => ({ id: c.id, name: c.summaryOverride ?? c.summary, primary: c.primary ?? false }))
      .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
  }

  async exists(id: string): Promise<boolean> {
    try { await this.call('GET', `/calendars/${encodeURIComponent(id)}`); return true; } catch (e) { if (isGone(e)) return false; throw e; }
  }
  async create(timeZone: string): Promise<string> {
    return (await this.call<{ id: string }>('POST', '/calendars', { summary: 'Work shifts', timeZone })).id;
  }

  events(calendarId: string, timeMin: Date, timeMax: Date): Promise<GEvent[]> {
    return this.pages(`/calendars/${encodeURIComponent(calendarId)}/events`, { singleEvents: 'true', maxResults: '2500', timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString() });
  }

  /** Writes a plan. `onStep` reports progress, so a failure can say how far it got. Safe to run again. */
  async apply(calendarId: string, plan: SyncPlan, choices: ReadonlyMap<string, Choice>, moved: { calendarId: string; events: GEvent[] }[], onStep: (done: number) => void): Promise<void> {
    const base = (id: string) => `/calendars/${encodeURIComponent(id)}/events`;
    // PATCH keeps reminders, notes and colours the user added. It also merges, so an all-day date must be cleared.
    const timed = (t: GEvent['start'] | undefined) => t && { ...t, date: null };
    const patch = (id: string, body: Patch) => this.call('PATCH', `${base(calendarId)}/${encodeURIComponent(id)}`, { ...body, ...(body.start && { start: timed(body.start), end: timed(body.end) }) });
    const drop = async (cal: string, id: string) => { try { await this.call('DELETE', `${base(cal)}/${encodeURIComponent(id)}`); } catch (e) { if (!isGone(e)) throw e; } };
    let done = 0;
    let failed: GoogleError | null = null;
    /** One event Google rejects must not hold up the rest. Lost access or connection stops everything. */
    const step = async (work: Promise<unknown>) => {
      try { await work; onStep(++done); } catch (e) {
        if (!(e instanceof GoogleError) || e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500) throw e;
        failed ??= e;
      }
    };

    for (const u of plan.update) await step(patch(u.old.id, u.patch));
    for (const { event } of plan.insert) await step(this.insert(base(calendarId), event, patch));
    for (const m of plan.matches) {
      const choice = choices.get(m.shift.key);
      if (choice === 'mine') await step(patch(m.old.id, m.patch));
      if (choice === 'add') await step(this.insert(base(calendarId), m.event, patch));
    }
    if (failed) throw failed; // remove nothing until everything is safely written
    for (const r of plan.remove) await step(drop(calendarId, r.old.id));
    // Last, so a shift is never missing from both calendars.
    for (const m of moved) for (const e of m.events) await step(drop(m.calendarId, e.id));
    if (failed) throw failed;
  }

  private async insert(path: string, event: GEvent, patch: (id: string, body: Patch) => Promise<unknown>) {
    try {
      await this.call('POST', path, event);
    } catch (err) {
      if (!(err instanceof GoogleError) || err.status !== 409) throw err;
      // The ID was used before, usually by an event since deleted. Bring it back with today's details.
      const { id, ...body } = event;
      try { await patch(id, body); } catch (e) { if (!isGone(e)) throw e; await this.call('PUT', `${path}/${id}`, event); }
    }
  }
}

/** Chrome's own Google sign-in. `mode` is read on every call, so access can widen when the user asks. */
export function chromeAuth(mode: { wide: boolean; interactive: boolean }): Auth {
  return {
    async token() {
      const scopes = mode.wide ? WIDE : NARROW;
      const r = await chrome.identity.getAuthToken({ interactive: mode.interactive, scopes });
      if (!r.token) throw new Error('Google sign-in was not completed');
      if (r.grantedScopes && !scopes.every((s) => r.grantedScopes!.includes(s))) {
        await chrome.identity.removeCachedAuthToken({ token: r.token });
        throw new Error('Google sign-in was not completed: some boxes were left unticked');
      }
      return r.token;
    },
    async invalidate(token) { await chrome.identity.removeCachedAuthToken({ token }); },
  };
}

/** An error whose message is already written for the user. */
export class PlainError extends Error {}

/** Plain instructions in place of raw API errors. */
export function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (e instanceof PlainError) return text;
  if (e instanceof GoogleError) {
    if (e.status === 403) return 'Google did not allow that. You may not have permission to change this calendar. Choose another one and try again.';
    if (e.status === 404 || e.status === 410) return 'That calendar could not be found. Choose another one and try again.';
    return `Google Calendar is not answering properly. Nothing is lost: wait a minute and try again. (${text})`;
  }
  if (/failed to fetch|network/i.test(text)) return 'You seem to be offline. Check your connection and try again.';
  if (/unticked/.test(text)) return 'Google needs every box ticked on its permission screen. Try again and tick them all.';
  if (/sign-in|not approve|denied|cancel|oauth|grant/i.test(text)) return `Google sign-in did not finish. Try again and choose Allow. (${text})`;
  return text;
}

/**
 * Stable ID for a shift. Hex is a subset of the characters Google Calendar
 * allows in event IDs (a-v, 0-9), so the same value works for .ics and the API.
 */
export async function shiftId(key: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`shift-to-calendar:v1:${key}`));
  return [...new Uint8Array(bytes)].slice(0, 20).map((b) => b.toString(16).padStart(2, '0')).join('');
}

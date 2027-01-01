/** The Today page's requests, written once for whoever asks. */
import { editorFetch } from './editor-fetch';
import { readJson, refusalError } from './hub-request';
import type { DayGlance, DayOverview } from './day-overview';
import type { OverviewDay, OverviewEvent } from './day-overview-rules';

export type { DayGlance, DayOverview, OverviewDay, OverviewEvent };

async function getJson<T>(url: string, fallback: string): Promise<T> {
  const res = await editorFetch(url);
  const json = await readJson(res);
  if (!res.ok) throw refusalError(json, res.status, fallback);
  return json as T;
}

export function loadDayOverview(day: OverviewDay, fallback: string): Promise<DayOverview> {
  return getJson(`/api/today${day === 'tomorrow' ? '?day=tomorrow' : ''}`, fallback);
}

export function loadDayGlance(): Promise<DayGlance> {
  return getJson('/api/today?part=more', '');
}

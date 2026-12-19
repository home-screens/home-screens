/**
 * The one door for server-side ESPN requests.
 *
 * ESPN serves the same paths from two hosts. From some countries the usual
 * one answers 403 at the edge while the other still works, so a 403 is asked
 * once more on the second host before it counts as a failure.
 */
import { fetchWithTimeout } from './api-utils';
import { ESPN_SITE_API } from './espn';

/** The second host for every `ESPN_SITE_API` path. */
const ESPN_WEB_API = 'https://site.web.api.espn.com/apis';

export async function fetchEspn(url: string): Promise<Response> {
  const res = await fetchWithTimeout(url);
  if (res.status !== 403 || !url.startsWith(`${ESPN_SITE_API}/`)) return res;
  return fetchWithTimeout(ESPN_WEB_API + url.slice(ESPN_SITE_API.length));
}

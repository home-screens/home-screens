import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchWithTimeout = vi.fn();
vi.mock('../api-utils', () => ({ fetchWithTimeout: (...args: unknown[]) => fetchWithTimeout(...args) }));

const { fetchEspn } = await import('../espn-fetch');

const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?limit=5';

describe('fetchEspn', () => {
  beforeEach(() => fetchWithTimeout.mockReset());

  it('asks the usual host once when it answers', async () => {
    fetchWithTimeout.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const res = await fetchEspn(SCOREBOARD);
    expect(res.status).toBe(200);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
    expect(fetchWithTimeout).toHaveBeenCalledWith(SCOREBOARD);
  });

  it('asks the second host for the same path after a 403', async () => {
    fetchWithTimeout
      .mockResolvedValueOnce(new Response('Access Denied', { status: 403 }))
      .mockResolvedValueOnce(new Response('{"events":[]}', { status: 200 }));
    const res = await fetchEspn(SCOREBOARD);
    expect(res.status).toBe(200);
    expect(fetchWithTimeout).toHaveBeenLastCalledWith(
      'https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?limit=5',
    );
  });

  it('returns the second host answer when both refuse', async () => {
    fetchWithTimeout.mockResolvedValue(new Response('Access Denied', { status: 403 }));
    const res = await fetchEspn(SCOREBOARD);
    expect(res.status).toBe(403);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(2);
  });

  it('does not try again for other failures', async () => {
    fetchWithTimeout.mockResolvedValueOnce(new Response('', { status: 404 }));
    const res = await fetchEspn(SCOREBOARD);
    expect(res.status).toBe(404);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  });
});

import { describe, it, expect, vi } from 'vitest';
import { createRemoteService, type ServiceFetch } from '../remote-service';

const DEVICE_CODE = `hsd_${'d'.repeat(40)}`;
const HUB_KEY = `hsk_${'k'.repeat(40)}`;

const STARTED = {
  deviceCode: DEVICE_CODE,
  userCode: 'ABCD-2345',
  verificationUri: 'https://account.example/link',
  verificationUriComplete: 'https://account.example/link?code=ABCD-2345',
  expiresIn: 1800,
  interval: 5,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** A service that answers every request with `answer` and keeps what it was asked. */
function serviceAnswering(answer: () => Response | Promise<Response>) {
  const fetchImpl = vi.fn<ServiceFetch>(async () => answer());
  return { service: createRemoteService('https://api.example', fetchImpl), fetchImpl };
}

describe('asking the remote access service for a code', () => {
  it('posts the hub name and reads the code, the pace and the website', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json(STARTED));
    expect(await service.startLink('Kitchen')).toEqual({
      ok: true, deviceCode: DEVICE_CODE, userCode: 'ABCD-2345', website: 'https://account.example', expiresIn: 1800, interval: 5,
    });
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/v1/link/start', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Kitchen' }),
    });
  });

  it('names no website when the answer names none worth opening', async () => {
    for (const verificationUri of [undefined, 'javascript:alert(1)', 'account.example/link', 7]) {
      const { service } = serviceAnswering(() => json({ ...STARTED, verificationUri }));
      expect(await service.startLink('Kitchen')).toMatchObject({ ok: true, website: null });
    }
  });

  it('keeps the pace and the lifetime within sense', async () => {
    const { service } = serviceAnswering(() => json({ ...STARTED, interval: 0, expiresIn: 10_000_000 }));
    expect(await service.startLink('Kitchen')).toMatchObject({ interval: 1, expiresIn: 86_400 });
    const slow = serviceAnswering(() => json({ ...STARTED, interval: 9_999 }));
    expect(await slow.service.startLink('Kitchen')).toMatchObject({ interval: 120 });
  });

  it.each([
    ['a long code that is not one', { deviceCode: 'nope' }],
    ['a code a person could not type', { userCode: 'abcd-2345' }],
    ['a code with letters the service never uses', { userCode: 'ABCD-0O1I' }],
    ['no pace', { interval: 'soon' }],
    ['no lifetime', { expiresIn: null }],
  ])('treats %s as no answer', async (_name, over) => {
    const { service } = serviceAnswering(() => json({ ...STARTED, ...over }));
    expect(await service.startLink('Kitchen')).toEqual({ ok: false, reason: 'unreachable' });
  });
});

describe('telling a refusal from a service that is not there', () => {
  it('reads the service saying no', async () => {
    const { service } = serviceAnswering(() => json({ error: { code: 'request.tooMany', message: 'Slow down.' } }, 429));
    expect(await service.startLink('Kitchen')).toEqual({ ok: false, reason: 'refused', status: 429, code: 'request.tooMany' });
  });

  it.each([
    ['a failing fetch', () => { throw new TypeError('fetch failed'); }],
    ['a broken service', () => json({ error: { code: 'server.broken' } }, 500)],
    ["a gateway's error page", () => new Response('<html>Bad gateway</html>', { status: 502 })],
    ['a no with no reason', () => json({ nope: true }, 404)],
    ['a yes that is not JSON', () => new Response('ok', { status: 200 })],
    ['a yes that is a list', () => json([1, 2])],
  ])('treats %s as unreachable', async (_name, answer) => {
    const { service } = serviceAnswering(answer as () => Response);
    expect(await service.startLink('Kitchen')).toEqual({ ok: false, reason: 'unreachable' });
    expect(await service.pollLink(DEVICE_CODE)).toEqual({ ok: false, reason: 'unreachable' });
    expect(await service.hubStanding(HUB_KEY)).toEqual({ ok: false, reason: 'unreachable' });
    expect(await service.unlink(HUB_KEY)).toEqual({ ok: false, reason: 'unreachable' });
  });
});

describe('asking whether the website has said yes', () => {
  it('sends the long code in the body and nowhere else', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json({ status: 'pending', interval: 5 }));
    expect(await service.pollLink(DEVICE_CODE)).toEqual({ ok: true, status: 'pending', interval: 5 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.example/v1/link/poll');
    expect(init.body).toBe(JSON.stringify({ deviceCode: DEVICE_CODE }));
    expect(JSON.stringify(init.headers)).not.toContain(DEVICE_CODE);
  });

  it('reads each answer the service gives', async () => {
    const answers: Array<[unknown, unknown]> = [
      [{ status: 'slowDown', interval: 10 }, { ok: true, status: 'slowDown', interval: 10 }],
      [{ status: 'expired' }, { ok: true, status: 'expired' }],
      [{ status: 'refused' }, { ok: true, status: 'refused' }],
      [{ status: 'linked', hubKey: HUB_KEY }, { ok: true, status: 'linked', hubKey: HUB_KEY }],
    ];
    for (const [body, read] of answers) {
      const { service } = serviceAnswering(() => json(body));
      expect(await service.pollLink(DEVICE_CODE)).toEqual(read);
    }
  });

  it.each([
    [{ status: 'linked' }],
    [{ status: 'linked', hubKey: 'not a key' }],
    [{ status: 'pending' }],
    [{ status: 'surprise' }],
    [{}],
  ])('treats %j as no answer', async (body) => {
    const { service } = serviceAnswering(() => json(body));
    expect(await service.pollLink(DEVICE_CODE)).toEqual({ ok: false, reason: 'unreachable' });
  });
});

describe('a linked hub', () => {
  const STANDING = {
    label: 'Kitchen', subscribed: true, name: 'smith', address: 'https://smith.example', setUp: false,
    link: { connected: false }, next: 'setUp', website: 'https://account.example',
  };

  it('asks where it stands with its key as the bearer', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json(STANDING));
    expect(await service.hubStanding(HUB_KEY)).toEqual({
      ok: true, subscribed: true, address: 'https://smith.example', next: 'setUp', website: 'https://account.example',
    });
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/v1/hub', {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${HUB_KEY}` },
    });
  });

  it('reads no address and no website when those are not addresses', async () => {
    const { service } = serviceAnswering(() => json({ ...STANDING, address: null, website: 'ftp://x', next: 'chooseAddress' }));
    expect(await service.hubStanding(HUB_KEY)).toMatchObject({ address: null, website: null, next: 'chooseAddress' });
  });

  it('treats a next step it has never heard of as no answer', async () => {
    const { service } = serviceAnswering(() => json({ ...STANDING, next: 'dance' }));
    expect(await service.hubStanding(HUB_KEY)).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('hears that the service no longer knows its key', async () => {
    const { service } = serviceAnswering(() => json({ error: { code: 'hub.notRecognised', message: 'No.' } }, 401));
    expect(await service.hubStanding(HUB_KEY)).toEqual({ ok: false, reason: 'refused', status: 401, code: 'hub.notRecognised' });
    expect(await service.unlink(HUB_KEY)).toEqual({ ok: false, reason: 'refused', status: 401, code: 'hub.notRecognised' });
  });

  it('unlinks with its key', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json({ linked: false }));
    expect(await service.unlink(HUB_KEY)).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/v1/hub/unlink', {
      method: 'POST',
      headers: { Accept: 'application/json', Authorization: `Bearer ${HUB_KEY}` },
    });
  });
});

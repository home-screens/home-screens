import { describe, it, expect, vi } from 'vitest';
import { createRemoteService, type ServiceFetch } from '../remote-service';
import { RELAY_AUTHORITY } from './helpers/remote-access-rig';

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
      ok: true, label: 'Kitchen', subscribed: true, address: 'https://smith.example', next: 'setUp', setUp: false, website: 'https://account.example', nextUrl: null, helper: null, renewCertificateAt: null,
    });
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/v1/hub', {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${HUB_KEY}` },
    });
  });

  it('says what the family calls it now, and hears the name the service keeps', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json({ label: 'The Smiths' }));
    expect(await service.rename(HUB_KEY, 'The Smiths!')).toEqual({ ok: true, label: 'The Smiths' });
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/v1/hub/label', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${HUB_KEY}` },
      body: JSON.stringify({ label: 'The Smiths!' }),
    });
    for (const odd of [{}, { label: '' }, { label: 7 }]) {
      expect(await serviceAnswering(() => json(odd)).service.rename(HUB_KEY, 'x')).toEqual({ ok: false, reason: 'unreachable' });
    }
    expect((await serviceAnswering(() => json({ ...STANDING, label: 7 })).service.hubStanding(HUB_KEY))).toMatchObject({ label: null });
  });

  it('keeps only where an address is, never a path or a question after it', async () => {
    const { service } = serviceAnswering(() => json({ ...STANDING, address: 'http://192.168.1.1/cgi-bin/reboot?x=#y' }));
    expect(await service.hubStanding(HUB_KEY)).toMatchObject({ address: 'http://192.168.1.1' });
    const setUp = serviceAnswering(() => json({ name: 'smith', address: 'https://smith.example/api/system/reboot?now=1', connector: { kind: 'cloudflared', token: `eyJ${'s'.repeat(60)}` } }));
    expect(await setUp.service.setUp(HUB_KEY)).toMatchObject({ ok: true, address: 'https://smith.example' });
  });

  it('keeps the page for the next step only when it is on the website itself', async () => {
    const nextUrlFor = async (nextUrl: unknown, website: unknown = 'https://account.example') => {
      const { service } = serviceAnswering(() => json({ ...STANDING, website, nextUrl }));
      const answer = await service.hubStanding(HUB_KEY);
      return answer.ok ? answer.nextUrl : 'failed';
    };
    expect(await nextUrlFor('https://account.example/address?hub=abc')).toBe('https://account.example/address?hub=abc');
    expect(await nextUrlFor('https://account.example/plan')).toBe('https://account.example/plan');
    expect(await nextUrlFor(null)).toBeNull();
    expect(await nextUrlFor(undefined)).toBeNull();
    expect(await nextUrlFor('/plan')).toBeNull();
    expect(await nextUrlFor('https://elsewhere.example/plan')).toBeNull();
    expect(await nextUrlFor('https://account.example.elsewhere.example/plan')).toBeNull();
    expect(await nextUrlFor('https://account.example@elsewhere.example/plan')).toBeNull();
    expect(await nextUrlFor('https://user:pw@account.example/plan')).toBeNull();
    expect(await nextUrlFor('http://account.example/plan')).toBeNull();
    expect(await nextUrlFor('javascript:alert(1)')).toBeNull();
    expect(await nextUrlFor(`https://account.example/${'a'.repeat(600)}`)).toBeNull();
    expect(await nextUrlFor('https://account.example/plan', 'ftp://x')).toBeNull();
  });

  it('gives a code up, and says whether it was still waiting', async () => {
    const yes = serviceAnswering(() => json({ cancelled: true }));
    expect(await yes.service.cancelLink(DEVICE_CODE)).toEqual({ ok: true, cancelled: true });
    expect(yes.fetchImpl).toHaveBeenCalledWith('https://api.example/v1/link/cancel', expect.objectContaining({ method: 'POST', body: JSON.stringify({ deviceCode: DEVICE_CODE }) }));
    const no = serviceAnswering(() => json({ cancelled: 'yes' }));
    expect(await no.service.cancelLink(DEVICE_CODE)).toEqual({ ok: true, cancelled: false });
  });

  it('reads the oldest helper that keeps working and the day older ones stop, and nothing that is not both', async () => {
    const standingWith = async (helper: unknown) => {
      const { service } = serviceAnswering(() => json({ ...STANDING, helper }));
      const answer = await service.hubStanding(HUB_KEY);
      return answer.ok ? answer.helper : 'failed';
    };
    expect(await standingWith({ oldest: '2027.1.0', until: '2027-02-02' })).toEqual({ oldest: '2027.1.0', until: '2027-02-02' });
    expect(await standingWith(undefined)).toBeNull();
    expect(await standingWith(null)).toBeNull();
    expect(await standingWith('2027.1.0')).toBeNull();
    expect(await standingWith({ oldest: '2027.1.0' })).toBeNull();
    expect(await standingWith({ oldest: 'newest', until: '2027-02-02' })).toBeNull();
    expect(await standingWith({ oldest: '2027.1.0', until: 'soon' })).toBeNull();
    expect(await standingWith({ oldest: '2027.1.0', until: '2027-13-45' })).toBeNull();
    expect(await standingWith({ oldest: '2027.1.0', until: '<b>2027-02-02</b>' })).toBeNull();
  });

  it('reads no address and no website when those are not addresses', async () => {
    const { service } = serviceAnswering(() => json({ ...STANDING, address: null, website: 'ftp://x', next: 'chooseAddress' }));
    expect(await service.hubStanding(HUB_KEY)).toMatchObject({ address: null, website: null, next: 'chooseAddress' });
  });

  it('reads a next step it has never heard of as one for a newer Home Screens, and the rest of the answer with it', async () => {
    const { service } = serviceAnswering(() => json({ ...STANDING, next: 'dance' }));
    expect(await service.hubStanding(HUB_KEY)).toMatchObject({ ok: true, subscribed: true, next: 'other', address: 'https://smith.example' });
  });

  it('treats a next step that is not a word, or is missing, as no answer', async () => {
    for (const next of [7, undefined, { step: 'setUp' }]) {
      const { service } = serviceAnswering(() => json({ ...STANDING, next }));
      expect(await service.hubStanding(HUB_KEY)).toEqual({ ok: false, reason: 'unreachable' });
    }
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

  it('tells the service the address was closed from here, with its key', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json({ setUp: false, link: 'none' }));
    expect(await service.cutOff(HUB_KEY)).toEqual({ ok: true });
    // Closing a line is several steps on the service's side, so it is given longer than a question.
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/v1/hub/cut-off', {
      method: 'POST',
      headers: { Accept: 'application/json', Authorization: `Bearer ${HUB_KEY}` },
      timeoutMs: 30_000,
    });
    const { service: busy } = serviceAnswering(() => json({ error: { code: 'request.tooMany', message: 'Slow down.' } }, 429));
    expect(await busy.cutOff(HUB_KEY)).toEqual({ ok: false, reason: 'refused', status: 429, code: 'request.tooMany' });
  });

  it('reads whether the service holds a line for it, and takes silence for yes', async () => {
    const held = serviceAnswering(() => json({ ...STANDING, setUp: true, next: null }));
    expect(await held.service.hubStanding(HUB_KEY)).toMatchObject({ setUp: true });
    const { setUp: _setUp, ...silent } = STANDING;
    expect(await serviceAnswering(() => json(silent)).service.hubStanding(HUB_KEY)).toMatchObject({ setUp: true });
  });
});

describe('asking the service to open the address', () => {
  const SECRET = `eyJhIjoi${'A1b2C3d4'.repeat(12)}`;
  const SET_UP = { name: 'smith', address: 'https://smith.example', connector: { kind: 'cloudflared', token: SECRET } };

  it('asks with its key and reads the address and the secret', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json(SET_UP));
    expect(await service.setUp(HUB_KEY)).toEqual({ ok: true, address: 'https://smith.example', connector: { kind: 'cloudflared', token: SECRET } });
    // It says which helpers it can run, and waits half a minute: making a line is several steps.
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/v1/hub/set-up', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${HUB_KEY}` },
      body: JSON.stringify({ connectors: ['cloudflared'] }),
      timeoutMs: 30_000,
    });
  });

  it('says it can run the relay helper too where it can, and which address it holds a certificate for', async () => {
    const fetchImpl = vi.fn(async () => json({ ...SET_UP, connector: { kind: 'frp', join: 'join.us-1.relay.example', host: 'smith.example', hub: 'hub-12345', passes: { '203.0.113.1': `v1.${'a'.repeat(20)}.${'b'.repeat(20)}` }, relayAuthority: RELAY_AUTHORITY, passUntil: 5 } }));
    const service = createRemoteService('https://api.example', fetchImpl, ['cloudflared', 'frp']);
    expect(await service.setUp(HUB_KEY, 'smith.example')).toMatchObject({ ok: true, connector: { kind: 'frp', host: 'smith.example' } });
    expect(JSON.parse(String((fetchImpl.mock.calls as unknown as [string, { body: string }][])[0][1].body))).toEqual({ connectors: ['cloudflared', 'frp'], certificateFor: 'smith.example' });
    await service.setUp(HUB_KEY, null, true);
    expect(JSON.parse(String((fetchImpl.mock.calls as unknown as [string, { body: string }][])[1][1].body))).toEqual({ connectors: ['cloudflared'] });
    // The same answer on a computer with no relay helper is a service ahead of it.
    expect(await createRemoteService('https://api.example', fetchImpl).setUp(HUB_KEY)).toEqual({ ok: false, reason: 'updateNeeded' });
  });

  it.each([
    ['still being made', { state: 'working', askAgainInMs: 5000 }, { ok: true, state: 'working', askAgainInMs: 5000 }],
    ['told to wait far too long', { state: 'working', askAgainInMs: 9e9 }, { ok: true, state: 'working', askAgainInMs: 120_000 }],
    ['something that is not a certificate', { state: 'ready', host: 'smith.example', chain: 'ssl_certificate /etc/passwd' }, { ok: false, reason: 'unreachable' }],
    ['a word it does not know', { state: 'later' }, { ok: false, reason: 'unreachable' }],
  ])('reads how a certificate is coming on: %s', async (_name, body, read) => {
    expect(await serviceAnswering(() => json(body)).service.certificate(HUB_KEY, 'csr')).toEqual(read);
  });

  it('gives an ordinary question no longer wait of its own', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json({ linked: false }));
    await service.unlink(HUB_KEY);
    expect(fetchImpl.mock.calls[0][1]).not.toHaveProperty('timeoutMs');
  });

  it('says this Home Screens needs an update when the helper handed over is of a kind it does not run', async () => {
    const body = { ...SET_UP, connector: { kind: 'other', token: SECRET } };
    expect(await serviceAnswering(() => json(body)).service.setUp(HUB_KEY)).toEqual({ ok: false, reason: 'updateNeeded' });
    expect(await serviceAnswering(() => json(body)).service.rotate(HUB_KEY)).toEqual({ ok: false, reason: 'updateNeeded' });
  });

  it('hears the service say it has nothing this release can run', async () => {
    const { service } = serviceAnswering(() => json({ error: { code: 'hub.updateNeeded', message: 'Update first.' } }, 409));
    expect(await service.setUp(HUB_KEY)).toEqual({ ok: false, reason: 'refused', status: 409, code: 'hub.updateNeeded' });
  });

  it('asks for a new secret the same way', async () => {
    const { service, fetchImpl } = serviceAnswering(() => json({ connector: { kind: 'cloudflared', token: SECRET } }));
    expect(await service.rotate(HUB_KEY)).toEqual({ ok: true, connector: { kind: 'cloudflared', token: SECRET } });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.example/v1/hub/rotate');
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ timeoutMs: 30_000 });
  });

  it.each([
    ['no secret', { ...SET_UP, connector: { kind: 'cloudflared' } }],
    ['a secret with a space in it, which could be read as two things', { ...SET_UP, connector: { kind: 'cloudflared', token: `${SECRET} --url http://x` } }],
    ['a secret that starts like an option', { ...SET_UP, connector: { kind: 'cloudflared', token: ' --hello-world' } }],
    ['a secret with a line break', { ...SET_UP, connector: { kind: 'cloudflared', token: `${SECRET}\nmore` } }],
    ['no helper named', { name: 'smith', address: 'https://smith.example' }],
  ])('takes %s for no answer', async (_name, body) => {
    expect(await serviceAnswering(() => json(body)).service.setUp(HUB_KEY)).toEqual({ ok: false, reason: 'unreachable' });
    expect(await serviceAnswering(() => json(body)).service.rotate(HUB_KEY)).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('reads no address when that is not an address, and still keeps the secret', async () => {
    const { service } = serviceAnswering(() => json({ ...SET_UP, address: 'javascript:alert(1)' }));
    expect(await service.setUp(HUB_KEY)).toEqual({ ok: true, address: null, connector: { kind: 'cloudflared', token: SECRET } });
  });

  it.each([
    [409, 'hub.alreadySetUp'], [409, 'hub.notSetUp'], [409, 'hub.busy'], [402, 'subscription.needed'], [409, 'address.needed'], [429, 'request.tooMany'], [401, 'hub.notRecognised'],
  ])('hears the service saying no (%i %s)', async (status, code) => {
    const { service } = serviceAnswering(() => json({ error: { code, message: 'No.' } }, status));
    expect(await service.setUp(HUB_KEY)).toEqual({ ok: false, reason: 'refused', status, code });
    expect(await service.rotate(HUB_KEY)).toEqual({ ok: false, reason: 'refused', status, code });
  });

  it('takes the service being unable just now for not being reached', async () => {
    const { service } = serviceAnswering(() => json({ error: { code: 'service.unavailable', message: 'Later.' } }, 503));
    expect(await service.setUp(HUB_KEY)).toEqual({ ok: false, reason: 'unreachable' });
  });
});

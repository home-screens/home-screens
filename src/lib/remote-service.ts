/**
 * The hub's side of the remote access service's API: asking for a code,
 * asking whether the website has said yes, reading where a linked hub
 * stands, making and closing its line, and unlinking.
 *
 * Every answer is checked before it is believed, since the hub acts on it: a
 * code that does not look like a code or a key that does not look like a key
 * is a service that did not answer. Nothing here logs, and the two secrets
 * that pass through (the long code and the hub key) leave only as return
 * values.
 *
 * The fetch is handed in, so tests stand a made-up service
 * behind it and the real one adds its own deadline.
 */

import { isHostName, readConnector, type Connector, type ConnectorKind } from './remote-connector';

/**
 * `timeoutMs` is how long this one ask may take when it is not the usual
 * few seconds: making or closing a line is several steps on the service's
 * side. Whoever hands the fetch in keeps to it.
 */
export type ServiceFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number; signal?: AbortSignal }) => Promise<Response>;

/** How long the hub waits for the service to make a line, hand over a new secret for it, or close it. */
const LINE_CALL_TIMEOUT_MS = 30_000;

/** The service could not be asked, or answered something that is not an answer. */
export interface ServiceUnreachable {
  ok: false;
  reason: 'unreachable';
}

/** The service answered no. `code` is its own name for why (`request.tooMany`, `hub.notRecognised`). */
export interface ServiceRefused {
  ok: false;
  reason: 'refused';
  status: number;
  code: string;
}

export type ServiceFailure = ServiceUnreachable | ServiceRefused;

/**
 * The service answered with something this release does not know how to use
 * (a helper of another kind). Asking again would get the same answer, so
 * nothing is tried again: this Home Screens needs an update.
 */
export interface ServiceNeedsNewerHub {
  ok: false;
  reason: 'updateNeeded';
}

export interface LinkStarted {
  ok: true;
  deviceCode: string;
  userCode: string;
  /** The website's own origin, read from the page it names for typing the code; null when it names none. */
  website: string | null;
  /** Seconds until the code stops working. */
  expiresIn: number;
  /** Seconds to leave between asks. */
  interval: number;
}

export type LinkPoll =
  | { ok: true; status: 'pending'; interval: number }
  /** Asked again too soon: wait the longer `interval` from now on. */
  | { ok: true; status: 'slowDown'; interval: number }
  | { ok: true; status: 'expired' }
  | { ok: true; status: 'refused' }
  | { ok: true; status: 'linked'; hubKey: string };

/** The one thing between a linked hub and working, as the service names it. */
export type ServiceNextStep = 'subscribe' | 'chooseAddress' | 'setUp' | null;

/** `other` is a step this release has no name for: the service is ahead of it, and this Home Screens needs an update. */
export type HeardNextStep = ServiceNextStep | 'other';

export interface HubStanding {
  ok: true;
  /** What the service calls this hub, on the website and in its emails. Absent or null when it did not say. */
  label?: string | null;
  subscribed: boolean;
  /** The family's address, `https://smith.example`, once they have chosen one. */
  address: string | null;
  next: HeardNextStep;
  /** The service holds a line for this hub. False once it has closed the address. */
  setUp: boolean;
  /** The website's own origin. */
  website: string | null;
  /** The website's page for what is next (its plan page, its address page), or null. Always on `website`. */
  nextUrl: string | null;
  /**
   * The oldest helper the service says will keep working and the day older
   * ones stop (`2027-02-02`), or null when it names none.
   */
  helper: { oldest: string; until: string } | null;
  /** When a hub on relays should ask for its certificate again. Null for any other. */
  renewCertificateAt: number | null;
}

/** The line is made. `connector` is what the helper connects with, handed over once. */
export interface LineSetUp {
  ok: true;
  /** The family's address, `https://smith.example`. */
  address: string | null;
  connector: Connector;
}

/** How a certificate asked for is coming on. */
export type CertificateAnswer =
  | { ok: true; state: 'working'; askAgainInMs: number }
  | { ok: true; state: 'ready'; host: string; chain: string };

/** Something new to connect with for the line the service already holds. */
export interface LineRotated {
  ok: true;
  connector: Connector;
}

export interface RemoteService {
  startLink(label: string): Promise<LinkStarted | ServiceFailure>;
  pollLink(deviceCode: string): Promise<LinkPoll | ServiceFailure>;
  /** Gives a code up, so it stops working on the website. `cancelled` is false when a grown-up had already said yes: that one still links. */
  cancelLink(deviceCode: string): Promise<{ ok: true; cancelled: boolean } | ServiceFailure>;
  hubStanding(hubKey: string): Promise<HubStanding | ServiceFailure>;
  unlink(hubKey: string): Promise<{ ok: true } | ServiceFailure>;
  /** Tells the service what the family calls this hub now. Answers the name as the service keeps it. */
  rename(hubKey: string, label: string): Promise<{ ok: true; label: string } | ServiceFailure>;
  /**
   * Asks the service to make this hub's line. Refused with `hub.alreadySetUp` when it holds one: ask `rotate`.
   * `certificateFor` is the address this hub holds a certificate for. Refused with `hub.certificateNeeded` when it is to
   * go to the relays and has none.
   */
  setUp(hubKey: string, certificateFor?: string | null, withoutRelays?: boolean): Promise<LineSetUp | ServiceFailure | ServiceNeedsNewerHub>;
  /** The old secret stops working. */
  rotate(hubKey: string): Promise<LineRotated | ServiceFailure | ServiceNeedsNewerHub>;
  /** Asks for the certificate of this hub's address, or how it is coming on. `csr` is DER in base64url. */
  certificate(hubKey: string, csr: string): Promise<CertificateAnswer | ServiceFailure>;
  /** The next pass for the relays. The one this hub has goes on working until it runs out. */
  relayPass(hubKey: string): Promise<LineRotated | ServiceFailure | ServiceNeedsNewerHub>;
  /**
   * Tells the service this hub closed its address itself, so the line is taken down. The hub stays linked. Safe to repeat.
   * `giveUp` ends the ask early: the line stops waiting on it when the address is turned on again or removed.
   */
  cutOff(hubKey: string, giveUp?: AbortSignal): Promise<{ ok: true } | ServiceFailure>;
  /**
   * Whether the account vouches for this pass on this hub, which uses it up.
   * Answers the id of the account sign-in it was made with, and how long ago
   * that was: an age, since the hub's clock may be another. Refused with
   * `pass.notGood` when it does not.
   */
  checkPass(hubKey: string, pass: string): Promise<{ ok: true; signIn: string; ageMs: number } | ServiceFailure>;
  /** Which of these account sign-ins are over. */
  endedSignIns(hubKey: string, signIns: string[]): Promise<{ ok: true; ended: string[] } | ServiceFailure>;
}

const UNREACHABLE: ServiceUnreachable = { ok: false, reason: 'unreachable' };
const UPDATE_NEEDED: ServiceNeedsNewerHub = { ok: false, reason: 'updateNeeded' };

const DEVICE_CODE = /^hsd_[A-Za-z0-9_-]{20,200}$/;
const HUB_KEY = /^hsk_[A-Za-z0-9_-]{20,200}$/;
/** An id and nothing more. Which letters the service makes it from is its own business. */
const SIGN_IN_ID = /^[\w.:-]{8,200}$/;
/** Two groups of four from the service's alphabet, as it is shown. */
const USER_CODE = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;
/** Certificates one after the other and nothing else, since it goes into a file another program reads. */
const CHAIN = /^(?:-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]{100,8000}-----END CERTIFICATE-----\n*){1,6}$/;

/** The shortest and longest wait between asks the hub will take from the service, in seconds. */
const MIN_INTERVAL = 1;
const MAX_INTERVAL = 120;
/** The longest a code may claim to last, in seconds: a day. */
const MAX_EXPIRES_IN = 86_400;

function wholeSeconds(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** The service's word on old helpers, or null when it says nothing that reads as a version and a day. */
function helperFloor(value: unknown): { oldest: string; until: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const { oldest, until } = value as Record<string, unknown>;
  if (typeof oldest !== 'string' || !/^\d{4}\.\d{1,2}\.\d{1,4}$/.test(oldest)) return null;
  if (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))) return null;
  return { oldest, until };
}

/**
 * A page of the website, or null: an address is only kept when it is on
 * the website's own origin, so an answer can never send a grown-up's
 * browser anywhere else.
 */
function pageOn(website: string | null, value: unknown): string | null {
  if (!website || typeof value !== 'string' || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.origin === website && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** The origin of an http(s) address, or null for anything else. */
function webOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

type Json = Record<string, unknown>;

async function readObject(res: Response): Promise<Json | null> {
  try {
    const value: unknown = await res.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** `connectors` is the kinds of helper this computer can run, as the service is told when it is asked to make a line. */
export function createRemoteService(baseUrl: string, fetchImpl: ServiceFetch, connectors: readonly ConnectorKind[] = ['cloudflared']): RemoteService {
  /** What to connect with, out of `{ connector }`. A kind this computer was not said to run is a service ahead of this release. */
  function connectorIn(json: Json): Connector | ServiceNeedsNewerHub | ServiceUnreachable {
    const connector = readConnector(json.connector);
    if (connector === null) return UNREACHABLE;
    return connector === 'newer' || !connectors.includes(connector.kind) ? UPDATE_NEEDED : connector;
  }

  async function lineAnswer(path: string, hubKey: string): Promise<LineRotated | ServiceFailure | ServiceNeedsNewerHub> {
    const answer = await ask('POST', path, { hubKey, timeoutMs: LINE_CALL_TIMEOUT_MS });
    if (!answer.ok) return answer;
    const connector = connectorIn(answer.json);
    return 'ok' in connector ? connector : { ok: true, connector };
  }

  async function ask(method: 'GET' | 'POST', path: string, options: { body?: Json; hubKey?: string; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ ok: true; json: Json } | ServiceFailure> {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.hubKey ? { Authorization: `Bearer ${options.hubKey}` } : {}),
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch {
      return UNREACHABLE;
    }
    const json = await readObject(res);
    if (res.ok) return json ? { ok: true, json } : UNREACHABLE;
    // A refusal is the service speaking: `{ error: { code } }`. Anything
    // else with a failing status (a gateway's error page, a 500) is the
    // service not answering.
    const error = json?.error;
    const code = error && typeof error === 'object' ? (error as Json).code : null;
    if (res.status >= 500 || typeof code !== 'string' || code === '') return UNREACHABLE;
    return { ok: false, reason: 'refused', status: res.status, code };
  }

  return {
    async startLink(label) {
      const answer = await ask('POST', '/v1/link/start', { body: { label } });
      if (!answer.ok) return answer;
      const { deviceCode, userCode, verificationUri } = answer.json;
      const website = webOrigin(verificationUri);
      const expiresIn = wholeSeconds(answer.json.expiresIn, 1, MAX_EXPIRES_IN);
      const interval = wholeSeconds(answer.json.interval, MIN_INTERVAL, MAX_INTERVAL);
      if (typeof deviceCode !== 'string' || !DEVICE_CODE.test(deviceCode)) return UNREACHABLE;
      if (typeof userCode !== 'string' || !USER_CODE.test(userCode)) return UNREACHABLE;
      if (expiresIn === null || interval === null) return UNREACHABLE;
      return { ok: true, deviceCode, userCode, website, expiresIn, interval };
    },

    async cancelLink(deviceCode) {
      const answer = await ask('POST', '/v1/link/cancel', { body: { deviceCode } });
      if (!answer.ok) return answer;
      return { ok: true, cancelled: answer.json.cancelled === true };
    },

    async pollLink(deviceCode) {
      const answer = await ask('POST', '/v1/link/poll', { body: { deviceCode } });
      if (!answer.ok) return answer;
      const { status, hubKey } = answer.json;
      if (status === 'pending' || status === 'slowDown') {
        const interval = wholeSeconds(answer.json.interval, MIN_INTERVAL, MAX_INTERVAL);
        return interval === null ? UNREACHABLE : { ok: true, status, interval };
      }
      if (status === 'expired' || status === 'refused') return { ok: true, status };
      if (status === 'linked' && typeof hubKey === 'string' && HUB_KEY.test(hubKey)) return { ok: true, status, hubKey };
      return UNREACHABLE;
    },

    async hubStanding(hubKey) {
      const answer = await ask('GET', '/v1/hub', { hubKey });
      if (!answer.ok) return answer;
      const { subscribed, address, next, website } = answer.json;
      if (typeof subscribed !== 'boolean') return UNREACHABLE;
      // Absent is no answer. A word this release does not know is an answer, from a service that is ahead of it.
      if (next !== null && typeof next !== 'string') return UNREACHABLE;
      return {
        ok: true,
        label: typeof answer.json.label === 'string' ? answer.json.label : null,
        subscribed,
        // Only where it is, never a path or a question after it: the hub shows it and later asks for it.
        address: webOrigin(address),
        next: next === null || next === 'subscribe' || next === 'chooseAddress' || next === 'setUp' ? next : 'other',
        // Older answers did not say; a hub that is on finds out from its helper instead.
        setUp: answer.json.setUp !== false,
        website: webOrigin(website),
        nextUrl: pageOn(webOrigin(website), answer.json.nextUrl),
        helper: helperFloor(answer.json.helper),
        renewCertificateAt: typeof answer.json.renewCertificateAt === 'number' ? answer.json.renewCertificateAt : null,
      };
    },

    async unlink(hubKey) {
      const answer = await ask('POST', '/v1/hub/unlink', { hubKey });
      return answer.ok ? { ok: true } : answer;
    },

    async rename(hubKey, label) {
      const answer = await ask('POST', '/v1/hub/label', { hubKey, body: { label } });
      if (!answer.ok) return answer;
      return typeof answer.json.label === 'string' && answer.json.label ? { ok: true, label: answer.json.label } : UNREACHABLE;
    },

    async setUp(hubKey, certificateFor, withoutRelays = false) {
      // Says which helpers this release can run, so a service with none of them to offer can say so.
      const answer = await ask('POST', '/v1/hub/set-up', { hubKey, body: { connectors: connectors.filter((kind) => kind !== 'frp' || !withoutRelays), ...(certificateFor ? { certificateFor } : {}) }, timeoutMs: LINE_CALL_TIMEOUT_MS });
      if (!answer.ok) return answer;
      const connector = connectorIn(answer.json);
      if ('ok' in connector) return connector;
      return { ok: true, address: webOrigin(answer.json.address), connector };
    },

    rotate: (hubKey) => lineAnswer('/v1/hub/rotate', hubKey),
    relayPass: (hubKey) => lineAnswer('/v1/hub/relay-pass', hubKey),

    async certificate(hubKey, csr) {
      const answer = await ask('POST', '/v1/hub/certificate', { hubKey, body: { csr }, timeoutMs: LINE_CALL_TIMEOUT_MS });
      if (!answer.ok) return answer;
      const { state, host, chain } = answer.json;
      if (state === 'working') {
        const seconds = wholeSeconds(Number(answer.json.askAgainInMs) / 1000, MIN_INTERVAL, MAX_INTERVAL);
        return seconds === null ? UNREACHABLE : { ok: true, state, askAgainInMs: seconds * 1000 };
      }
      return state === 'ready' && isHostName(host) && typeof chain === 'string' && CHAIN.test(chain) ? { ok: true, state, host, chain } : UNREACHABLE;
    },

    async cutOff(hubKey, giveUp) {
      const answer = await ask('POST', '/v1/hub/cut-off', { hubKey, timeoutMs: LINE_CALL_TIMEOUT_MS, signal: giveUp });
      return answer.ok ? { ok: true } : answer;
    },

    async checkPass(hubKey, pass) {
      const answer = await ask('POST', '/v1/hub/pass', { hubKey, body: { pass } });
      if (!answer.ok) return answer;
      const { signIn, ageMs } = answer.json;
      return typeof signIn === 'string' && SIGN_IN_ID.test(signIn) && typeof ageMs === 'number' && ageMs >= 0 ? { ok: true, signIn, ageMs } : UNREACHABLE;
    },

    async endedSignIns(hubKey, signIns) {
      const answer = await ask('POST', '/v1/hub/sign-ins', { hubKey, body: { signIns } });
      if (!answer.ok) return answer;
      const { ended } = answer.json;
      return Array.isArray(ended) && ended.every((signIn) => typeof signIn === 'string') ? { ok: true, ended } : UNREACHABLE;
    },
  };
}

/**
 * What the diagnostics bundle says about remote access: how things stand on
 * this hub, how each thing a connection depends on answers right now, what
 * has happened so far, and in plain words what stands out.
 *
 * The bundle is a file people send to strangers and post in public. So it
 * never holds a key, a pass, the code on the screen, the family's address or
 * an address inside the home. What the hub is known by to the service (an id
 * that opens nothing) is there, so whoever helps can find it on their side.
 */

import type { AccessFacts } from './remote-access-line';
import type { CertificateCheck, NameCheck, PortCheck } from './remote-connection-checks';
import type { HelperState } from './remote-helper-process';

const HIDDEN_ADDRESS = '[family address]';

export interface RemoteAccessReport {
  generatedAt: string;
  release: { helper: string | null; relayHelper: string | null; computer: string };
  linked: { since: string; keyRefusedSince: string | null } | null;
  /** How the last link ended, when the hub is not linked. */
  linkEnded: string | null;
  /** Set as the hub keeps it, for what the page does not show. */
  wanted: boolean;
  hasAddress: boolean;
  cutOffOwed: boolean;
  facts: AccessFacts;
  /** What stands in the way of being open from outside: the password or the network rule. */
  blockedBy: string | null;
  /** How this hub connects: through Cloudflare or the service's relays, and the id it has there. */
  connector: { kind: 'cloudflared' | 'frp'; id: string | null; join: string | null; passUntil: string | null } | null;
  certificate: { good: boolean; validTo: string | null; issuer: string | null; renewAt: string | null } | null;
  helper: { file: string; version: string | null; state: HelperState };
  relays: Array<HelperState & { relay: string; leftTheListAt: number | null }>;
  door: {
    open: boolean; port: number | null; whereServiceSends: boolean; lastSignedInAt: number | null; lastArrivedAt: number | null;
    /** What became of the requests that arrived since the hub started: how many, never whose. */
    answers: Record<string, number>;
  };
  files: Array<{ name: string; bytes: number; mode: string; changedAt: string }>;
  settings: Record<string, string>;
  checks: {
    network: { ipv4: boolean; ipv6: boolean; nameServers: string[]; proxySettings: string[] };
    /** How far this computer's clock is ahead of the service's, in seconds. */
    clockAheadSeconds: number | null;
    /** What the service answered when asked where this hub stands. */
    service: { answer: string; setUp: boolean | null; subscribed: boolean | null; next: string | null; ms: number } | null;
    names: Record<string, NameCheck>;
    ports: PortCheck[];
    certificates: CertificateCheck[];
    /** Asking for the family's address as a phone away from home would. */
    addressFromOutside: { tried: false; because: string } | { tried: true; arrivedHere: boolean; answer: string; ms: number };
  };
}

/** A clock this far out makes certificates and passes look too old or too new. */
const CLOCK_SECONDS = 120;
/** The relay helper's words when the certificate a relay shows is not one to trust. */
const NOT_OURS = /\bx509: |\btls: failed to verify/;
export const RELAY_PORT = 7000;
export const CLOUDFLARE_PORT = 7844;

/** What stands out, most likely cause first, each in words that say what it means. Empty when nothing does. */
export function whatStandsOut(report: RemoteAccessReport): string[] {
  const { checks, facts, connector, helper, door } = report;
  const says: string[] = [];
  const open = (port: number) => checks.ports.filter((one) => one.port === port);
  const allShut = (ports: PortCheck[]) => ports.length > 0 && ports.every((one) => !one.open);
  const web = open(443);

  if (allShut(web)) says.push('This computer reached nothing on the internet. Its own connection is the first thing to look at.');
  if (checks.clockAheadSeconds !== null && Math.abs(checks.clockAheadSeconds) > CLOCK_SECONDS) {
    says.push(`This computer's clock is ${Math.abs(checks.clockAheadSeconds)} seconds ${checks.clockAheadSeconds > 0 ? 'ahead' : 'behind'}. Certificates and passes are refused when the clock is wrong.`);
  }
  for (const [name, { here, direct, elsewhere }] of Object.entries(checks.names)) {
    if (elsewhere.addresses.length === 0) continue;
    if (here.addresses.length === 0) says.push(`The name for "${name}" is not found on this network (${here.failed}), and a public name server finds it. The router or an ad blocker may be in the way.`);
    else if (here.addresses.includes('an address inside this home')) says.push(`The name for "${name}" leads to an address inside this home. The router or an ad blocker is answering for it.`);
    else if (name === 'relays' && direct.addresses.length === 0) says.push(`The list of relays is not found when asked for the way the hub asks (${direct.failed}).`);
  }
  for (const one of checks.certificates) {
    if (one.issuer && !one.trusted) says.push(`${one.host} did not prove itself (${one.failed}, issued by ${one.issuer}). Something on this network may be opening secure connections.`);
  }
  if (checks.network.proxySettings.length > 0) says.push(`Network settings that change how programs connect are set: ${checks.network.proxySettings.join(', ')}.`);
  if (!allShut(web)) {
    if (connector?.kind === 'frp' && allShut(open(RELAY_PORT))) says.push(`No relay answers on port ${RELAY_PORT}, and the internet does. The network may block that port, or the relays are down.`);
    if (connector?.kind === 'cloudflared' && allShut(open(CLOUDFLARE_PORT))) says.push(`Cloudflare does not answer on port ${CLOUDFLARE_PORT}, and the internet does. The network may block that port.`);
  }
  if (report.linked?.keyRefusedSince) says.push(`The service has not known this hub's key since ${report.linked.keyRefusedSince}. It has to be linked again.`);
  if (checks.service && !checks.service.answer.startsWith('ok')) says.push(`The service, asked where this hub stands, gave no good answer: ${checks.service.answer}.`);
  if (checks.service?.setUp === false && facts.state === 'on') says.push('The hub is on, and the service holds no line for it.');
  if (report.blockedBy) says.push(`Remote access is held back by: ${report.blockedBy}.`);
  if (helper.file === 'notReal') says.push('The helper program on this hub is not the real one, so it is never started.');
  if (helper.state.problem) says.push(`The helper has a problem: ${helper.state.problem}, after ${helper.state.failedStarts} failed starts.`);
  if (connector?.passUntil && connector.passUntil < report.generatedAt) says.push('The pass this hub shows the relays has run out.');
  if (connector?.kind === 'frp' && !report.certificate?.good) says.push('This hub holds no good certificate for its address, so phones cannot open it.');
  if (!door.whereServiceSends) says.push('The door for outside is on another port than the service sends visitors to.');
  if (report.wanted && facts.state === 'on' && !door.open) says.push('Remote access is on, and the door for outside is not open.');
  if (report.relays.some((one) => NOT_OURS.test(one.trouble ?? ''))) says.push('A relay could not prove that it belongs to the service, so this hub did not sign in to it. Something on this network may be answering in its place, or this computer\'s clock is wrong.');
  if (facts.state === 'on' && facts.link !== 'connected') says.push(`Remote access is on, and the helper is not connected.${helper.state.trouble ? ` Last it said: ${helper.state.trouble}` : ''}`);
  if (door.answers.hubNotAnswering) says.push(`${door.answers.hubNotAnswering} visits reached this hub's door while the hub behind it did not answer.`);
  const outside = checks.addressFromOutside;
  if (outside.tried && !outside.arrivedHere) says.push(`Asked for from outside, the family's address did not lead to this hub: ${outside.answer}.`);
  return says;
}

/** The lines `errors-summary.txt` opens with. */
export function remoteAccessSummary(report: RemoteAccessReport): string {
  const { facts, connector } = report;
  const how = connector ? `, through ${connector.kind === 'frp' ? 'our relays' : 'Cloudflare'}` : '';
  const why = facts.problem ? `, stuck at "${facts.step}": ${facts.problem}` : facts.stopped ? `, it turned itself off: ${facts.stopped}` : '';
  const found = whatStandsOut(report);
  return [
    `Remote access: ${report.linked ? facts.state : 'not linked'}${report.linked ? `${why}${facts.state === 'on' ? `, ${facts.link}` : ''}${how}` : ''}.`,
    ...(found.length > 0 ? found.map((line) => `- ${line}`) : ['- Nothing stands out from this hub.']),
    '',
  ].join('\n');
}

/** Everything in `text` that must not leave the home taken out. Each of `secrets` goes whatever its length. */
export function hideFromBundle(text: string, hide: { hosts: string[]; secrets: string[] }): string {
  let safe = text;
  for (const secret of hide.secrets) if (secret) safe = safe.replaceAll(secret, '[hidden]');
  // The longest first, so an address inside another is not left half hidden.
  for (const host of [...hide.hosts].sort((a, b) => b.length - a.length)) if (host) safe = safe.replaceAll(host, HIDDEN_ADDRESS);
  return safe;
}

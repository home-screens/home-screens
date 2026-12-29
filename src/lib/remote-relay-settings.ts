/**
 * What the relay helper (`frpc`) is started with, and how its answers are
 * read. The hub writes these settings itself, so unlike the other helper
 * nobody else can say where visitors go: to this hub's own door for outside,
 * and nowhere else. Pure, so every line has a test.
 */

import { isPrivateAddressLiteral } from './private-address';
import type { RelayConnector } from './remote-connector';

/** Where a relay listens for hubs. */
const RELAY_PORT = 7000;

export interface RelaySettings {
  connector: RelayConnector;
  /** The pass for this relay and no other. */
  pass: string;
  /** The relay's own address, as looked up. */
  relay: string;
  /** The hub's door for outside. */
  doorPort: number;
  /** Where, on the hub itself only, the helper answers how it is doing, and the password for asking. */
  statusPort: number;
  statusPassword: string;
  keyPath: string;
  chainPath: string;
  /** The file of the authority every relay has to be signed by. */
  authorityPath: string;
}

export const STATUS_USER = 'hub';

/** The settings file for one line to one relay. It holds the pass, so it is the hub's alone to read. */
export function relaySettings({ connector, pass, relay, doorPort, statusPort, statusPassword, keyPath, chainPath, authorityPath }: RelaySettings): string {
  return JSON.stringify({
    serverAddr: relay,
    serverPort: RELAY_PORT,
    // Goes on trying: a relay that is being replaced comes back or leaves the list.
    loginFailExit: false,
    // The relays have this off too, and both sides have to agree.
    transport: {
      tcpMux: false,
      // frp's newer way of talking. The one it uses when nothing is said here is on its way out, and a hub that is never updated would be shut out with it.
      wireProtocol: 'v2',
      // A relay that is not the service's, or not of this hub's group, is hung up on before it is shown the pass.
      tls: { trustedCaFile: authorityPath, serverName: connector.join },
    },
    log: { to: 'console', level: 'info', disablePrintColor: true },
    webServer: { addr: '127.0.0.1', port: statusPort, user: STATUS_USER, password: statusPassword },
    metadatas: { pass },
    proxies: [{
      name: connector.hub,
      type: 'https',
      customDomains: [connector.host],
      // Unlocks the visit here and hands it to the door, with the visitor's address last in X-Forwarded-For.
      plugin: { type: 'https2http', localAddr: `127.0.0.1:${doorPort}`, crtPath: chainPath, keyPath },
    }],
  });
}

/** 0.x, and everything from 224 up: groups, reserved and "everybody". */
const NO_COMPUTER = /^(?:0|22[4-9]|2[3-5]\d)\./;

/**
 * The relays listed under `join`. A home's own name server can hand out a list that is minutes old, and an older one
 * after a newer, so a public one is asked first. The home's own is for networks that let no other be asked.
 * An address no relay can have, inside a home or no computer's at all, is left out.
 */
export async function listedRelays(join: string, publicly: (name: string) => Promise<string[]>, here: (name: string) => Promise<string[]>): Promise<string[]> {
  return (await publicly(join).catch(() => here(join))).filter((ip) => !isPrivateAddressLiteral(ip) && !NO_COMPUTER.test(ip)).sort();
}

/** Whether a look at the list of relays that failed means nobody is on it. A name server that could not say means no such thing. */
export const nobodyListed = (error: unknown): boolean => ['ENOTFOUND', 'ENODATA'].includes((error as NodeJS.ErrnoException | null)?.code ?? '');

/** What the helper's own answer (`GET /api/status`) says of this hub's address. Null when the answer makes no sense, undefined when it is not in it. */
function lineOf(answer: unknown, hub: string): { status?: unknown; err?: unknown } | null | undefined {
  if (!answer || typeof answer !== 'object') return null;
  const lines = (answer as { https?: unknown }).https;
  // Nothing listed is a helper that has not signed in to its relay.
  if (!Array.isArray(lines)) return undefined;
  return lines.find((line: unknown) => (line as { name?: unknown } | null)?.name === hub) as { status?: unknown; err?: unknown } | undefined;
}

/** Whether the helper says visitors can come through. Null when its answer makes no sense. */
export function relayIsServing(answer: unknown, hub: string): boolean | null {
  const line = lineOf(answer, hub);
  return line === null ? null : line?.status === 'running';
}

/** Whether the helper took up what it was told to read again. One that could not goes on with what it had, and says so here. */
export function relayTookIt(answer: unknown, hub: string): boolean {
  const line = lineOf(answer, hub);
  return line?.status === 'running' && !line.err;
}

/** The relay's own words for a pass that does not open anything any more (`relay/helper` in the service). */
export const RELAY_SAYS_GONE = /this home is not connected any more|this pass (?:is not valid|has run out|is for another address|is for another relay)/;

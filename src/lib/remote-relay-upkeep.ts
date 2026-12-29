/**
 * Keeps what a hub on relays signs in with from running out: its pass, and
 * the certificate of its address. Both are asked for well before the ones it
 * has stop working, and going without an answer for days changes nothing. A
 * pass that every relay refuses is replaced at once, however long it had left:
 * the key it was signed with may have been changed. So is a certificate that
 * is lost, damaged or run out, because no visit can be unlocked without one.
 *
 * Each relay has a pass of its own, so a relay that has just joined is one
 * the hub holds no pass for: it asks for its passes again then too. While it
 * holds none for any of them nobody can reach it, so it does not wait an hour
 * between those asks.
 *
 * Everything outside is handed in.
 */

import { samePasses, type RelayConnector } from './remote-connector';
import type { RemoteService } from './remote-service';

/** A new pass is asked for with this long left on the one there is. */
export const PASS_LEFT_MS = 10 * 24 * 60 * 60_000;
/** After an ask that came to nothing, the wait before the next. */
const ASK_AGAIN_MS = 60 * 60_000;
/**
 * The same, while there is no pass for any relay: a minute, twice as long each time, and never more than the second.
 * The service counts these asks together with the family's own changes to the address, twelve an hour, so they must leave room.
 */
const NO_PASS_ASK_AGAIN_MS = 60_000;
const NO_PASS_ASK_AGAIN_MOST_MS = 15 * 60_000;

export interface UpkeepDeps {
  now(): number;
  connector(): Promise<RelayConnector | null>;
  hubKey(): Promise<string | null>;
  service: Pick<RemoteService, 'relayPass'> | null;
  save(connector: RelayConnector): Promise<void>;
  /** When the service last said the certificate is due, or null. */
  renewCertificateAt(): number | null;
  /** Whether this hub has a working certificate for this host. */
  holdsCertificate(host: string): Promise<boolean>;
  /** Gets the certificate of this host again. `changed` is whether another one came. */
  renewCertificate(hubKey: string, host: string): Promise<{ ok: true; changed: boolean } | { ok: false }>;
}

/** Something new was kept, for the lines to take up. */
export interface Renewed {
  what: 'pass' | 'certificate';
  /** Puts the old pass back, for when no relay takes the new one. Null when it is not a pass that is new. */
  takeBack: (() => Promise<void>) | null;
}

export function createRelayUpkeep(deps: UpkeepDeps): (refused: boolean, relays: string[]) => Promise<Renewed | null> {
  let passAskedAt: number | null = null;
  let certificateAskedAt: number | null = null;
  /** Asks since there was last a pass for any relay. */
  let asksWithNone = 0;
  // An ask that lies ahead was made by a clock that was wrong, and says nothing.
  const mayAsk = (askedAt: number | null, wait = ASK_AGAIN_MS) => askedAt === null || deps.now() < askedAt || deps.now() - askedAt >= wait;
  return async (refused, relays) => {
    const connector = await deps.connector();
    const hubKey = await deps.hubKey();
    if (!connector || !hubKey || !deps.service) return null;

    const without = relays.some((relay) => !connector.passes[relay]);
    const none = relays.length > 0 && relays.every((relay) => !connector.passes[relay]);
    if (!none) asksWithNone = 0;
    const wait = none ? Math.min(NO_PASS_ASK_AGAIN_MS * 2 ** Math.max(asksWithNone - 1, 0), NO_PASS_ASK_AGAIN_MOST_MS) : ASK_AGAIN_MS;
    if (mayAsk(passAskedAt, wait) && (refused || without || connector.passUntil - deps.now() < PASS_LEFT_MS)) {
      passAskedAt = deps.now();
      if (none) asksWithNone += 1;
      const answer = await deps.service.relayPass(hubKey);
      // Set up again, or turned off, while the service was being asked: that one is not to be written over.
      const still = await deps.connector();
      if (answer.ok && answer.connector.kind === 'frp' && still && samePasses(still, connector)) {
        const newer = answer.connector;
        await deps.save(newer);
        return {
          what: 'pass',
          async takeBack() {
            const now = await deps.connector();
            if (now && samePasses(now, newer)) await deps.save(connector);
          },
        };
      }
    }

    const due = deps.renewCertificateAt();
    if (mayAsk(certificateAskedAt) && ((due !== null && deps.now() >= due) || !(await deps.holdsCertificate(connector.host)))) {
      certificateAskedAt = deps.now();
      const answer = await deps.renewCertificate(hubKey, connector.host);
      if (answer.ok && answer.changed) return { what: 'certificate', takeBack: null };
    }
    return null;
  };
}

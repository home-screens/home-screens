/**
 * Keeps what a hub on relays signs in with from running out: its pass, and
 * the certificate of its address. Both are asked for well before the ones it
 * has stop working, and going without an answer for days changes nothing. A
 * pass that every relay refuses is replaced at once, however long it had left:
 * the key it was signed with may have been changed. So is a certificate that
 * is lost, damaged or run out, because no visit can be unlocked without one.
 *
 * Each relay has a pass of its own, so a relay that has just joined is one
 * the hub holds no pass for: it asks for its passes again then too.
 *
 * Everything outside is handed in.
 */

import type { RelayConnector } from './remote-connector';
import type { RemoteService } from './remote-service';

/** A new pass is asked for with this long left on the one there is. */
export const PASS_LEFT_MS = 10 * 24 * 60 * 60_000;
/** After an ask that came to nothing, the wait before the next. */
const ASK_AGAIN_MS = 60 * 60_000;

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
  // An ask that lies ahead was made by a clock that was wrong, and says nothing.
  const mayAsk = (askedAt: number | null) => askedAt === null || deps.now() < askedAt || deps.now() - askedAt >= ASK_AGAIN_MS;
  return async (refused, relays) => {
    const connector = await deps.connector();
    const hubKey = await deps.hubKey();
    if (!connector || !hubKey || !deps.service) return null;

    const without = relays.some((relay) => !connector.passes[relay]);
    if (mayAsk(passAskedAt) && (refused || without || connector.passUntil - deps.now() < PASS_LEFT_MS)) {
      passAskedAt = deps.now();
      const answer = await deps.service.relayPass(hubKey);
      // Set up again, or turned off, while the service was being asked: that one is not to be written over.
      const still = await deps.connector();
      if (answer.ok && answer.connector.kind === 'frp' && still?.pass === connector.pass) {
        const newer = answer.connector;
        await deps.save(newer);
        return {
          what: 'pass',
          async takeBack() {
            if ((await deps.connector())?.pass === newer.pass) await deps.save(connector);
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

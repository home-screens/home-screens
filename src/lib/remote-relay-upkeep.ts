/**
 * Keeps what a hub on relays signs in with from running out: its pass, and
 * the certificate of its address. Both are asked for well before the ones it
 * has stop working, and going without an answer for days changes nothing. A
 * pass that every relay refuses is replaced at once, however long it had left:
 * the key it was signed with may have been changed.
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
  /** Gets the certificate of this host again. `changed` is whether another one came. */
  renewCertificate(hubKey: string, host: string): Promise<{ ok: true; changed: boolean } | { ok: false }>;
}

export function createRelayUpkeep(deps: UpkeepDeps): (refused: boolean) => Promise<boolean> {
  let passAfter = 0;
  let certificateAfter = 0;
  return async (refused) => {
    const connector = await deps.connector();
    const hubKey = await deps.hubKey();
    if (!connector || !hubKey || !deps.service) return false;
    let changed = false;

    if (deps.now() >= passAfter && (refused || connector.passUntil - deps.now() < PASS_LEFT_MS)) {
      passAfter = deps.now() + ASK_AGAIN_MS;
      const answer = await deps.service.relayPass(hubKey);
      // Set up again, or turned off, while the service was being asked: that one is not to be written over.
      const still = await deps.connector();
      if (answer.ok && answer.connector.kind === 'frp' && still?.pass === connector.pass) {
        await deps.save(answer.connector);
        changed = true;
      }
    }

    const due = deps.renewCertificateAt();
    if (due !== null && deps.now() >= due && deps.now() >= certificateAfter) {
      certificateAfter = deps.now() + ASK_AGAIN_MS;
      const answer = await deps.renewCertificate(hubKey, connector.host);
      if (answer.ok && answer.changed) changed = true;
    }
    return changed;
  };
}

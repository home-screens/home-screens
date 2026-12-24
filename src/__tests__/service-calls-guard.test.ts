import { describe, it, expect } from 'vitest';
import { readSource, sourceFiles } from './source-guards';

/**
 * Every request this hub sends to the remote access service goes through
 * `askService` (`src/lib/remote-service-fetch.ts`), which says which Home
 * Screens and which helper is asking. The service keeps the last value per
 * hub, and decides from it when an old helper can stop being taken. A caller
 * that built its own fetch would be a hub the service knows nothing about.
 *
 * The clients themselves (`remote-service.ts`, `remote-backup-service.ts`,
 * `phone-push-service.ts`) take their fetch as an argument and import
 * nothing, so the file that makes one is where the real fetch is chosen.
 */
const MAKES_A_CLIENT = /\b(?:createRemoteService|createRemoteBackupService|pushToPhones)\(/;
const THE_CLIENTS = new Set(['src/lib/remote-service.ts', 'src/lib/remote-backup-service.ts', 'src/lib/phone-push-service.ts']);

describe('a request to the remote access service', () => {
  const callers = sourceFiles(['src']).filter((file) => !THE_CLIENTS.has(file) && MAKES_A_CLIENT.test(readSource(file)));

  it('is found in the files that are known to make one', () => {
    // If this list grows, the new caller is checked below like the rest. If it shrinks to nothing, the pattern went stale.
    expect(callers.length).toBeGreaterThanOrEqual(5);
  });

  it('is sent with askService', () => {
    const offenders = callers.filter((file) => {
      const source = readSource(file);
      // `fetchWithTimeout` was what these files used before, and it names nobody.
      return !/import \{[^}]*\baskService\b[^}]*\} from '\.\/remote-service-fetch'/.test(source) || !/\baskService\(/.test(source) || /\bfetchWithTimeout\b/.test(source);
    });
    expect(offenders, `These files talk to the remote access service without askService (src/lib/remote-service-fetch.ts), so the service is not told which Home Screens is asking:\n${offenders.join('\n')}`).toEqual([]);
  });
});

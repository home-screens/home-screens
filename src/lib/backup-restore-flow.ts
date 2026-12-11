/**
 * The rules of the editor's restore conversation, with no React in them:
 * which questions a backup needs before it is posted, what the post carries,
 * what a credential refusal means at each step, and what the family is told
 * once the hub has answered. A backup can come from three places (a JSON file
 * read in the browser, a zip staged on the hub, a copy the hub kept), and all
 * three ask these same functions, so a question added for one cannot miss
 * another.
 */
import { lacksCustomIcons } from './backup-summary';
import type { BackupContentsSummary } from './auto-backup-types';
import type { CredentialApplyResult } from './backup-credentials-types';

/** Where the backup being restored is. */
export type RestoreSource =
  /** A JSON file, read in the browser and posted whole. */
  | { kind: 'json'; bundle: Record<string, unknown> }
  /** A zip put on the hub by `POST /api/backup/upload`; the post carries only its id. */
  | { kind: 'archive'; id: string }
  /** An automatic backup kept on the hub, named by its file. */
  | { kind: 'auto'; name: string; hasSavedPassword: boolean };

/**
 * A question asked before a restore is posted.
 * - `pictures`: the zip holds pictures that will be put back.
 * - `noIcons`: the backup was made without the family's own icons but uses some.
 * - `plainKeys`: the backup holds saved keys anyone could read.
 * - `needsPassword`: the saved keys are locked; the password window opens.
 */
export type RestorePrompt = 'pictures' | 'noIcons' | 'plainKeys' | 'needsPassword';

/**
 * The questions a backup needs, in the order they are asked. A kept copy was
 * already confirmed where it was picked, with its date and its pictures, so
 * it is asked neither about pictures nor about keys it can read; it still
 * needs the icons question and the password.
 */
export function restorePrompts(summary: BackupContentsSummary, kind: RestoreSource['kind']): RestorePrompt[] {
  const prompts: RestorePrompt[] = [];
  if (kind !== 'auto' && summary.pictures.count > 0) prompts.push('pictures');
  if (lacksCustomIcons(summary)) prompts.push('noIcons');
  if (summary.hasCredentials) {
    if (summary.credentialsEncrypted) prompts.push('needsPassword');
    else if (kind !== 'auto') prompts.push('plainKeys');
  }
  return prompts;
}

export interface RestorePostOptions {
  /** The password typed for the backup's saved keys. */
  password?: string;
  /** Unlock a kept copy's keys with the backup password the hub holds. */
  useSavedPassword?: boolean;
  /** Restore everything but the saved keys: the way on when the password is forgotten. */
  withoutKeys?: boolean;
}

/**
 * The body of `POST /api/backup` for a source. A JSON bundle drops its own
 * `credentials` section; a zip's or a kept copy's bundle is on the hub, which
 * is asked to drop the section itself.
 */
export function restoreRequestBody(source: RestoreSource, options: RestorePostOptions = {}): Record<string, unknown> {
  let body: Record<string, unknown>;
  if (source.kind === 'json') {
    body = { ...source.bundle };
    if (options.withoutKeys) delete body.credentials;
  } else {
    body = source.kind === 'archive' ? { _archive: source.id } : { _auto: source.name };
    if (options.withoutKeys) body._withoutKeys = true;
  }
  if (options.useSavedPassword) body._useSavedPassword = true;
  if (options.password) body._passphrase = options.password;
  return body;
}

/** Recoverable credential errors from `POST /api/backup`: the `code` beside the
 *  server's sentence, so the client can drive the unlock window in any language. */
const CREDENTIAL_ERROR_CODES = ['passphrase_required', 'bad_passphrase', 'invalid_credentials'] as const;
export type CredentialErrorCode = (typeof CREDENTIAL_ERROR_CODES)[number];

export function isCredentialErrorCode(value: unknown): value is CredentialErrorCode {
  return typeof value === 'string' && (CREDENTIAL_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Which post just came back: the `first` one (no password given yet), one
 * with a `typed` password, or one that asked the hub to use its `saved` one.
 */
export type CredentialAttempt = 'first' | 'typed' | 'saved';

/** A key under `settings.dataPage.restore` in the editor dictionary. */
export type RestoreMessageKey = 'damagedKeys' | 'wrongPassword' | 'savedPasswordWrong';

export type CredentialOutcome =
  /** The restore went through. */
  | { kind: 'done' }
  /** Open the password window for this backup. */
  | { kind: 'askPassword' }
  /** Say it in a notice; nothing was restored and there is no window to say it in. */
  | { kind: 'alert'; message: RestoreMessageKey }
  /** Say it inside the password window, which stays open for another try. */
  | { kind: 'passwordError'; message: RestoreMessageKey };

/**
 * What a credential refusal (or none) means after a post. On the first post
 * the hub can ask for a password the browser's cheaper check did not see
 * coming (a hand-edited file, a truncated download); anything else it refuses
 * there is damage. Inside the password window every refusal stays in the
 * window, and a hub that still asks for a password was given a wrong one.
 */
export function afterCredentialCode(code: CredentialErrorCode | null, attempt: CredentialAttempt): CredentialOutcome {
  if (code === null) return { kind: 'done' };
  if (attempt === 'first') {
    return code === 'passphrase_required' ? { kind: 'askPassword' } : { kind: 'alert', message: 'damagedKeys' };
  }
  if (code === 'invalid_credentials') return { kind: 'passwordError', message: 'damagedKeys' };
  return { kind: 'passwordError', message: attempt === 'saved' ? 'savedPasswordWrong' : 'wrongPassword' };
}

/** What `POST /api/backup` answers once a restore is committed. */
export interface RestoreResponse {
  restored?: Record<string, boolean>;
  credentials?: CredentialApplyResult;
  /** Restored items pointing at icons the backup did not carry. */
  missingIcons?: number;
  /** Screens, day rules and slideshows pointing at library files this hub does not hold. */
  missingPictures?: number;
  /** Plugins the backup put back, and the ones the restored screens still need. */
  plugins?: { restored?: number; awaiting?: { moduleType: string; name?: string }[] };
  /** Steps after the commit that failed on the hub. Logged there; never shown. */
  warnings?: string[];
}

/** One thing to tell the family after a restore, before its words are looked up. */
export type RestoreNotice =
  | { kind: 'missingIcons' }
  | { kind: 'missingPictures' }
  /** Every plugin still needed is known by name. */
  | { kind: 'pluginsAwaiting'; count: number; names: string }
  | { kind: 'pluginsAwaitingUnnamed'; count: number }
  /** The lockout guard kept the hub's own network rules. */
  | { kind: 'ipRulesNotRestored' }
  /** The lockout guard kept the hub's own password. */
  | { kind: 'loginNotRestored' };

export interface RestoreNotices {
  /** In the order they are read out. */
  notices: RestoreNotice[];
  /** How many plugins the restore could not put back; the finished line must not say everything is. */
  awaiting: number;
  /**
   * The restore replaced the hub's password, so the sign-in this browser is
   * holding has just stopped working and the next stop is the sign-in page.
   */
  signInAgain: boolean;
}

export function restoreNotices(result: RestoreResponse): RestoreNotices {
  const notices: RestoreNotice[] = [];
  if (result.missingIcons) notices.push({ kind: 'missingIcons' });
  if (result.missingPictures) notices.push({ kind: 'missingPictures' });
  const awaiting = result.plugins?.awaiting ?? [];
  if (awaiting.length > 0) {
    const names = awaiting.map((row) => row.name).filter((name): name is string => !!name);
    // Named only when every one is known: "2 plugins: Home Assistant" would read as a miscount.
    notices.push(names.length === awaiting.length
      ? { kind: 'pluginsAwaiting', count: awaiting.length, names: names.join(', ') }
      : { kind: 'pluginsAwaitingUnnamed', count: awaiting.length });
  }
  const credentials = result.credentials;
  if (credentials?.skipped.includes('auth.ipRestrictAccess')) notices.push({ kind: 'ipRulesNotRestored' });
  if (credentials?.skipped.includes('auth')) notices.push({ kind: 'loginNotRestored' });
  return {
    notices,
    awaiting: awaiting.length,
    signInAgain: credentials?.applied.includes('auth') ?? false,
  };
}

/**
 * Structured audit logging for security-relevant events.
 *
 * Writes newline-delimited JSON (NDJSON) to `data/audit.log`.
 * Rotates when the file exceeds MAX_SIZE_BYTES (10 MB).
 *
 * All writes are fire-and-forget; audit logging should never block
 * or fail a request. Errors are swallowed with a console.error.
 */

import { promises as fs } from 'fs';
import path from 'path';
import { logger } from '@/lib/logger';
import { isRemoteRequest } from '@/lib/remote-request';

const log = logger('audit');

/* ─── Constants ──────────────────────────────── */

const AUDIT_FILE = 'data/audit.log';
const ROTATED_FILE = 'data/audit.log.1';
const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

function getAuditPath(): string {
  return path.join(process.cwd(), AUDIT_FILE);
}

function getRotatedPath(): string {
  return path.join(process.cwd(), ROTATED_FILE);
}

/* ─── Event types ────────────────────────────── */

/**
 * Why the proxy refused a plugin's request. Each of these is the sandbox
 * boundary being tested and holding, which is the only part of proxying that
 * is an audit event: a plugin reaching a host inside the allowlist you
 * approved at install time is the plugin doing exactly what you consented to.
 */
export type ProxyDenialReason =
  | 'domain_not_allowed'
  | 'ssrf_blocked'
  | 'redirect_domain_not_allowed'
  | 'redirect_ssrf_blocked'
  | 'redirect_insecure_with_keys';

type AuditEvent =
  | { action: 'login_success'; ip: string }
  | { action: 'login_failure'; ip: string }
  | { action: 'password_change'; ip: string }
  | { action: 'password_disable'; ip: string }
  | { action: 'display_token_regenerate' }
  | { action: 'plugin_install'; pluginId: string; version: string }
  | { action: 'plugin_install_external'; pluginId: string; version: string; tarballUrl: string }
  | { action: 'plugin_install_file'; pluginId: string; version: string; sha256: string }
  | { action: 'plugin_backup_restore'; plugins: number }
  | { action: 'plugin_uninstall'; pluginId: string }
  | { action: 'plugin_storage_clear'; pluginId: string }
  | { action: 'plugin_proxy_denied'; pluginId: string; domain: string; reason: ProxyDenialReason }
  | { action: 'plugin_auth_start'; pluginId: string; flow: string }
  | { action: 'plugin_auth_complete'; pluginId: string }
  | { action: 'plugin_auth_failure'; pluginId: string; error: string }
  | { action: 'plugin_auth_revoke'; pluginId: string }
  | { action: 'plugin_token_refresh'; pluginId: string }
  | { action: 'session_revoke_all' }
  | { action: 'sudo_grant_success'; ip: string }
  | { action: 'sudo_grant_failure'; ip: string }
  | { action: 'ip_allowlist_change'; ip: string; entryCount: number }
  | { action: 'credential_backup_export'; encrypted: boolean; sections: number }
  | { action: 'credential_backup_denied'; ip: string }
  | { action: 'credential_backup_restore'; sections: number; skipped: string[] }
  | { action: 'auto_backup'; result: 'ok' | 'failed'; reason: 'schedule' | 'manual' | 'before-removal' | 'before-restore' | 'before-update'; file?: string; keys?: boolean; pictures?: number; code?: string }
  | { action: 'auto_backup_offsite'; result: 'ok' | 'failed'; code?: string }
  | { action: 'auto_backup_away'; result: 'ok' | 'failed'; code?: string }
  | { action: 'auto_backup_away_fetched' }
  | { action: 'auto_backup_away_removed' }
  | { action: 'auto_backup_away_switch'; change: 'on' | 'off' }
  | { action: 'auto_backup_recovery_code_read' }
  | { action: 'auto_backup_recovery_code'; change: 'made' }
  | { action: 'auto_backup_pulled'; ip: string; file: string }
  | { action: 'auto_backup_pull_denied'; ip: string }
  | { action: 'auto_backup_link'; change: 'created' | 'removed' }
  | { action: 'auto_backup_destination'; change: 'set' | 'removed' }
  | { action: 'auto_backup_password'; change: 'set' | 'removed' }
  | { action: 'auto_backup_removed'; file: string }
  | { action: 'grown_up_code_set' }
  | { action: 'grown_up_code_removed' }
  | { action: 'grown_up_code_wrong'; ip: string }
  | { action: 'grown_up_code_lock_cleared' }
  | { action: 'wall_let_in' | 'wall_let_in_by_window' | 'wall_removed' | 'wall_kept'; ip: string }
  /** `phone` is the id on Settings > Security, never anything of its key. */
  | { action: 'phone_signed_in'; phone: string; through?: 'account' | 'no password' }
  | { action: 'phone_kid_pin_set' }
  | { action: 'phone_signed_out'; phone: string; through?: 'account' }
  | { action: 'phone_removed' | 'phone_kid_view_on' | 'phone_kid_view_off' | 'phone_home_key_made' | 'phone_home_key_ended'; phone: string }
  | { action: 'remote_door_opened'; port: number }
  /** Too many wrong passwords from outside the home; signing in at home goes on. */
  | { action: 'remote_sign_in_paused'; minutes: number }
  /**
   * This hub's link to a remote access account: a grown-up asked for a code,
   * the website said yes, a grown-up took the link off here, or the service
   * stopped knowing this hub (unlinked on the website, or replaced).
   */
  | { action: 'remote_access_link_started' | 'remote_access_linked' | 'remote_access_removed' | 'remote_access_unlinked_elsewhere' }
  /**
   * The family's address opened (every step of turning on passed), a
   * grown-up closed it, or the hub closed it by itself and why: the password
   * no longer fit for outside, "Only allow these networks" switched on, the
   * subscription ended, the service closing the address, or the helper being
   * told to send visitors somewhere other than this hub's door.
   */
  | { action: 'remote_access_on' | 'remote_access_off' }
  /** A grown-up opened the link that makes this hub offer remote access, and said yes. */
  | { action: 'remote_access_offered' }
  /** A grown-up pressed "Send to support" and the service took the file. */
  | { action: 'support_file_sent' }
  | { action: 'remote_access_stopped'; why: 'password' | 'networks' | 'subscription' | 'closedByService' | 'badRouting' };

/**
 * `remote` is on an entry made by a request from outside the home, and left
 * off everything else, so a line written before remote access existed reads
 * the same as one written at home today.
 */
type AuditEntry = AuditEvent & { ts: string; remote?: true }; // ISO 8601

/* ─── Serialized write queue ─────────────────── */

/** @internal Exposed for test synchronization. */
export let writeQueue: Promise<void> = Promise.resolve();

/**
 * Appends an audit event to the log file. Fire-and-forget: never throws.
 *
 * Pass the request the event came from wherever there is one: that is how an
 * entry says it was made from outside the home. No caller decides that for
 * itself. Work the hub does by itself (a scheduled backup) passes none.
 */
export function audit(event: AuditEvent, request?: { headers: { get(name: string): string | null } }): void {
  const entry: AuditEntry = { ...event, ts: new Date().toISOString(), ...(request && isRemoteRequest(request) ? { remote: true as const } : {}) };
  const line = JSON.stringify(entry) + '\n';

  writeQueue = writeQueue
    .then(() => appendAndRotate(line))
    .catch((err) => {
      log.error('Failed to write audit log:', err);
    });
}

let dirEnsured = false;

async function appendAndRotate(line: string): Promise<void> {
  const filePath = getAuditPath();
  if (!dirEnsured) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    dirEnsured = true;
  }
  await fs.appendFile(filePath, line, 'utf-8');

  // Check size and rotate if needed
  try {
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_SIZE_BYTES) {
      await fs.rename(filePath, getRotatedPath());
    }
  } catch {
    // stat/rename failure is non-critical
  }
}

/* ─── Proxy denials ──────────────────────────── */

/**
 * A plugin retrying a blocked host can reach the proxy rate limit (up to 240
 * requests/minute with `localNetwork`) and bury every other entry in the file.
 * That is exactly what made the old per-request `plugin_proxy` event useless,
 * so log the first of each distinct denial and then stay quiet about that one.
 *
 * This is deliberately not a counter: how often a plugin was refused is a
 * debugging question, not an audit one. The entry says it happened.
 */
const DENIAL_QUIET_MS = 5 * 60 * 1000;

/**
 * Cleared wholesale once full, so a plugin walking a list of hostnames cannot
 * grow the map without bound. Re-logging a denial is the safe direction to
 * fail in.
 */
const DENIAL_MAX_TRACKED = 500;

const denialSeen = new Map<string, number>();

/**
 * Hostname only. An unparseable URL never reached anything, and the raw string
 * is plugin-controlled, so it has no business being written into the log.
 */
function denialHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '(unparseable)';
  }
}

/** Record a refused proxy request, at most once per plugin/host/reason per window. */
export function auditProxyDenied(pluginId: string, url: string, reason: ProxyDenialReason): void {
  const domain = denialHost(url);
  const key = `${pluginId}|${domain}|${reason}`;
  const now = Date.now();
  const last = denialSeen.get(key);
  if (last !== undefined && now - last < DENIAL_QUIET_MS) return;
  if (denialSeen.size >= DENIAL_MAX_TRACKED) denialSeen.clear();
  denialSeen.set(key, now);
  audit({ action: 'plugin_proxy_denied', pluginId, domain, reason });
}

/** @internal Exposed so tests start from a clean suppression window. */
export function resetProxyDenialSuppression(): void {
  denialSeen.clear();
}

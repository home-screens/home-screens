import { describe, it, expect } from 'vitest';
import { summarizeLogErrors } from '../diagnostics-errors';

/**
 * Lines as the journal prints them on a Pi, and as the app's own tail keeps
 * them in Docker. The logger adds no level word, so a refused save reads
 * like any other line apart from its error code.
 */
const DEVICE_LOG = [
  'Dec 13 10:00:01 pi node[812]: [boot] Home Screens 1.17.0 ready on port 3000',
  "Dec 13 10:00:02 pi node[812]: [storage] Cannot write to /opt/home-screens/current/data: EACCES",
  "Dec 13 10:01:10 pi node[812]: [api] Failed to write config EACCES: permission denied, open '/opt/home-screens/current/data/config.json.812.ab.tmp'",
  'Dec 13 10:01:20 pi node[812]: [calendar] Refreshed 3 calendars',
].join('\n');

const DOCKER_LOG = [
  '2026-12-13T10:00:01.000Z [boot] Home Screens 1.17.0 ready on port 3000',
  "2026-12-13T10:02:00.000Z [api] Failed to save ENOSPC: no space left on device, open '/app/data/chores.json.1.cd.tmp'",
  '2026-12-13T10:02:30.000Z [weather] Error: upstream answered 503',
].join('\n');

describe('summarizeLogErrors', () => {
  it('lists refused saves and what the storage check said, with no level word to go by', () => {
    const summary = summarizeLogErrors(DEVICE_LOG, 'cannot-write', 500);
    expect(summary).toContain('[storage] Cannot write to /opt/home-screens/current/data: EACCES');
    expect(summary).toContain('[api] Failed to write config EACCES: permission denied');
    expect(summary).not.toContain('Refreshed 3 calendars');
    expect(summary).not.toContain('No ERROR/WARN lines');
  });

  it('says first that nothing can be saved, from the same check /api/health makes', () => {
    const summary = summarizeLogErrors(DEVICE_LOG, 'cannot-write', 500);
    expect(summary.split('\n')[0]).toMatch(/^Storage: cannot-write \(.*nothing can be saved\)\.$/);
  });

  it('states the storage problem even when the log kept nothing about it', () => {
    const summary = summarizeLogErrors('2026-12-13T10:00:01.000Z [boot] ready', 'password-unreadable', 500);
    expect(summary).toMatch(/^Storage: password-unreadable \(data\/auth\.json.*nobody can sign in\)\.\n\n/);
    expect(summary).toContain('No ERROR/WARN lines in the last 500 log entries.');
  });

  it('reads the Docker tail the same way', () => {
    const summary = summarizeLogErrors(DOCKER_LOG, 'full', 500);
    expect(summary).toMatch(/^Storage: full /);
    expect(summary).toContain('ENOSPC: no space left on device');
    expect(summary).toContain('[weather] Error: upstream answered 503');
    expect(summary).not.toContain('[boot]');
  });

  it('adds nothing on a healthy hub with a quiet log', () => {
    expect(summarizeLogErrors('Dec 13 10:00:01 pi node[812]: [boot] ready', 'ok', 500))
      .toBe('No ERROR/WARN lines in the last 500 log entries.\n');
  });

  it('keeps the newest 200 lines', () => {
    const log = Array.from({ length: 250 }, (_, i) => `[api] Failed to save EACCES: line ${i}`).join('\n');
    const lines = summarizeLogErrors(log, 'ok', 500).trimEnd().split('\n');
    expect(lines).toHaveLength(200);
    expect(lines[0]).toContain('line 50');
    expect(lines[199]).toContain('line 249');
  });
});

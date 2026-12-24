import { describe, it, expect } from 'vitest';
import { parseOwnScreenCheck } from '@/lib/own-screen-check';

const NOW = Date.parse('2026-12-23T18:00:00Z');

/** The check's file as scripts/system-files/kiosk-check.sh writes it. */
function report(code: string, checked = '2026-12-23T17:57:00Z'): string {
  return [
    `result: ${code === 'ok' ? 'ok' : 'problem'}`,
    'The window system is running but the browser (Chromium) is not. It may be stopping as soon as it starts.',
    '',
    `code: ${code}`,
    `checked: ${checked}, 4212 seconds after this computer started`,
    'screen plugged in: yes (HDMI-A-1)',
    'browser (Chromium): not running',
    '',
  ].join('\n');
}

describe('parseOwnScreenCheck', () => {
  it('reads every problem the editor has words for, with when it was checked', () => {
    for (const problem of ['no-sign-in', 'not-signed-in', 'no-desktop', 'no-browser', 'no-screen']) {
      expect(parseOwnScreenCheck(report(problem), NOW)).toEqual({ problem, checkedAt: '2026-12-23T17:57:00.000Z' });
    }
  });

  it('says nothing when all is well, the computer shows no screen of its own, or the service is the trouble', () => {
    for (const code of ['ok', 'not-set-up', 'no-service', 'something-new']) {
      expect(parseOwnScreenCheck(report(code), NOW), code).toBeNull();
    }
  });

  it('says nothing for an answer three runs old, or one with no time', () => {
    expect(parseOwnScreenCheck(report('no-browser', '2026-12-23T17:45:00Z'), NOW)).not.toBeNull();
    expect(parseOwnScreenCheck(report('no-browser', '2026-12-23T17:44:00Z'), NOW)).toBeNull();
    expect(parseOwnScreenCheck(report('no-browser', 'soon'), NOW)).toBeNull();
  });

  it('says nothing for a file written before the check gave codes, or an empty one', () => {
    expect(parseOwnScreenCheck('result: problem\nNobody is signed in on the screen.\n\nchecked: 2026-12-23T17:57:00Z, 90 seconds after this computer started\n', NOW)).toBeNull();
    expect(parseOwnScreenCheck('', NOW)).toBeNull();
  });
});

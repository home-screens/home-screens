import { describe, expect, it } from 'vitest';
import { cutOffEndsSecret, cutOffHeard, cutOffIsOver, cutOffRetryMs } from '../remote-cut-off';
import type { ServiceFailure } from '../remote-service';

const refused = (status: number, code: string): ServiceFailure => ({ ok: false, reason: 'refused', status, code });
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('what the hub makes of the answer when it says its address was closed', () => {
  it('has nobody left to tell once the service took the line down, holds none, or does not know this hub', () => {
    expect(cutOffHeard({ ok: true })).toBe('told');
    expect(cutOffHeard(refused(409, 'hub.notSetUp'))).toBe('noLine');
    expect(cutOffHeard(refused(401, 'hub.notRecognised'))).toBe('unknownHub');
    for (const heard of ['told', 'noLine', 'unknownHub'] as const) expect(cutOffIsOver(heard), heard).toBe(true);
  });

  it('still owes the word after any other no, and after no answer at all', () => {
    expect(cutOffHeard(refused(429, 'request.tooMany'))).toBe('refused');
    expect(cutOffHeard(refused(404, 'request.notFound'))).toBe('refused');
    // A code by another name is not one of the two that end it, whatever its status.
    expect(cutOffHeard(refused(401, 'hub.somethingNew'))).toBe('refused');
    expect(cutOffHeard(refused(409, 'hub.alreadySetUp'))).toBe('refused');
    expect(cutOffHeard({ ok: false, reason: 'unreachable' })).toBe('notHeard');
    expect(cutOffIsOver('refused')).toBe(false);
    expect(cutOffIsOver('notHeard')).toBe(false);
  });

  it('drops the secret of a line that is gone, and leaves the one of a hub the service does not know to whatever forgets the link', () => {
    expect(cutOffEndsSecret('told')).toBe(true);
    expect(cutOffEndsSecret('noLine')).toBe(true);
    expect(cutOffEndsSecret('unknownHub')).toBe(false);
    expect(cutOffEndsSecret('refused')).toBe(false);
    expect(cutOffEndsSecret('notHeard')).toBe(false);
  });
});

describe('how long the hub waits before saying it again', () => {
  it('is a minute for the first hour and a quarter of an hour after, for ever, when the service was not reached', () => {
    expect(cutOffRetryMs('notHeard', 0)).toBe(MINUTE);
    expect(cutOffRetryMs('notHeard', 59)).toBe(MINUTE);
    expect(cutOffRetryMs('notHeard', 60)).toBe(15 * MINUTE);
    expect(cutOffRetryMs('notHeard', 100_000)).toBe(15 * MINUTE);
  });

  it('is a day when the service answered no, from the first no on', () => {
    expect(cutOffRetryMs('refused', 0)).toBe(DAY);
    expect(cutOffRetryMs('refused', 59)).toBe(DAY);
    expect(cutOffRetryMs('refused', 100_000)).toBe(DAY);
  });
});

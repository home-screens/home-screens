import { describe, it, expect } from 'vitest';
import {
  checkDue, currentCheck, isRunActive, minutesLeft, outcomeOf, unfinishedReason, parseSystemUpdateRun, settleRun, wallShouldSayUpdating,
  type SystemUpdateRun,
} from '../system-update-rules';

const T = Date.parse('2027-01-10T12:00:00Z');
const at = (minutesAgo: number) => new Date(T - minutesAgo * 60_000).toISOString();

const run = (over: Partial<SystemUpdateRun> = {}): SystemUpdateRun => ({
  stage: 'install', startedAt: at(10), stageAt: at(4), updatedAt: at(0), finishedAt: '', bootId: 'one', result: '', reason: '',
  count: 112, total: 123, done: 64, percent: 50, bytes: 1, needKb: 0, freeKb: 0, touched: true, again: false, ...over,
});
const live = { bootId: 'one', unitActive: true, now: T };

describe('settleRun', () => {
  it('believes a record whose unit is running, however long it has stood still', () => {
    expect(settleRun(run({ updatedAt: at(30) }), live).stage).toBe('install');
  });

  it('calls an install the power cut short interrupted', () => {
    expect(settleRun(run(), { ...live, bootId: 'two', unitActive: false })).toMatchObject({ stage: 'finished', result: 'failed', reason: 'interrupted' });
  });

  it('says nothing was changed when it was still downloading, and does not blame the connection', () => {
    const cut = settleRun(run({ stage: 'download', touched: false }), { ...live, bootId: 'two', unitActive: false });
    expect(outcomeOf(cut)).toBe('failed');
  });

  it('waits for the check after the restart, and not for ever', () => {
    const restarting = run({ stage: 'restart', updatedAt: at(2) });
    const after = { ...live, bootId: 'two', unitActive: false };
    expect(isRunActive(settleRun(restarting, after))).toBe(true);
    expect(isRunActive(settleRun(run({ stage: 'verify', updatedAt: at(4) }), after))).toBe(true);
    expect(outcomeOf(settleRun(run({ stage: 'verify', updatedAt: at(20) }), after))).toBe('interrupted');
  });

  it('notices a restart that never happened', () => {
    expect(outcomeOf(settleRun(run({ stage: 'restart', updatedAt: at(5) }), { ...live, unitActive: false }))).toBe('interrupted');
  });
});

describe('outcomeOf', () => {
  const over = (o: Partial<SystemUpdateRun>) => outcomeOf(run({ stage: 'finished', result: 'failed', touched: false, ...o }));
  it.each([
    [{ result: 'ok' as const, touched: true }, 'updated'],
    [{ result: 'ok' as const, reason: 'nothing' }, null],
    [{ result: 'went-back' as const, touched: true }, 'went-back'],
    [{ reason: 'install', touched: true }, 'interrupted'],
    [{ reason: 'download', touched: true }, 'interrupted'],
    [{ result: 'went-back' as const, reason: 'once', touched: true }, 'went-back-once'],
    [{ reason: 'offline' }, 'no-connection'],
    [{ reason: 'busy' }, 'busy'],
    [{ reason: 'source' }, 'source'],
    [{ reason: 'broken-package' }, 'broken-package'],
    [{ reason: 'space' }, 'no-space'],
    [{ reason: 'boot-space' }, 'no-boot-space'],
    [{ reason: 'stopped' }, null],
    [{ reason: 'restart-first' }, 'restart-first'],
    [{ reason: 'unusual-boot' }, 'own-setup'],
    [{ reason: 'something new' }, 'failed'],
  ])('%o is %s', (o, expected) => expect(over(o)).toBe(expected));
});

it('shows the message on the wall only from installing to the restart', () => {
  const stages = (['prepare', 'repair', 'download', 'install', 'restart', 'verify', 'finished'] as const).filter((stage) => wallShouldSayUpdating(run({ stage })));
  expect(stages).toEqual(['repair', 'install', 'restart']);
});

it('forgets what was waiting once an update has finished', () => {
  const check = { checkedAt: at(60), count: 112, bytes: 9, packages: [], failedAt: null };
  expect(currentCheck(check, run({ stage: 'finished', result: 'ok', finishedAt: at(5) }))).toMatchObject({ checkedAt: null, count: 0 });
  expect(currentCheck(check, run({ stage: 'finished', result: 'failed', touched: false, finishedAt: at(5) }))).toBe(check);
  // Nothing was left to install: that counts as a look.
  expect(currentCheck(check, run({ stage: 'finished', result: 'ok', reason: 'nothing', touched: false, finishedAt: at(5) }))).toMatchObject({ checkedAt: at(5), count: 0 });
  expect(currentCheck({ ...check, checkedAt: at(1) }, run({ stage: 'finished', finishedAt: at(5) }))?.count).toBe(112);
});

it('says what is in the way of finishing an update, and asks for help once trying again has failed', () => {
  expect(unfinishedReason(run({ reason: 'interrupted' }))).toBeNull();
  expect(unfinishedReason(run({ reason: 'space', again: true }))).toBe('space');
  expect(unfinishedReason(run({ reason: 'download' }))).toBe('no-connection');
  expect(unfinishedReason(run({ reason: 'install' }))).toBeNull();
  expect(unfinishedReason(run({ reason: 'install', again: true }))).toBe('needs-help');
});

it('works out the minutes left from how fast it has gone so far', () => {
  expect(minutesLeft(run(), T)).toBe(4);
  expect(minutesLeft(run({ percent: 5 }), T)).toBeNull();
});

it('looks once a week, at night, and leaves a failed look until the next night', () => {
  const check = { checkedAt: at(6 * 24 * 60), count: 0, bytes: 0, packages: [], failedAt: null };
  expect(checkDue(null, T, 3)).toBe(true);
  expect(checkDue(null, T, 12)).toBe(false);
  expect(checkDue(check, T, 3)).toBe(false);
  expect(checkDue({ ...check, checkedAt: at(8 * 24 * 60) }, T, 3)).toBe(true);
  expect(checkDue({ ...check, checkedAt: null, failedAt: at(60) }, T, 3)).toBe(false);
  expect(checkDue({ ...check, checkedAt: null, failedAt: at(23 * 60) }, T, 3)).toBe(true);
});

it('reads a damaged record as none', () => {
  for (const bad of [null, 'x', {}, { stage: 'dancing' }]) expect(parseSystemUpdateRun(bad)).toBeNull();
  expect(parseSystemUpdateRun({ stage: 'install', percent: 'x', result: 'odd' })).toMatchObject({ percent: 0, result: 'failed' });
});

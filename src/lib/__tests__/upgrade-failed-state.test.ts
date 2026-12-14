import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { getDataRoot } from '../data-transaction';
import { readFailedUpdate } from '../upgrade-failed-state';

/**
 * Reading the marker `finalize-deploy` leaves when it puts the previous
 * version back (scripts/__tests__/finalize-rollback.test.ts covers the
 * writing).
 */

function marker(): string {
  return path.join(getDataRoot(), 'data', 'upgrade-failed.json');
}

function write(fields: Record<string, unknown>) {
  mkdirSync(path.dirname(marker()), { recursive: true });
  writeFileSync(marker(), JSON.stringify(fields));
}

afterEach(() => {
  rmSync(marker(), { force: true });
});

describe('readFailedUpdate', () => {
  it('reads the version that was put back', async () => {
    write({ tag: 'v1.17.2', reason: 'did-not-start', wentBackTo: '1.17.0-beta.0', at: '2026-12-13T10:00:00Z' });
    expect(await readFailedUpdate()).toEqual({
      tag: 'v1.17.2', reason: 'did-not-start', wentBackTo: '1.17.0-beta.0', at: '2026-12-13T10:00:00Z',
    });
  });

  it('reads a marker from an older script, which named neither the reason nor the version put back', async () => {
    write({ tag: 'v1.16.1', at: '2026-10-01T10:00:00Z' });
    expect(await readFailedUpdate()).toEqual({ tag: 'v1.16.1', reason: 'unknown', wentBackTo: null, at: '2026-10-01T10:00:00Z' });
  });

  it('treats an empty version put back as unknown', async () => {
    write({ tag: 'v1.17.2', reason: 'did-not-start', wentBackTo: '', at: '2026-12-13T10:00:00Z' });
    expect((await readFailedUpdate())?.wentBackTo).toBeNull();
  });

  it('is null with no marker', async () => {
    expect(await readFailedUpdate()).toBeNull();
  });
});

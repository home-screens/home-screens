// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import remote from '@/translations/en-US/remote.json';
import { I18nProvider } from '@/i18n/provider';
import { publicFetch } from '@/lib/hub-request';
import { RefusalError } from '@/lib/refusal';
import { isCannotSaveRefusal } from '../useStorageProblem';
import StorageProblemBanner from '@/app/(remote)/remote/components/StorageProblemBanner';

/**
 * A hub whose data folder stops being writable says so on `/api/health` only
 * after some write has failed. The notice used to learn of it at its next
 * poll, a minute later, so a kid ticking a chore saw nothing at the top of the
 * page until long after the tick had come off again.
 */

let storage = 'ok';
const healthAsks = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/health').length;

function hub() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/health') return new Response(JSON.stringify({ storage, install: 'device' }), { status: 200 });
    // Every write: the hub has just found it cannot save.
    storage = 'cannot-write';
    return new Response(JSON.stringify({ error: 'Cannot write', code: 'storage.cannotWrite' }), { status: 507 });
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  storage = 'ok';
});

describe("the kids' storage notice", () => {
  it('shows as soon as a write is refused, without waiting for its next look', async () => {
    hub();
    render(
      <I18nProvider locale="en-US" blob={{ core, remote }}>
        <StorageProblemBanner forKids />
      </I18nProvider>,
    );
    await act(async () => {});
    expect(healthAsks()).toBe(1);
    expect(screen.queryByTestId('storage-problem')).toBeNull();

    await act(async () => { await publicFetch('/api/chores', { method: 'POST' }); });

    expect(healthAsks()).toBe(2);
    expect(screen.getByTestId('storage-problem').textContent).toBe(remote.choresKidView.cannotSave);
  });
});

describe('isCannotSaveRefusal', () => {
  it('knows the refusal of a hub that cannot save from any other', () => {
    expect(isCannotSaveRefusal(new RefusalError(507, 'storage.full', 'Full'))).toBe(true);
    expect(isCannotSaveRefusal(new RefusalError(400, 'lists.nameTooLong', 'Too long'))).toBe(false);
    expect(isCannotSaveRefusal(undefined)).toBe(false);
  });
});

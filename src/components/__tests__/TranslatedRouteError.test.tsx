// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import remote from '@/translations/en-US/remote.json';
import { I18nProvider } from '@/i18n/provider';
import TranslatedRouteError from '../TranslatedRouteError';
import StorageProblemBanner from '@/app/(remote)/remote/components/StorageProblemBanner';
import { RESET_COMMAND_AS_ROOT, DOCKER_RESET_COMMAND_AS_ROOT } from '@/lib/password-reset';

/**
 * A page that could not load says why when the hub knows: a data folder that
 * refuses, or a password file it cannot open. The second must not read as the
 * first: the folder still takes files, restarting does not help, and the fix
 * is the one the sign-in page gives.
 */

function hub(storage: string, install = 'device') {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ storage, install }), { status: 200 })));
}

async function renderError() {
  render(
    <I18nProvider locale="en-US" blob={{ core }}>
      <TranslatedRouteError error={Object.assign(new Error('EACCES'), { digest: 'x' })} />
    </I18nProvider>,
  );
  await act(async () => {});
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a page that could not load', () => {
  it('names the password file and the reset command, not the data folder', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    hub('password-unreadable');
    await renderError();
    const text = screen.getByTestId('route-error').textContent ?? '';
    expect(text).toContain("Home Screens can't open the file that keeps its password, so nobody can sign in.");
    expect(text).toContain(RESET_COMMAND_AS_ROOT);
    expect(text).not.toContain(core.refusals.storage.cannotWrite);
    expect(text).not.toContain(core.storageProblem.deviceFix);
    // A backup is no way out of this one.
    expect(text).not.toContain('backup');
  });

  it('gives the Docker command in Docker', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    hub('password-unreadable', 'docker');
    await renderError();
    expect(screen.getByTestId('route-error').textContent).toContain(DOCKER_RESET_COMMAND_AS_ROOT);
  });

  it('keeps the usual words when the hub reports nothing wrong', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    hub('ok');
    await renderError();
    expect(screen.getByTestId('route-error').textContent).toContain(core.routeError.body);
  });
});

describe("the kids' page while the password file cannot be opened", () => {
  it('tells the kids nothing: their ticks still save', async () => {
    hub('password-unreadable');
    render(
      <I18nProvider locale="en-US" blob={{ core, remote }}>
        <StorageProblemBanner forKids />
      </I18nProvider>,
    );
    await act(async () => {});
    expect(screen.queryByTestId('storage-problem')).toBeNull();
  });
});

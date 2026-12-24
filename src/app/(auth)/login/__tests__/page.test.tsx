// @vitest-environment jsdom

/**
 * The sign-in page when Home Screens cannot open its password file, and the
 * "Back to the wall" link, which only a wall that was sent here is offered,
 * and what someone on their way to the Family remote is told.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  search: '',
  status: { status: 200, body: { authEnabled: true, authenticated: false, hasDisplayToken: false, ipRestricted: false } as unknown },
  install: 'device',
  storage: 'ok',
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock('@/lib/hub-request', () => ({
  publicFetch: vi.fn(async (url: string) => {
    if (url === '/api/auth/status') {
      return new Response(JSON.stringify(mocks.status.body), { status: mocks.status.status });
    }
    if (url === '/api/health') return new Response(JSON.stringify({ install: mocks.install, storage: mocks.storage }), { status: 200 });
    return new Response('{}', { status: 200 });
  }),
}));

import LoginPage from '../page';
import { I18nProvider } from '@/i18n/provider';
import enUSCore from '@/translations/en-US/core.json';
import { DOCKER_RESET_COMMAND_AS_ROOT, RESET_COMMAND_AS_ROOT } from '@/lib/password-reset';

const copy = enUSCore.login;

async function renderPage() {
  render(
    <I18nProvider locale="en-US" blob={{ core: enUSCore }}>
      <LoginPage />
    </I18nProvider>,
  );
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

beforeEach(() => {
  mocks.search = '';
  mocks.install = 'device';
  mocks.storage = 'ok';
  mocks.status = { status: 200, body: { authEnabled: true, authenticated: false, hasDisplayToken: false, ipRestricted: false } };
});

afterEach(() => {
  cleanup();
});

describe('the sign-in page when the password file cannot be opened', () => {
  it('says so and gives the command that fixes it, in place of a form that would fail', async () => {
    mocks.status = {
      status: 507,
      body: { error: 'Home Screens is not allowed to write to its data folder, so nothing can be saved.', code: 'storage.cannotWrite' },
    };
    mocks.search = 'from=%2Feditor';
    await renderPage();
    expect(screen.getByTestId('login-auth-unreadable')).toBeTruthy();
    expect(screen.getByText(copy.unreadable.title)).toBeTruthy();
    expect(screen.getByText(RESET_COMMAND_AS_ROOT)).toBeTruthy();
    expect(screen.queryByText(copy.checkingAuth)).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });

  it('says whose folder it is, not a command that cannot help, when nothing can be saved there', async () => {
    mocks.status = { status: 507, body: { error: 'cannot write', code: 'storage.cannotWrite' } };
    mocks.install = 'docker';
    mocks.storage = 'cannot-write';
    await renderPage();
    const box = screen.getByTestId('login-auth-unreadable');
    expect(box.textContent).toContain(enUSCore.storageProblem.dockerFix);
    expect(box.textContent).not.toContain(DOCKER_RESET_COMMAND_AS_ROOT);
  });

  it('gives the Docker command in Docker', async () => {
    mocks.status = { status: 500, body: { error: 'Failed to check auth status' } };
    mocks.install = 'docker';
    await renderPage();
    expect(screen.getByText(DOCKER_RESET_COMMAND_AS_ROOT)).toBeTruthy();
  });

  it('shows the form when something in front of the hub answers instead', async () => {
    mocks.status = { status: 502, body: '<html>Bad gateway</html>' };
    await renderPage();
    expect(screen.queryByTestId('login-auth-unreadable')).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeTruthy();
  });
});

describe('Back to the wall', () => {
  it('is offered to a wall that was sent here, and leads back to that wall', async () => {
    mocks.search = 'from=%2Fdisplay%2Fkitchen';
    await renderPage();
    const link = screen.getByRole('link', { name: copy.backToDisplay });
    expect(link.getAttribute('href')).toBe('/display/kitchen');
  });

  it('is not offered to someone signing in for the family remote or the editor', async () => {
    for (const from of ['%2Fremote', '%2Feditor', '%2Fdisplayed']) {
      mocks.search = `from=${from}`;
      await renderPage();
      expect(screen.queryByRole('link', { name: copy.backToDisplay }), from).toBeNull();
      cleanup();
    }
    mocks.search = '';
    await renderPage();
    expect(screen.queryByRole('link', { name: copy.backToDisplay })).toBeNull();
  });
});

describe('signing in for the Family remote', () => {
  it('names the page, asks for the Home Screens password and points at Kids\' chores', async () => {
    for (const from of ['%2Fremote', '%2Fremote%3Ftab%3Dmeals']) {
      mocks.search = `from=${from}`;
      await renderPage();
      expect(screen.getByTestId('login-remote-title').textContent, from).toBe(enUSCore.launcher.remote.title);
      expect(screen.getByText(copy.enterHubPassword)).toBeTruthy();
      expect(screen.queryByText(copy.enterPasswordToContinue)).toBeNull();
      expect(screen.getByText(copy.onlyChores)).toBeTruthy();
      expect(screen.getByRole('link', { name: copy.openChores }).getAttribute('href')).toBe('/chores');
      cleanup();
    }
  });

  it('leaves the editor\'s and a wall\'s sign-in as they were', async () => {
    for (const from of ['%2Feditor', '%2Fdisplay%2Fkitchen', '%2Fremotes', '']) {
      mocks.search = from ? `from=${from}` : '';
      await renderPage();
      expect(screen.queryByTestId('login-remote-title'), from).toBeNull();
      expect(screen.getByText(copy.enterPasswordToContinue)).toBeTruthy();
      expect(screen.queryByTestId('login-only-chores')).toBeNull();
      cleanup();
    }
  });

  it('offers no way out to a device that is turned away', async () => {
    mocks.search = 'from=%2Fremote';
    mocks.status = { status: 200, body: { authEnabled: true, authenticated: false, hasDisplayToken: false, ipRestricted: true } };
    await renderPage();
    expect(screen.queryByTestId('login-remote-title')).toBeNull();
    expect(screen.queryByTestId('login-only-chores')).toBeNull();
  });
});

describe('the sign-in page on the way to the Family remote', () => {
  it('offers Kids\' chores at home, and not at the address for outside, where it is not open', async () => {
    mocks.search = 'from=%2Fremote';
    await renderPage();
    expect(screen.getByTestId('login-only-chores')).toBeTruthy();
    cleanup();
    mocks.status = { status: 200, body: { authEnabled: true, authenticated: false, ipRestricted: false, fromOutside: true } };
    await renderPage();
    expect(document.querySelector('input[type="password"]')).toBeTruthy();
    expect(screen.queryByTestId('login-only-chores')).toBeNull();
  });
});

// @vitest-environment jsdom

/** The address a phone visitor carries to a laptop, which opens the editor wherever they are. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import enUSCore from '@/translations/en-US/core.json';
import { __resetOriginForTests } from '@/hooks/useOrigin';
import TabNotSetUp from '@/app/(remote)/remote/components/TabNotSetUp';
import enUSRemote from '@/translations/en-US/remote.json';
import EditorAddressCard from '../EditorAddressCard';

const show = () => render(
  <I18nProvider locale="en-US" blob={{ core: enUSCore }}><EditorAddressCard /></I18nProvider>,
);

let hub: { ok: boolean; body: unknown };
beforeEach(() => {
  __resetOriginForTests();
  hub = { ok: true, body: { origin: 'http://192.168.1.20:3000', outside: true } };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: hub.ok, json: async () => hub.body }) as Response));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openFromOutside = () => vi.stubGlobal('location', { ...window.location, hostname: 'smith.example.com', origin: 'https://smith.example.com' });

it('keeps the address being used from outside, which opens the editor too, and asks the hub nothing', async () => {
  openFromOutside();
  show();
  await waitFor(() => expect(screen.getByTestId('editor-address').textContent).toBe('smith.example.com'));
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps it in the hint for a tab with nothing set up as well', async () => {
  openFromOutside();
  render(<I18nProvider locale="en-US" blob={{ core: enUSCore, remote: enUSRemote }}><TabNotSetUp kind="photos" /></I18nProvider>);
  expect(await screen.findByText('smith.example.com/editor')).toBeTruthy();
});

it('gives the address on the home network in place of "localhost"', async () => {
  hub.body = { origin: 'http://192.168.1.20:3000' };
  show();
  await waitFor(() => expect(screen.getByTestId('editor-address').textContent).toBe('192.168.1.20:3000'));
});

it('shows no "localhost" and copies nothing while the hub does not answer', async () => {
  hub.ok = false;
  show();
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByTestId('editor-address').textContent).toBe('');
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
});

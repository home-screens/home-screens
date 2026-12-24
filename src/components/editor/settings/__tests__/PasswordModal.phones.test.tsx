// @vitest-environment jsdom

/** Turning the password off signs every app phone out, and says so first. */
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const mocks = vi.hoisted(() => ({ phones: [] as unknown[] }));
vi.mock('@/lib/editor-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/editor-fetch')>()),
  editorFetch: async (url: string) => new Response(JSON.stringify(url === '/api/phones' ? { phones: mocks.phones } : {})),
}));

import PasswordModal from '../SecuritySection/PasswordModal';

async function open(phones: number) {
  mocks.phones = Array.from({ length: phones }, (_, i) => ({ id: `p${i}` }));
  render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <PasswordModal mode="disable" onClose={() => {}} onStatusChange={() => {}} onDisplayTokenChange={() => {}} />
    </I18nProvider>,
  );
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
afterEach(cleanup);

const words = enUSEditor.settings.securityPage.modal.disablePhones;

it.each([[1, words.one], [3, words.other]])('warns about %i phone(s) with the app', async (count, line) => {
  await open(count);
  expect(screen.getByTestId('disable-password-phones').textContent).toBe(line.replace('{count}', String(count)));
});

it('says nothing of the app where nobody uses it', async () => {
  await open(0);
  expect(screen.queryByTestId('disable-password-phones')).toBeNull();
});

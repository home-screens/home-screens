// @vitest-environment jsdom

/** The private download link is fetched by a computer at home, so it carries the address there. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const mocks = vi.hoisted(() => ({ hub: { origin: '', offNetwork: false, addressUnknown: false, outside: false, noAnswer: false } }));
vi.mock('@/hooks/useOrigin', () => ({ useOriginStatus: () => mocks.hub }));

import { LinkCard } from '../AutoBackupSection';

async function showLink() {
  render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <LinkCard
        status={{ hasLink: true, lastPulledAt: null } as never}
        backup={{ linkToken: async () => 'secret' } as never}
        when={{ past: () => '' } as never}
      />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: enUSEditor.settings.dataPage.autoBackup.link.show }));
  await screen.findByRole('button', { name: enUSEditor.settings.dataPage.autoBackup.link.hide });
}
afterEach(cleanup);

it('from outside carries the address at home, and says so', async () => {
  mocks.hub = { origin: 'http://192.168.1.20:3000', offNetwork: false, addressUnknown: false, outside: true, noAnswer: false };
  await showLink();
  expect((screen.getByTestId('auto-backup-link-url') as HTMLInputElement).value).toBe('http://192.168.1.20:3000/api/backup/latest?token=secret');
  expect(screen.getByTestId('hub-address-for-home')).toBeTruthy();
});

it('is not written out when the hub cannot tell that address', async () => {
  mocks.hub = { origin: '', offNetwork: false, addressUnknown: true, outside: true, noAnswer: false };
  await showLink();
  expect(screen.queryByTestId('auto-backup-link-url')).toBeNull();
  expect(screen.getByTestId('hub-address-unknown')).toBeTruthy();
});

it('is not written out while the hub has not answered', async () => {
  mocks.hub = { origin: '', offNetwork: false, addressUnknown: false, outside: false, noAnswer: true };
  await showLink();
  expect(screen.queryByTestId('auto-backup-link-url')).toBeNull();
  expect(screen.getByTestId('hub-address-no-answer')).toBeTruthy();
});

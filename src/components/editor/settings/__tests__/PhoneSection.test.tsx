// @vitest-environment jsdom

/**
 * Settings > On your phone: "Add the app" in each state a household can be
 * in. The phone apps send people to this page for "the code and the
 * address", so what is under that heading is checked word for word.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import { LOCALES } from '@/i18n/manifest';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';
import { phoneAppJoinLink } from '@/lib/phone-app';

const HUB = { origin: 'http://192.168.1.20:3000', offNetwork: false, addressUnknown: false, outside: false, noAnswer: false };
const BOTH = { addresses: ['http://192.168.1.20:3000', 'http://kitchen.local:3000'], fromBrowser: false, known: true };

const mocks = vi.hoisted(() => ({
  hub: {} as Record<string, unknown>,
  app: {} as Record<string, unknown>,
  authEnabled: true as boolean,
  install: 'device' as 'device' | 'docker',
  push: vi.fn(),
}));
vi.mock('@/hooks/useOrigin', () => ({ useOriginStatus: () => mocks.hub, useAppAddresses: () => mocks.app }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: async () => ({ ok: true, json: async () => ({ authEnabled: mocks.authEnabled }) }),
}));
vi.mock('@/stores/editor-store', () => ({
  useEditorStore: (pick: (state: unknown) => unknown) => pick({ config: null, hostCapabilities: { install: mocks.install } }),
}));
vi.mock('@/components/editor/settings/SecuritySection/PasswordModal', () => ({ default: () => null }));

import PhoneSection from '../PhoneSection';

const P = enUSEditor.settings.phonePage;

async function show(locale = 'en-US', blob: Record<string, unknown> = { editor: enUSEditor, core: enUSCore }) {
  render(
    <I18nProvider locale={locale as never} blob={blob as never}>
      <PhoneSection />
    </I18nProvider>,
  );
  // The password row leaves "Checking…" once the hub has said whether there is one.
  await waitFor(() => expect(screen.getByTestId('phone-password').textContent).not.toContain(P.password.checking));
  return screen.getByTestId('phone-app');
}

const stepsOf = (app: HTMLElement) => within(within(app).getByTestId('phone-app-steps')).getAllByRole('listitem').map((li) => li.textContent?.replace(/^\d+/, ''));

beforeEach(() => {
  mocks.hub = HUB;
  mocks.app = BOTH;
  mocks.authEnabled = true;
  mocks.install = 'device';
});
afterEach(cleanup);

describe('the words the phone apps send people by', () => {
  it('are the page\'s name in the sidebar and the first section\'s title', async () => {
    // The apps say: "On yours, open Settings, then On your phone. The code and the address are there."
    expect(enUSCore.settingsPages.phone).toBe('On your phone');
    expect(P.app.title).toBe('Add the app');
    await show();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Add the app', "Or use the phone's browser"]);
  });
});

describe('with a password', () => {
  it('shows the code, both addresses as the app writes them, and a last step that asks for the password', async () => {
    const app = await show();
    expect(within(app).getAllByTestId('phone-app-address').map((a) => a.textContent)).toEqual(['192.168.1.20:3000', 'kitchen.local:3000']);
    expect(within(app).getByText(P.app.orByName)).toBeTruthy();
    expect(within(app).getByText(P.app.sayBoth)).toBeTruthy();
    // The code is the first address and nothing secret.
    expect(within(app).getByTestId('phone-app-code').getAttribute('data-link')).toBe('homescreens://join?at=http://192.168.1.20:3000');
    expect(within(app).getByRole('img', { name: P.app.codeLabel })).toBeTruthy();
    expect(stepsOf(app)).toEqual([
      'Get the Home Screens app on the phone, from the App Store or Google Play.',
      'Open it and choose Use it at home.',
      'Pick this Home Screens when the app finds it. Or scan the code, or choose Type its address and type the address above.',
      'Type the Home Screens password.',
    ]);
    expect(within(app).getByTestId('phone-app-finds').textContent).toContain(P.app.finds.title);
    expect(screen.getByTestId('phone-password').textContent).toContain(P.password.on);
    expect(screen.getByRole('button', { name: P.password.manageAction })).toBeTruthy();
    expect(screen.queryByTestId('phone-from-browser')).toBeNull();
  });

  it('says the names of the app\'s buttons in bold', async () => {
    const app = await show();
    const bold = [...app.querySelectorAll('ol b')].map((b) => b.textContent);
    expect(bold).toEqual(['Use it at home', 'Type its address']);
  });
});

describe('with no password', () => {
  beforeEach(() => { mocks.authEnabled = false; });

  it('ends with a tap and no password to type, and offers to set one', async () => {
    const app = await show();
    expect(stepsOf(app)[3]).toBe('Tap Add it. There is no password to type.');
    expect(stepsOf(app)).toHaveLength(4);
    expect(within(app).queryByText(P.app.steps.password)).toBeNull();
    // The code and the addresses are the same: a password changes nothing in them.
    expect(within(app).getByTestId('phone-app-code').getAttribute('data-link')).toBe('homescreens://join?at=http://192.168.1.20:3000');
    expect(screen.getByTestId('phone-password').textContent).toContain(P.password.off);
    expect(screen.getByRole('button', { name: P.password.setUpAction })).toBeTruthy();
  });
});

describe('in Docker, at the address the browser came by', () => {
  beforeEach(() => {
    mocks.install = 'docker';
    mocks.hub = { ...HUB, origin: 'http://192.168.1.50:3000' };
    mocks.app = { addresses: ['http://192.168.1.50:3000'], fromBrowser: true, known: true };
  });

  it('says whose address it is, shows the one, and does not say the app finds the hub', async () => {
    const app = await show();
    expect(screen.getByTestId('phone-from-browser').textContent).toContain(P.fromBrowser.title);
    expect(within(app).getAllByTestId('phone-app-address').map((a) => a.textContent)).toEqual(['192.168.1.50:3000']);
    expect(within(app).getByTestId('phone-app-code').getAttribute('data-link')).toBe('homescreens://join?at=http://192.168.1.50:3000');
    expect(within(app).queryByText(P.app.orByName)).toBeNull();
    expect(within(app).getByText(P.app.sayOne)).toBeTruthy();
    expect(stepsOf(app)[2]).toBe('Scan the code, or choose Type its address and type the address above.');
    expect(app.textContent).not.toContain('when the app finds it');
    expect(within(app).getByTestId('phone-app-findsNot').textContent).toContain(P.app.findsNot.title);
    expect(within(app).queryByTestId('phone-app-finds')).toBeNull();
  });

  it('keeps the notice to a hub that could not tell its own address', async () => {
    // A container that was given HS_PUBLIC_URL knows its address.
    mocks.app = { addresses: ['http://192.168.1.50:3000'], fromBrowser: false, known: true };
    await show();
    expect(screen.queryByTestId('phone-from-browser')).toBeNull();
  });
});

describe('with no address a phone can use', () => {
  it('at "localhost" shows the notice and no code, address or steps', async () => {
    mocks.hub = { origin: 'http://localhost:3000', offNetwork: false, addressUnknown: true, outside: false, noAnswer: false };
    mocks.app = { addresses: [], fromBrowser: false, known: true };
    const app = await show();
    expect(screen.getByTestId('hub-address-unknown')).toBeTruthy();
    expect(within(app).getByTestId('phone-app-no-address').textContent).toBe(P.app.noAddress);
    expect(within(app).queryByTestId('phone-app-code')).toBeNull();
    expect(within(app).queryByTestId('phone-app-address')).toBeNull();
    expect(within(app).queryByTestId('phone-app-steps')).toBeNull();
    expect(document.body.innerHTML).not.toContain('homescreens://');
  });

  it('draws an empty frame and no words about an address until the hub has answered', async () => {
    mocks.hub = { ...HUB, origin: '' };
    mocks.app = { addresses: [], fromBrowser: false, known: false };
    const app = await show();
    expect(within(app).getByTestId('phone-app-code').getAttribute('data-link')).toBe('');
    expect(within(app).queryByRole('img')).toBeNull();
    expect(within(app).queryByTestId('phone-app-no-address')).toBeNull();
    expect(app.textContent).not.toContain(P.app.sayOne);
  });
});

describe('in every language', () => {
  it('the example address in "no address yet" is one the app takes, and each sentence with a button leaves room for it', async () => {
    for (const locale of Object.keys(LOCALES)) {
      const editor = (await import(`@/translations/${locale}/editor.json`)).default as typeof enUSEditor;
      const page = editor.settings.phonePage;
      const example = /\d+\.\d+\.\d+\.\d+:\d+/.exec(page.app.noAddress)?.[0];
      expect(phoneAppJoinLink(`http://${example}`), locale).toBe('homescreens://join?at=http://192.168.1.20:3000');
      for (const step of ['open', 'pick', 'scan', 'noPassword'] as const) {
        expect(page.app.steps[step].split('{button}'), `${locale} ${step}`).toHaveLength(2);
      }
      expect(page.phones.split('{security}'), locale).toHaveLength(2);
      expect(page.fromBrowser.body, locale).toContain('HS_PUBLIC_URL');
    }
  });

  it('the steps name the app\'s buttons as the app does', async () => {
    const editor = (await import('@/translations/de-DE/editor.json')).default;
    const core = (await import('@/translations/de-DE/core.json')).default;
    cleanup();
    render(
      <I18nProvider locale={'de-DE' as never} blob={{ editor, core } as never}>
        <PhoneSection />
      </I18nProvider>,
    );
    const app = await screen.findByTestId('phone-app');
    await waitFor(() => expect(within(app).getAllByRole('listitem')).toHaveLength(4));
    expect([...app.querySelectorAll('ol b')].map((b) => b.textContent)).toEqual(['Use it at home', 'Type its address']);
    expect(screen.getAllByRole('heading', { level: 2 })[0].textContent).toBe(editor.settings.phonePage.app.title);
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/i18n';
import enUSCore from '@/translations/en-US/core.json';
import enUSEditor from '@/translations/en-US/editor.json';
import type { PhoneApiEntry } from '@/lib/phones-api-types';

const mocks = vi.hoisted(() => ({ editorFetch: vi.fn(), confirm: vi.fn() }));
vi.mock('@/lib/editor-fetch', () => ({ editorFetch: mocks.editorFetch }));
vi.mock('@/hooks/useFamilyData', () => ({ useFamilyData: () => ({ members: [{ id: 'm1', name: 'Dana' }] }) }));
vi.mock('@/stores/confirm-store', () => ({ useConfirmStore: { getState: () => ({ confirm: mocks.confirm }) } }));

import PhonesPanel from '../SecuritySection/PhonesPanel';

const phone = (over: Partial<PhoneApiEntry>): PhoneApiEntry => ({
  id: 'p1', name: 'Kitchen iPhone', memberId: 'm1', createdAt: 1, lastSeenAt: Date.now() - 3 * 60_000, notifications: true, view: { kind: 'grownUp' }, ...over,
});

let listed: PhoneApiEntry[];
let removal: { ok: boolean; status: number } | Error;
let change: { ok: boolean; status: number; json?: () => Promise<unknown> } | Error;

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  listed = [phone({}), phone({ id: 'p2', name: 'Old iPhone', memberId: null, lastSeenAt: Date.now() - 60_000 })];
  removal = { ok: true, status: 200 };
  change = { ok: true, status: 200, json: async () => ({ view: { kind: 'kid', memberId: 'm1', everybody: false } }) };
  mocks.confirm.mockResolvedValue(true);
  mocks.editorFetch.mockImplementation(async (_url: string, init?: { method?: string }) => {
    if (init?.method === 'PUT') {
      if (change instanceof Error) throw change;
      return change;
    }
    if (init?.method !== 'DELETE') return { ok: true, status: 200, json: async () => ({ phones: listed }) };
    if (removal instanceof Error) throw removal;
    return removal;
  });
});

const open = () => render(<I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}><PhonesPanel /></I18nProvider>);
const removals = () => mocks.editorFetch.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url);

describe('the signed-in phones', () => {
  it('lists each by name, whose it is and when it was last used, the latest first', async () => {
    const { findByTestId, getAllByTestId } = open();
    expect((await findByTestId('phone-p1')).textContent).toMatch(/^Kitchen iPhoneDanalast used .+Grown-upKid view: everyone's choresKid view: DanaRemove$/);
    expect(getAllByTestId(/^phone-p/).map((row) => row.getAttribute('data-testid'))).toEqual(['phone-p2', 'phone-p1']);
  });

  it('shows nothing while no phone is signed in', async () => {
    listed = [];
    const { container } = open();
    await waitFor(() => { expect(mocks.editorFetch).toHaveBeenCalled(); });
    expect(container.textContent).toBe('');
  });

  it('asks before removing, and removes the one asked for', async () => {
    const { findByTestId, queryByTestId } = open();
    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click((await findByTestId('phone-p1')).querySelector('button')!);
    await waitFor(() => { expect(mocks.confirm).toHaveBeenCalledTimes(1); });
    expect(JSON.stringify(mocks.confirm.mock.calls[0][0])).toContain('Kitchen iPhone');
    expect(removals()).toEqual([]);

    fireEvent.click((await findByTestId('phone-p1')).querySelector('button')!);
    await waitFor(() => { expect(queryByTestId('phone-p1')).toBeNull(); });
    expect(removals()).toEqual(['/api/phones/p1']);
    expect(queryByTestId('phone-p2')).not.toBeNull();
  });

  it.each([['the hub could not save it', { ok: false, status: 500 }], ['the hub is out of reach', new Error('offline')]])('keeps the row and says so when %s', async (_what, answer) => {
    removal = answer;
    const { findByTestId, findByRole, getByTestId } = open();
    fireEvent.click((await findByTestId('phone-p1')).querySelector('button')!);
    expect((await findByRole('alert')).textContent).toBe("Couldn't sign that phone out. Try again.");
    expect(getByTestId('phone-p1')).toBeTruthy();
  });

  it('takes a phone that had already signed itself out off the list', async () => {
    removal = { ok: false, status: 404 };
    const { findByTestId, queryByTestId, queryByRole } = open();
    fireEvent.click((await findByTestId('phone-p1')).querySelector('button')!);
    await waitFor(() => { expect(queryByTestId('phone-p1')).toBeNull(); });
    expect(queryByRole('alert')).toBeNull();
  });

  const choice = async (view: ReturnType<typeof open>) => (await view.findByLabelText('What Kitchen iPhone is for')) as HTMLSelectElement;
  const asked = () => mocks.editorFetch.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([url, init]) => [url, JSON.parse(init.body)]);

  it('hands a phone to one child or to all of them, and gives it back', async () => {
    const view = open();
    fireEvent.change(await choice(view), { target: { value: 'one:m1' } });
    await waitFor(async () => { expect((await choice(view)).value).toBe('one:m1'); });
    fireEvent.change(await choice(view), { target: { value: 'everybody' } });
    fireEvent.change(await choice(view), { target: { value: 'grownUp' } });
    await waitFor(() => { expect(asked()).toEqual([
      ['/api/phones/p1', { view: { kind: 'kid', memberId: 'm1' } }],
      ['/api/phones/p1', { view: { kind: 'kid', everybody: true } }],
      ['/api/phones/p1', { view: { kind: 'grownUp' } }],
    ]); });
  });

  it('keeps showing what the phone is for when the change could not be saved, and says so', async () => {
    for (const answer of [{ ok: false, status: 500 }, new Error('offline')]) {
      cleanup();
      change = answer;
      const view = open();
      fireEvent.change(await choice(view), { target: { value: 'one:m1' } });
      expect((await view.findByRole('alert')).textContent).toBe("Couldn't change that phone. Try again.");
      expect((await choice(view)).value).toBe('grownUp');
    }
  });

  it('says a phone is for nobody once its child has left, and only then', async () => {
    listed = [phone({ view: { kind: 'kid', memberId: null, everybody: false } })];
    const select = await choice(open());
    expect(select.selectedOptions[0].textContent).toBe('Kid view: nobody yet');
  });
});

// @vitest-environment jsdom

import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import type { PluginAuth } from '@/types/plugins';

const { editorFetch } = vi.hoisted(() => ({ editorFetch: vi.fn() }));
vi.mock('@/lib/editor-fetch', () => ({ editorFetch, isSessionExpired: () => false }));

import PluginAccountSection from '../PluginAccountSection';

const BASE = '/api/plugins/auth/fit';
const words = editor.settings.pluginAuth.account;
const AUTH = { type: 'garmin', perPerson: true } as unknown as PluginAuth;

let family: { id: string; name: string }[];
let connected: Set<string>;
let calls: string[];

beforeEach(() => {
  family = [{ id: 'mia', name: 'Mia' }, { id: 'dad', name: 'Dad' }];
  connected = new Set(['shared', 'mia']);
  calls = [];
  editorFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    const { pathname, searchParams } = new URL(url, 'http://hub');
    const who = searchParams.get('memberId') ?? 'shared';
    if (pathname.endsWith('/start')) connected.add(who);
    if (pathname.endsWith('/disconnect')) connected.delete(who);
    if (!pathname.endsWith('/status')) return Response.json({ connected: true });
    return Response.json({
      connected: connected.has(who),
      ...(who === 'shared' ? { members: family.map((m) => ({ ...m, color: '#f472b6', connected: connected.has(m.id) })) } : {}),
    });
  });
});
afterEach(cleanup);

function Card({ initial, onChange }: { initial?: string; onChange?: (id: string | undefined) => void }) {
  const [memberId, setMemberId] = useState(initial);
  return (
    <I18nProvider locale="en-US" blob={{ core, editor }}>
      <PluginAccountSection pluginId="fit" auth={AUTH} memberId={memberId} onMemberChange={(id) => { setMemberId(id); onChange?.(id); }} />
    </I18nProvider>
  );
}
const picker = () => screen.findByLabelText<HTMLSelectElement>(words.label);
const labels = (select: HTMLSelectElement) => [...select.options].map((option) => option.text);

describe('whose account a card shows', () => {
  it('starts on the shared account and says who has not signed in', async () => {
    render(<Card />);
    const select = await picker();
    expect(select.selectedOptions[0].text).toBe('Shared by everyone');
    expect(labels(select)).toEqual(['Shared by everyone', 'Mia', 'Dad (not connected)']);
    expect(screen.getByText(words.sharedHint)).toBeTruthy();
    expect(await screen.findByText('Connected')).toBeTruthy();
  });

  it('signs in the person who is picked, and the list catches up', async () => {
    const onChange = vi.fn();
    render(<Card onChange={onChange} />);
    fireEvent.change(await picker(), { target: { value: 'dad' } });
    expect(onChange).toHaveBeenLastCalledWith('dad');
    expect(screen.getByText("This card shows Dad's own account.")).toBeTruthy();

    fireEvent.change(await screen.findByPlaceholderText('Email'), { target: { value: 'd@example.com' } });
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Connected')).toBeTruthy();
    expect(calls).toContain(`POST ${BASE}/start?memberId=dad`);
    await waitFor(async () => expect(labels(await picker())).toContain('Dad'));
  });

  it('disconnects only the person who is picked', async () => {
    render(<Card initial="mia" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await waitFor(async () => expect(labels(await picker())).toContain('Mia (not connected)'));
    expect([...connected]).toEqual(['shared']);
  });

  it('drops what was typed for one person when another is picked', async () => {
    connected.clear();
    render(<Card initial="mia" />);
    fireEvent.change(await screen.findByPlaceholderText('Password'), { target: { value: 'secret' } });
    fireEvent.change(await picker(), { target: { value: 'dad' } });
    expect((await screen.findByPlaceholderText<HTMLInputElement>('Password')).value).toBe('');
  });

  it('goes back to the shared account by forgetting the person', async () => {
    const onChange = vi.fn();
    render(<Card initial="mia" onChange={onChange} />);
    fireEvent.change(await picker(), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('asks for someone else, and offers no sign-in, when the person was removed', async () => {
    render(<Card initial="gran" />);
    expect((await picker()).value).toBe('gran');
    expect(screen.getByText(words.gone)).toBeTruthy();
    expect(screen.queryByPlaceholderText('Email')).toBeNull();
    expect(screen.queryByText('Connected')).toBeNull();
  });

  it('points to the Family page when nobody is on the list yet', async () => {
    family = [];
    render(<Card />);
    const link = await screen.findByRole('link', { name: 'Settings > Family' });
    expect(link.getAttribute('href')).toContain('family');
    expect(await screen.findByText('Connected')).toBeTruthy();
  });
});

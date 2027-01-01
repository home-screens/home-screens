// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SystemUpdateAnswer, SystemUpdateRun } from '@/lib/system-update-rules';

const mocks = vi.hoisted(() => ({ editorFetch: vi.fn() }));
vi.mock('@/lib/editor-fetch', () => ({ editorFetch: mocks.editorFetch, isSessionExpired: () => false }));
vi.mock('@/components/editor/useEditorHouseholdClock', () => ({ useEditorHouseholdTimezone: () => 'UTC' }));

import RaspberryPiUpdateSection from '../RaspberryPiUpdateSection';
import { useRaspberryPiUpdate } from '../useRaspberryPiUpdate';
import { useConfirmStore } from '@/stores/confirm-store';
import { I18nProvider } from '@/i18n/provider';
import editor from '@/translations/en-US/editor.json';
import core from '@/translations/en-US/core.json';

const copy = editor.settings.systemPage.raspberryPi;
const NOW = '2027-01-10T12:00:00Z';
const RUN: SystemUpdateRun = {
  stage: 'install', startedAt: NOW, stageAt: '2027-01-10T11:58:00Z', updatedAt: NOW, finishedAt: '', bootId: 'one', result: '', reason: '',
  count: 112, total: 123, done: 64, percent: 50, bytes: 280_000_000, needKb: 0, freeKb: 0, touched: true, again: false,
};
const CHECK = { checkedAt: NOW, count: 2, bytes: 280_000_000, packages: [{ name: 'openssl', from: '1', to: '2' }], failedAt: null };
let answer: SystemUpdateAnswer & { log?: string };
let post: () => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function Page({ first = false }: { first?: boolean }) {
  return <RaspberryPiUpdateSection update={useRaspberryPiUpdate()} homeScreensFirst={first} disabled={false} />;
}
async function show(over: Partial<typeof answer>, first = false) {
  answer = { supported: true, copying: false, run: null, check: null, lowPower: false, lastBackupElsewhere: null, ...over };
  const view = render(<I18nProvider locale="en-US" blob={{ editor, core }}><Page first={first} /></I18nProvider>);
  await act(async () => {});
  return view;
}
const posts = () => mocks.editorFetch.mock.calls.filter(([, init]) => init?.method === 'POST');
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string) => act(async () => { fireEvent.click(button(name)); });

beforeEach(() => {
  post = () => json({ ok: true });
  mocks.editorFetch.mockReset().mockImplementation(async (_url: string, init?: { method?: string }) => (init?.method === 'POST' ? post() : json(answer)));
});
afterEach(cleanup);

describe('Raspberry Pi updates', () => {
  it('is not there on a computer it cannot update', async () => {
    const { container } = await show({ supported: false });
    expect(container.innerHTML).toBe('');
  });

  it('asks before it starts, and says what to expect', async () => {
    await show({ check: CHECK });
    expect(screen.getByText('2 updates are ready')).toBeTruthy();
    await press(copy.ready.button);
    expect(posts()).toHaveLength(0);
    expect(screen.getByText(copy.dialog.dontUnplug)).toBeTruthy();
    expect(screen.getByText(copy.dialog.backupLink)).toBeTruthy();
    await press(copy.dialog.confirm);
    expect(JSON.parse(posts()[0][1].body)).toEqual({ action: 'start' });
  });

  it('warns about a weak power supply', async () => {
    await show({ check: CHECK, lowPower: true });
    await press(copy.ready.button);
    expect(screen.getByText(copy.dialog.lowPowerTitle)).toBeTruthy();
    expect(button(copy.dialog.confirmAnyway)).toBeTruthy();
  });

  it('lets a waiting Home Screens update go first', async () => {
    await show({ check: CHECK }, true);
    expect(screen.getByText(copy.ready.homeScreensFirst)).toBeTruthy();
    expect(button(copy.ready.button).disabled).toBe(true);
  });

  it('can be stopped while downloading and not while installing', async () => {
    await show({ run: { ...RUN, stage: 'download', touched: false } });
    expect(button(copy.progress.stop)).toBeTruthy();
    cleanup();
    await show({ run: RUN, check: CHECK, log: 'Setting up openssl' });
    expect(screen.queryByRole('button', { name: copy.progress.stop })).toBeNull();
    expect(screen.getByText('Installing 64 of 123')).toBeTruthy();
    expect(screen.queryByText('2 updates are ready')).toBeNull();
    await press(copy.progress.showDetails);
    expect(screen.getByTestId('pi-update-log').textContent).toContain('openssl');
  });

  it.each([
    [{ result: 'ok' as const }, copy.updated.title, core.actions.ok],
    [{ result: 'went-back' as const }, copy.wentBack.title, core.actions.ok],
    [{ result: 'failed' as const, reason: 'interrupted' }, copy.interrupted.title, copy.interrupted.button],
    [{ result: 'went-back' as const, reason: 'once' }, copy.wentBack.title, copy.wentBack.tryOnce],
    [{ result: 'failed' as const, reason: 'busy', touched: false }, copy.failed.title, copy.tryAgain],
    [{ result: 'failed' as const, reason: 'broken-package', touched: false }, copy.failed.title, core.actions.ok],
    [{ result: 'failed' as const, reason: 'space', touched: false }, copy.noSpace.title, copy.tryAgain],
    [{ result: 'failed' as const, reason: 'download', touched: false }, copy.noConnection.title, copy.tryAgain],
    [{ result: 'failed' as const, reason: 'unusual-boot', touched: false }, copy.failed.title, core.actions.ok],
  ])('after %o says "%s"', async (over, title, action) => {
    await show({ run: { ...RUN, stage: 'finished', finishedAt: NOW, ...over } });
    expect(screen.getByText(title)).toBeTruthy();
    expect(button(action)).toBeTruthy();
  });

  it('offers a kernel that failed once in one place only', async () => {
    await show({ check: CHECK, run: { ...RUN, stage: 'finished', finishedAt: NOW, result: 'went-back', reason: 'once' } });
    expect(screen.getByRole('button', { name: copy.wentBack.tryOnce })).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.ready.button })).toBeNull();
  });

  it('says what is in the way of finishing', async () => {
    const cut = { ...RUN, stage: 'finished' as const, finishedAt: NOW, result: 'failed' as const, needKb: 2048, freeKb: 1024 };
    await show({ run: { ...cut, reason: 'space' } });
    expect(screen.getByTestId('pi-update-outcome').textContent).toContain('2.0 MB is needed and 1.0 MB is free');
    cleanup();
    await show({ run: { ...cut, reason: 'install' } });
    expect(screen.getByText(copy.interrupted.line)).toBeTruthy();
    cleanup();
    await show({ run: { ...cut, reason: 'install', again: true } });
    expect(screen.getByText(editor.settings.statsSection.ownScreen.diagnosticsLink)).toBeTruthy();
  });

  it('asks before it goes on without the copy it promised', async () => {
    await show({ check: CHECK });
    post = () => json({ code: 'backup.noCopyBefore' }, 409);
    await press(copy.ready.button);
    await press(copy.dialog.confirm);
    const asked = useConfirmStore.getState();
    expect(asked.options.title).toBe(copy.noCopy.title);
    expect(posts()).toHaveLength(1);
    post = () => json({ ok: true });
    await act(async () => { asked.respond(true); });
    expect(JSON.parse(posts()[1][1].body)).toEqual({ action: 'start', withoutCopy: true });
  });

  it('asks for the device password when the Pi needs it', async () => {
    await show({ check: CHECK });
    post = () => json({ error: 'x', needsSudoPassword: true }, 409);
    await press(copy.checkNow);
    expect(screen.getByText(editor.sudoPrompt.title)).toBeTruthy();
  });
});

// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import core from '@/translations/en-US/core.json';
import remote from '@/translations/en-US/remote.json';
import { I18nProvider } from '@/i18n/provider';
import type { MediaInventory, MediaInventoryItem } from '@/lib/media-inventory';
import type { MediaUse } from '@/lib/media-usage';
import type { DeleteLibraryFilesResult } from '@/lib/library-client';

/**
 * Deleting from the phone's Photos tab: which photo the viewer shows once the
 * one on view has gone, and what is said when the hub keeps a photo. The hub
 * is a stub that holds one library and answers a delete the way a test says.
 */

let library: MediaInventory;
let answerDelete: (paths: string[]) => DeleteLibraryFilesResult;
const deleteCalls: string[][] = [];
const toasts: Array<{ message: string; tone: string }> = [];

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: vi.fn(async (url: string) => {
    const body = url.startsWith('/api/backgrounds/inventory') ? library : { connected: false };
    return { ok: true, status: 200, json: async () => body } as unknown as Response;
  }),
  isSessionExpired: () => false,
}));

vi.mock('@/lib/library-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library-client')>()),
  deleteLibraryFiles: vi.fn(async (paths: string[]) => {
    deleteCalls.push(paths);
    const result = answerDelete(paths);
    library = { ...library, items: library.items.filter((item) => !result.deleted.includes(item.path)) };
    return result;
  }),
}));

vi.mock('../../remote-toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../remote-toast')>()),
  showToast: (message: string, tone = 'info') => { toasts.push({ message, tone }); },
}));

const { default: PhotosTab } = await import('../PhotosTab');

/** Newest first on the phone, so a later `mtimeMs` is an earlier tile. */
const photo = (path: string, mtimeMs: number): MediaInventoryItem => ({ path, kind: 'image', bytes: 2048, mtimeMs, width: 40, height: 30 });

function seed(items: MediaInventoryItem[], usage: Record<string, MediaUse[]> = {}) {
  library = { items, directories: [], usage, missing: [], storage: { bytes: 4096, freeBytes: 50 * 1024 ** 3 }, slideshows: [] };
}

const allGo = (paths: string[]): DeleteLibraryFilesResult => ({ deleted: paths, kept: [], failed: 0 });

function wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ core, remote }}>{children}</I18nProvider>;
}

async function openTab() {
  render(<PhotosTab directory="" />, { wrapper });
  await waitFor(() => expect(screen.getAllByTestId('photo-tile').length).toBeGreaterThan(0));
}

const tile = (path: string) => screen.getAllByTestId('photo-tile').find((el) => el.getAttribute('data-path') === path)!;
const shownSrc = () => decodeURIComponent(screen.getByTestId('photo-viewer-image').getAttribute('src') ?? '');

/** Delete in the viewer, then the answer in the sheet, which ignores a tap in its first moments. */
async function deleteFromViewer() {
  fireEvent.click(screen.getByTestId('photo-viewer-delete'));
  const sheet = await screen.findByTestId('confirm-sheet');
  const confirm = within(sheet).getByRole('button', { name: 'Delete' });
  await waitFor(() => {
    fireEvent.click(confirm);
    expect(deleteCalls.length).toBe(1);
  }, { timeout: 2000 });
  await waitFor(() => expect(toasts.length).toBe(1));
}

beforeEach(() => {
  deleteCalls.length = 0;
  toasts.length = 0;
  answerDelete = allGo;
  window.history.replaceState(null, '', '/remote?tab=photos');
  // jsdom has neither of these; the viewer watches its panel's height and asks
  // whether the phone is on its side.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PhotosTab: deleting the photo on view', () => {
  it('asks first, deletes that one photo and moves on to the next', async () => {
    seed([photo('a.jpg', 300), photo('b.jpg', 200), photo('c.jpg', 100)]);
    await openTab();
    fireEvent.click(tile('b.jpg'));
    expect(screen.getByTestId('photo-viewer-count').textContent).toBe('2 of 3');

    fireEvent.click(screen.getByTestId('photo-viewer-delete'));
    const sheet = await screen.findByTestId('confirm-sheet');
    expect(sheet.textContent).toContain('Delete this photo?');
    expect(sheet.textContent).toContain('It comes out of the photo library for good.');
    expect(deleteCalls).toEqual([]);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('confirm-sheet')).toBeNull();

    await deleteFromViewer();
    expect(deleteCalls).toEqual([['b.jpg']]);
    expect(toasts).toEqual([{ message: 'Photo deleted', tone: 'info' }]);
    await waitFor(() => expect(screen.getByTestId('photo-viewer-count').textContent).toBe('2 of 2'));
    expect(shownSrc()).toContain('c.jpg');
  });

  it('goes back one when the last photo in the folder is deleted', async () => {
    seed([photo('a.jpg', 300), photo('b.jpg', 200), photo('c.jpg', 100)]);
    await openTab();
    fireEvent.click(tile('c.jpg'));
    await deleteFromViewer();
    await waitFor(() => expect(screen.getByTestId('photo-viewer-count').textContent).toBe('2 of 2'));
    expect(shownSrc()).toContain('b.jpg');
  });

  it('closes the viewer when the only photo is deleted', async () => {
    seed([photo('a.jpg', 300)]);
    await openTab();
    fireEvent.click(tile('a.jpg'));
    await deleteFromViewer();
    await waitFor(() => expect(screen.queryByTestId('photo-viewer')).toBeNull());
    expect(screen.getByTestId('photos-empty')).toBeTruthy();
  });

  it('stays on the photo and says why when the hub keeps it', async () => {
    seed([photo('a.jpg', 300), photo('b.jpg', 200)]);
    answerDelete = (paths) => ({ deleted: [], kept: [{ path: paths[0], usage: [{ kind: 'screen', name: 'Hall', configPath: 'screens[0].backgroundImage' }] }], failed: 0 });
    await openTab();
    fireEvent.click(tile('a.jpg'));
    await deleteFromViewer();
    expect(toasts).toEqual([{ message: "It's still needed on the wall, so it stayed.", tone: 'error' }]);
    expect(screen.getByTestId('photo-viewer-count').textContent).toBe('1 of 2');
    expect(shownSrc()).toContain('a.jpg');
  });

  it('stays on the photo when the delete did not go through', async () => {
    seed([photo('a.jpg', 300), photo('b.jpg', 200)]);
    answerDelete = () => ({ deleted: [], kept: [], failed: 1 });
    await openTab();
    fireEvent.click(tile('a.jpg'));
    await deleteFromViewer();
    expect(toasts).toEqual([{ message: "Couldn't delete it. Try again.", tone: 'error' }]);
    expect(screen.getByTestId('photo-viewer-count').textContent).toBe('1 of 2');
  });

  it('offers no Delete on a photo a screen uses on its own', async () => {
    seed([photo('a.jpg', 300), photo('b.jpg', 200)], { 'a.jpg': [{ kind: 'screen', name: 'Hall', configPath: 'screens[0].backgroundImage' }] });
    await openTab();
    fireEvent.click(tile('a.jpg'));
    expect(screen.queryByTestId('photo-viewer-delete')).toBeNull();
    expect(screen.getByTestId('photo-viewer-move')).toBeTruthy();
  });
});

describe('PhotosTab: deleting picked photos', () => {
  const hall: MediaUse = { kind: 'screen', name: 'Hall', configPath: 'screens[0].backgroundImage' };

  it('says why instead of asking when everything picked has to stay', async () => {
    seed([photo('a.jpg', 300), photo('b.jpg', 200)], { 'a.jpg': [hall] });
    await openTab();
    fireEvent.click(screen.getByTestId('photos-select'));
    fireEvent.click(tile('a.jpg'));
    fireEvent.click(screen.getByTestId('photos-delete'));
    expect(toasts).toEqual([{ message: '1 is used on a screen and stays.', tone: 'error' }]);
    expect(screen.queryByTestId('confirm-sheet')).toBeNull();
    expect(deleteCalls).toEqual([]);
  });

  it('asks about the ones that can go and says which stays', async () => {
    seed([photo('a.jpg', 300), photo('b.jpg', 200)], { 'a.jpg': [hall] });
    await openTab();
    fireEvent.click(screen.getByTestId('photos-select'));
    fireEvent.click(screen.getByTestId('photos-select-all'));
    fireEvent.click(screen.getByTestId('photos-delete'));
    const sheet = await screen.findByTestId('confirm-sheet');
    expect(sheet.textContent).toContain('Delete this photo?');
    expect(sheet.textContent).toContain('1 is used on a screen and stays.');
  });
});

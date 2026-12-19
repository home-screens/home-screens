// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/i18n/provider';
import { displayCache } from '@/lib/display-cache';
import enUSEditor from '@/translations/en-US/editor.json';

const editorFetch = vi.fn();
vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (...args: unknown[]) => editorFetch(...args),
  isSessionExpired: () => false,
}));

// The household's time zone, so a date reads the same on any machine.
vi.mock('@/components/editor/useEditorHouseholdClock', async (original) => ({
  ...(await original<typeof import('@/components/editor/useEditorHouseholdClock')>()),
  useEditorHouseholdTimezone: () => 'America/Chicago',
}));

import { ICloudSourceFields } from '../ICloudSourceFields';

const ALBUM_LINK = 'https://www.icloud.com/sharedalbum/#B125ON9t3mbLNC';
const PHOTO_LINK = 'https://share.icloud.com/photos/0f0a3hdUxHZ0-C8uQ7Dq1JxLw';

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ editor: enUSEditor }}>{children}</I18nProvider>;
}

function renderSection(albumUrl: string) {
  const set = vi.fn();
  const view = render(
    <ICloudSourceFields source={{ kind: 'icloud', albumUrl }} onChange={set} />,
    { wrapper: Wrapper },
  );
  return { set, view };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Answers the list from `lists` in turn, and the album's age from `lastAdded`. */
function answerAlbum(lists: Response[], lastAdded: string | null = null) {
  editorFetch.mockImplementation(async (url: string) => (
    String(url).includes('info=lastAdded') ? jsonResponse({ lastAdded }) : lists.shift() ?? jsonResponse([])
  ));
}

/** How many times the album's list was asked for. */
const listCalls = () => editorFetch.mock.calls.filter(([url]) => !String(url).includes('info=')).length;

const ONE_PHOTO = () => jsonResponse([{ url: 'data:image/gif;base64,AAA', type: 'image' }]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
  editorFetch.mockReset();
  displayCache.clear();
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('ICloudSourceFields wrong-link bridge', () => {
  it('shows the album preview strip (no bridge) for a Shared Album link', async () => {
    editorFetch.mockResolvedValue(jsonResponse([{ url: 'data:image/gif;base64,AAA', type: 'image' }]));

    const { view } = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(view.queryByText(/This is a photo link/)).toBeNull();
    expect(view.container.querySelectorAll('img')).toHaveLength(1);
    const previewUrl = String(editorFetch.mock.calls[0][0]);
    expect(previewUrl).toContain('/api/photo-source/media?kind=icloud&link=');
  });

  it('says it is checking an album link, then to check the link when the album read as empty', async () => {
    let answer: (r: Response) => void = () => {};
    editorFetch.mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; }));

    const { view } = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.getByTestId('icloud-checking').textContent).toBe('Checking the album…');

    // A dead link, or sharing turned off: the hub answers an empty album.
    await act(async () => { answer(jsonResponse([])); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.queryByTestId('icloud-checking')).toBeNull();
    expect(view.getByText(/Nothing found yet\. Check the link/)).toBeTruthy();
    expect(view.queryByTestId('icloud-no-answer')).toBeNull();
  });

  it('says a big album takes a while once the check has run for some seconds', async () => {
    editorFetch.mockImplementation(() => new Promise<Response>(() => {}));

    const { view } = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(7_999); });
    expect(view.getByTestId('icloud-checking').textContent).toBe('Checking the album…');

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(view.getByTestId('icloud-checking').textContent).toBe('Still checking. A big album can take a minute.');
  });

  it('does not blame the link when the hub could not read the album, and offers another try', async () => {
    answerAlbum([jsonResponse({ error: 'Failed to load photos' }, 500), ONE_PHOTO()]);

    const { view } = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.getByTestId('icloud-no-answer').textContent).toContain("iCloud didn't answer just now. Your link may be fine.");
    expect(view.queryByText(/Check the link/)).toBeNull();

    await act(async () => { fireEvent.click(view.getByText('Try again')); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(listCalls()).toBe(2);
    expect(view.queryByTestId('icloud-no-answer')).toBeNull();
    expect(view.getByText('Link looks good')).toBeTruthy();
  });

  it('says the same when the request never reached the hub', async () => {
    editorFetch.mockRejectedValue(new TypeError('Failed to fetch'));

    const { view } = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.getByTestId('icloud-no-answer')).toBeTruthy();
  });

  it('does not show the last album\'s photos beside a read that failed', async () => {
    answerAlbum([ONE_PHOTO(), jsonResponse({ error: 'Failed to load photos' }, 500)], '2026-01-05T10:00:00Z');
    const set = vi.fn();
    const view = render(<ICloudSourceFields source={{ kind: 'icloud', albumUrl: ALBUM_LINK }} onChange={set} />, { wrapper: Wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.container.querySelectorAll('img')).toHaveLength(1);
    expect(view.getByTestId('icloud-quiet-album')).toBeTruthy();

    view.rerender(<ICloudSourceFields source={{ kind: 'icloud', albumUrl: 'https://www.icloud.com/sharedalbum/#B0aG5oqs3qGhrh' }} onChange={set} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.getByTestId('icloud-no-answer')).toBeTruthy();
    expect(view.container.querySelectorAll('img')).toHaveLength(0);
    expect(view.queryByText('Link looks good')).toBeNull();
    expect(view.queryByTestId('icloud-quiet-album')).toBeNull();
  });

  it('says when an album has had nothing new for months, with what to do if it was upgraded', async () => {
    // Late evening on the 24th in the household's zone, already the 25th in UTC.
    answerAlbum([ONE_PHOTO()], '2026-08-25T03:00:14Z');

    const { view } = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(view.getByTestId('icloud-quiet-album').textContent)
      .toBe('Nothing has been added to this album since August 24, 2026. If it was upgraded on iOS 27, paste its new link.');
  });

  it('says nothing about an album that got a photo lately, or whose dates are not known', async () => {
    answerAlbum([ONE_PHOTO()], '2026-11-30T09:00:00Z');
    const recent = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(recent.view.getByText('Link looks good')).toBeTruthy();
    expect(recent.view.queryByTestId('icloud-quiet-album')).toBeNull();
    cleanup();
    displayCache.clear();

    answerAlbum([ONE_PHOTO()], null);
    const unknown = renderSection(ALBUM_LINK);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(unknown.view.queryByTestId('icloud-quiet-album')).toBeNull();
  });

  it('offers Save to library instead of silence for a pasted photo link', () => {
    const { view } = renderSection(PHOTO_LINK);

    expect(view.getByText(/This is a photo link/)).toBeTruthy();
    expect(view.getByText('Save to library')).toBeTruthy();
    // No preview fetch is attempted for a link that can never play live.
    expect(editorFetch).not.toHaveBeenCalled();
  });

  it('imports the photo link and flips the module to the saved local folder', async () => {
    editorFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ jobId: 'job-1', total: 4 }, 202);
      if (String(url).includes('jobId=job-1')) {
        return jsonResponse({ state: 'done', total: 4, done: 4, skipped: 0, failed: 0 });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const { set, view } = renderSection(PHOTO_LINK);
    fireEvent.click(view.getByText('Save to library'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });   // POST resolves
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); // first poll → done

    const postBody = JSON.parse((editorFetch.mock.calls[0][1] as RequestInit).body as string);
    expect(postBody).toEqual({ url: PHOTO_LINK, folder: 'icloud-imports' });
    expect(set).toHaveBeenCalledWith({ kind: 'library', folder: 'icloud-imports' });
  });

  it('invalidates cached backgrounds lists when the import completes, so canvas modules reload', async () => {
    // A module preview on the canvas holds a fresh-cached (empty) list:
    // exactly the state that used to show "No photos" until a page refresh.
    displayCache.set('/api/photo-source/media?kind=library&folder=icloud-imports', [], 600_000);
    const invalidated: string[] = [];
    const onInvalidate = (e: Event) => invalidated.push((e as CustomEvent).detail as string);
    window.addEventListener('displaycache:invalidate', onInvalidate);

    editorFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ jobId: 'job-3', total: 1 }, 202);
      return jsonResponse({ state: 'done', total: 1, done: 1, skipped: 0, failed: 0 });
    });

    const { view } = renderSection(PHOTO_LINK);
    fireEvent.click(view.getByText('Save to library'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });

    window.removeEventListener('displaycache:invalidate', onInvalidate);
    expect(displayCache.get('/api/photo-source/media?kind=library&folder=icloud-imports')).toBeNull();
    expect(invalidated).toContain('/api/photo-source/media?kind=library&folder=icloud-imports');
  });

  it('saves the link once typing is done, not on every keystroke', () => {
    editorFetch.mockResolvedValue(jsonResponse([]));
    const { set, view } = renderSection('');
    const input = view.getByLabelText('Album link') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://www.icloud.com/sharedalbum/#B0aJ' } });
    fireEvent.change(input, { target: { value: 'https://www.icloud.com/sharedalbum/#B0aJtFg' } });
    expect(set).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ kind: 'icloud', albumUrl: 'https://www.icloud.com/sharedalbum/#B0aJtFg' });
  });

  it('saves a pasted link at once', () => {
    editorFetch.mockResolvedValue(jsonResponse([]));
    const { set, view } = renderSection('');
    const input = view.getByLabelText('Album link');
    fireEvent.paste(input, { clipboardData: { getData: () => ' https://www.icloud.com/sharedalbum/#B0aJtFg ' } });
    expect(set).toHaveBeenCalledWith({ kind: 'icloud', albumUrl: 'https://www.icloud.com/sharedalbum/#B0aJtFg' });
  });

  it('shows the expired message and does not flip when the link is dead', async () => {
    editorFetch.mockResolvedValue(jsonResponse({ error: 'link-expired' }, 400));

    const { set, view } = renderSection(PHOTO_LINK);
    fireEvent.click(view.getByText('Save to library'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(view.getByText(/isn't working anymore/)).toBeTruthy();
    expect(set).not.toHaveBeenCalled();
  });

  it('does not flip when the import finishes with nothing saved', async () => {
    editorFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ jobId: 'job-2', total: 2 }, 202);
      return jsonResponse({ state: 'done', total: 2, done: 0, skipped: 0, failed: 2 });
    });

    const { set, view } = renderSection(PHOTO_LINK);
    fireEvent.click(view.getByText('Save to library'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });

    expect(set).not.toHaveBeenCalled();
    expect(view.getByText(/Check the link/)).toBeTruthy();
  });
});

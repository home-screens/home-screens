import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from '../fixtures';
import type { APIRequestContext, Page } from '@playwright/test';
import { putConfig, seedNotes, E2E_NOTE_MEMBERS } from '../helpers/api';
import { confirmSheet } from '../helpers/remote';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import type { SavedNotesSummary } from '@/lib/saved-notes-api';

/**
 * The Saved page of the /remote Notes tab and the Board's "Keep in Saved",
 * through the real pages and the real store in data/saved-notes/. The rules
 * (what a copy holds, when Saved is full, what a clear-out takes) are covered
 * by the unit tests beside src/lib/saved-notes-*.ts; these specs prove a
 * drawing posted to the board lands in Saved and each phone gesture reaches
 * the hub.
 */

const SAM = E2E_NOTE_MEMBERS.sam;
/** A board note's id is always a UUID; Saved takes no other shape. */
const TYPED_ID = '3f1c2a9e-7b4d-4c6a-9e21-5d8f0a1b2c3d';

const HOUSE = {
  lines: [
    { c: 'ink', w: 0, p: [250, 600, 250, 350, 550, 350, 550, 600, 250, 600] },
    { c: 'red', w: 1, p: [220, 350, 400, 200, 580, 350] },
  ],
};

async function summary(request: APIRequestContext): Promise<SavedNotesSummary & { notes: Array<{ id: string; kind: string; text: string; authorName?: string; how: string }> }> {
  const res = await request.get('/api/saved-notes');
  expect(res.ok()).toBe(true);
  return res.json();
}

async function postDrawing(request: APIRequestContext): Promise<{ id: string; saved: boolean }> {
  const res = await request.post('/api/notes', { data: { drawing: HOUSE, authorId: SAM.id, life: '1d' } });
  expect(res.ok()).toBe(true);
  const json = await res.json() as { created: { id: string }; saved: boolean };
  return { id: json.created.id, saved: json.saved };
}

async function openSaved(page: Page) {
  await page.goto('/remote');
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByTestId('notes-page-saved').click();
  await expect(page.getByTestId('saved-notes-page')).toBeVisible();
}

test.beforeEach(async ({ request, sandboxDir }) => {
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [buildModuleInstance('notes', { view: 'board', wallDraw: true })])],
  }));
  seedNotes(sandboxDir, { members: [SAM], notes: [] });
  // Nothing saved and the switch as a new hub has it, whatever an earlier test left.
  rmSync(path.join(sandboxDir, 'data', 'saved-notes'), { recursive: true, force: true });
});

test('a drawing posted to the board is kept in Saved, opens large as a picture, and its Undo takes the copy back', async ({ page, request }) => {
  const first = await postDrawing(request);
  expect(first.saved).toBe(true);

  // The wall's Undo removes the copy with the note.
  const undone = await postDrawing(request);
  expect((await request.delete(`/api/notes/${undone.id}?undo=1`)).ok()).toBe(true);
  const saved = await summary(request);
  expect(saved.notes.map((n) => n.id)).toEqual([first.id]);
  expect(saved.notes[0]).toMatchObject({ kind: 'drawing', how: 'auto', authorName: SAM.name });

  await openSaved(page);
  await expect(page.getByTestId('saved-count')).toContainText('1 saved');
  const tile = page.getByTestId('saved-note');
  await expect(tile).toHaveCount(1);
  await expect(tile).toHaveAttribute('data-kind', 'drawing');

  await tile.click();
  await expect(page.getByTestId('saved-viewer-name')).toHaveText(SAM.name);
  const picture = page.getByTestId('saved-viewer-picture');
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2240);
  await expect(page.getByTestId('saved-viewer-download')).toHaveAttribute('href', new RegExp(`/api/saved-notes/${first.id}/picture\\?look=paper&download=1`));

  // The picture route by itself: a PNG, named for the day and the person.
  const png = await request.get(`/api/saved-notes/${first.id}/picture?look=chalk&download=1`);
  expect(png.headers()['content-type']).toBe('image/png');
  expect(png.headers()['content-disposition']).toContain(`${SAM.name}.png`);
});

test('Keep in Saved copies a typed note, reads In Saved, and asks to save again after the words change', async ({ page, request, sandboxDir }) => {
  seedNotes(sandboxDir, { members: [SAM], notes: [{ id: TYPED_ID, text: 'Dentist at 3:40', authorId: SAM.id }] });
  await page.goto('/remote');
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const card = page.getByTestId('notes-card').filter({ hasText: 'Dentist' });
  await card.click();
  const keep = page.getByTestId('notes-sheet-keep');
  await expect(keep).toHaveText('Keep in Saved');
  await keep.click();
  await expect(keep).toHaveText('In Saved');
  await expect(keep).toBeDisabled();
  expect((await summary(request)).notes).toMatchObject([{ id: TYPED_ID, kind: 'text', text: 'Dentist at 3:40', how: 'hand' }]);

  // Edit the words: the copy keeps the old ones until it is saved again.
  await page.getByTestId('notes-sheet-text').fill('Dentist at 4:10');
  await page.getByTestId('notes-sheet-submit').click();
  await expect(card).toContainText('4:10');
  await card.click();
  await expect(keep).toHaveText('Save again');
  await expect(page.getByTestId('notes-sheet-keep-note')).toBeVisible();
  const board = await (await request.get('/api/saved-notes/summary')).json() as { onBoard: Array<{ id: string; state: string }> };
  expect(board.onBoard).toEqual([{ id: TYPED_ID, state: 'changed' }]);
  await keep.click();
  await expect(keep).toHaveText('In Saved');
  await expect.poll(async () => (await summary(request)).notes[0].text).toBe('Dentist at 4:10');
});

test('the switch turns keeping off, and Select deletes the picked notes after asking', async ({ page, request }) => {
  const a = await postDrawing(request);
  const b = await postDrawing(request);
  await openSaved(page);
  await expect(page.getByTestId('saved-note')).toHaveCount(2);

  await page.getByTestId('saved-keep-drawings').click();
  await expect.poll(async () => (await summary(request)).keepDrawings).toBe(false);
  expect((await postDrawing(request)).saved).toBe(false);
  expect((await summary(request)).count).toBe(2);

  await page.getByTestId('saved-select').click();
  await page.locator(`[data-testid="saved-note"][data-note-id="${a.id}"]`).click();
  await expect(page.getByTestId('saved-count')).toContainText('1 picked');
  await page.getByTestId('saved-delete-picked').click();
  await expect(confirmSheet(page)).toContainText('Delete this saved note?');
  await confirmSheet(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByTestId('saved-note')).toHaveCount(1);
  // The tile goes at once; the hub's answer follows.
  await expect.poll(async () => (await summary(request)).notes.map((n) => n.id)).toEqual([b.id]);
});

test('Download hands over a zip with the page and a picture of each drawing', async ({ page, request }) => {
  await postDrawing(request);
  await openSaved(page);
  await page.getByTestId('saved-menu').click();
  await page.getByTestId('saved-menu-download').click();
  await expect(page.getByTestId('saved-download-summary')).toContainText('1 note');
  await page.locator('[data-testid="saved-download-look"][data-look="chalk"]').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('saved-download-start').click()]);
  expect(download.suggestedFilename()).toBe('saved-notes-all.zip');
  await expect(page.getByTestId('saved-download-done')).toBeVisible();

  // The same bytes straight from the route: a zip (PK), with the estimate asked first.
  const estimate = await (await request.get('/api/saved-notes/export?what=all&estimate=1')).json() as { notes: number; drawings: number };
  expect(estimate).toMatchObject({ notes: 1, drawings: 1 });
  const zip = await (await request.get('/api/saved-notes/export?what=all&look=chalk')).body();
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  expect(zip.includes(Buffer.from('Our notes.html'))).toBe(true);

  // Clearing out by month goes through the remove route; nothing here is older than this month.
  const removed = await request.post('/api/saved-notes/remove', { data: { before: '2000-01' } });
  expect(await removed.json()).toMatchObject({ removed: 0, count: 1 });
});

test('a full Saved says so, stops taking copies, and leaves the board working', async ({ page, request, sandboxDir }) => {
  // One made-up note that claims nearly all the room, then all of it.
  const seed = (bytes: number) => {
    const dir = path.join(sandboxDir, 'data', 'saved-notes');
    mkdirSync(dir, { recursive: true });
    const at = new Date().toISOString();
    writeFileSync(path.join(dir, 'index.json'), JSON.stringify({
      backfilledAt: at,
      notes: [{ id: TYPED_ID, kind: 'text', text: 'A very long keepsake', postedAt: at, savedAt: at, how: 'hand', bytes }],
    }));
  };

  seed(34 * 1024 * 1024);
  await openSaved(page);
  await expect(page.getByTestId('saved-fullness')).toHaveAttribute('data-fullness', 'nearly');
  await expect(page.getByTestId('saved-count')).toContainText('room for about');
  expect((await postDrawing(request)).saved).toBe(true);

  seed(40 * 1024 * 1024);
  await page.reload();
  await page.getByTestId('notes-page-saved').click();
  await expect(page.getByTestId('saved-fullness')).toHaveAttribute('data-fullness', 'full');
  await expect(page.getByTestId('saved-fullness')).toContainText('new drawings are not being kept');
  // The post still succeeds; only the copy is skipped.
  expect((await postDrawing(request)).saved).toBe(false);
  expect((await summary(request)).count).toBe(1);
});

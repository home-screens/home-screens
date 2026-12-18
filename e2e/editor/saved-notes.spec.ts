import { rmSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from '../fixtures';
import { putConfig, seedNotes, E2E_NOTE_MEMBERS } from '../helpers/api';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';

/**
 * Settings > Saved notes: the editor's page over the same store the phone's
 * Saved page shows. The phone spec (e2e/remote/saved-notes.spec.ts) covers
 * the store's behaviour; this one proves the editor page lists what is
 * saved, opens a note, and deletes a run picked with shift-click.
 */

const SAM = E2E_NOTE_MEMBERS.sam;
const line = (x: number) => ({ lines: [{ c: 'blue', w: 1, p: [x, 100, x + 200, 500] }] });

test.beforeEach(async ({ request, sandboxDir }) => {
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [buildModuleInstance('notes', { view: 'board', wallDraw: true })])],
  }));
  seedNotes(sandboxDir, { members: [SAM], notes: [] });
  rmSync(path.join(sandboxDir, 'data', 'saved-notes'), { recursive: true, force: true });
});

test('the Saved notes page lists drawings, opens one, and deletes a shift-clicked run', async ({ page, request }) => {
  for (const x of [100, 300, 500]) {
    expect((await request.post('/api/notes', { data: { drawing: line(x), authorId: SAM.id, life: '1d' } })).ok()).toBe(true);
  }
  await page.goto('/editor/settings?section=defaults&page=savedNotes');
  const tiles = page.getByTestId('saved-note');
  await expect(tiles).toHaveCount(3);
  await expect(page.getByTestId('saved-count')).toContainText('3 saved');
  await expect(page.getByTestId('saved-keep-drawings')).toHaveAttribute('aria-checked', 'true');

  await tiles.first().click();
  await expect(page.getByTestId('saved-viewer-name')).toHaveText(SAM.name);
  await page.keyboard.press('Escape');

  await page.getByTestId('saved-select').click();
  await tiles.nth(0).click();
  await tiles.nth(2).click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('saved-count')).toContainText('3 picked');
  await tiles.nth(1).click();
  await expect(page.getByTestId('saved-count')).toContainText('2 picked');
  await page.getByTestId('saved-delete-picked').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(tiles).toHaveCount(1);
  await expect(page.getByTestId('saved-message')).toContainText('Deleted 2 saved notes');
  await expect.poll(async () => ((await (await request.get('/api/saved-notes')).json()) as { count: number }).count).toBe(1);
});

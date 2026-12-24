import { test, expect } from '../fixtures';
import type { Locator } from '@playwright/test';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { E2E_TIMETABLE_SEED_MEMBER_IDS, putConfig, seedTimetables, timetableSeed } from '../helpers/api';
import { buildModuleInstance, matrixSettings } from '../helpers/module-fixtures';

/**
 * Words on the wall that have to be read whole: a subject on the timetable
 * card and a button on the running timer. Both depend on how wide the browser
 * really draws the letters, so only a real page can say. Runs in Chromium 85
 * as well, which measures and wraps text by itself.
 */

/** Words broken between two letters with no hyphen, and text drawn past its own box, inside `scope`. */
function brokenWords(scope: Locator): Promise<string[]> {
  return scope.evaluateAll((boxes) => {
    const bad: string[] = [];
    for (const box of boxes) {
      const edge = box.getBoundingClientRect();
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
        const text = node.data;
        const holder = node.parentElement!;
        if (getComputedStyle(holder).textOverflow === 'ellipsis' && holder.scrollWidth > holder.clientWidth) bad.push(`cut: ${text}`);
        let top: number | null = null;
        for (let i = 0; i < text.length; i += 1) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rects = range.getClientRects();
          const rect = rects[rects.length - 1];
          if (!rect || !rect.width) continue;
          if (rect.left < edge.left - 1 || rect.right > edge.right + 1) bad.push(`outside: ${text}`);
          if (top !== null && rect.top > top + 4 && !/[\s\u00ad\u200b-]/.test(text[i - 1])) bad.push(`split: ${text}`);
          top = rect.top;
        }
      }
    }
    return Array.from(new Set(bad));
  });
}

test('a timetable in a wide typeface breaks no subject inside a syllable', async ({ page, request, sandboxDir }) => {
  // Two children on one card, in the widest typeface on offer, with names as
  // long as schools have them.
  const seed = timetableSeed();
  const names = ['Deutsch', 'Klassenrat', 'Geschichte', 'Französisch', 'Religion', 'Sachunterricht'];
  seedTimetables(sandboxDir, {
    ...seed,
    data: { ...seed.data, subjects: seed.data.subjects.map((subject, i) => ({ ...subject, name: names[i] })) },
  });
  const card = buildModuleInstance('timetable');
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [{
      ...card,
      position: { x: 10, y: 20 },
      size: { w: 1000, h: 900 },
      config: { ...card.config, memberIds: E2E_TIMETABLE_SEED_MEMBER_IDS, layout: 'side-by-side' },
      style: { ...card.style, fontFamily: 'jetbrains' },
    }])],
    settings: { ...matrixSettings(), locale: 'de-DE' },
  }));
  await page.goto('/display');
  const lessons = page.locator('[data-testid="timetable-cell"][data-kind="lesson"]');
  await expect(lessons.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect.poll(() => brokenWords(lessons)).toEqual([]);
});

test('a long subject name keeps its full size where its cell has a third line for it', async ({ page, request, sandboxDir }) => {
  const seed = timetableSeed();
  seedTimetables(sandboxDir, {
    ...seed,
    data: { ...seed.data, subjects: seed.data.subjects.map((subject, i) => (i === 0 ? { ...subject, name: 'English Language Arts' } : subject)) },
  });
  const card = buildModuleInstance('timetable');
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [{
      ...card,
      position: { x: 10, y: 20 },
      size: { w: 1000, h: 1100 },
      config: { ...card.config, memberIds: E2E_TIMETABLE_SEED_MEMBER_IDS.slice(0, 1) },
    }])],
    settings: matrixSettings(),
  }));
  await page.goto('/display');
  const lessons = page.locator('[data-testid="timetable-cell"][data-kind="lesson"]');
  await expect(lessons.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // The size of every name in an ordinary column, long and short.
  await expect.poll(() => lessons.evaluateAll((cells) => {
    const sizes = cells.map((cell) => {
      const label = Array.from(cell.children).find((el) => el.tagName === 'DIV' && el.textContent!.trim())!;
      const text = label.textContent!.replace(/[\u00ad\u200b]/g, '');
      return { text, rich: !!label.querySelector('svg'), px: getComputedStyle(label).fontSize };
    }).filter((cell) => !cell.rich);
    const long = sizes.filter((cell) => cell.text.startsWith('English Language'));
    return { long: long.length > 0, sizes: new Set(sizes.map((cell) => cell.px)).size };
  })).toEqual({ long: true, sizes: 1 });
  expect(await brokenWords(lessons)).toEqual([]);
});

for (const [width, height] of [[1080, 1920], [1920, 1080], [800, 480]]) {
  test(`the running timer's buttons say their whole words at ${width} by ${height}`, async ({ page, request }) => {
    await page.setViewportSize({ width, height });
    await putConfig(request, baseConfig({
      screens: [makeScreen('s', 'S', [textModule('UNDER')])],
      settings: { ...matrixSettings(), locale: 'pl-PL' },
    }));
    const { revision } = await (await request.get('/api/timers/routines')).json();
    const step = (id: string) => ({ id, label: id, icon: '⏳', durationSec: 600 });
    const saved = await request.put('/api/timers/routines', {
      data: { revision, routines: [{ id: 'words', name: 'Words', icon: '⏳', view: 'face', sound: true, steps: [step('a'), step('b')] }] },
    });
    expect(saved.ok()).toBe(true);
    try {
      const started = await request.post('/api/timers/session', {
        data: { action: 'start', kind: 'routine', routineId: 'words', targets: 'all' },
      });
      expect(started.ok()).toBe(true);
      await page.goto('/display');
      await expect(page.getByTestId('timer-view')).toBeVisible();
      await page.getByTestId('timer-overlay').click({ position: { x: 40, y: 40 } });
      const buttons = page.getByTestId('timer-controls').getByRole('button');
      await expect(buttons).toHaveCount(6);
      expect(await brokenWords(buttons)).toEqual([]);
      for (const box of await buttons.evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON()))) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
      }
    } finally {
      await request.post('/api/timers/session', { data: { action: 'cancel' } });
    }
  });
}

// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import core from '@/translations/en-US/core.json';
import modules from '@/translations/en-US/modules.json';
import type { FamilyMember } from '@/types/family';
import { NoteDrawSheet } from '../NoteDrawSheet';

// jsdom has no ResizeObserver; the words preview fits its type with one.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver ??= ResizeObserverStub;

afterEach(cleanup);

const COLORS = ['#f472b6', '#60a5fa', '#4ade80', '#facc15', '#a78bfa', '#fb923c', '#2dd4bf', '#f87171', '#94a3b8', '#e879f9', '#38bdf8', '#a3e635'];

function family(size: number): FamilyMember[] {
  return Array.from({ length: size }, (_, i) => ({
    id: `m${i}`, name: `Person ${i + 1}`, color: COLORS[i % COLORS.length], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
  }));
}

/** Open the sheet on a few typed words and go on to "Who wrote it?". */
function whoStep(size: number) {
  render(
    <I18nProvider locale="en-US" blob={{ core, modules }}>
      <NoteDrawSheet
        surface="card"
        accent="#3b82f6"
        members={family(size)}
        door="write"
        startWith={{ lines: [], text: 'Back at six', mode: 'write' }}
        onPost={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nProvider>,
  );
  // Enter on a keyboard is the wall keyboard's Next.
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
  const grid = screen.getByTestId('note-draw-faces');
  return { grid, tiles: screen.getAllByTestId('note-draw-face') };
}

describe('NoteDrawSheet: who it is from', () => {
  it('keeps four across for a small family', () => {
    const { grid, tiles } = whoStep(3);
    expect(tiles).toHaveLength(4);
    expect(grid.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
  });

  it('puts every face and Nobody in two rows for a family of eight', () => {
    const { grid, tiles } = whoStep(8);
    expect(tiles).toHaveLength(9);
    expect(tiles[8].getAttribute('data-member')).toBe('');
    expect(grid.style.gridTemplateColumns).toBe('repeat(5, minmax(0, 1fr))');
    expect(grid.style.scrollbarWidth).toBe('none');
  });

  it('fits eleven people and Nobody in two rows of six', () => {
    const { grid, tiles } = whoStep(11);
    expect(tiles).toHaveLength(12);
    expect(grid.style.gridTemplateColumns).toBe('repeat(6, minmax(0, 1fr))');
    expect(grid.style.scrollbarWidth).toBe('none');
  });

  it('gives a long name a second line rather than cutting it off, with the faces in line along the row', () => {
    const { tiles } = whoStep(8);
    for (const tile of tiles) {
      const name = tile.lastElementChild as HTMLElement;
      // Two lines, then an ellipsis: "Grandpa Lou" reads in full five across.
      expect(name.style.whiteSpace).not.toBe('nowrap');
      expect(name.style.webkitLineClamp).toBe('2');
      expect(name.style.overflowWrap).toBe('break-word');
      // The face at the top of every tile, whether its name takes one line or two.
      expect(tile.style.justifyContent).toBe('flex-start');
    }
    expect(tiles[0].style.fontSize).toBe(tiles[8].style.fontSize);
  });

  it('steps the names down a size six across, where the tiles are narrowest', () => {
    const five = parseFloat(whoStep(8).tiles[0].style.fontSize);
    cleanup();
    const six = parseFloat(whoStep(11).tiles[0].style.fontSize);
    expect(six).toBeLessThan(five);
  });

  it('past six across, scrolls with its bar showing', () => {
    const { grid } = whoStep(12);
    expect(grid.style.gridTemplateColumns).toBe('repeat(6, minmax(0, 1fr))');
    expect(grid.style.scrollbarWidth).toBe('thin');
  });
});

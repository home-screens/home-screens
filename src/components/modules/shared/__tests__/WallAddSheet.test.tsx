// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import core from '@/translations/en-US/core.json';
import modules from '@/translations/en-US/modules.json';
import { WallAddSheet, type WallAddResult } from '../WallAddSheet';
import { WALL_KEYBOARD_IDLE_MS } from '../WallKeyboard';
import { WALL_UNDO_MARGIN_MS, WALL_UNDO_MS } from '@/lib/undo-window';
import { UNFINISHED_WAIT_MS, keepWords } from '../keptWords';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // Nothing waits from one test to the next.
  for (const key of ['todo:shopping', 'todo:Shopping', 'todo:Chores']) keepWords(key, '');
});

/** An Add the test answers when it chooses, like a hub taking its time. */
function slowAdd() {
  let settle: { resolve: (result: WallAddResult) => void; reject: (err: unknown) => void } | null = null;
  const onAdd = vi.fn((_: string) => new Promise<WallAddResult>((resolve, reject) => { settle = { resolve, reject }; }));
  return {
    onAdd,
    land: async (result: WallAddResult) => { await act(async () => { settle?.resolve(result); }); },
    fail: async (err: unknown) => { await act(async () => { settle?.reject(err); }); },
  };
}

function open(onAdd: (text: string) => Promise<WallAddResult>, onClose: () => void = vi.fn()) {
  render(
    <I18nProvider locale="en-US" blob={{ core, modules }}>
      <WallAddSheet listName="Shopping" accent="#3b82f6" onAdd={onAdd} keepKey="todo:shopping" onClose={onClose} />
    </I18nProvider>,
  );
  const keyboard = screen.getByTestId('wall-keyboard');
  const tap = (key: string) => fireEvent.click(within(keyboard).getByText((_, el) => el?.getAttribute('data-key') === key));
  const type = (keys: string[]) => { for (const key of keys) tap(key); };
  const words = () => screen.getByTestId('wall-text-field-words').textContent?.replace(modules.wallAdd.placeholder, '') ?? '';
  return { tap, type, words, onClose };
}

describe('WallAddSheet', () => {
  it('adds what was typed, empties the box and shows it with Undo', async () => {
    const add = slowAdd();
    const { type, tap, words } = open(add.onAdd);
    type(['M', 'i', 'l', 'k']);
    tap('action');
    expect(add.onAdd).toHaveBeenCalledWith('Milk');
    await add.land({ outcome: 'added', text: 'Milk', undo: async () => {} });
    expect(words()).toBe('');
    expect(screen.getByTestId('wall-add-chip').textContent).toContain('Milk');
    expect(screen.getByTestId('wall-add-undo')).toBeTruthy();
  });

  it('holds the keys while an Add is on its way, so nothing typed then is wiped with the box', async () => {
    const add = slowAdd();
    const { type, tap, words } = open(add.onAdd);
    type(['M', 'i', 'l', 'k']);
    tap('action');
    type(['e', 'g']);
    tap('delete');
    expect(words()).toBe('Milk');
    await add.land({ outcome: 'added', text: 'Milk' });
    expect(words()).toBe('');
    // The keys work again for the next thing.
    type(['E', 'g', 'g', 's']);
    expect(words()).toBe('Eggs');
    expect(add.onAdd).toHaveBeenCalledTimes(1);
  });

  it('says what went wrong with an Add even when keys were tapped while it was on its way', async () => {
    const add = slowAdd();
    const { type, tap, words } = open(add.onAdd);
    type(['M', 'i', 'l', 'k']);
    tap('action');
    type(['e', 'g']);
    await add.fail(new Error('nope'));
    expect(words()).toBe('Milk');
    expect(screen.getByTestId('wall-add-problem').textContent).toBe(modules.wallAdd.failed);
    // The message goes once the words change, as before.
    tap('s');
    expect(screen.queryByTestId('wall-add-problem')).toBeNull();
  });

  it('sends the words once for two quick taps on Add', async () => {
    const add = slowAdd();
    const { type, tap } = open(add.onAdd);
    type(['M', 'i', 'l', 'k']);
    tap('action');
    tap('action');
    expect(add.onAdd).toHaveBeenCalledTimes(1);
    await add.land({ outcome: 'added', text: 'Milk' });
  });

  it('stays open while it is being touched anywhere, and closes a minute after the last touch', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const { type, tap } = open(async (text) => ({ outcome: 'added', text, undo: async () => {} }), onClose);
    type(['M', 'i', 'l', 'k']);
    await act(async () => { tap('action'); });
    expect(screen.getByTestId('wall-add-chip')).toBeTruthy();

    // A touch that is not a key (reading the chips, reaching for Undo) counts.
    act(() => { vi.advanceTimersByTime(WALL_KEYBOARD_IDLE_MS - 5_000); });
    fireEvent.pointerDown(screen.getByTestId('wall-add-chips'));
    act(() => { vi.advanceTimersByTime(6_000); });
    expect(onClose).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(WALL_KEYBOARD_IDLE_MS - 6_000); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('drops a chip\'s Undo before the hub would stop taking it, while typing keeps the sheet open', async () => {
    vi.useFakeTimers();
    const { type, tap } = open(async (text) => ({ outcome: 'added', text, undo: async () => {} }));
    type(['P', 'o', 'p']);
    await act(async () => { tap('action'); });
    expect(screen.getByTestId('wall-add-undo')).toBeTruthy();
    // Keep the sheet up past its minute by typing now and then, as someone adding a long list does.
    const step = WALL_KEYBOARD_IDLE_MS - 10_000;
    for (let at = step; at < WALL_UNDO_MS - WALL_UNDO_MARGIN_MS - 1_000; at += step) {
      act(() => { vi.advanceTimersByTime(step); });
      // A fresh line starts on a capital.
      tap('A');
      tap('delete');
    }
    expect(screen.getByTestId('wall-add-undo')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(step); });
    expect(screen.getByTestId('wall-add-chip').textContent).toContain('Pop');
    expect(screen.queryByTestId('wall-add-undo')).toBeNull();
  });

  describe('words left in the box when it closes', () => {
    /** A list card: its Add row opens the sheet, and the sheet goes away when it closes. */
    function Card({ list, onAdd }: { list: string; onAdd: (text: string) => Promise<WallAddResult> }) {
      const [adding, setAdding] = useState(false);
      return adding
        ? <WallAddSheet listName={list} accent="#3b82f6" onAdd={onAdd} keepKey={`todo:${list}`} onClose={() => setAdding(false)} />
        : <button type="button" onClick={() => setAdding(true)}>{`Add to ${list}`}</button>;
    }
    function wall(onAdd: (text: string) => Promise<WallAddResult> = async (text) => ({ outcome: 'added', text })) {
      render(
        <I18nProvider locale="en-US" blob={{ core, modules }}>
          <Card list="Shopping" onAdd={onAdd} />
          <Card list="Chores" onAdd={onAdd} />
        </I18nProvider>,
      );
      const openSheet = (list: string) => fireEvent.click(screen.getByText(`Add to ${list}`));
      const tap = (key: string) => fireEvent.click(within(screen.getByTestId('wall-keyboard')).getByText((_, el) => el?.getAttribute('data-key') === key));
      const type = (keys: string[]) => { for (const key of keys) tap(key); };
      const words = () => screen.getByTestId('wall-text-field-words').textContent?.replace(modules.wallAdd.placeholder, '') ?? '';
      const close = () => fireEvent.click(screen.getByTestId('wall-add-sheet-close'));
      return { openSheet, tap, type, words, close };
    }

    it('are back in the box when the sheet opens again for the same list, and Add then sends them', async () => {
      const onAdd = vi.fn(async (text: string): Promise<WallAddResult> => ({ outcome: 'added', text }));
      const { openSheet, tap, type, words, close } = wall(onAdd);
      openSheet('Shopping');
      type(['E', 'g', 'g', 's']);
      close();
      expect(screen.queryByTestId('wall-add-sheet')).toBeNull();

      // Another list's sheet starts empty.
      openSheet('Chores');
      expect(words()).toBe('');
      close();

      openSheet('Shopping');
      expect(words()).toBe('Eggs');
      type(['space', 'p', 'l', 'e', 'a', 's', 'e']);
      expect(words()).toBe('Eggs please');
      await act(async () => { tap('action'); });
      expect(onAdd).toHaveBeenCalledWith('Eggs please');

      // Added, so the box was empty when it closed: nothing waits.
      close();
      openSheet('Shopping');
      expect(words()).toBe('');
    });

    it('are kept when Escape closes the sheet, and changed words replace them', () => {
      const { openSheet, tap, type, words, close } = wall();
      openSheet('Shopping');
      type(['M', 'i', 'l', 'k']);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      expect(screen.queryByTestId('wall-add-sheet')).toBeNull();
      openSheet('Shopping');
      expect(words()).toBe('Milk');

      tap('delete');
      close();
      openSheet('Shopping');
      expect(words()).toBe('Mil');

      // Emptied by hand: nothing waits.
      type(['delete', 'delete', 'delete']);
      close();
      openSheet('Shopping');
      expect(words()).toBe('');
    });

    it('wait ten minutes, then the sheet opens empty', () => {
      vi.useFakeTimers();
      const { openSheet, type, words, close } = wall();
      openSheet('Shopping');
      type(['J', 'a', 'm']);
      close();
      act(() => { vi.advanceTimersByTime(UNFINISHED_WAIT_MS - 1_000); });
      openSheet('Shopping');
      expect(words()).toBe('Jam');
      close();
      act(() => { vi.advanceTimersByTime(UNFINISHED_WAIT_MS + 1_000); });
      openSheet('Shopping');
      expect(words()).toBe('');
    });
  });
});

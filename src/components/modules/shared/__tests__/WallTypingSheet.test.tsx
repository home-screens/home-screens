// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import core from '@/translations/en-US/core.json';
import modules from '@/translations/en-US/modules.json';
import { getThemeTokens } from '@/lib/fullscreen-themes';
import { DOUBLE_TAP_MS } from '@/lib/sheet-tap-guard';
import { useWallTyping } from '../useWallTyping';
import { WallTypingSheet } from '../WallTypingSheet';
import { WallNotice } from '../WallNotice';

afterEach(cleanup);

function Sheet({ onAction, onClose, maxLength = 80 }: { onAction: (text: string) => void; onClose: () => void; maxLength?: number }) {
  const typing = useWallTyping({ maxLength, capitalize: true });
  return (
    <WallTypingSheet
      label="Add to Shopping"
      kicker="Add to"
      title="Shopping"
      aside="5 left"
      theme={getThemeTokens('charcoal')}
      accent="#3b82f6"
      typing={typing}
      placeholder="Type it here"
      actionLabel="Add"
      onAction={() => { onAction(typing.text.trim()); typing.clear(); }}
      onClose={onClose}
    >
      <WallNotice tone="info" P={(n) => n}>Type one thing, then tap Add.</WallNotice>
    </WallTypingSheet>
  );
}

function open(props: Partial<Parameters<typeof Sheet>[0]> = {}) {
  const onAction = props.onAction ?? vi.fn();
  const onClose = props.onClose ?? vi.fn();
  render(
    <I18nProvider locale="en-US" blob={{ core, modules }}>
      <Sheet onAction={onAction} onClose={onClose} maxLength={props.maxLength} />
    </I18nProvider>,
  );
  const keyboard = screen.getByTestId('wall-keyboard');
  const tap = (key: string) => fireEvent.click(within(keyboard).getByText((_, el) => el?.getAttribute('data-key') === key));
  const words = () => screen.getByTestId('wall-text-field-words').textContent?.replace('Type it here', '') ?? '';
  return { onAction, onClose, keyboard, tap, words };
}

describe('WallTypingSheet', () => {
  it('starts with a capital by itself, then types small letters', () => {
    const { tap, words, keyboard } = open();
    expect(within(keyboard).getByRole('button', { name: 'Capital letter' }).getAttribute('aria-pressed')).toBe('true');
    tap('P');
    for (const key of 'aper') tap(key);
    tap('space');
    for (const key of 'towels') tap(key);
    expect(words()).toBe('Paper towels');
  });

  it('gives one capital for a tap on Shift, then goes back to small letters', () => {
    const { tap, words, keyboard } = open();
    tap('M');
    tap('r');
    tap('space');
    fireEvent.click(within(keyboard).getByRole('button', { name: 'Capital letter' }));
    tap('L');
    tap('e');
    expect(words()).toBe('Mr Le');
  });

  it('keeps the 123 page after a space, until abc is tapped', () => {
    const { tap, words, keyboard } = open();
    tap('B');
    tap('numbers');
    expect(keyboard.getAttribute('data-page')).toBe('numbers');
    tap('(');
    tap('space');
    tap('2');
    expect(keyboard.getAttribute('data-page')).toBe('numbers');
    tap('letters');
    tap('x');
    expect(words()).toBe('B( 2x');
  });

  it('starts the next line on the letters with a capital, after a line ended on the 123 page', () => {
    const { tap, keyboard, words } = open();
    tap('B');
    tap('numbers');
    tap('2');
    tap('action');
    expect(keyboard.getAttribute('data-page')).toBe('letters');
    tap('M');
    expect(words()).toBe('M');
  });

  it('does nothing on Add until something is typed, then hands over the words', () => {
    const { tap, onAction, words } = open();
    tap('action');
    expect(onAction).not.toHaveBeenCalled();
    for (const key of ['M', 'i', 'l', 'k']) tap(key);
    tap('action');
    expect(onAction).toHaveBeenCalledWith('Milk');
    expect(words()).toBe('');
  });

  it('counts down near the cap and stops there', () => {
    const { tap } = open({ maxLength: 12 });
    tap('A');
    expect(screen.queryByTestId('wall-text-field-left')).toBeNull();
    for (let i = 0; i < 3; i++) tap('a');
    expect(screen.getByTestId('wall-text-field-left').textContent).toBe('8 left');
    for (let i = 0; i < 20; i++) tap('a');
    expect(screen.getByTestId('wall-text-field-left').textContent).toBe('0 left');
  });

  it('closes from its Close button', () => {
    const { onClose } = open();
    fireEvent.click(screen.getByTestId('wall-typing-sheet-close'));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes from a tap on the dark part only while nothing is typed', () => {
    vi.useFakeTimers();
    try {
      const { onClose, tap } = open();
      // Past the double tap that opened it.
      vi.advanceTimersByTime(1000);
      tap('P');
      fireEvent.click(screen.getByTestId('wall-typing-sheet'));
      expect(onClose).not.toHaveBeenCalled();
      tap('delete');
      fireEvent.click(screen.getByTestId('wall-typing-sheet'));
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws the slot under the field', () => {
    open();
    expect(screen.getByRole('status').textContent).toContain('Type one thing');
  });

  it('takes words typed on a real keyboard, and Enter adds them', () => {
    const { words, onAction } = open();
    const type = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
    for (const key of 'eggs plese') type(key);
    type('Backspace');
    type('Backspace');
    for (const key of 'ase') type(key);
    // Shift lights by itself at the start, so the first letter is a capital.
    expect(words()).toBe('Eggs please');
    type('Enter');
    expect(onAction).toHaveBeenCalledWith('Eggs please');
  });

  /** Open, then wait out the moment a sheet's buttons hold still for as it opens. */
  function openSettled() {
    vi.useFakeTimers();
    const sheet = open();
    act(() => { vi.advanceTimersByTime(DOUBLE_TAP_MS); });
    vi.useRealTimers();
    return sheet;
  }

  it.each([1, 3])('adds what was typed after %i Tab(s), not pressing the button Tab picked', (tabs) => {
    const { words, onAction, onClose } = openSettled();
    const type = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
    for (let i = 0; i < tabs; i++) type('Tab');
    // A button is picked: Close after one Tab, a key on the keyboard after three.
    expect(document.activeElement?.tagName).toBe('BUTTON');
    for (const key of 'eggs please') type(key);
    expect(words()).toBe('Eggs please');
    // Typing took the pick off the button and back to the sheet.
    expect(document.activeElement?.getAttribute('data-wall-layer')).toBe('');
    type('Enter');
    expect(onAction).toHaveBeenCalledWith('Eggs please');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves Enter to a button picked with Tab after the typing is done', () => {
    const { words, onAction } = openSettled();
    const type = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
    for (const key of 'jam') type(key);
    type('Tab');
    const picked = document.activeElement;
    expect(picked?.tagName).toBe('BUTTON');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    picked!.dispatchEvent(enter);
    // The browser presses the picked button; the box keeps its words.
    expect(enter.defaultPrevented).toBe(false);
    expect(onAction).not.toHaveBeenCalled();
    expect(words()).toBe('Jam');
  });
});

// @vitest-environment jsdom

/**
 * Four groups deep a condition's kind box is about 40 px across: German
 * "Uhrzeit" broke as "Uhrzei / t" and French "journée" as "journé / e", with
 * no hyphen, right above From and Until boxes that broke at a syllable. Both
 * words are under ten letters, so a fixed "long words only" rule could not
 * reach them; the box hyphenates whenever one of its words is wider than it,
 * and never while every word fits.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import WrappingSelect from '../WrappingSelect';
import { INPUT_CLASS } from '../input-classes';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Lays the box out as a browser would: its words get `room` px, and the chosen option's longest word is `widest` px. */
function layOut(room: number, widest: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('break-words') ? room : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset.words !== undefined ? widest : 0;
  });
}

function renderKind(label: string) {
  render(
    <WrappingSelect
      value="time"
      options={[{ value: 'state', label: 'Wert stimmt überein' }, { value: 'time', label }]}
      onChange={vi.fn()}
      boxClassName={INPUT_CLASS}
      aria-label="Art der Bedingung"
      nameTestId="kind-name"
    />,
  );
  return screen.getByTestId('kind-name').querySelector<HTMLElement>('.break-words')!;
}

describe('WrappingSelect', () => {
  it('breaks a word wider than its box at a syllable, even a short one', () => {
    layOut(50, 52);
    const words = renderKind('Uhrzeit');
    expect(words.textContent).toBe('Uhrzeit');
    expect(words.className).toMatch(/\bhyphens-auto\b/);
  });

  it('keeps every word whole while each fits, so a sentence never gains a hyphen it does not need', () => {
    // "Feste Uhrzeit" on two lines: hyphenating would let the browser write "Feste Uhr-zeit".
    layOut(70, 52);
    expect(renderKind('Feste Uhrzeit').className).not.toMatch(/\bhyphens/);
  });

  it('hyphenates nothing before the box is measured', () => {
    layOut(0, 52);
    expect(renderKind('Uhrzeit').className).not.toMatch(/\bhyphens/);
  });

  it('measures the chosen words without adding them to the box\'s text', () => {
    layOut(50, 52);
    renderKind('Heure de la journée');
    const name = screen.getByTestId('kind-name');
    expect(name.textContent).toBe('Heure de la journée');
    expect(name.querySelector('[data-words]')?.getAttribute('data-words')).toBe('Heure de la journée');
  });
});

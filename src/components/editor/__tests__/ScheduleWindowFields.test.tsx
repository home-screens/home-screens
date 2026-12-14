// @vitest-environment jsdom

/**
 * "How it repeats" holds a sentence in every language, and the column it sits
 * in is narrow: inside a condition group it read "Same hours on each day I…",
 * and in German at the top level "Gleiche Zeiten an gewählten Tage". A select
 * cannot wrap, so the chosen sentence is drawn as text that wraps and the real
 * select lies over it, in every place the window is edited.
 */

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import deEditor from '@/translations/de-DE/editor.json';
import { I18nProvider } from '@/i18n/provider';
import ScheduleWindowFields from '../ScheduleWindowFields';
import type { ModuleSchedule } from '@/types/config';

afterEach(cleanup);

function Wrapper({ children, german = false }: { children: ReactNode; german?: boolean }) {
  return (
    <I18nProvider locale={german ? 'de-DE' : 'en-US'} blob={{ core, editor: german ? deEditor : editor }}>
      {children}
    </I18nProvider>
  );
}

function renderFields(skin: 'groups' | 'condition' | 'settings', window: ModuleSchedule, onPatch = vi.fn(), german = false) {
  render(
    <Wrapper german={german}>
      <ScheduleWindowFields
        window={window}
        onPatch={onPatch}
        skin={skin}
        labels={{ from: 'From', until: 'Until' }}
        testIds={{ shape: 'shape', endDay: 'end-day' }}
      />
    </Wrapper>,
  );
  return onPatch;
}

describe('how a window repeats', () => {
  for (const skin of ['groups', 'condition', 'settings'] as const) {
    it(`shows the chosen sentence whole as text that wraps (${skin})`, () => {
      renderFields(skin, { startTime: '07:00', endTime: '09:00' });
      const name = screen.getByTestId('shape-name');
      expect(name.textContent).toBe('Same hours on each day I pick');
      expect(name.getAttribute('aria-hidden')).toBe('true');
      expect(name.querySelector('.break-words')?.textContent).toBe('Same hours on each day I pick');

      // The real select lies over the words, invisible, and still makes the pick.
      const select = screen.getByTestId('shape') as HTMLSelectElement;
      expect(select.tagName).toBe('SELECT');
      expect(select.className).toMatch(/\babsolute\b/);
      expect(select.className).toMatch(/\bopacity-0\b/);
      expect(select.getAttribute('aria-label')).toBe('How it repeats');
      expect(select.value).toBe('repeat');
      expect([...select.options].map((o) => o.textContent)).toEqual([
        'Same hours on each day I pick',
        'One stretch across several days',
      ]);
    });
  }

  it('draws the other choice when the window is one stretch', () => {
    renderFields('condition', { daysOfWeek: [5], startTime: '18:00', endTime: '08:00', endDayOffset: 3 });
    expect(screen.getByTestId('shape-name').textContent).toBe('One stretch across several days');
    expect((screen.getByTestId('shape') as HTMLSelectElement).value).toBe('span');
  });

  it('changes the shape through the select under the words', () => {
    const onPatch = renderFields('condition', { daysOfWeek: [1, 2], startTime: '18:00', endTime: '08:00' });
    fireEvent.change(screen.getByTestId('shape'), { target: { value: 'span' } });
    expect(onPatch).toHaveBeenCalledWith(expect.objectContaining({ daysOfWeek: [1], endDayOffset: 1 }));
  });

  it('shows the German sentence whole, last letter included', () => {
    renderFields('groups', { startTime: '07:00', endTime: '09:00' }, vi.fn(), true);
    expect(screen.getByTestId('shape-name').textContent).toBe('Gleiche Zeiten an gewählten Tagen');
  });

  it('keeps the Settings card spacing off the select that lies over the words', () => {
    renderFields('settings', { startTime: '07:00', endTime: '09:00' });
    const select = screen.getByTestId('shape');
    expect(select.className).not.toMatch(/\bmt-1\b/);
    expect(select.parentElement!.className).toMatch(/\bmt-1\b/);
  });
});

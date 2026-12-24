// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import editor from '@/translations/en-US/editor.json';
import core from '@/translations/en-US/core.json';
import { I18nProvider } from '@/i18n/provider';
import { DEFAULT_MODULE_STYLE, type ModuleInstance, type ScreenConfiguration } from '@/types/config';
import { useEditorStore } from '@/stores/editor-store';

vi.mock('@/hooks/useEditorData', () => ({ useEditorData: () => ({ data: null, error: false, loading: false, refetch: vi.fn() }) }));

import { CalendarConfigSection } from '../CalendarConfigSection';
import { FullscreenCalendarConfigSection } from '../FullscreenCalendarConfigSection';

beforeEach(() => {
  useEditorStore.setState({ config: { settings: { calendar: { icalSources: [] } }, screens: [] } as unknown as ScreenConfiguration });
});
afterEach(cleanup);

/** The settings of a module as text, with every view's block and Event rows open. */
function settings(type: 'calendar' | 'fullscreen-calendar', config: Record<string, unknown>): string {
  cleanup();
  const Section = type === 'calendar' ? CalendarConfigSection : FullscreenCalendarConfigSection;
  const mod = { id: 'm', type, position: { x: 0, y: 0 }, size: { w: 800, h: 800 }, zIndex: 1, style: DEFAULT_MODULE_STYLE, config } as unknown as ModuleInstance;
  const { container } = render(
    <I18nProvider locale="en-US" blob={{ editor, core }}><Section mod={mod} screenId="s" /></I18nProvider>,
  );
  const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-calendar-fold] button')).find((b) => b.textContent?.startsWith('Event rows'));
  if (rows) fireEvent.click(rows);
  for (const button of container.querySelectorAll<HTMLElement>('[data-view-block] button[aria-expanded="false"]')) fireEvent.click(button);
  return container.textContent ?? '';
}

describe('a setting several views share', () => {
  it('names the other views it changes, on the card', () => {
    const text = settings('calendar', { viewMode: 'week', wallViews: ['month'], eventTapDetails: true });
    expect(text).toContain('This also changes Month grid.');
    expect(text).toContain('This also changes Week grid.');
  });

  it('says nothing where one view is on offer, or no other uses it', () => {
    expect(settings('calendar', { viewMode: 'week' })).not.toContain('This also changes');
    expect(settings('calendar', { viewMode: 'week', wallViews: ['agenda'], eventTapDetails: true })).not.toContain('This also changes');
  });

  it('names them on the full-screen calendar', () => {
    const text = settings('fullscreen-calendar', { view: 'schedule', wallViews: ['day-timeline'], eventTapDetails: true });
    expect(text).toMatch(/This also changes Day/);
    expect(settings('fullscreen-calendar', { view: 'schedule', wallViews: ['month-grid'], eventTapDetails: true })).not.toContain('This also changes');
  });
});

describe('switches that would do nothing', () => {
  it('offers no fade for past events in Rolling weeks, which starts today', () => {
    expect(settings('fullscreen-calendar', { view: 'multi-week' })).toContain('Dim past events');
    expect(settings('fullscreen-calendar', { view: 'rolling' })).not.toContain('Dim past events');
  });

  it('names the views the fade is for, when the calendar opens on one it does nothing to', () => {
    const config = { view: 'rolling', wallViews: ['week-list', 'month-grid'], eventTapDetails: true };
    expect(settings('fullscreen-calendar', config)).toContain('Dim past eventsUsed by Week list and Month grid.');
    expect(settings('fullscreen-calendar', { ...config, view: 'schedule', wallViews: ['rolling'] })).not.toContain('Dim past eventsUsed by');
  });
});

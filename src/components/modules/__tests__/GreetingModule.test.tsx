// @vitest-environment jsdom

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import enUSModules from '@/translations/en-US/modules.json';
import { eventBus, type WeatherCondition } from '@/lib/event-bus';
import { DEFAULT_MODULE_STYLE, type GreetingConfig } from '@/types/config';
import GreetingModule from '../GreetingModule';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => vi.stubGlobal('ResizeObserver', NoopResizeObserver));
afterAll(() => vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** What the greeting reads at `instant` in Chicago with `condition` outside. */
function greetingAt(instant: string, condition: WeatherCondition): string {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
  eventBus.publish('weather.conditions', { condition, temp: 60, units: 'imperial', icon: '', summary: '' });
  const { container } = render(
    <I18nProvider locale="en-US" blob={{ modules: enUSModules }}>
      <GreetingModule config={{ name: 'Taylor' }} style={{ ...DEFAULT_MODULE_STYLE }} timezone="America/Chicago" />
    </I18nProvider>,
  );
  return container.textContent ?? '';
}

describe('greeting weather line', () => {
  it('talks about the day ahead in the morning', () => {
    expect(greetingAt('2026-09-24T14:00:00Z', 'clear')).toBe('Good morning, TaylorBeautiful day ahead');
  });

  it('talks about the evening in the evening', () => {
    expect(greetingAt('2026-09-24T23:30:00Z', 'rain')).toBe('Good evening, TaylorRainy evening ahead');
  });

  it('does not promise a beautiful day at midnight or 3 AM', () => {
    // 11:59 PM and 3 AM in Chicago.
    expect(greetingAt('2026-09-25T04:59:00Z', 'clear')).toBe('Good night, TaylorClear skies tonight');
    expect(greetingAt('2026-09-25T08:00:00Z', 'clear')).toBe('Good night, TaylorClear skies tonight');
    expect(greetingAt('2026-09-25T08:00:00Z', 'snow')).toBe('Good night, TaylorSnow tonight');
  });
});

describe('greeting name', () => {
  /** The greeting line at 2 PM in Chicago with `config`, and nothing outside. The type asks for a name, but a saved module can lack one. */
  function lineWith(config: { name?: string }): string {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-24T19:00:00Z'));
    const { container } = render(
      <I18nProvider locale="en-US" blob={{ modules: enUSModules }}>
        <GreetingModule config={{ ...config, weatherAware: false } as GreetingConfig} style={{ ...DEFAULT_MODULE_STYLE }} timezone="America/Chicago" />
      </I18nProvider>,
    );
    return container.querySelector('p')?.textContent ?? '';
  }

  it('greets the default friend when no name was ever saved', () => {
    expect(lineWith({})).toBe('Good afternoon, Friend');
  });

  // The Morning Dashboard template saves `name: ""`: it read "Good afternoon,".
  it('greets nobody, with no comma left hanging, when the saved name is empty', () => {
    expect(lineWith({ name: '' })).toBe('Good afternoon');
    expect(lineWith({ name: '   ' })).toBe('Good afternoon');
  });

  it('trims a name typed with spaces around it', () => {
    expect(lineWith({ name: ' Taylor ' })).toBe('Good afternoon, Taylor');
  });
});

describe('greeting colour', () => {
  /** The greeting line's own colour at `instant` in Chicago. */
  function colorAt(instant: string, textColor: string, accentColor?: string): string {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    const { container } = render(
      <I18nProvider locale="en-US" blob={{ modules: enUSModules }}>
        <GreetingModule config={{ name: 'Taylor', weatherAware: false, accentColor } as GreetingConfig} style={{ ...DEFAULT_MODULE_STYLE, textColor }} timezone="America/Chicago" />
      </I18nProvider>,
    );
    const color = container.querySelector('p')!.style.color;
    cleanup();
    return color;
  }
  const MORNING = '2026-09-24T14:00:00Z';
  const EVENING = '2026-09-24T23:30:00Z';
  const NIGHT = '2026-09-25T08:00:00Z';

  it('keeps its amber, orange and blue on the text a new module starts with, and on grey', () => {
    for (const text of [DEFAULT_MODULE_STYLE.textColor, '#9ca3af']) {
      expect(colorAt(MORNING, text)).toBe('rgb(251, 191, 36)');
      expect(colorAt(EVENING, text)).toBe('rgb(249, 115, 22)');
      expect(colorAt(NIGHT, text)).toBe('rgb(147, 197, 253)');
    }
  });

  it('turns to deep shades of them with dark text', () => {
    expect(colorAt(MORNING, '#1f2937')).toBe('rgb(120, 53, 15)');
    expect(colorAt(EVENING, '#1f2937')).toBe('rgb(124, 45, 18)');
    expect(colorAt(NIGHT, '#1f2937')).toBe('rgb(30, 58, 138)');
  });

  it('keeps an accent colour somebody chose', () => {
    expect(colorAt(MORNING, '#1f2937', '#ff0000')).toBe('rgb(255, 0, 0)');
  });
});

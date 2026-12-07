// @vitest-environment jsdom

/**
 * The countdown panel's picture controls: what each switch writes, and which
 * controls show for an event. The store hook is fed directly (as the other
 * config-section tests do) and only the picture window is stubbed, so the
 * assertions are about what the panel writes for the event.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/i18n/provider';
import type { CountdownConfig, CountdownEvent, ModuleInstance } from '@/types/config';
import enUSEditor from '@/translations/en-US/editor.json';

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (..._args: unknown[]) => new Promise(() => {}),
  isSessionExpired: () => false,
}));

// The section reads config through the store hook. Feed it directly.
const moduleState = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  set: vi.fn(),
}));
vi.mock('@/hooks/useModuleConfig', () => ({
  useModuleConfig: () => ({ config: moduleState.config, set: moduleState.set }),
}));

// Only the picture window is stubbed: it opens on a click and answers with a picture.
vi.mock('@/components/editor/picture-picker/PicturePicker', () => ({
  default: ({ onSelectImage, onClose }: { onSelectImage: (url: string) => void; onClose: () => void }) => (
    <button
      data-testid="pick-stub"
      onClick={() => {
        onSelectImage('/starter-day-art/birthday.svg');
        onClose();
      }}
    />
  ),
}));

import { CountdownConfigSection } from '../CountdownConfigSection';

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ editor: enUSEditor }}>{children}</I18nProvider>;
}

function renderSection(config: Partial<CountdownConfig>) {
  moduleState.set.mockReset();
  moduleState.config = config;
  return render(
    <Wrapper>
      <CountdownConfigSection mod={{ id: 'm1', type: 'countdown' } as ModuleInstance} screenId="s1" />
    </Wrapper>,
  );
}

/** The event the section wrote last. Each mock call is the list of arguments, so the updates are at [0]. */
function lastEvent(): CountdownEvent {
  const calls = moduleState.set.mock.calls as unknown as Array<[{ events: CountdownEvent[] }]>;
  return calls[calls.length - 1][0].events[0];
}

const ART = '/starter-day-art/birthday.svg';
const ev = (over: Partial<CountdownEvent>): CountdownEvent => ({ id: 'e1', name: 'Trip', date: '2099-06-01', ...over });
const switchFor = (name: string) => screen.getByRole('switch', { name });

beforeEach(() => {
  moduleState.set.mockReset();
});
afterEach(cleanup);

describe('CountdownConfigSection picture controls', () => {
  it('an event without a picture offers Choose a picture and no switch', () => {
    renderSection({ events: [ev({})] });
    expect(screen.getByTestId('day-art-choose')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Fill the whole screen' })).toBeNull();
  });

  it('a picture with no new fields shows the switch on, the yearly help for a yearly event, and no sliders', () => {
    renderSection({ events: [ev({ backgroundImage: ART })] });
    expect(switchFor('Fill the whole screen').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/On, the picture goes behind every module/)).toBeTruthy();
    expect(screen.queryByText('Picture dimming')).toBeNull();
    cleanup();
    renderSection({ events: [ev({ backgroundImage: ART, recurring: 'yearly' })] });
    expect(screen.getByText(/Off for yearly events/)).toBeTruthy();
  });

  it('turning the switch off stores false and shows the four sliders', () => {
    renderSection({ events: [ev({ backgroundImage: ART })] });
    fireEvent.click(switchFor('Fill the whole screen'));
    expect(lastEvent()).toMatchObject({ backgroundFullscreen: false });
    cleanup();
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreen: false })] });
    for (const label of ['Picture dimming', 'Picture size', 'Horizontal position', 'Vertical position']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByRole('switch', { name: 'Only near the event' })).toBeNull();
  });

  it('Only near the event stores 14 days, shows the days box and the sliders', () => {
    renderSection({ events: [ev({ backgroundImage: ART })] });
    fireEvent.click(switchFor('Only near the event'));
    expect(lastEvent()).toMatchObject({ backgroundFullscreenFromDays: 14 });
    cleanup();
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreenFromDays: 30 })] });
    expect((screen.getByLabelText('Days before') as HTMLInputElement).value).toBe('30');
    expect(screen.getByText('Picture dimming')).toBeTruthy();
  });

  it('a stored window of 0 days reads as no window: the near switch is off and no days box shows', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreenFromDays: 0 })] });
    expect(switchFor('Only near the event').getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByLabelText('Days before')).toBeNull();
    expect(screen.queryByText('Picture dimming')).toBeNull();
  });

  it('the days box stores whole days from 1 to 365 only', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreenFromDays: 14 })] });
    const box = screen.getByLabelText('Days before') as HTMLInputElement;
    // An emptied box or a 0 must not be stored: the wall would ignore that
    // window while the panel still said it was on.
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.change(box, { target: { value: '0' } });
    expect(moduleState.set).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '30' } });
    expect(lastEvent()).toMatchObject({ backgroundFullscreenFromDays: 30 });
    fireEvent.change(box, { target: { value: '400' } });
    expect(lastEvent()).toMatchObject({ backgroundFullscreenFromDays: 365 });
  });

  it('choosing a first picture on a yearly event writes the switch off; on a one-off event it writes no switch', () => {
    renderSection({ events: [ev({ recurring: 'yearly' })] });
    fireEvent.click(screen.getByTestId('day-art-choose'));
    fireEvent.click(screen.getByTestId('pick-stub'));
    expect(lastEvent()).toMatchObject({ backgroundImage: ART, backgroundFullscreen: false });
    cleanup();
    renderSection({ events: [ev({})] });
    fireEvent.click(screen.getByTestId('day-art-choose'));
    fireEvent.click(screen.getByTestId('pick-stub'));
    expect(lastEvent()).toMatchObject({ backgroundImage: ART });
    expect(lastEvent().backgroundFullscreen).toBeUndefined();
  });

  it('Repeat yearly applies the yearly default for a picture that fills the screen, and lifts it again', () => {
    renderSection({ events: [ev({ backgroundImage: ART })] });
    fireEvent.click(switchFor('Repeat yearly'));
    expect(lastEvent()).toMatchObject({ recurring: 'yearly', backgroundFullscreen: false });
    cleanup();
    renderSection({ events: [ev({ backgroundImage: ART, recurring: 'yearly', backgroundFullscreen: false })] });
    fireEvent.click(switchFor('Repeat yearly'));
    expect(lastEvent().recurring).toBeUndefined();
    expect(lastEvent().backgroundFullscreen).toBeUndefined();
  });

  it('Remove clears the picture and its placement', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreen: false, backgroundDim: 0.7 })] });
    fireEvent.click(screen.getByTestId('day-art-remove'));
    expect(lastEvent()).toMatchObject({ backgroundImage: undefined, backgroundFullscreen: undefined, backgroundDim: undefined });
  });
});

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

function renderSection(config: Partial<CountdownConfig>, mod: Partial<ModuleInstance> = {}) {
  moduleState.set.mockReset();
  moduleState.config = config;
  return render(
    <Wrapper>
      <CountdownConfigSection mod={{ id: 'm1', type: 'countdown', ...mod } as ModuleInstance} screenId="s1" />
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

  it('a picture with no new fields shows the switch on, what the switch does, and no sliders; a yearly one is also warned about', () => {
    renderSection({ events: [ev({ backgroundImage: ART })] });
    expect(switchFor('Fill the whole screen').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/On, the picture goes behind every module/)).toBeTruthy();
    expect(screen.queryByText('Picture dimming')).toBeNull();
    expect(screen.queryByTestId('countdown-picture-all-year')).toBeNull();
    cleanup();
    // A yearly picture from before the switch existed: the switch is on, so
    // the help still says what On and Off do, and a second line says why
    // that is a lot for a yearly event.
    renderSection({ events: [ev({ backgroundImage: ART, recurring: 'yearly' })] });
    expect(switchFor('Fill the whole screen').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/On, the picture goes behind every module/)).toBeTruthy();
    expect(screen.getByTestId('countdown-picture-all-year').textContent).toMatch(/repeats every year/);
    cleanup();
    for (const settled of [{ backgroundFullscreen: false }, { backgroundFullscreenFromDays: 14 }]) {
      renderSection({ events: [ev({ backgroundImage: ART, recurring: 'yearly', ...settled })] });
      expect(screen.queryByTestId('countdown-picture-all-year')).toBeNull();
      cleanup();
    }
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

  it('the days box stores whole days from 1 to 365 only, once it is left', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreenFromDays: 14 })] });
    const box = screen.getByLabelText('Days before') as HTMLInputElement;
    // An emptied box or a 0 must not be stored: the wall would ignore that
    // window while the panel still said it was on.
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    fireEvent.change(box, { target: { value: '0' } });
    fireEvent.blur(box);
    expect(moduleState.set).not.toHaveBeenCalled();
    expect(box.value).toBe('14');
    fireEvent.change(box, { target: { value: '30' } });
    fireEvent.blur(box);
    expect(lastEvent()).toMatchObject({ backgroundFullscreenFromDays: 30 });
    fireEvent.change(box, { target: { value: '400' } });
    fireEvent.blur(box);
    expect(lastEvent()).toMatchObject({ backgroundFullscreenFromDays: 365 });
  });

  it('the days box follows the typing and stores nothing on the way to a new number', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreenFromDays: 14 })] });
    const box = screen.getByLabelText('Days before') as HTMLInputElement;
    // Backspace, backspace, 7: the box must follow the typing, not snap back,
    // and the 1 in between must not become the window.
    fireEvent.change(box, { target: { value: '1' } });
    fireEvent.change(box, { target: { value: '' } });
    expect(box.value).toBe('');
    fireEvent.change(box, { target: { value: '7' } });
    expect(box.value).toBe('7');
    expect(moduleState.set).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(lastEvent()).toMatchObject({ backgroundFullscreenFromDays: 7 });
  });

  it('the days box emptied and left keeps the stored window', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreenFromDays: 14 })] });
    const box = screen.getByLabelText('Days before') as HTMLInputElement;
    fireEvent.change(box, { target: { value: '1' } });
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(moduleState.set).not.toHaveBeenCalled();
    expect(box.value).toBe('14');
  });

  it('the sliders say when they apply, but only while the picture can also fill the screen', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreenFromDays: 14 })] });
    expect(screen.getByText(/These only apply while the picture is behind the countdown/)).toBeTruthy();
    cleanup();
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreen: false })] });
    expect(screen.queryByText(/These only apply while the picture is behind the countdown/)).toBeNull();
  });

  it('on every screen the picture stays behind the countdown: the switch is off and fixed, says why, and the sliders show', () => {
    renderSection({ events: [ev({ backgroundImage: ART, recurring: 'yearly', backgroundFullscreenFromDays: 14 })] }, { showOnEveryScreen: true });
    const fill = switchFor('Fill the whole screen');
    expect(fill.getAttribute('aria-checked')).toBe('false');
    expect((fill as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('countdown-picture-fullscreen-help').textContent).toMatch(/shows on every screen/);
    expect(screen.queryByText(/On, the picture goes behind every module/)).toBeNull();
    expect(screen.queryByTestId('countdown-picture-all-year')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Only near the event' })).toBeNull();
    expect(screen.queryByText(/These only apply while the picture is behind the countdown/)).toBeNull();
    expect(screen.getByText('Picture dimming')).toBeTruthy();
    fireEvent.click(fill);
    expect(moduleState.set).not.toHaveBeenCalled();
    cleanup();
    // Back on one screen, the saved choice is what the panel shows again.
    renderSection({ events: [ev({ backgroundImage: ART })] });
    expect(switchFor('Fill the whole screen').getAttribute('aria-checked')).toBe('true');
    expect((switchFor('Fill the whole screen') as HTMLButtonElement).disabled).toBe(false);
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

  it('Repeat yearly leaves the picture where it is, on and off', () => {
    renderSection({ events: [ev({ backgroundImage: ART })] });
    fireEvent.click(switchFor('Repeat yearly'));
    expect(lastEvent().recurring).toBe('yearly');
    expect(lastEvent().backgroundFullscreen).toBeUndefined();
    cleanup();
    renderSection({ events: [ev({ backgroundImage: ART, recurring: 'yearly', backgroundFullscreen: false })] });
    fireEvent.click(switchFor('Repeat yearly'));
    expect(lastEvent().recurring).toBeUndefined();
    expect(lastEvent().backgroundFullscreen).toBe(false);
  });

  it('Remove clears the picture and its placement', () => {
    renderSection({ events: [ev({ backgroundImage: ART, backgroundFullscreen: false, backgroundDim: 0.7 })] });
    fireEvent.click(screen.getByTestId('day-art-remove'));
    expect(lastEvent()).toMatchObject({ backgroundImage: undefined, backgroundFullscreen: undefined, backgroundDim: undefined });
  });
});

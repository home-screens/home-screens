// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { CalendarEvent } from '@/types/config';
import { I18nProvider } from '@/i18n/provider';
import enUSModules from '@/translations/en-US/modules.json';
import enUSCore from '@/translations/en-US/core.json';
import { getThemeTokens } from '@/lib/fullscreen-themes';
import { useInteractionHeld } from '@/lib/interaction-hold';
import { DOUBLE_TAP_MS, STEP_SETTLE_MS } from '@/lib/sheet-tap-guard';
import {
  EventDetailOverlay,
  describeEventTime,
  EVENT_DETAIL_AUTO_DISMISS_MS,
} from '../shared/EventDetailOverlay';

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <I18nProvider locale="en-US" blob={{ modules: enUSModules, core: enUSCore }}>
      {children}
    </I18nProvider>
  );
}

// Frozen clock: Wednesday 2026-08-05, 2:00 PM local.
const NOW = new Date('2026-08-05T14:00:00');
const LABELS = { allDay: 'All Day', today: 'Today', happeningNow: 'Happening now' };

function timedEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'ev-1',
    title: 'Soccer Practice',
    start: '2026-08-05T17:00:00',
    end: '2026-08-05T19:00:00',
    allDay: false,
    location: 'Ryan Park',
    description: 'Bring shin guards.',
    sourceName: 'Family',
    calendarColor: '#10b981',
    ...overrides,
  };
}

describe('describeEventTime', () => {
  it('timed future event: time range plus relative distance', () => {
    const out = describeEventTime(timedEvent(), NOW, 'en-US', LABELS);
    expect(out.main).toBe('5:00 PM – 7:00 PM');
    expect(out.sub).toBe('in 3 hours');
  });

  it('names the day an event ends on when it is not the day it starts', () => {
    const out = describeEventTime(
      timedEvent({ start: '2026-08-05T18:00:00', end: '2026-08-06T20:00:00' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.main).toBe('6:00 PM – Thu, Aug 6 · 8:00 PM');
  });

  it('timed ongoing event: happening-now label', () => {
    const out = describeEventTime(
      timedEvent({ start: '2026-08-05T13:00:00', end: '2026-08-05T15:00:00' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.sub).toBe('Happening now');
  });

  it('timed past event: no sub-line', () => {
    const out = describeEventTime(
      timedEvent({ start: '2026-08-05T09:00:00', end: '2026-08-05T10:00:00' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.main).toBe('9:00 AM – 10:00 AM');
    expect(out.sub).toBe('');
  });

  it('an event with no length reads as its start alone', () => {
    const out = describeEventTime(
      timedEvent({ start: '2026-08-05T21:00:00', end: '2026-08-05T21:00:00' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.main).toBe('9:00 PM');
    expect(out.sub).toBe('in 7 hours');
  });

  it("all-day today: 'Today', not happening-now", () => {
    const out = describeEventTime(
      timedEvent({ allDay: true, start: '2026-08-05', end: '2026-08-06' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.main).toBe('All Day');
    expect(out.sub).toBe('Today');
  });

  it('all-day two days out compares midnights, not elapsed hours', () => {
    // Regression: Friday seen from Wednesday 2 PM is ~34h away, which
    // Intl rounds to "tomorrow": the calendar-day answer is "in 2 days".
    const out = describeEventTime(
      timedEvent({ allDay: true, start: '2026-08-07', end: '2026-08-08' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.sub).toBe('in 2 days');
  });

  it('all-day tomorrow says tomorrow', () => {
    const out = describeEventTime(
      timedEvent({ allDay: true, start: '2026-08-06', end: '2026-08-07' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.sub).toBe('tomorrow');
  });

  it('multi-day all-day event appends the inclusive date range', () => {
    // Exclusive end Aug 10 means the event's last day is Aug 9.
    const out = describeEventTime(
      timedEvent({ allDay: true, start: '2026-08-07', end: '2026-08-10' }),
      NOW, 'en-US', LABELS,
    );
    expect(out.main).toBe('All Day · Aug 7 – 9');
  });

  it('writes the range in the wall\'s language and order', () => {
    const out = describeEventTime(
      timedEvent({ allDay: true, start: '2026-08-07', end: '2026-08-10' }),
      NOW, 'de-DE', LABELS,
    );
    expect(out.main).toBe('All Day · 7.–9. Aug.');
  });
});

// ─── Component behavior ───

const theme = getThemeTokens('linen');

function overlayElement(onClose: () => void, event: CalendarEvent = timedEvent()) {
  return (
    <EventDetailOverlay
      event={event}
      variant="sheet"
      theme={theme}
      accentColor="#10b981"
      now={NOW}
      onClose={onClose}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('EventDetailOverlay', () => {
  it('renders the event fields inside a labeled dialog', () => {
    render(overlayElement(() => {}), { wrapper: Wrapper });
    const dialog = screen.getByRole('dialog', { name: 'Soccer Practice' });
    expect(dialog.textContent).toContain('5:00 PM – 7:00 PM');
    expect(dialog.textContent).toContain('Ryan Park');
    expect(dialog.textContent).toContain('Bring shin guards.');
    expect(dialog.textContent).toContain('Family');
    expect(dialog.textContent).toContain('Close');
  });

  it('shows the whole of a long description, with Change, Remove and Close kept out of the part that scrolls', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `Set ${i + 1}: 3 x 10`);
    render(
      <EventDetailOverlay
        event={timedEvent({ description: lines.join('\n') })}
        variant="card"
        theme={theme}
        accentColor="#10b981"
        now={NOW}
        actions={{ onChange: () => {}, onRemove: async () => ({ ok: true }) }}
        onClose={() => {}}
      />,
      { wrapper: Wrapper },
    );
    const description = screen.getByTestId('event-detail-description');
    expect(description.textContent).toBe(lines.join('\n'));
    // Nothing cuts it short: no line clamp and nothing clipping its own box.
    expect(description.style.overflow).toBe('');
    expect(description.style.display).toBe('');
    expect(description.closest('[data-sheet-scroll]')).not.toBeNull();

    const footer = screen.getByRole('button', { name: 'Close' }).closest('[data-sheet-footer]') as HTMLElement;
    expect(footer).not.toBeNull();
    expect(footer.contains(screen.getByTestId('event-detail-change'))).toBe(true);
    expect(footer.contains(screen.getByTestId('event-detail-remove'))).toBe(true);

    // The question Remove asks takes the buttons' place, in the footer too.
    fireEvent.click(screen.getByTestId('event-detail-remove'));
    expect(footer.contains(screen.getByTestId('event-detail-remove-ask'))).toBe(true);
  });

  it('renders kind-aware chrome for a birthday instead of the generic all-day text', () => {
    const birthday: CalendarEvent = {
      id: 'bday-1', title: 'Ava', start: '2026-08-05', end: '2026-08-06', allDay: true,
      calendarColor: '#EC4899', kind: 'birthday', birthYear: 2017,
    };
    render(overlayElement(() => {}, birthday), { wrapper: Wrapper });
    const dialog = screen.getByRole('dialog', { name: 'Ava' });
    expect(dialog.textContent).toContain('Birthday · turns 9');
    expect(dialog.textContent).not.toContain('All Day');
  });

  it('renders kind-aware chrome for a holiday instead of the generic all-day text', () => {
    const holiday: CalendarEvent = {
      id: 'holiday-1', title: 'Labor Day', start: '2026-09-07', end: '2026-09-08', allDay: true,
      calendarColor: '#10b981', kind: 'holiday',
    };
    render(overlayElement(() => {}, holiday), { wrapper: Wrapper });
    const dialog = screen.getByRole('dialog', { name: 'Labor Day' });
    expect(dialog.textContent).toContain('Holiday');
    expect(dialog.textContent).not.toContain('All Day');
  });

  it('scrim tap closes; taps inside the panel do not', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(overlayElement(onClose), { wrapper: Wrapper });
    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS);
    });

    // The panel body stops propagation: load-bearing against the scrim's
    // dismiss-on-click since the dialog root IS the scrim.
    fireEvent.click(screen.getByText('Soccer Practice'));
    fireEvent.click(screen.getByText('Ryan Park'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a scrim tap within a double tap of opening is the second half of the tap that opened it', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(overlayElement(onClose), { wrapper: Wrapper });

    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS - 50);
    });
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(50);
    });
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the Close button works at once', () => {
    const onClose = vi.fn();
    render(overlayElement(onClose), { wrapper: Wrapper });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('auto-dismisses after 45 seconds', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(overlayElement(onClose), { wrapper: Wrapper });

    act(() => {
      vi.advanceTimersByTime(EVENT_DETAIL_AUTO_DISMISS_MS - 1);
    });
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('auto-dismisses on time even when the parent re-renders (clock ticks)', () => {
    // The parent passes an inline onClose whose identity changes every render
    // and re-renders each minute; the countdown must not restart.
    vi.useFakeTimers();
    let closed = 0;
    const { rerender } = render(overlayElement(() => { closed += 1; }), { wrapper: Wrapper });

    for (let tick = 0; tick < 45; tick += 15) {
      rerender(overlayElement(() => { closed += 1; }));
      act(() => {
        vi.advanceTimersByTime(15_000);
      });
    }
    expect(closed).toBe(1);
  });

  describe('Remove', () => {
    type RemoveAnswer = Awaited<ReturnType<NonNullable<Parameters<typeof EventDetailOverlay>[0]['actions']>['onRemove']>>;

    function withActions(onClose: () => void, onRemove: () => Promise<RemoveAnswer>) {
      return (
        <EventDetailOverlay
          event={timedEvent()}
          variant="sheet"
          theme={theme}
          accentColor="#10b981"
          now={NOW}
          actions={{ onChange: () => {}, onRemove }}
          onClose={onClose}
        />
      );
    }

    /** The question replaces Remove, so its answers hold a moment first, as a person's second deliberate tap waits. */
    async function settle() {
      if (vi.isFakeTimers()) act(() => { vi.advanceTimersByTime(STEP_SETTLE_MS); });
      else await act(() => new Promise((resolve) => setTimeout(resolve, STEP_SETTLE_MS + 20)));
    }

    /** Opens the ask and presses its Remove. */
    async function pressRemove() {
      fireEvent.click(screen.getByTestId('event-detail-remove'));
      const ask = screen.getByTestId('event-detail-remove-ask');
      await settle();
      await act(async () => { fireEvent.click(ask.querySelector('[data-choice="instance"]')!); });
      return ask;
    }

    it('ignores the second tap of a double tap on Remove, which lands on the question', async () => {
      const onRemove = vi.fn(async () => ({ ok: true }) as RemoveAnswer);
      render(withActions(vi.fn(), onRemove), { wrapper: Wrapper });
      fireEvent.click(screen.getByTestId('event-detail-remove'));
      const ask = screen.getByTestId('event-detail-remove-ask');
      await act(async () => { fireEvent.click(ask.querySelector('[data-choice="instance"]')!); });
      expect(onRemove).not.toHaveBeenCalled();
      expect(screen.getByTestId('event-detail-remove-ask')).toBeTruthy();
    });

    it('still ignores a second press 400 ms after Remove, a slow double tap on a wall', async () => {
      vi.useFakeTimers();
      const onRemove = vi.fn(async () => ({ ok: true }) as RemoveAnswer);
      render(withActions(vi.fn(), onRemove), { wrapper: Wrapper });
      fireEvent.click(screen.getByTestId('event-detail-remove'));
      const ask = screen.getByTestId('event-detail-remove-ask');
      act(() => { vi.advanceTimersByTime(400); });
      await act(async () => { fireEvent.click(ask.querySelector('[data-choice="instance"]')!); });
      expect(onRemove).not.toHaveBeenCalled();
    });

    it('closes once the event is removed', async () => {
      const onClose = vi.fn();
      render(withActions(onClose, async () => ({ ok: true })), { wrapper: Wrapper });
      await pressRemove();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('says why in the ask and stays open when the hub turns the removal down', async () => {
      const onClose = vi.fn();
      const onRemove = vi.fn(async (): Promise<RemoveAnswer> => ({ ok: false, body: { error: 'Changed elsewhere', code: 'calendarWrite.changedElsewhere' } }));
      render(withActions(onClose, onRemove), { wrapper: Wrapper });
      const ask = await pressRemove();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').textContent).toBe(enUSCore.refusals.calendarWrite.changedElsewhere);
      expect(ask.contains(screen.getByRole('alert'))).toBe(true);

      // The ask is still up, so a second press can go through.
      onRemove.mockResolvedValueOnce({ ok: true });
      await act(async () => { fireEvent.click(ask.querySelector('[data-choice="instance"]')!); });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('says the calendar could not be reached when the answer has no words of its own', async () => {
      for (const answer of [{ ok: false, unreachable: true }, { ok: false, body: null }] as RemoveAnswer[]) {
        const onClose = vi.fn();
        render(withActions(onClose, async () => answer), { wrapper: Wrapper });
        await pressRemove();
        expect(screen.getByRole('alert').textContent).toBe(enUSCore.refusals.calendarWrite.unreachable);
        expect(onClose).not.toHaveBeenCalled();
        cleanup();
      }
    });

    it('says nothing when nobody gave the grown-up code', async () => {
      const onClose = vi.fn();
      render(withActions(onClose, async () => ({ ok: false, cancelled: true })), { wrapper: Wrapper });
      await pressRemove();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByTestId('event-detail-remove-ask')).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('does not close on its own while a removal waits on the grown-up code', async () => {
      vi.useFakeTimers();
      const onClose = vi.fn();
      let answer!: (value: RemoveAnswer) => void;
      render(withActions(onClose, () => new Promise<RemoveAnswer>((resolve) => { answer = resolve; })), { wrapper: Wrapper });
      await pressRemove();

      act(() => { vi.advanceTimersByTime(EVENT_DETAIL_AUTO_DISMISS_MS * 2); });
      expect(onClose).not.toHaveBeenCalled();

      // Turned down after the wait: the words still have a sheet to show on,
      // and the countdown starts again from here.
      await act(async () => { answer({ ok: false, unreachable: true }); });
      expect(screen.getByRole('alert').textContent).toBe(enUSCore.refusals.calendarWrite.unreachable);
      act(() => { vi.advanceTimersByTime(EVENT_DETAIL_AUTO_DISMISS_MS); });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('Hide', () => {
    type Hide = NonNullable<Parameters<typeof EventDetailOverlay>[0]['hide']>;
    type HideAnswer = Awaited<ReturnType<Hide['onHide']>>;

    function withHide(hide: Partial<Hide>, event: CalendarEvent = timedEvent(), onClose: () => void = () => {}) {
      return (
        <EventDetailOverlay
          event={event}
          variant="sheet"
          theme={theme}
          accentColor="#10b981"
          now={NOW}
          hide={{ hidden: false, onHide: async () => ({ ok: true, id: 'h1' }), onUndo: async () => true, ...hide }}
          onClose={onClose}
        />
      );
    }

    it('is not offered where the calendar gives no way to hide', () => {
      render(overlayElement(() => {}), { wrapper: Wrapper });
      expect(screen.queryByTestId('event-detail-hide')).toBeNull();
    });

    it('hides an event that happens once with one press, and stays open', async () => {
      const onHide = vi.fn(async () => ({ ok: true, id: 'h1' }) as HideAnswer);
      const onClose = vi.fn();
      render(withHide({ onHide }, timedEvent(), onClose), { wrapper: Wrapper });
      await act(async () => { fireEvent.click(screen.getByTestId('event-detail-hide')); });
      expect(onHide).toHaveBeenCalledWith('event');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('asks a repeating event which, and sends the answer', async () => {
      const onHide = vi.fn(async () => ({ ok: true, id: 'h1' }) as HideAnswer);
      render(withHide({ onHide }, timedEvent({ id: 'school:pta@x:2026-08-05T22:00:00.000Z', sourceId: 'school', repeats: true })), { wrapper: Wrapper });
      fireEvent.click(screen.getByTestId('event-detail-hide'));
      expect(onHide).not.toHaveBeenCalled();
      const ask = screen.getByTestId('event-detail-hide-ask');
      expect(ask.textContent).toContain('This event repeats. Hide which?');
      await act(() => new Promise((resolve) => setTimeout(resolve, STEP_SETTLE_MS + 20)));
      await act(async () => { fireEvent.click(ask.querySelector('[data-choice="series"]')!); });
      expect(onHide).toHaveBeenCalledWith('series');
      expect(screen.queryByTestId('event-detail-hide-ask')).toBeNull();
    });

    it('says it is hidden and offers Undo in place of Hide', async () => {
      const onUndo = vi.fn(async () => true);
      render(withHide({ hidden: true, onUndo }), { wrapper: Wrapper });
      expect(screen.getByTestId('event-detail-hidden').textContent).toBe('Soccer Practice is hidden.');
      expect(screen.queryByTestId('event-detail-hide')).toBeNull();
      await act(async () => { fireEvent.click(screen.getByTestId('event-detail-undo')); });
      expect(onUndo).toHaveBeenCalledTimes(1);
    });

    it('says why when the hub turns a hide down, and nothing when nobody gave the code', async () => {
      const onHide = vi.fn<Hide['onHide']>()
        .mockResolvedValueOnce({ ok: false, cancelled: true })
        .mockResolvedValueOnce({ ok: false, body: { code: 'hiddenEvents.tooMany', params: { max: 300 } } });
      render(withHide({ onHide }), { wrapper: Wrapper });
      await act(async () => { fireEvent.click(screen.getByTestId('event-detail-hide')); });
      expect(screen.queryByRole('alert')).toBeNull();
      await act(async () => { fireEvent.click(screen.getByTestId('event-detail-hide')); });
      expect(screen.getByRole('alert').textContent).toBe('You have 300 hidden events. Show some again first.');
    });
  });

  it('holds screen rotation while mounted and releases on unmount', () => {
    function HoldProbe() {
      const held = useInteractionHeld();
      return <span data-testid="hold-probe">{held ? 'held' : 'free'}</span>;
    }
    const { unmount } = render(
      <>
        {overlayElement(() => {})}
      </>,
      { wrapper: Wrapper },
    );
    const probe = render(<HoldProbe />);
    expect(probe.getByTestId('hold-probe').textContent).toBe('held');

    unmount();
    expect(probe.getByTestId('hold-probe').textContent).toBe('free');
  });
});

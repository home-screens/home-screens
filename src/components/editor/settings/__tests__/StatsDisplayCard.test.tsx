// @vitest-environment jsdom

/**
 * The Stats page's Display card says what the wall last reported it was doing
 * in the household's language, not the raw state word the heartbeat carries.
 */

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import type { DisplayStatus } from '@/lib/display-commands';
import { DisplayCard } from '../StatsSection/DisplayCard';
import type { OwnScreenAnswer } from '@/lib/own-screen-check';

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ core, editor }}>{children}</I18nProvider>;
}

function status(displayState: DisplayStatus['displayState']): DisplayStatus {
  return {
    currentScreen: { id: 'home', name: 'Home', index: 0 },
    screenCount: 2,
    activeProfile: null,
    displayState,
    timestamp: Date.now(),
  } as unknown as DisplayStatus;
}

function renderCard(displayStatus: DisplayStatus | null, connected = true, ownScreen: OwnScreenAnswer | null = null) {
  return render(
    <DisplayCard
      displayStatus={displayStatus}
      displayConnected={connected}
      displayState={displayStatus?.displayState}
      statusAge={1000}
      isMultiDisplay={false}
      displays={[]}
      selectedDisplayId={null}
      setSelectedDisplay={() => {}}
      activeDisplay={null}
      ownScreen={ownScreen}
    />,
    { wrapper: Wrapper },
  );
}

afterEach(cleanup);

describe('Stats Display card state pill', () => {
  it.each([
    ['active', 'Active', 'success'],
    ['dimmed', 'Dimmed', 'warning'],
    ['asleep', 'Asleep', 'neutral'],
  ] as const)('reads %s as "%s" in its tone', (state, words, tone) => {
    renderCard(status(state));
    const pill = screen.getByText(words);
    expect(pill.getAttribute('data-status-pill')).toBe(tone);
    expect(screen.queryByText(state)).toBeNull();
  });

  it('says Offline when nothing has reported lately', () => {
    renderCard(status('active'), false);
    expect(screen.getByText('Offline').getAttribute('data-status-pill')).toBe('neutral');
  });
});

describe('Stats Display card old browser note', () => {
  function withBrowser(chromiumVersion: string | null): DisplayStatus {
    return {
      ...status('active'),
      browserStats: { viewportWidth: 1920, viewportHeight: 1080, devicePixelRatio: 1, chromiumVersion },
    } as unknown as DisplayStatus;
  }

  it('says so, with a way out, when the wall runs an older Chromium than it is built for', () => {
    renderCard(withBrowser('79.0.3945.79'));
    const note = screen.getByTestId('display-old-browser');
    expect(note.textContent).toContain("This display's browser is old");
    const link = screen.getByRole('link', { name: 'What to do' });
    expect(link.getAttribute('href')).toContain('/docs/troubleshooting#the-wall-looks-wrong-in-a-tvs-own-browser');
  });

  it.each([['85.0.4183.0'], ['153.0.0.0'], [null]])('stays quiet for %s', (version) => {
    renderCard(withBrowser(version));
    expect(screen.queryByTestId('display-old-browser')).toBeNull();
  });
});

describe("Stats Display card when the hub's own screen is dark", () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

  it('says why, when it was checked, and where the diagnostics are', () => {
    renderCard(status('active'), false, { problem: 'no-browser', checkedAt: minutesAgo(3) });
    const notice = screen.getByTestId('display-own-screen');
    expect(notice.textContent).toContain("This computer's own screen isn't showing Home Screens.");
    expect(notice.textContent).toContain("The browser that shows the wall isn't running.");
    expect(notice.textContent).toContain('Restarting this computer often brings it back.');
    expect(screen.getByRole('button', { name: 'Download the diagnostics' })).toBeTruthy();
    expect(screen.getByTestId('display-own-screen-checked').textContent).toBe('Checked 3 minutes ago');
  });

  it('drops the Wi-Fi advice, which the check has already ruled out', () => {
    renderCard(status('active'), false, { problem: 'not-signed-in', checkedAt: minutesAgo(1) });
    expect(screen.getByTestId('display-last-seen').textContent).not.toContain('Wi-Fi');
    cleanup();
    renderCard(status('active'), false);
    expect(screen.getByTestId('display-last-seen').textContent).toContain('Wi-Fi');
  });

  it('answers an unplugged screen with the cable, not a restart, even while the wall reports in', () => {
    renderCard(status('active'), true, { problem: 'no-screen', checkedAt: minutesAgo(1) });
    const notice = screen.getByTestId('display-own-screen');
    expect(notice.textContent).toContain('Check the HDMI cable');
    expect(notice.textContent).not.toContain('Restarting');
    expect(screen.queryByRole('button', { name: 'Download the diagnostics' })).toBeNull();
  });

  it('does not say to open /display when nothing has reported since the hub started', () => {
    renderCard(null, false, { problem: 'no-browser', checkedAt: minutesAgo(2) });
    expect(screen.getByTestId('display-own-screen')).toBeTruthy();
    expect(screen.queryByText('/display')).toBeNull();
    cleanup();
    renderCard(null, false);
    expect(screen.getByText('/display')).toBeTruthy();
  });

  it('adds nothing when the check found nothing', () => {
    renderCard(status('active'));
    expect(screen.queryByTestId('display-own-screen')).toBeNull();
  });
});

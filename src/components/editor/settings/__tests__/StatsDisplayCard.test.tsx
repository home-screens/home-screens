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

function renderCard(displayStatus: DisplayStatus | null, connected = true) {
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

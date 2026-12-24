// @vitest-environment jsdom

/**
 * What a display's Overrides page says about a screensaver screen it does not
 * have. The shared choice can name another display's screen, which nobody
 * deleted.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import SleepSubtab from '../SleepSubtab';
import { I18nProvider } from '@/i18n/provider';
import type { DisplayNode, Screen, ScreenConfiguration } from '@/types/config';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const screenOf = (id: string): Screen => ({ id, name: id, backgroundImage: '', modules: [] });
const SLEEP = { enabled: true, dimAfterMinutes: 5, sleepAfterMinutes: 0, dimBrightness: 60 };

function notice(screenId: string, own?: DisplayNode['settings']) {
  const kids: DisplayNode = { id: 'kids', name: 'Kids', screens: [screenOf('games')], settings: own };
  const config = {
    version: 1,
    screens: [],
    settings: { sleep: SLEEP, screensaver: { mode: 'screen', screenId } },
    displays: [{ id: 'main', name: 'Main display', screens: [screenOf('home'), screenOf('art')] }, kids],
  } as unknown as ScreenConfiguration;
  const view = render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <SleepSubtab config={config} display={kids} />
    </I18nProvider>,
  );
  return view.queryByTestId('screensaver-screen-gone')?.textContent;
}

beforeEach(() => { cleanup(); });

describe('a screensaver screen this display does not have', () => {
  it('is said to be on the display that has it, before and after Override', () => {
    expect(notice('art')).toMatch(/is on Main display/);
    cleanup();
    expect(notice('art', { sleep: SLEEP, screensaver: { mode: 'screen', screenId: 'art' } })).toMatch(/is on Main display/);
  });

  it('is said to be deleted only when no display has it', () => {
    expect(notice('long-gone')).toMatch(/has been deleted/);
  });

  it('says nothing when the screen is its own', () => {
    expect(notice('games')).toBeUndefined();
  });
});

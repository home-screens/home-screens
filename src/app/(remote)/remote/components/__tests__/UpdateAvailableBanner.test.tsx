// @vitest-environment jsdom

/**
 * The phone's update notice gives the advice the editor gives for the hub it
 * is on: install from the editor where the hub updates itself, get the new
 * image where it runs in a container, and change the image's tag first when
 * the tag in use never brings the version on offer.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import UpdateAvailableBanner from '../UpdateAvailableBanner';
import { I18nProvider } from '@/i18n/provider';
import enUSRemote from '@/translations/en-US/remote.json';
import enUSCore from '@/translations/en-US/core.json';

const copy = enUSRemote.updateAvailable;
const elsewhere = enUSCore.dockerUpdate;

function renderBanner(props: { currentVersion: string | null; latestVersion: string; canSelfUpdate: boolean }) {
  render(
    <I18nProvider locale="en-US" blob={{ remote: enUSRemote, core: enUSCore }}>
      <UpdateAvailableBanner shouldShow onDismiss={vi.fn()} {...props} />
    </I18nProvider>,
  );
}

afterEach(() => cleanup());

describe('UpdateAvailableBanner', () => {
  it('points at the editor on a hub that installs its own updates', () => {
    renderBanner({ currentVersion: '1.16.0', latestVersion: '1.17.0', canSelfUpdate: true });
    expect(screen.getByText(copy.hint, { exact: false })).toBeTruthy();
    expect(screen.getByRole('link', { name: copy.openEditor })).toBeTruthy();
    expect(screen.queryByTestId('update-elsewhere-hint')).toBeNull();
  });

  it('says to get the new image, with no editor link, on a hub updated on its own computer', () => {
    renderBanner({ currentVersion: '1.16.0', latestVersion: '1.17.0', canSelfUpdate: false });
    expect(screen.getByTestId('update-elsewhere-hint').textContent).toBe(elsewhere.line);
    expect(screen.queryByRole('link', { name: copy.openEditor })).toBeNull();
    expect(screen.queryByText(copy.hint, { exact: false })).toBeNull();
  });

  it('says to change the tag first when the one in use never brings this kind of version', () => {
    renderBanner({ currentVersion: '1.17.0-beta.0', latestVersion: '1.17.0', canSelfUpdate: false });
    expect(screen.getByTestId('update-elsewhere-hint').textContent).toBe(elsewhere.switchTagLine.replace('{tag}', 'latest'));
  });

  it('keeps the plain advice for the next version of the same kind', () => {
    renderBanner({ currentVersion: '1.17.0-beta.0', latestVersion: '1.17.0-beta.1', canSelfUpdate: false });
    expect(screen.getByTestId('update-elsewhere-hint').textContent).toBe(elsewhere.line);
  });
});

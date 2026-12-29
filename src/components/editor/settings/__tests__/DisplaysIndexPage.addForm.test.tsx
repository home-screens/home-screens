// @vitest-environment jsdom

/**
 * The add form on Settings > Displays: opened by the sidebar's "+" as well as
 * by the page's own button, and starting in the shape the waiting display
 * said it has. A display standing up used to be offered, and saved, lying
 * down.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import React, { useState } from 'react';

const mocks = vi.hoisted(() => ({ unadopted: [] as unknown[] }));

vi.mock('@/lib/display-fetch', () => ({
  displayFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ origin: 'http://192.168.1.20:3000' }) }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useDisplayHeartbeats', () => ({
  useDisplayHeartbeats: () => ({ data: { displays: [], unadopted: mocks.unadopted, hubVersion: '1.17.0' }, refresh: vi.fn(), refreshing: false }),
}));
vi.mock('@/hooks/useWalls', () => ({
  useWalls: () => ({ data: null, refresh: vi.fn(), letIn: vi.fn(), remove: vi.fn() }),
}));

import DisplaysIndexPage from '../DisplaysIndexPage';
import { I18nProvider } from '@/i18n/provider';
import { useEditorStore } from '@/stores/editor-store';
import type { ScreenConfiguration } from '@/types/config';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const NAME_BOX = 'Kitchen touchscreen';

/** The settings page around it: a "+" that asks, and an ask that is cleared once the form is up. */
function Settings() {
  const [asked, setAsked] = useState(false);
  const [open, setOpen] = useState(true);
  return (
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <button type="button" onClick={() => setAsked(true)}>plus</button>
      <button type="button" onClick={() => setOpen((o) => !o)}>leave or return</button>
      {open && <DisplaysIndexPage addAsked={asked} onAddOpened={() => setAsked(false)} />}
    </I18nProvider>
  );
}

function waiting(width: number, height: number) {
  mocks.unadopted = [{ id: 'hall', lastSeen: Date.now(), reportedViewport: { width, height }, viewportReports: [] }];
}

beforeEach(() => {
  cleanup();
  mocks.unadopted = [];
  useEditorStore.setState({
    config: {
      version: 1, screens: [], settings: {},
      displays: [{ id: 'main', name: 'Main display', screens: [] }, { id: 'kids', name: 'Kids', screens: [] }],
    } as unknown as ScreenConfiguration,
  });
});

describe('the add form on the Displays page', () => {
  it('asks no size for a display that takes the name of the wall the home has', () => {
    useEditorStore.setState({ config: { version: 1, screens: [], settings: {} } as unknown as ScreenConfiguration });
    const view = render(<Settings />);
    fireEvent.click(view.getByText('plus'));
    fireEvent.change(view.getByPlaceholderText(NAME_BOX), { target: { value: 'Kitchen' } });
    expect(view.getByText('Width')).toBeTruthy();
    fireEvent.change(view.getByPlaceholderText(NAME_BOX), { target: { value: 'Main' } });
    expect(view.queryByText('Width')).toBeNull();
    expect(view.getByText(/This is the wall you have now/)).toBeTruthy();
  });

  it('opens for the sidebar\'s "+", ready to type in, and not again on the next visit', () => {
    const view = render(<Settings />);
    expect(view.queryByPlaceholderText(NAME_BOX)).toBeNull();
    fireEvent.click(view.getByText('plus'));
    const name = view.getByPlaceholderText(NAME_BOX);
    expect(document.activeElement).toBe(name);

    // Pressed again: the same form, pointed at.
    (name as HTMLInputElement).blur();
    fireEvent.click(view.getByText('plus'));
    expect(document.activeElement).toBe(view.getByPlaceholderText(NAME_BOX));

    fireEvent.click(view.getByText('leave or return'));
    fireEvent.click(view.getByText('leave or return'));
    expect(view.queryByPlaceholderText(NAME_BOX)).toBeNull();
  });

  it.each([
    { shape: 'standing up', width: 1080, height: 1920, rotation: '90' },
    { shape: 'lying down', width: 1920, height: 1080, rotation: 'normal' },
  ])('starts a waiting display $shape the way it reported itself', ({ width, height, rotation }) => {
    waiting(width, height);
    const view = render(<Settings />);
    fireEvent.click(view.getByTestId('unadopted-display-hall').querySelector('button')!);
    const boxes = [...view.container.querySelectorAll<HTMLInputElement>('input[type=number]')].map((i) => Number(i.value));
    expect(boxes).toEqual([width, height]);
    expect(view.container.querySelector('select')!.value).toBe(rotation);
  });

  it.each([
    { shape: 'standing up', width: 1024, height: 1366, canvas: [1080, 1440], rotation: '90' },
    { shape: 'on its side', width: 1180, height: 820, canvas: [1440, 1080], rotation: 'normal' },
  ])('starts a waiting iPad $shape on the iPad size, and says why', ({ width, height, canvas, rotation }) => {
    waiting(width, height);
    const view = render(<Settings />);
    fireEvent.click(view.getByTestId('unadopted-display-hall').querySelector('button')!);
    const boxes = [...view.container.querySelectorAll<HTMLInputElement>('input[type=number]')].map((i) => Number(i.value));
    expect(boxes).toEqual(canvas);
    expect(view.container.querySelector('select')!.value).toBe(rotation);
    expect(view.getByText(/This looks like an iPad/).textContent).toContain(`${canvas[0]} × ${canvas[1]}`);
  });

  it('starts a waiting TV that says half its size on the TV size, and says why', () => {
    waiting(960, 540);
    const view = render(<Settings />);
    fireEvent.click(view.getByTestId('unadopted-display-hall').querySelector('button')!);
    const boxes = [...view.container.querySelectorAll<HTMLInputElement>('input[type=number]')].map((i) => Number(i.value));
    expect(boxes).toEqual([1920, 1080]);
    expect(view.getByText(/This looks like a TV/).textContent).toContain('1920 × 1080');
    expect(view.queryByText(/This looks like an iPad/)).toBeNull();
  });

  it('says nothing about an iPad to a TV', () => {
    waiting(1920, 1080);
    const view = render(<Settings />);
    fireEvent.click(view.getByTestId('unadopted-display-hall').querySelector('button')!);
    expect(view.queryByText(/This looks like an iPad/)).toBeNull();
  });
});

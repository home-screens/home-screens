// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import type { PhotoSource } from '@/types/config';

const editorFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/editor-fetch', () => ({ editorFetch, isSessionExpired: () => false, sessionExpired: () => new Error('expired') }));

import ArtSourceFields from '../ArtSourceFields';
import { useEditorStore } from '@/stores/editor-store';
import type { ScreenConfiguration } from '@/types/config';

type Art = Extract<PhotoSource, { kind: 'art' }>;

let answer: { count: number; shapes?: Record<string, number> };

beforeEach(() => {
  answer = { count: 812 };
  editorFetch.mockReset();
  editorFetch.mockImplementation(async (url: string) => {
    const body = url.includes('info=count') ? answer : [{ url: 'https://example.org/a.jpg', type: 'image' }];
    return { ok: true, status: 200, json: async () => body, headers: new Headers() };
  });
});
afterEach(cleanup);

const wrap = (ui: React.ReactElement) => <I18nProvider locale="en-US" blob={{ editor: enUSEditor }}>{ui}</I18nProvider>;
const afterDebounce = () => act(async () => { await new Promise((r) => setTimeout(r, 700)); });

function renderArt(source: Partial<Art> = {}, use: 'stream' | 'background' = 'stream') {
  const onChange = vi.fn();
  const full: Art = { kind: 'art', ...source };
  const view = render(wrap(<ArtSourceFields use={use} source={full} onChange={onChange} />));
  return { onChange, view };
}

const addFilter = (name: string) => fireEvent.change(screen.getByDisplayValue('Add a filter…'), { target: { value: name } });

describe('ArtSourceFields', () => {
  it('filters nothing until a filter is added from the menu, and a cross takes it away again', () => {
    const { onChange, view } = renderArt({ artist: 'Claude Monet' });
    const menu = screen.getByDisplayValue('Add a filter…') as HTMLSelectElement;
    // A slideshow fits pictures into its own box, so it is not offered the screen-shape filter.
    expect(Array.from(menu.options).map((o) => o.text)).toEqual(['Add a filter…', 'Subject', 'Period', 'Shape']);
    fireEvent.click(screen.getByLabelText('Remove filter: Artist'));
    expect(onChange).toHaveBeenCalledWith({ kind: 'art' });
    view.unmount();

    renderArt();
    expect(document.querySelectorAll('input[type=number], input[type=text]')).toHaveLength(0);
    addFilter('genre');
    expect(screen.getByTestId('art-subjects')).toBeTruthy();
  });

  it('keeps the screen-shape filter under the size for a rotating background, with what each choice leaves', async () => {
    answer = { count: 5931, shapes: { any: 5931, loose: 1102, medium: 219, strict: 56 } };
    const { onChange } = renderArt({}, 'background');
    const menu = screen.getByDisplayValue('Add a filter…') as HTMLSelectElement;
    expect(Array.from(menu.options).map((o) => o.text)).toEqual(['Add a filter…', 'Subject', 'Period', 'Artist', 'Shape']);
    const size = screen.getByLabelText('Size') as HTMLSelectElement;
    expect(Array.from(size.options).map((o) => o.text)).toEqual(['With wall around it', 'As large as fits', 'Fill the screen (crops edges)']);
    await afterDebounce();
    const shape = screen.getByLabelText("Match the screen's shape") as HTMLSelectElement;
    expect(Array.from(shape.options).map((o) => o.text)).toEqual(['Any shape (5931)', 'Roughly (1102)', 'Closely (219)', 'Exactly like the screen (56)']);
    expect(screen.getByTestId('art-shape-hint')).toBeTruthy();
    fireEvent.change(shape, { target: { value: 'medium' } });
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', aspectTolerance: 0.25 });
    cleanup();
    renderArt({ aspectTolerance: 0.25 }, 'background');
    expect(screen.queryByTestId('art-shape-hint')).toBeNull();
    cleanup();
    renderArt({});
    expect(screen.queryByLabelText("Match the screen's shape")).toBeNull();
  });

  it('offers the frame, the mat and what is behind, and saves only what is not the usual', () => {
    const { onChange, view } = renderArt({}, 'background');
    const swatches = (id: string) => Array.from(screen.getByTestId(id).querySelectorAll('button')).map((b) => b.textContent);
    const choose = (id: string, value: string) => fireEvent.click(screen.getByTestId(id).querySelector(`[data-value="${value}"]`)!);
    expect(swatches('art-wall')).toEqual(['Charcoal', 'Warm white', 'Sage', 'From the painting', 'Soft blur', 'Black']);
    expect(swatches('art-mat')).toEqual(['Cream', 'White', 'Charcoal', 'None']);
    expect(swatches('art-frame')).toEqual(['Black', 'Oak', 'Gold', 'White', 'None']);
    choose('art-frame', 'oak');
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', frame: 'oak' });
    choose('art-wall', 'charcoal');
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art' });
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: 'large' } });
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', size: 'large' });
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', texture: false });
    view.unmount();

    // With no frame the mat fills the screen, so nothing is behind it and it can take its colour from the painting.
    const matted = renderArt({ frame: 'none', mat: 'painting' }, 'background');
    expect(screen.queryByTestId('art-wall')).toBeNull();
    expect(screen.getByText('With no frame, the mat fills the screen.')).toBeTruthy();
    expect(swatches('art-mat')).toEqual(['Cream', 'White', 'Charcoal', 'From the painting', 'None']);
    choose('art-frame', 'black');
    expect(matted.onChange).toHaveBeenLastCalledWith({ kind: 'art' });
    cleanup();

    // A bare painting has no canvas weave to switch.
    renderArt({ frame: 'none', mat: 'none' }, 'background');
    expect(screen.getByTestId('art-wall')).toBeTruthy();
    expect(screen.queryByText('Canvas texture')).toBeNull();
  });

  it('offers only the label and slow drift when the painting fills the screen', () => {
    const { onChange } = renderArt({ size: 'fill' }, 'background');
    expect(Array.from((screen.getByDisplayValue('For the first 15 seconds') as HTMLSelectElement).options).map((o) => o.text)).toEqual(['For the first 15 seconds', 'Always', 'Off']);
    for (const id of ['art-frame', 'art-mat', 'art-wall']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByText('Canvas texture')).toBeNull();
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', size: 'fill', drift: true });
    fireEvent.change(screen.getByDisplayValue('For the first 15 seconds'), { target: { value: 'off' } });
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', size: 'fill', label: 'off' });
  });

  it('says a frame with no mat has its label under the frame only when there is room, on a wide screen and a tall one', () => {
    const before = useEditorStore.getState().config;
    const turned = (displayTransform: 'normal' | '90') => act(() => {
      useEditorStore.setState({ config: { settings: { displayWidth: 1920, displayHeight: 1080, displayTransform }, screens: [] } as unknown as ScreenConfiguration });
    });
    try {
      turned('normal');
      const bare = renderArt({ mat: 'none' }, 'background');
      expect(screen.getByTestId('art-label-hint').textContent).toContain('when there is room');
      bare.view.unmount();
      renderArt({}, 'background');
      expect(screen.getByTestId('art-label-hint').textContent).toContain('Title, artist, year and museum');
      cleanup();
      // A tall screen has wall under a wide painting but not under a tall one, so it says the same.
      turned('90');
      renderArt({ mat: 'none' }, 'background');
      expect(screen.getByTestId('art-label-hint').textContent).toContain('when there is room');
    } finally {
      act(() => { useEditorStore.setState({ config: before }); });
    }
  });

  it('takes several subjects, and keeps the list up when the last one is unticked', () => {
    const { onChange, view } = renderArt({ genres: ['landscape'] });
    const list = screen.getByTestId('art-subjects');
    expect(Array.from(list.querySelectorAll('label')).map((l) => l.textContent)).toEqual(['Famous paintings', 'Landscapes', 'Seascapes', 'Cityscapes', 'Still life']);
    fireEvent.click(screen.getByLabelText('Seascapes'));
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', genres: ['landscape', 'seascape'] });
    fireEvent.click(screen.getByLabelText('Landscapes'));
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art' });
    view.rerender(wrap(<ArtSourceFields use="stream" source={{ kind: 'art' }} onChange={onChange} />));
    expect(screen.getByTestId('art-subjects')).toBeTruthy();
  });

  it('saves the period as whole years and the genre as a choice', () => {
    const { onChange } = renderArt({ fromYear: 1600, genres: ['landscape'] });
    fireEvent.change(screen.getByLabelText('To year'), { target: { value: '1800' } });
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', fromYear: 1600, genres: ['landscape'], toYear: 1800 });
    fireEvent.change(screen.getByLabelText('From year'), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'art', genres: ['landscape'] });
  });

  it('says exactly how many paintings match once the choices settle, with a warning when few', async () => {
    renderArt({ genres: ['seascape'], fromYear: 1600 });
    await afterDebounce();
    expect(screen.getByTestId('art-count').textContent).toBe('812 paintings match');
    expect(screen.queryByTestId('art-few')).toBeNull();
    expect(screen.getByTestId('photo-source-preview').querySelectorAll('img')).toHaveLength(1);
    const asked = editorFetch.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('info=count'));
    expect(asked.at(-1)).toContain('genre=seascape');
    expect(asked.at(-1)).toContain('from=1600');
    cleanup();

    answer = { count: 3 };
    renderArt({ artist: 'Canaletto' });
    await afterDebounce();
    expect(screen.getByTestId('art-count').textContent).toBe('3 paintings match');
    expect(screen.getByTestId('art-few')).toBeTruthy();
  });

  it('says plainly when nothing matches, without the "only a few" warning', async () => {
    answer = { count: 0 };
    renderArt({ artist: 'Nobody' });
    await afterDebounce();
    expect(screen.getByTestId('art-none').textContent).toBe('No paintings match. Try loosening a filter.');
    expect(screen.queryByTestId('art-count')).toBeNull();
    expect(screen.queryByTestId('art-few')).toBeNull();
    expect(screen.getByTestId('art-none-why').textContent).toContain('old enough to be free to share');
  });

  it('keeps the reason about artists to itself when no artist was named', async () => {
    answer = { count: 0 };
    renderArt({ genres: ['seascape'], fromYear: 1990 });
    await afterDebounce();
    expect(screen.getByTestId('art-none')).toBeTruthy();
    expect(screen.queryByTestId('art-none-why')).toBeNull();
  });
});

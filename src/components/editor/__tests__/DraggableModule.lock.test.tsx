// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import { DEFAULT_MODULE_STYLE, type ModuleInstance } from '@/types/config';
import type { ModuleDataSource } from '@/lib/module-props';
import type { ScheduleClock } from '@/lib/schedule';
import { useEditorStore } from '@/stores/editor-store';
import { useCollageArrangeStore } from '@/stores/collage-arrange-store';
import { useLayoutLockNoticeStore } from '@/stores/layout-lock-notice-store';

vi.mock('@/lib/module-components', () => ({ getModuleComponent: () => () => null }));
vi.mock('@/lib/module-props', async (original) => ({ ...(await original<object>()), buildModuleProps: () => ({}) }));

import DraggableModule from '../DraggableModule';

const mod: ModuleInstance = {
  id: 'collage', type: 'fullscreen-photo', locked: true,
  position: { x: 0, y: 0 }, size: { w: 1080, h: 1920 }, zIndex: 1,
  config: { collage: true, collageLayout: 'arranged' }, style: { ...DEFAULT_MODULE_STYLE },
};

function dragTheModule() {
  const { container } = render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor }}>
      <DndContext>
        <DraggableModule
          mod={mod} screenId="s1" lock="module" scale={0.5} onSelect={() => {}}
          dataSource={{} as ModuleDataSource}
          now={{ minutes: 600, day: 1, isoDate: '2026-12-26' } as unknown as ScheduleClock}
        />
      </DndContext>
    </I18nProvider>,
  );
  const el = container.querySelector<HTMLElement>('[data-module-id="collage"]')!;
  fireEvent.pointerDown(el, { button: 0, clientX: 100, clientY: 100 });
  fireEvent.pointerUp(window, { clientX: 160, clientY: 140 });
}

beforeEach(() => {
  useLayoutLockNoticeStore.setState({ notice: null });
  useCollageArrangeStore.getState().stop();
  useEditorStore.setState({ selectedModuleId: 'collage' });
});
afterEach(cleanup);

describe('a drag on a locked module', () => {
  it('says the module is locked', () => {
    dragTheModule();
    expect(useLayoutLockNoticeStore.getState().notice).toMatchObject({ lock: 'module', moduleId: 'collage' });
  });

  it('says nothing while its collage is being arranged, since the drag moves a picture', () => {
    useCollageArrangeStore.getState().start('collage');
    dragTheModule();
    expect(useLayoutLockNoticeStore.getState().notice).toBeNull();
  });
});

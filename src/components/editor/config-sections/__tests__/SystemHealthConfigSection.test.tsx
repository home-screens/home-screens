// @vitest-environment jsdom

/**
 * The System Health panel's "Also show" checkboxes: two columns while every
 * label fits in one, a single column when one does not ("Arbeitsspeicher" in
 * German), so no label is cut by the panel's edge. jsdom lays nothing out, so
 * the panel's width and each label's are given by hand.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/i18n/provider';
import type { ModuleInstance, SystemHealthConfig } from '@/types/config';
import enUSEditor from '@/translations/en-US/editor.json';
import deDEEditor from '@/translations/de-DE/editor.json';

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (..._args: unknown[]) => new Promise(() => {}),
  isSessionExpired: () => false,
}));

const moduleState = vi.hoisted(() => ({ config: {} as Record<string, unknown>, set: vi.fn() }));
vi.mock('@/hooks/useModuleConfig', () => ({
  useModuleConfig: () => ({ config: moduleState.config, set: moduleState.set }),
}));

import { SystemHealthConfigSection } from '../SystemHealthConfigSection';

/** The panel's width, and roughly how wide a label draws: its checkbox, the gap and its words. */
const PANEL_PX = 255;
const labelPx = (text: string) => 24 + text.length * 8.5;

function renderSection(locale: 'en-US' | 'de-DE', config: Partial<SystemHealthConfig> = { view: 'gauge' }) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function width(this: HTMLElement) {
    return this.classList.contains('grid') ? PANEL_PX : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function width(this: HTMLElement) {
    return this.tagName === 'LABEL' ? labelPx(this.textContent ?? '') : 0;
  });
  moduleState.config = config;
  const editor = locale === 'en-US' ? enUSEditor : deDEEditor;
  function Wrapper({ children }: { children: ReactNode }) {
    return <I18nProvider locale={locale} blob={{ editor }}>{children}</I18nProvider>;
  }
  return render(
    <Wrapper>
      <SystemHealthConfigSection mod={{ id: 'm1', type: 'system-health' } as ModuleInstance} screenId="s1" />
    </Wrapper>,
  );
}

/** The grid holding the "Also show" checkboxes. */
const extrasGrid = () => screen.getByTestId('system-health-extra-memory').closest('.grid') as HTMLElement;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the "Also show" checkboxes', () => {
  it('sit in two columns while every label fits in one', () => {
    renderSection('en-US');
    expect(extrasGrid().className).toContain('grid-cols-2');
  });

  it('fall back to one column when a label is wider than a column, so "Arbeitsspeicher" is never cut', () => {
    renderSection('de-DE');
    expect(screen.getByTestId('system-health-extra-memory').closest('label')?.textContent).toBe('Arbeitsspeicher');
    expect(extrasGrid().className).toContain('grid-cols-1');
  });
});

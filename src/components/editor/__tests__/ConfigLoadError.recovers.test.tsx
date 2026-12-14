// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

const loadConfig = vi.fn(async () => {});
let found: string | undefined;

vi.mock('@/i18n', () => ({ useTranslate: () => (key: string) => key }));
vi.mock('@/components/editor/settings/DataSection', () => ({ default: () => null }));
vi.mock('@/stores/editor-store', () => ({
  useEditorStore: (pick: (s: unknown) => unknown) => pick({ loadError: { detail: null }, loadConfig }),
}));
vi.mock('@/hooks/useStorageProblem', () => ({
  useStorageProblem: () => found,
  explainsLoadFailure: (value: string | undefined) => value === 'password-unreadable' || value === 'cannot-write',
  storageProblemText: (value: string) => value,
}));

import ConfigLoadError from '../ConfigLoadError';

describe('ConfigLoadError', () => {
  beforeEach(() => {
    cleanup();
    loadConfig.mockClear();
    found = undefined;
  });

  it('opens the setup again by itself once the hub says its problem is gone', () => {
    found = 'password-unreadable';
    const view = render(<ConfigLoadError />);
    expect(loadConfig).not.toHaveBeenCalled();

    found = 'ok';
    view.rerender(<ConfigLoadError />);
    expect(loadConfig).toHaveBeenCalledTimes(1);

    view.rerender(<ConfigLoadError />);
    expect(loadConfig).toHaveBeenCalledTimes(1);
  });

  it('does not retry by itself when the hub never named a problem', () => {
    found = 'ok';
    const view = render(<ConfigLoadError />);
    view.rerender(<ConfigLoadError />);
    expect(loadConfig).not.toHaveBeenCalled();
  });
});

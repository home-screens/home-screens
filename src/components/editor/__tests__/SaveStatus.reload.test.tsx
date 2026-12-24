// @vitest-environment jsdom

/**
 * "Changed somewhere else, Reload": the change may be the household's
 * language, and the page's words come from the server, so Reload has to ask
 * for the page again as well as the config.
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/hooks/useRemoteConfigWatch', () => ({ useRemoteConfigWatch: () => true }));

import SaveStatus from '../SaveStatus';
import { useEditorStore } from '@/stores/editor-store';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

describe('Reload after a change made somewhere else', () => {
  it('reads the config, then draws the page in its language', async () => {
    const order: string[] = [];
    mocks.refresh.mockImplementation(() => { order.push('page'); });
    useEditorStore.setState({ loadConfig: async () => { order.push('config'); } });
    const view = render(
      <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}><SaveStatus /></I18nProvider>,
    );
    fireEvent.click(view.getByTestId('save-remote-changed').querySelector('button')!);
    await vi.waitFor(() => expect(order).toEqual(['config', 'page']));
  });
});

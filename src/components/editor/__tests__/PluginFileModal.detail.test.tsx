// @vitest-environment jsdom

/**
 * A plugin file the hub turns away: the plain sentence is in the household's
 * language, and the hub's own reason under it ("manifest.json is there, but
 * it is not valid JSON.") is English for the plugin's author. A German home
 * read that English line under a German sentence, so it shows only with
 * advanced options (plugin developer mode) on.
 */

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import { useEditorStore } from '@/stores/editor-store';
import type { ScreenConfiguration } from '@/types/config';

const DETAIL = 'manifest.json is there, but it is not valid JSON.';

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: vi.fn(async () => new Response(
    JSON.stringify({ error: DETAIL, code: 'plugins.notAPluginFile', detail: DETAIL }),
    { status: 400 },
  )),
  isSessionExpired: () => false,
}));

const { default: PluginFileModal } = await import('../PluginFileModal');

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ core, editor }}>{children}</I18nProvider>;
}

/** Choose a broken plugin file with advanced options on or off; the refusal's text. */
async function refusalWith(advancedMode: boolean): Promise<string> {
  useEditorStore.setState({ config: { screens: [], settings: { advancedMode } } as unknown as ScreenConfiguration });
  render(<PluginFileModal onClose={() => {}} onDone={() => {}} />, { wrapper: Wrapper });
  const file = new File([new Uint8Array([0x1f, 0x8b, 0x08])], 'bad-16-manifest-json.tgz', { type: 'application/gzip' });
  fireEvent.change(screen.getByTestId('plugin-file-input'), { target: { files: [file] } });
  return (await screen.findByRole('alert')).textContent ?? '';
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({ config: null });
});

describe('a plugin file the hub refuses', () => {
  it('gives a household the plain sentence alone', async () => {
    const text = await refusalWith(false);
    expect(text).toContain(core.refusals.plugins.notAPluginFile);
    expect(text).not.toContain(DETAIL);
  });

  it("adds the hub's reason for an author with advanced options on", async () => {
    const text = await refusalWith(true);
    expect(text).toContain(core.refusals.plugins.notAPluginFile);
    expect(text).toContain(DETAIL);
  });
});

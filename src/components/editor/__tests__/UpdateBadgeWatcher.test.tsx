// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';

const editorFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/editor-fetch', () => ({ editorFetch }));

import UpdateBadgeWatcher from '../UpdateBadgeWatcher';
import { useEditorStore } from '@/stores/editor-store';
import { useUpdateBadgesStore } from '@/stores/update-badges-store';

function answer(registryStatus = 200) {
  editorFetch.mockImplementation(async (url: string) =>
    url.includes('registry')
      ? new Response(JSON.stringify({ plugins: [{ id: 'home-assistant', versions: [{ version: '1.12.0' }] }] }), { status: registryStatus })
      : new Response(JSON.stringify({ plugins: [{ id: 'home-assistant', version: '1.10.0' }] }), { status: 200 }),
  );
}

describe('UpdateBadgeWatcher', () => {
  beforeEach(() => {
    editorFetch.mockReset();
    useUpdateBadgesStore.setState({ pluginUpdates: 0 });
  });
  afterEach(cleanup);

  it('counts plugin updates on a hub where nobody turned on update notices', async () => {
    useEditorStore.setState({ config: null });
    answer();
    render(<UpdateBadgeWatcher />);
    await waitFor(() => expect(useUpdateBadgesStore.getState().pluginUpdates).toBe(1));
  });

  it('keeps the count when the plugin list cannot be read', async () => {
    useUpdateBadgesStore.setState({ pluginUpdates: 2 });
    answer(502);
    render(<UpdateBadgeWatcher />);
    await waitFor(() => expect(editorFetch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useUpdateBadgesStore.getState().pluginUpdates).toBe(2);
  });
});

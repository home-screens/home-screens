import type { ScreenConfiguration } from '@/types/config';
import { editorFetch } from '@/lib/editor-fetch';
import { CONFIG_REVISION_HEADER } from '@/lib/config-revision';

/**
 * One answer of setup saved into the hub's config: read it, change it, save
 * it with the revision that was read. If somebody else saved in between (the
 * same setup open on a phone and a laptop), the change is made once more on
 * the config the hub sent back. Every change setup makes is small and can be
 * made again, so the second try is safe.
 */
export async function patchConfig(change: (config: ScreenConfiguration) => ScreenConfiguration): Promise<ScreenConfiguration> {
  const read = await editorFetch('/api/config');
  if (!read.ok) throw new Error(`Config read failed: ${read.status}`);
  let config = (await read.json()) as ScreenConfiguration;
  let revision = read.headers.get(CONFIG_REVISION_HEADER);
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await editorFetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...(revision ? { [CONFIG_REVISION_HEADER]: revision } : {}) },
      body: JSON.stringify(change(config)),
    });
    if (res.ok) return (await res.json()) as ScreenConfiguration;
    if (res.status !== 409) throw new Error(`Config save failed: ${res.status}`);
    const body = (await res.json().catch(() => null)) as { config?: ScreenConfiguration } | null;
    if (!body?.config) throw new Error('Config save failed: 409');
    config = body.config;
    revision = res.headers.get(CONFIG_REVISION_HEADER);
  }
  throw new Error('Config save failed: changed twice');
}

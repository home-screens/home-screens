import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';
import { needsSetup } from '@/lib/setup-wizard';
import { PLUS_LINK_PARAM } from '@/lib/plus-link';
import EditorPage from './EditorPage';

// Reads `data/config.json` on every visit: whether the hub is still to be set up changes at runtime.
export const dynamic = 'force-dynamic';

/**
 * The editor, or the setup pages for a brand-new hub nobody has set up yet.
 * Only `/editor` itself is turned away: Settings stays open underneath, since
 * the first setup page links to it for restoring a backup.
 */
export default async function EditorRoute({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const config = await readConfig().catch(() => null);
  if (needsSetup(config)) {
    // The link a family is sent for Home Screens Plus keeps its word through setup.
    const plus = (await searchParams)[PLUS_LINK_PARAM] === 'on';
    redirect(plus ? `/setup?${PLUS_LINK_PARAM}=on` : '/setup');
  }
  return <EditorPage />;
}

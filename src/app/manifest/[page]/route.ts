import { NextResponse } from 'next/server';
import { PRODUCT_NAME, WALL_MANIFEST_PAGE, installManifest, isInstallablePage, wallManifest } from '@/lib/page-title';

// The name is in the household's language, which can change while the hub runs.
export const dynamic = 'force-dynamic';

/**
 * What a phone reads when someone adds the remote or the kids' chore page to
 * their home screen: the name under the icon, the icon, and the page it opens.
 * A tablet used as a display reads `/manifest/display` the same way, with
 * `?display=<name>` for a named display so its icon opens that display.
 *
 * Open to anyone who can reach the hub, like the sign-in page: a phone fetches
 * it without the sign-in cookie, and it says nothing but the page's name.
 * `src/proxy.ts` leaves `/manifest` out of its matcher for the same reason.
 */
export async function GET(request: Request, { params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  const manifest = page === WALL_MANIFEST_PAGE
    ? wallManifest(new URL(request.url).searchParams.get('display') ?? undefined)
    : isInstallablePage(page) ? await installManifest(page) : null;
  if (!manifest) return NextResponse.json({ error: `${PRODUCT_NAME} has no such page` }, { status: 404 });
  return NextResponse.json(manifest, {
    headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' },
  });
}

import { NextResponse } from 'next/server';
import { PRODUCT_NAME, installManifest, isInstallablePage } from '@/lib/page-title';

// The name is in the household's language, which can change while the hub runs.
export const dynamic = 'force-dynamic';

/**
 * What a phone reads when someone adds the remote or the kids' chore page to
 * their home screen: the name under the icon, the icon, and the page it opens.
 *
 * Open to anyone who can reach the hub, like the sign-in page: a phone fetches
 * it without the sign-in cookie, and it says nothing but the page's name.
 * `src/proxy.ts` leaves `/manifest` out of its matcher for the same reason.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  if (!isInstallablePage(page)) return NextResponse.json({ error: `${PRODUCT_NAME} has no such page` }, { status: 404 });
  return NextResponse.json(await installManifest(page), {
    headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' },
  });
}

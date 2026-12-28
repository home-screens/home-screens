import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { collectDiagnostics } from '@/lib/diagnostics-collect';
import { toWebStream } from '@/lib/web-stream';

export const dynamic = 'force-dynamic';

/** GET: the diagnostics bundle as a download, streamed straight to the client. What is in it is up to `diagnostics-collect.ts`. */
export const GET = withAuth(async (request) => {
  const stream = await collectDiagnostics(request);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  return new NextResponse(toWebStream(stream), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="home-screens-diagnostics-${ts}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}, 'Failed to generate diagnostics bundle');

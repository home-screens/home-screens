import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { composeSavedNotesExport, parseExportChoice, parseLook, planExport } from '@/lib/saved-notes-export';
import { SavedNotesError } from '@/lib/saved-notes-errors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/saved-notes/export: the download, a zip with a picture of every
 * drawing and one page of all the notes (`saved-notes-export.ts`).
 *
 *   ?what=all | year&year=2026 | before&month=2026-03 | ids&ids=a,b,c
 *   &look=paper | chalk | marker | card   the page the drawings are drawn on
 *   &estimate=1                           answer `{ notes, drawings, bytes, name }` instead
 *
 * The estimate is asked first, so the sheet can say "about 45 MB" and an
 * expired sign-in shows before a long wait.
 */
export const GET = withAuth(async (request: NextRequest) => {
  const params = request.nextUrl.searchParams;
  const choice = parseExportChoice(params);
  const { notes, timezone, estimate } = await planExport(choice);
  if (params.get('estimate') === '1') return NextResponse.json(estimate);
  if (notes.length === 0) throw new SavedNotesError(404, 'savedNotes.notFound', 'There is nothing saved to download.');
  const stream = composeSavedNotesExport(notes, parseLook(params.get('look')), timezone);
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${estimate.name}"`,
      'Cache-Control': 'no-store',
      'X-Saved-Notes-Bytes': String(estimate.bytes),
    },
  });
}, 'Failed to build the download');

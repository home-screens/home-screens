import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { readConfig } from '@/lib/config';
import { holdsEtag } from '@/lib/file-etag';
import { householdWords } from '@/lib/household-words';
import { parseLook } from '@/lib/saved-notes-export';
import { SavedNotesError, readSavedNoteDrawing, readSavedNotesIndex } from '@/lib/saved-notes-data';
import { renderDrawingPng } from '@/lib/saved-notes-picture';
import { exportFileName } from '@/lib/saved-notes-rules';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/saved-notes/[id]/picture?look=paper: one saved drawing as a PNG,
 * for the large view (press and hold saves it to Photos) and for
 * "Download picture" (`&download=1` names the file). A saved drawing never
 * changes, so the picture is cached for good, in that browser only.
 */
export const GET = withAuth(async (request: NextRequest, ctx: RouteContext) => {
  const { id } = await ctx.params;
  const params = request.nextUrl.searchParams;
  const look = parseLook(params.get('look'));
  const etag = `"saved-${id}-${look}"`;
  const note = (await readSavedNotesIndex()).notes.find((n) => n.id === id);
  const gone = () => new SavedNotesError(404, 'savedNotes.notFound', 'That saved note is no longer here.');
  if (!note || note.kind !== 'drawing') throw gone();
  const cache = { ETag: etag, 'Cache-Control': 'private, max-age=31536000, immutable' };
  if (holdsEtag(request, etag)) return new NextResponse(null, { status: 304, headers: cache });
  const drawing = await readSavedNoteDrawing(id);
  if (!drawing) throw gone();
  const timezone = (await readConfig()).settings?.timezone;
  const png = await renderDrawingPng(drawing, { look, postedAt: note.postedAt, authorName: note.authorName, timezone });
  const headers: Record<string, string> = { ...cache, 'Content-Type': 'image/png', 'Content-Length': String(png.length) };
  if (params.get('download') === '1') {
    const words = await householdWords('remote');
    const name = exportFileName(note, timezone, words.t('notes.someone'), new Set());
    headers['Content-Disposition'] = `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }
  return new NextResponse(new Uint8Array(png), { headers });
}, 'Failed to draw the picture');

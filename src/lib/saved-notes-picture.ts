import sharp from 'sharp';
import { drawingSvg } from './note-drawing-svg';
import { timestampInTZ } from './timezone';
import type { NoteDrawing } from '@/types/notes';
import type { SavedNoteLook } from '@/types/saved-notes';

/**
 * A saved drawing as a picture file. The lines become an SVG
 * (`note-drawing-svg.ts`) and sharp turns that into a PNG: no fonts are
 * involved, so the picture is the same on a Mac, a Pi and in the Docker
 * image, which has no fonts at all.
 */

/** Pixels per page unit: twice the page, 2240 by 1740 with its margin. */
const SAVED_PICTURE_SCALE = 2;

/** `2026:12:12 15:32:07`: the household's clock, the way a camera writes "date taken". */
export function exifDateTime(postedAt: string, timezone?: string): string {
  const at = new Date(Date.parse(postedAt) || 0);
  const stamp = timestampInTZ(at, timezone);
  return `${stamp.slice(0, 4)}:${stamp.slice(5, 7)}:${stamp.slice(8, 10)} ${stamp.slice(11, 19)}`;
}

/** EXIF text fields are plain ASCII; a name outside it is left out instead of garbled. */
function asciiOnly(text: string | undefined): string | undefined {
  return text && /^[\x20-\x7e]+$/.test(text) ? text : undefined;
}

export interface DrawingPictureOptions {
  look: SavedNoteLook;
  /** When it was drawn: the picture's "date taken", so photo apps file it on the right day. */
  postedAt: string;
  authorName?: string;
  timezone?: string;
}

/** One drawing as a PNG. A palette PNG: a drawing is a few flat colours, and it is a third of the size. */
export async function renderDrawingPng(drawing: NoteDrawing, opts: DrawingPictureOptions): Promise<Buffer> {
  const svg = drawingSvg(drawing, opts.look, { scale: SAVED_PICTURE_SCALE });
  const when = exifDateTime(opts.postedAt, opts.timezone);
  const who = asciiOnly(opts.authorName);
  return sharp(Buffer.from(svg))
    .png({ palette: true })
    .withExif({
      IFD0: { ...(who ? { ImageDescription: who } : {}), DateTime: when },
      IFD2: { DateTimeOriginal: when },
    })
    .toBuffer();
}

import { NOTE_PAGE_LOOKS, NOTE_PEN_WIDTHS, drawingLinePath, pageInkColor, type NoteSurface } from './note-drawing';
import { NOTE_PAGE, type NoteDrawing } from '@/types/notes';

/**
 * A drawn note as a standalone SVG document, for the places React does not
 * reach: the picture the hub renders and the page a download carries.
 * `NoteDrawingArt` is the React piece; both read the same rules, so a
 * drawing downloaded on Chalkboard is the chalk drawing the wall showed.
 *
 * Built from numbers and the fixed colours only. No words a person typed
 * ever enter it, so there is nothing to escape.
 */

/** Room around the page, in page units, so a thick line drawn on the very edge is not cut. */
const DRAWING_SVG_MARGIN = 60;

export interface DrawingSvgOptions {
  /** Page units of ground around the page. */
  margin?: number;
  /** Pixels per page unit when the SVG is given a size. Left out, it fills its box. */
  scale?: number;
  /** Paint the look's ground behind the lines. Off leaves it see-through. */
  background?: boolean;
}

export function drawingSvg(drawing: NoteDrawing, look: NoteSurface, opts: DrawingSvgOptions = {}): string {
  const margin = opts.margin ?? DRAWING_SVG_MARGIN;
  const width = NOTE_PAGE.width + margin * 2;
  const height = NOTE_PAGE.height + margin * 2;
  const size = opts.scale === undefined ? '' : ` width="${Math.round(width * opts.scale)}" height="${Math.round(height * opts.scale)}"`;
  const ground = opts.background === false
    ? ''
    : `<rect x="${-margin}" y="${-margin}" width="${width}" height="${height}" fill="${NOTE_PAGE_LOOKS[look].background}"/>`;
  const paths = drawing.lines
    .map((line) => `<path d="${drawingLinePath(line.p)}" stroke="${pageInkColor(look, line.c)}" stroke-width="${NOTE_PEN_WIDTHS[line.w]}"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg"${size} viewBox="${-margin} ${-margin} ${width} ${height}" fill="none" stroke-linecap="round" stroke-linejoin="round">${ground}${paths}</svg>`;
}

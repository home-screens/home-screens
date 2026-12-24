import { drawingSvg } from './note-drawing-svg';
import { NOTE_PAGE_LOOKS } from './note-drawing';
import { tiltFor } from './notes-rules';
import { groupByMonth } from './saved-notes-rules';
import { memberInitials } from './family-avatar';
import { pickPillTextColor } from './calendar-color';
import type { NoteDrawing } from '@/types/notes';
import type { SavedNote, SavedNoteLook } from '@/types/saved-notes';

/**
 * `Our notes.html`: every saved note on one page that opens in any browser,
 * works offline and prints. Typed notes are sticky papers in their writer's
 * colour with a slight lean, in the handwriting font the page carries inside
 * it; drawings sit in white frames like instant photos. The viewer's own
 * browser draws the words, so emoji and every alphabet look right wherever
 * the page is opened, which a picture made on the hub could not promise.
 *
 * One string, built by hand: no scripts, nothing fetched. Everything a
 * person typed goes through `esc`; drawings are numbers and fixed colours.
 */

/** Text into HTML: the five characters that could end a tag or an attribute. */
function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

/** A member's colour as the page may use it: a plain hex colour, or nothing. */
function hexColor(color: string | undefined): string | undefined {
  return color && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color.trim()) ? color.trim() : undefined;
}

/** Paper for a note with nobody's colour: the Sticky view's yellow. */
const PLAIN_PAPER = '#fef08a';

export interface ScrapbookWords {
  /** The page's language, for `lang`. */
  locale: string;
  title: string;
  /** "Open this page in any browser. To print it, use your browser's Print." */
  hint: string;
  someone: string;
  /** What a screen reader says for a drawing. */
  drawing: string;
  /** "214 notes" */
  count: string;
  /** "3 drawings could not be found and were left out.", or nothing. */
  missing?: string;
}

export interface ScrapbookInput {
  notes: readonly SavedNote[];
  /** The lines of each drawing by id. A drawing with none is left off the page. */
  drawings: ReadonlyMap<string, NoteDrawing>;
  /** Each person's colour by id, for the papers and the dots. */
  colors: ReadonlyMap<string, string>;
  /** Each person's name today by id; a saved note's own `authorName` stands in once they are gone. */
  names: ReadonlyMap<string, string>;
  look: SavedNoteLook;
  words: ScrapbookWords;
  /** The locale dates are written in. */
  formattingLocale: string;
  timezone?: string;
  /** The handwriting font, as the bytes of a woff2 file. Left out, the page falls back to the reader's own cursive. */
  font?: Buffer;
  /** The same font's Polish letters, a file of their own. Put in the page only when something on it needs them. */
  fontExtra?: Buffer;
}

/** The letters `fontExtra` holds and `font` does not, as the page's CSS and as a test of its words. */
const EXTRA_LETTERS_RANGE = 'U+0100-0130,U+0132-0151,U+0154-024F,U+1E00-1E9F';
const EXTRA_LETTERS = /[\u0100-\u0130\u0132-\u0151\u0154-\u024F\u1E00-\u1E9F]/;

function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale, options);
  } catch {
    return new Intl.DateTimeFormat('en-US', options);
  }
}

const CSS = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;padding:32px 24px 64px;background:#efe9dd;color:#2a2622;font-family:"Caveat","Segoe Print","Bradley Hand","Comic Sans MS",cursive;font-size:22px;line-height:1.25}
main{max-width:1180px;margin:0 auto}
h1{font-size:56px;font-weight:700;margin:0;line-height:1.05}
.sub{font-size:24px;opacity:.7;margin:4px 0 0}
.hint{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.4;background:rgba(0,0,0,.06);border-radius:10px;padding:10px 14px;margin:18px 0 0;max-width:560px}
section{margin-top:44px;content-visibility:auto;contain-intrinsic-size:auto 900px}
h2{font-size:38px;font-weight:700;margin:0 0 18px;padding-bottom:4px;border-bottom:2px dashed rgba(0,0,0,.22)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:30px 26px;align-items:start}
.note{break-inside:avoid;page-break-inside:avoid}
.paper{padding:18px 18px 14px;box-shadow:0 1px 1px rgba(0,0,0,.12),0 8px 14px -6px rgba(0,0,0,.3);color:#1a1a1a;min-height:150px;display:flex;flex-direction:column}
.paper p{margin:0;font-size:28px;line-height:1.15;white-space:pre-wrap;overflow-wrap:anywhere;flex:1}
.photo{background:#fff;padding:12px 12px 10px;box-shadow:0 1px 1px rgba(0,0,0,.12),0 8px 14px -6px rgba(0,0,0,.3);color:#1a1a1a}
.photo svg{display:block;width:100%;height:auto}
.by{display:flex;align-items:center;gap:8px;margin-top:10px;font-size:22px}
.dot{flex:none;width:26px;height:26px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;font-weight:700}
.who{font-weight:700;overflow-wrap:anywhere}
.when{opacity:.65;margin-left:auto;white-space:nowrap;padding-left:8px}
footer{margin-top:56px;font-size:22px;opacity:.7}
@media print{
body{background:#fff;padding:0}
.hint{display:none}
section{content-visibility:visible;margin-top:28px}
.grid{grid-template-columns:repeat(3,1fr);gap:22px 18px}
.note{transform:none!important}
.paper,.photo{box-shadow:none;border:1px solid rgba(0,0,0,.25);-webkit-print-color-adjust:exact;print-color-adjust:exact}
h2{break-after:avoid;page-break-after:avoid}
}
@media print and (max-width:600px){.grid{grid-template-columns:repeat(2,1fr)}}
`;

export function buildScrapbook(input: ScrapbookInput): string {
  const { words, look, formattingLocale, timezone } = input;
  const monthLabel = formatter(formattingLocale, { month: 'long', year: 'numeric', timeZone: timezone });
  const dayLabel = formatter(formattingLocale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: timezone });
  const shown = input.notes.filter((note) => note.kind === 'text' || input.drawings.has(note.id));

  const byline = (note: SavedNote): string => {
    const name = (note.authorId && input.names.get(note.authorId)) || note.authorName || words.someone;
    const color = hexColor(note.authorId ? input.colors.get(note.authorId) : undefined);
    const dot = color
      ? `<span class="dot" style="background:${color};color:${pickPillTextColor(color)}">${esc(memberInitials(name))}</span>`
      : '';
    const when = dayLabel.format(new Date(Date.parse(note.postedAt) || 0));
    return `<div class="by">${dot}<span class="who">${esc(name)}</span><span class="when">${esc(when)}</span></div>`;
  };

  const card = (note: SavedNote): string => {
    const lean = `transform:rotate(${tiltFor(note.id)}deg)`;
    if (note.kind === 'drawing') {
      const svg = drawingSvg(input.drawings.get(note.id)!, look).replace('<svg ', `<svg role="img" aria-label="${esc(words.drawing)}" `);
      return `<div class="note photo" style="${lean}"><div style="background:${NOTE_PAGE_LOOKS[look].background}">${svg}</div>${byline(note)}</div>`;
    }
    const color = hexColor(note.authorId ? input.colors.get(note.authorId) : undefined) ?? PLAIN_PAPER;
    // The plain colour first, for a browser too old for color-mix.
    return `<div class="note paper" style="background:${color};background:color-mix(in srgb,${color} 55%,#fff);${lean}"><p>${esc(note.text)}</p>${byline(note)}</div>`;
  };

  const sections = groupByMonth(shown, timezone).map((group) => {
    const heading = monthLabel.format(new Date(Date.parse(group.notes[0].postedAt) || 0));
    return `<section><h2>${esc(heading)}</h2><div class="grid">${group.notes.map(card).join('')}</div></section>`;
  }).join('\n');

  const main = `<h1>${esc(words.title)}</h1>
<p class="sub">${esc(words.count)}</p>
<p class="hint">${esc(words.hint)}</p>
${sections}
${words.missing ? `<footer>${esc(words.missing)}</footer>` : ''}`;

  const face = (bytes: Buffer, range = ''): string =>
    `@font-face{font-family:"Caveat";font-weight:400 700;font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${bytes.toString('base64')}) format("woff2")${range}}`;
  const font = (input.font ? face(input.font) : '')
    + (input.fontExtra && EXTRA_LETTERS.test(main) ? face(input.fontExtra, `;unicode-range:${EXTRA_LETTERS_RANGE}`) : '');

  return `<!DOCTYPE html>
<html lang="${esc(words.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(words.title)}</title>
<style>${font}${CSS}</style>
</head>
<body>
<main>
${main}
</main>
</body>
</html>
`;
}

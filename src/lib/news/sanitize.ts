import { decodeHTML } from 'entities';

/**
 * Feed content is untrusted HTML from arbitrary origins. Nothing from a feed
 * is ever rendered as markup: descriptions and titles are reduced to plain
 * text here, on the server, before they reach any display.
 */

export interface SanitizedHtml {
  text: string;
  /** First usable <img src> in the markup, if any (thumbnail fallback). */
  firstImage: string | null;
}

/** Collapse runs of whitespace (feeds love stray newlines and nbsp). */
export function normalizeWhitespace(s: string): string {
  return s.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

export function httpUrl(s: string | null | undefined): string | null {
  if (!s) return null;
  const v = s.trim();
  return /^https?:\/\//i.test(v) ? v : null;
}

/** How much of one item's markup is read. */
export const MAX_HTML_CHARS = 10_000;

// Every pattern below is sticky or looks for one fixed word, so none of them
// walks ahead for a closing mark. The scans do that themselves and remember
// when there is none left, which is what keeps them to one pass.
const IMG_START_RE = /<img\b/gi;
const IMG_SRC_RE = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iy;
const BLOCK_TAG_RE = /<\/?(?:p|div|br|li|ul|ol|h[1-6]|tr|blockquote|section|article|figure|figcaption|table)\b/iy;
const SCRIPT_STYLE_RE = /<(script|style)\b/iy;
const CLOSING_RE = { script: /<\/script>/gi, style: /<\/style>/gi };

/** `pattern` tried at exactly `at` (a sticky pattern) or from it on (a global one). */
function matchFrom(pattern: RegExp, html: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(html);
}

/** The first `<img>` with a source, wherever it sits. */
function firstImageSource(html: string): string {
  let from = 0;
  for (;;) {
    const start = matchFrom(IMG_START_RE, html, from);
    if (!start) return '';
    const src = matchFrom(IMG_SRC_RE, html, start.index);
    if (src) return src[1] ?? src[2] ?? src[3] ?? '';
    // Everything up to the tag's end has been read. Another `<img` inside
    // that stretch would only read part of it again.
    const end = html.indexOf('>', start.index);
    if (end === -1) return '';
    from = end + 1;
  }
}

/** The markup's words: comments, scripts and styles gone, block tags a space, other tags nothing. */
function stripMarkup(html: string): string {
  const out: string[] = [];
  const noneLeft = { comment: false, script: false, style: false };
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open === -1) break;
    out.push(html.slice(at, open));

    if (!noneLeft.comment && html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end !== -1) {
        out.push(' ');
        at = end + 3;
        continue;
      }
      noneLeft.comment = true;
    }

    const end = html.indexOf('>', open);
    if (end === -1) {
      at = open;
      break;
    }

    const name = matchFrom(SCRIPT_STYLE_RE, html, open)?.[1].toLowerCase() as 'script' | 'style' | undefined;
    if (name && !noneLeft[name]) {
      const closing = matchFrom(CLOSING_RE[name], html, end + 1);
      if (closing) {
        out.push(' ');
        at = closing.index + closing[0].length;
        continue;
      }
      noneLeft[name] = true;
    }

    if (matchFrom(BLOCK_TAG_RE, html, open)) out.push(' ');
    at = end + 1;
  }
  out.push(html.slice(at));
  return out.join('');
}

/**
 * HTML fragment -> plain text plus the first image URL. Block-level tags
 * become spaces so "Headline</p><p>Body" does not fuse into one word.
 * Entities are decoded after tags are stripped, so a literal `&lt;b&gt;` in
 * the source text stays visible instead of being eaten as markup.
 */
export function htmlToText(input: string): SanitizedHtml {
  if (!input) return { text: '', firstImage: null };
  // A headline card needs a few sentences, not the whole article, so only
  // the start is read.
  const html = input.length > MAX_HTML_CHARS ? input.slice(0, MAX_HTML_CHARS) : input;
  const firstImage = httpUrl(decodeHTML(firstImageSource(html)));
  return { text: normalizeWhitespace(decodeHTML(stripMarkup(html))), firstImage };
}

/**
 * Titles are usually entity-encoded text rather than markup, but plenty of
 * feeds double-encode them or wrap them in <b>. Same path as descriptions.
 */
export function cleanText(raw: string): string {
  if (!raw) return '';
  if (!/[<&]/.test(raw)) return normalizeWhitespace(raw);
  return htmlToText(raw).text;
}

/**
 * Drop the decorations feeds bolt onto headlines: leading bracket tags
 * (`[VIDEO]`, `(Photos)`) and a trailing ` - Publisher` / ` | Publisher`
 * that repeats a name we already show as the story source.
 */
export function stripTitleTags(title: string, knownSuffixes: Array<string | undefined>): string {
  let t = title.trim();
  // Leading [TAG] / (TAG) markers, possibly several.
  let guard = 0;
  while (guard++ < 4) {
    const m = /^(?:\[[^\]]{1,24}\]|\([^)]{1,24}\))\s*[:\-–—]?\s*/.exec(t);
    if (!m || m[0].length === 0) break;
    t = t.slice(m[0].length);
  }
  for (const suffix of knownSuffixes) {
    const s = suffix?.trim();
    if (!s) continue;
    const lower = t.toLowerCase();
    for (const sep of [' - ', ' | ', ' – ', ' — ']) {
      const tail = `${sep}${s}`.toLowerCase();
      if (lower.length > tail.length && lower.endsWith(tail)) {
        t = t.slice(0, t.length - tail.length).trim();
        break;
      }
    }
  }
  return t;
}

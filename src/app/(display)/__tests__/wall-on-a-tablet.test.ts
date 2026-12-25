import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { wallPageMetadata, wallPageViewport } from '@/lib/page-title';

const TABLET_ONLY = '@supports (-webkit-touch-callout: none)';

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

/** The text of the block that opens at `open` in `css`, braces matched. */
function blockAt(css: string, open: number): string {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(open, i + 1);
  }
  throw new Error('unclosed block');
}

describe('the wall on a tablet', () => {
  it('declares what a home screen needs, in the display layout and on a named display', () => {
    const layout = read('src/app/(display)/layout.tsx');
    expect(layout).toMatch(/export const metadata: Metadata = wallPageMetadata\(\);/);
    expect(layout).toMatch(/export const viewport: Viewport = wallPageViewport\(\);/);
    expect(read('src/app/(display)/display/[displayId]/page.tsx')).toMatch(/return wallPageMetadata\(\(await params\)\.displayId\);/);
    expect(wallPageMetadata().appleWebApp).toMatchObject({ capable: true, statusBarStyle: 'black' });
    expect(wallPageViewport()).not.toHaveProperty('viewportFit');
  });

  it('marks the wall pages, and only those, before the first paint', () => {
    const script = read('src/app/layout.tsx');
    expect(script).toContain("if (p === '/display' || p.indexOf('/display/') === 0) document.documentElement.setAttribute('data-wall', '');");
  });

  it('keeps every wall-only rule where only a tablet reads it', () => {
    const css = read('src/app/globals.css');
    // Cut out each tablet-only block; nothing about the wall may be left.
    let rest = '';
    let from = 0;
    for (;;) {
      const start = css.indexOf(TABLET_ONLY, from);
      if (start === -1) break;
      rest += css.slice(from, start);
      from = css.indexOf('{', start) + blockAt(css, css.indexOf('{', start)).length;
    }
    rest += css.slice(from);
    expect(css).toContain('html[data-wall]');
    expect(rest).not.toContain('data-wall]');
  });

  it('gives the rules that reach every element the base layer\'s weight', () => {
    const css = read('src/app/globals.css');
    const first = css.indexOf(TABLET_ONLY);
    expect(css.slice(0, first).trimEnd().endsWith('@layer base {')).toBe(true);
  });

  it('turns selection off on the wall and leaves it on in a real text field', () => {
    const css = read('src/app/globals.css');
    const layer = blockAt(css, css.indexOf('{', css.indexOf(TABLET_ONLY)));
    expect(layer).toMatch(/html\[data-wall\] body \{[^}]*-webkit-touch-callout: none;[^}]*-webkit-user-select: none;[^}]*-webkit-tap-highlight-color: transparent;/);
    expect(layer).toMatch(/html\[data-wall\] input,\s*html\[data-wall\] textarea,\s*html\[data-wall\] \[contenteditable\] \{[^}]*-webkit-user-select: text;/);
  });
});

import { expect } from '@playwright/test';
import type { ConfigVariant } from './types';
import { has, child, count, matches, TINY_GIF, TINY_GIF_2 } from './shared';

/**
 * Config-variant rows for the media and full-screen modules.
 *
 * Media & Display / Full Screen modules: qr-code, shape, image, photo-slideshow,
 * fullscreen-photo. Each row flips one (or a tight cluster of) rendering-affecting
 * config field(s) and asserts the exact SVG attribute / DOM marker the field drives.
 */
export const MEDIA_FULLSCREEN_VARIANTS: ConfigVariant[] = [
  // ================= qr-code =================
  {
    // showPassword:false suppresses the password caption below the QR (default shows it).
    type: 'qr-code', name: 'hide-password', kind: 'network-free',
    config: { mode: 'wifi', ssid: 'E2E WIFI NET', password: 'SECRETPW123', showPassword: false },
    expect: async (mod) => {
      await has('E2E WIFI NET')(mod);
      await expect(mod).not.toContainText('SECRETPW123');
    },
  },

  // ================= shape =================
  // -- line edge treatment (endStyle) --
  {
    // 'flat' → solid stroke, no gradient paint (default 'fade' emits a <linearGradient>).
    type: 'shape', name: 'end-style-flat', kind: 'network-free',
    config: { view: 'divider', endStyle: 'flat' },
    expect: async (mod) => { await child('svg line')(mod); await count('svg linearGradient', 0)(mod); },
  },
  {
    // 'rounded' → round line caps (default 'fade' yields butt caps).
    type: 'shape', name: 'end-style-rounded', kind: 'network-free',
    config: { view: 'divider', endStyle: 'rounded' },
    expect: child('svg line[stroke-linecap="round"]'),
  },

  // -- grid pattern + spacing/dot size --
  {
    // 'lines' cell draws full-cell cross lines; the horizontal one starts at x1=0.
    type: 'shape', name: 'grid-lines', kind: 'network-free',
    config: { view: 'grid', gridPattern: 'lines', gridSpacing: 12 },
    expect: child('svg pattern line[x1="0"]'),
  },
  {
    // 'cross' arm = max(2, spacing/6) = 2 at spacing 12, so the h-line starts at x1=6-2=4.
    type: 'shape', name: 'grid-cross', kind: 'network-free',
    config: { view: 'grid', gridPattern: 'cross', gridSpacing: 12 },
    expect: child('svg pattern line[x1="4"]'),
  },
  {
    // Default 'dots' pattern; gridDotSize sets the circle radius.
    type: 'shape', name: 'grid-dot-size', kind: 'network-free',
    config: { view: 'grid', gridDotSize: 5 },
    expect: child('svg pattern circle[r="5"]'),
  },

  // -- dotted-row count + dot size --
  {
    type: 'shape', name: 'dotted-row-count-size', kind: 'network-free',
    config: { view: 'dotted-row', dotCount: 7, dotSize: 8 },
    expect: async (mod) => { await count('svg circle', 7)(mod); await child('svg circle[r="8"]')(mod); },
  },

  // -- geometric stroke / radius / rotation --
  {
    type: 'shape', name: 'stroke-width', kind: 'network-free',
    config: { view: 'rectangle', outline: true, strokeWidth: 6 },
    expect: child('svg rect[stroke-width="6"]'),
  },
  {
    type: 'shape', name: 'corner-radius', kind: 'network-free',
    config: { view: 'rectangle', cornerRadius: 10 },
    expect: child('svg rect[rx="10"]'),
  },
  {
    // Triangle (polygon sides=3). rotation 180 flips the apex from top (y≈1) to bottom (y≈99).
    type: 'shape', name: 'rotation', kind: 'network-free',
    config: { view: 'triangle', rotation: 180 },
    expect: async (mod) => {
      await child('svg polygon')(mod);
      const points = await mod.locator('svg polygon').first().getAttribute('points');
      expect(points || '').toContain('50.000,99.000');
    },
  },
  {
    type: 'shape', name: 'solid-color', kind: 'network-free',
    config: { view: 'rectangle', color: '#ff0000' },
    expect: child('svg rect[fill="#ff0000"]'),
  },

  // -- wave amplitude + frequency --
  {
    // amp 40, freq 1 → the first quarter-cycle peak lands at x=25, y=50+40=90.
    type: 'shape', name: 'wave-amplitude-frequency', kind: 'network-free',
    config: { view: 'wave', waveAmplitude: 40, waveFrequency: 1 },
    expect: async (mod) => {
      await child('svg path')(mod);
      const d = await mod.locator('svg path').first().getAttribute('d');
      expect(d || '').toContain('L25.000 90.000');
    },
  },

  // -- double-line gap --
  {
    // gap 20 → each line offset by ±10 via translate on the horizontal (default) axis.
    type: 'shape', name: 'double-line-gap', kind: 'network-free',
    config: { view: 'double-line', doubleLineGap: 20 },
    expect: child('svg line[transform="translate(0, -10)"]'),
  },

  // -- gradient fill (from / to / angle) --
  {
    // Gradient panel. angle 0 orients the gradient bottom-to-top → y1=1, y2=0.
    type: 'shape', name: 'gradient-colors-angle', kind: 'network-free',
    config: { view: 'gradient', gradientFrom: '#ff0000', gradientTo: '#00ff00', gradientAngle: 0 },
    expect: async (mod) => {
      await child('svg stop[stop-color="#ff0000"]')(mod);
      await child('svg stop[stop-color="#00ff00"]')(mod);
      await child('svg linearGradient[y1="1"][y2="0"]')(mod);
    },
  },

  // -- arrow head ratio --
  {
    // headRatio 0.5 → the arrowhead base starts at x = 100*(1-0.5) = 50.
    type: 'shape', name: 'arrow-head-ratio', kind: 'network-free',
    config: { view: 'arrow', arrowHeadRatio: 0.5 },
    expect: async (mod) => {
      await child('svg path')(mod);
      const d = await mod.locator('svg path').first().getAttribute('d');
      expect(d || '').toContain('L50 15');
    },
  },

  // -- frame bracket length --
  {
    // Brackets. length 50% → the corner segments terminate at 50% of the side.
    type: 'shape', name: 'bracket-length', kind: 'network-free',
    config: { view: 'frame', frameStyle: 'brackets', bracketLength: 50 },
    expect: child('svg line[x2="50%"]'),
  },

  // -- glow softness + intensity --
  {
    // Glow radial gradient: intensity → center stop alpha; softness → falloff stop offset.
    type: 'shape', name: 'glow-softness-intensity', kind: 'network-free',
    config: { view: 'glow', intensity: 0.5, softness: 0.75 },
    expect: async (mod) => {
      await child('svg stop[stop-opacity="0.5"]')(mod);
      await child('svg stop[offset="75%"]')(mod);
    },
  },

  // ================= image =================
  {
    type: 'image', name: 'object-fit-fill', kind: 'network-free',
    config: { src: TINY_GIF, objectFit: 'fill', alt: 'e2e' },
    expect: async (mod) => { await expect(mod.locator('img')).toHaveCSS('object-fit', 'fill'); },
  },

  {
    // A Polaroid with a caption, turned: the picture is drawn as a print (the
    // shared FramedPicture) with its caption on the foot, rotated by `tilt`.
    type: 'image', name: 'polaroid-caption-tilt', kind: 'network-free',
    config: { src: TINY_GIF, objectFit: 'cover', alt: 'e2e', frame: 'polaroid', caption: 'Lake day', tilt: 6 },
    expect: async (mod) => {
      const print = mod.getByTestId('print-card');
      await expect(print).toHaveAttribute('data-picture-frame', 'polaroid');
      expect((await print.getAttribute('style')) || '').toContain('rotate(6deg)');
      await expect(mod.getByTestId('picture-caption')).toHaveText('Lake day');
      await expect(print.locator('img')).toBeAttached();
    },
  },
  {
    // A white border and no tilt: a print with paper all round, not turned, and no caption line.
    type: 'image', name: 'frame-border', kind: 'network-free',
    config: { src: TINY_GIF, objectFit: 'cover', alt: 'e2e', frame: 'border', caption: 'not shown' },
    expect: async (mod) => {
      const print = mod.getByTestId('print-card');
      await expect(print).toHaveAttribute('data-picture-frame', 'border');
      expect((await print.getAttribute('style')) || '').not.toContain('rotate');
      await expect(mod.getByTestId('picture-caption')).toHaveCount(0);
    },
  },

  // ================= photo-slideshow =================
  {
    // Framed and turned: the print stays put and the slides change inside it.
    type: 'photo-slideshow', name: 'framed-tilted', kind: 'networked', stubKey: 'backgrounds', stubBody: [{ url: TINY_GIF, type: 'image' }, { url: TINY_GIF_2, type: 'image' }],
    config: { frame: 'polaroid', tilt: -5 },
    expect: async (mod) => {
      const print = mod.getByTestId('print-card');
      await expect(print).toHaveAttribute('data-picture-frame', 'polaroid');
      expect((await print.getAttribute('style')) || '').toContain('rotate(-5deg)');
      await expect(print.locator('img').first()).toBeAttached();
    },
  },
  {
    // Two images + a short interval: the second crossfades in (intervalMs). transition
    // 'none' means the slide layers carry no CSS transition (default 'fade' adds one).
    type: 'photo-slideshow', name: 'no-transition-advance', kind: 'networked', stubKey: 'backgrounds', stubBody: [{ url: TINY_GIF, type: 'image' }, { url: TINY_GIF_2, type: 'image' }],
    config: { intervalMs: 100, transition: 'none' },
    expect: async (mod) => {
      await expect(mod.locator('img[src$="RAA7"]')).toBeAttached();
      const style = (await mod.locator('img').first().getAttribute('style')) || '';
      expect(style).not.toContain('transition');
    },
  },

  {
    // Tap on the Wall: a tap brings up back, pause and next with the album
    // line; next steps the photo; pause leaves the mark once the bar is gone.
    type: 'photo-slideshow', name: 'tap-controls', kind: 'networked', stubKey: 'backgrounds', stubBody: [{ url: TINY_GIF, type: 'image' }, { url: TINY_GIF_2, type: 'image' }],
    config: { intervalMs: 600_000, interactive: true },
    expect: async (mod) => {
      const layer = mod.getByTestId('photo-controls');
      await expect(layer).toBeAttached();
      await expect(mod.getByTestId('photo-controls-bar')).toHaveCount(0);
      await layer.click();
      await expect(mod.getByTestId('photo-controls-bar')).toBeVisible();
      await expect(mod.getByTestId('photo-controls-album')).toContainText('1 of 2');
      await mod.getByTestId('photo-next').click();
      await expect(mod.getByTestId('photo-controls-album')).toContainText('2 of 2');
      await mod.getByTestId('photo-pause').click();
      await expect(mod.getByTestId('photo-pause')).toContainText('Play');
    },
  },
  {
    // Off: the photo takes no touch at all, as before the switch existed.
    type: 'photo-slideshow', name: 'tap-off', kind: 'networked', stubKey: 'backgrounds', stubBody: [{ url: TINY_GIF, type: 'image' }, { url: TINY_GIF_2, type: 'image' }],
    config: { interactive: false },
    expect: async (mod) => {
      await expect(mod.locator('img').first()).toBeAttached();
      await expect(mod.getByTestId('photo-controls')).toHaveCount(0);
    },
  },

  // ================= fullscreen-photo =================
  {
    // Collage mode: `collageCount` prints at once out of a longer list, each a
    // Polaroid by default, straight when `collageTilt` is 0, on the theme's ground.
    type: 'fullscreen-photo', name: 'collage-count-straight', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [1, 2, 3, 4, 5, 6].map((n) => ({ url: `${n % 2 ? TINY_GIF : TINY_GIF_2}#${n}`, type: 'image' })),
    config: { collage: true, collageCount: 4, collageTilt: 0 },
    expect: async (mod) => {
      await expect(mod.getByTestId('photo-collage')).toHaveAttribute('data-collage-background', 'theme');
      const prints = mod.getByTestId('collage-print');
      await expect(prints).toHaveCount(4);
      await expect(prints.first()).toHaveAttribute('data-picture-frame', 'polaroid');
      for (const style of await prints.evaluateAll((els) => els.map((el) => el.getAttribute('style') || ''))) {
        expect(style).not.toContain('rotate');
      }
      // Each print fades in once its picture is painted.
      await expect(prints.first()).toHaveCSS('opacity', '1');
    },
  },
  {
    // A corkboard behind, white borders, spread out, one picture at a time on
    // a one-minute round: the board is painted and every print carries the frame.
    type: 'fullscreen-photo', name: 'collage-cork-border-one', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [1, 2, 3, 4, 5, 6].map((n) => ({ url: `${n % 2 ? TINY_GIF : TINY_GIF_2}#${n}`, type: 'image' })),
    config: { collage: true, collageCount: 4, collageBackground: 'cork', collageSpacing: 'spread', collageFrame: 'border', collageChange: 'one', collageEveryMs: 60_000 },
    expect: async (mod) => {
      const collage = mod.getByTestId('photo-collage');
      await expect(collage).toHaveAttribute('data-collage-background', 'cork');
      await expect(collage).toHaveCSS('background-image', /collage\/cork-warm\.webp/);
      const prints = mod.getByTestId('collage-print');
      await expect(prints).toHaveCount(4);
      await expect(prints.first()).toHaveAttribute('data-picture-frame', 'border');
    },
  },
  {
    // Arranged by hand: each print sits on the place given to it (its middle
    // on the place, turned as the place says), a place with a shape of its
    // own trims the picture to it, and `collageScale` sizes them all together.
    type: 'fullscreen-photo', name: 'collage-arranged-places', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [1, 2, 3, 4, 5, 6].map((n) => ({ url: `${n % 2 ? TINY_GIF : TINY_GIF_2}#${n}`, type: 'image' })),
    config: {
      collage: true, collageCount: 4, collageFrame: 'none', collageLayout: 'arranged', collageScale: 150,
      collageSpots: [
        { x: 0.25, y: 0.25, size: 0.2, tilt: 0, shape: 'wide', z: 1 },
        { x: 0.75, y: 0.25, size: 0.2, tilt: -20, shape: 'tall', z: 2 },
        { x: 0.25, y: 0.75, size: 0.2, tilt: 0, shape: 'square', z: 4 },
        { x: 0.75, y: 0.75, size: 0.2, tilt: 10, z: 3 },
      ],
    },
    expect: async (mod) => {
      await expect(mod.getByTestId('photo-collage')).toHaveAttribute('data-collage-layout', 'arranged');
      const prints = mod.getByTestId('collage-print');
      await expect(prints).toHaveCount(4);
      const box = (await mod.boundingBox())!;
      const places = await prints.evaluateAll((els) => els.map((el) => {
        const e = el as HTMLElement;
        return { cx: e.offsetLeft + e.offsetWidth / 2, cy: e.offsetTop + e.offsetHeight / 2, w: e.offsetWidth, h: e.offsetHeight, transform: e.style.transform, z: e.style.zIndex, parentW: (e.offsetParent as HTMLElement).offsetWidth, parentH: (e.offsetParent as HTMLElement).offsetHeight };
      }));
      expect(box.width).toBeGreaterThan(0);
      const at = (cx: number, cy: number) => places.find((p) => Math.abs(p.cx / p.parentW - cx) < 0.01 && Math.abs(p.cy / p.parentH - cy) < 0.01)!;
      const wide = at(0.25, 0.25);
      const tall = at(0.75, 0.25);
      const square = at(0.25, 0.75);
      expect(wide.w).toBeGreaterThan(wide.h);
      expect(tall.h).toBeGreaterThan(tall.w);
      expect(square.w).toBe(square.h);
      expect(tall.transform).toBe('rotate(-20deg)');
      expect(square.z).toBe('4');
      // 0.2 of the shorter side, half as big again.
      expect(Math.abs(wide.w - 0.2 * 1.5 * Math.min(wide.parentW, wide.parentH))).toBeLessThan(2);
    },
  },
  {
    // The full-screen photo's controls: the same bar, and no swipe of its own.
    type: 'fullscreen-photo', name: 'tap-controls', kind: 'networked', stubKey: 'backgrounds', stubBody: [{ url: TINY_GIF, type: 'image' }, { url: TINY_GIF_2, type: 'image' }],
    config: { interactive: true },
    expect: async (mod) => {
      const layer = mod.getByTestId('photo-controls');
      await expect(layer).not.toHaveAttribute('data-swipe-owner', '');
      await layer.click();
      await expect(mod.getByTestId('photo-controls-bar')).toBeVisible();
      await mod.getByTestId('photo-next').click();
      await expect(mod.getByTestId('photo-controls-album')).toContainText('2 of 2');
    },
  },
  {
    // Crossfade path with a single image. transition 'none' → no CSS transition;
    // objectFit 'contain' → computed object-fit on the slide <img>.
    type: 'fullscreen-photo', name: 'transition-none-contain', kind: 'networked', stubKey: 'backgrounds', stubBody: [{ url: TINY_GIF, type: 'image' }],
    config: { transition: 'none', objectFit: 'contain' },
    expect: async (mod) => {
      const img = mod.locator('img').first();
      await expect(img).toBeAttached();
      await expect(img).toHaveCSS('object-fit', 'contain');
      const style = (await img.getAttribute('style')) || '';
      expect(style).not.toContain('transition');
    },
  },
  {
    // Single-photo mode (config.file set): no fetch. kenBurns animates the <img>
    // (kb-a keyframe) and showClock overlays the time.
    type: 'fullscreen-photo', name: 'single-photo-clock-kenburns', kind: 'network-free',
    config: { file: TINY_GIF, showClock: true, kenBurns: true },
    expect: async (mod) => {
      await child('img[style*="kb-a"]')(mod);
      await matches(/\d{1,2}:\d{2}/)(mod);
    },
  },
  {
    // No-photo-selected state (single-photo mode, empty file) paints the themed
    // background. 'linen' bg #f5f1ea = rgb(245,241,234) (default theme is midnight).
    type: 'fullscreen-photo', name: 'theme-linen', kind: 'network-free',
    config: { file: '', theme: 'linen' },
    expect: async (mod) => {
      const bgs = await mod.locator('div').evaluateAll((els) =>
        els.map((el) => getComputedStyle(el).backgroundColor.replace(/\s/g, '')),
      );
      expect(bgs).toContain('rgb(245,241,234)');
    },
  },
  {
    // The theme also has to reach the *loaded* frame, which is what users
    // actually look at: the letterbox ground an `objectFit: contain` photo
    // leaves behind takes the theme bg (linen #f5f1ea), and the clock overlay
    // takes the theme's own text color (linen text #1c1917) rather than the
    // white it used to hardcode.
    type: 'fullscreen-photo', name: 'theme-linen-loaded', kind: 'network-free',
    config: { file: TINY_GIF, theme: 'linen', objectFit: 'contain', showClock: true },
    expect: async (mod) => {
      const bgs = await mod.locator('div').evaluateAll((els) =>
        els.map((el) => getComputedStyle(el).backgroundColor.replace(/\s/g, '')),
      );
      expect(bgs).toContain('rgb(245,241,234)');
      const clock = mod.locator('span').filter({ hasText: /^\d{1,2}:\d{2}$/ }).first();
      await expect(clock).toHaveCSS('color', 'rgb(28, 25, 23)');
    },
  },
  {
    // clockBackdrop 100 turns linen's white fade (0.72 at the bottom edge,
    // 0.38 at the 60% stop) into a solid band behind the clock: fully white
    // at both stops, fading out only above them.
    type: 'fullscreen-photo', name: 'clock-backdrop-solid', kind: 'network-free',
    config: { file: TINY_GIF, theme: 'linen', showClock: true, clockBackdrop: 100 },
    expect: async (mod) => {
      await expect(mod.getByTestId('fullscreen-photo-clock')).toHaveCSS(
        'background-image',
        'linear-gradient(to top, rgb(255, 255, 255) 0%, rgb(255, 255, 255) 60%, rgba(0, 0, 0, 0) 100%)',
      );
    },
  },
  {
    // A picked backdrop color replaces linen's white and brings its own text:
    // navy #1e3a8a is dark, so the fade takes the dark backdrop's strength
    // (0.55 at the bottom edge, 0.25 at 60%) and the time turns white instead
    // of linen's #1c1917.
    type: 'fullscreen-photo', name: 'clock-backdrop-color', kind: 'network-free',
    config: { file: TINY_GIF, theme: 'linen', showClock: true, clockBackdropColor: '#1e3a8a' },
    expect: async (mod) => {
      await expect(mod.getByTestId('fullscreen-photo-clock')).toHaveCSS(
        'background-image',
        'linear-gradient(to top, rgba(30, 58, 138, 0.55) 0%, rgba(30, 58, 138, 0.25) 60%, rgba(0, 0, 0, 0) 100%)',
      );
      const clock = mod.locator('span').filter({ hasText: /^\d{1,2}:\d{2}$/ }).first();
      await expect(clock).toHaveCSS('color', 'rgb(255, 255, 255)');
    },
  },
  // Every PhotoSource kind is a row per module: the list URL names the kind,
  // and each kind's stub answers its own payload, so a fall-through to the
  // library source would not match the payload-tail selectors below. The
  // library kind is the fixture's default render.
  {
    // An Immich source with filters lists through the immich stub.
    type: 'photo-slideshow', name: 'source-immich', kind: 'networked', stubKey: 'immich',
    config: { photoSource: { kind: 'immich', albumId: 'a1b2c3', favoritesOnly: true } },
    expect: async (mod) => {
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
    },
  },
  {
    // An iCloud shared album lists through the icloud stub.
    type: 'photo-slideshow', name: 'source-icloud', kind: 'networked', stubKey: 'icloud',
    config: { photoSource: { kind: 'icloud', albumUrl: 'https://www.icloud.com/sharedalbum/#B125e2eFixture' } },
    expect: async (mod) => {
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
    },
  },
  {
    // A OneDrive folder lists through the onedrive stub (its gif ends RAA7).
    type: 'photo-slideshow', name: 'source-onedrive', kind: 'networked', stubKey: 'onedrive',
    config: { photoSource: { kind: 'onedrive', folderId: 'FldE2E1', folderName: 'Family' } },
    expect: async (mod) => {
      await expect(mod.locator('img[src$="RAA7"]').first()).toBeAttached();
    },
  },
  {
    // Unsplash photos hotlink and credit their photographer in a corner, as Unsplash asks.
    type: 'photo-slideshow', name: 'source-unsplash', kind: 'networked', stubKey: 'unsplash',
    config: { photoSource: { kind: 'unsplash', query: 'mountains lake' } },
    expect: async (mod) => {
      await expect(mod.locator('img[src$="RAEAOw=="]').first()).toBeAttached();
      await expect(mod.getByTestId('photo-credit')).toHaveText('Ana Ruiz / Unsplash');
    },
  },
  {
    // NASA's pictures of the day list through the nasa stub (its gif ends ADs=).
    type: 'photo-slideshow', name: 'source-nasa', kind: 'networked', stubKey: 'nasa',
    config: { photoSource: { kind: 'nasa' } },
    expect: async (mod) => {
      await expect(mod.locator('img[src$="ADs="]').first()).toBeAttached();
    },
  },
  {
    type: 'photo-slideshow', name: 'source-art', kind: 'networked', stubKey: 'art',
    config: { photoSource: { kind: 'art', artist: 'van Gogh', genre: 'landscape', orientation: 'portrait', fit: 'matte' } },
    expect: async (mod) => {
      await expect(mod.getByTestId('photo-credit')).toHaveText('Irises, Vincent van Gogh, 1889 / J. Paul Getty Museum');
    },
  },
  {
    // An Immich source with filters lists through the immich stub.
    type: 'fullscreen-photo', name: 'source-immich', kind: 'networked', stubKey: 'immich',
    config: { photoSource: { kind: 'immich', albumId: 'a1b2c3', favoritesOnly: true } },
    expect: async (mod) => {
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
    },
  },
  {
    // An iCloud shared album lists through the icloud stub.
    type: 'fullscreen-photo', name: 'source-icloud', kind: 'networked', stubKey: 'icloud',
    config: { photoSource: { kind: 'icloud', albumUrl: 'https://www.icloud.com/sharedalbum/#B125e2eFixture' } },
    expect: async (mod) => {
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
    },
  },
  {
    // A OneDrive folder lists through the onedrive stub (its gif ends RAA7).
    type: 'fullscreen-photo', name: 'source-onedrive', kind: 'networked', stubKey: 'onedrive',
    config: { photoSource: { kind: 'onedrive', folderId: 'FldE2E1', folderName: 'Family' } },
    expect: async (mod) => {
      await expect(mod.locator('img[src$="RAA7"]').first()).toBeAttached();
    },
  },
  {
    // Unsplash photos hotlink and credit their photographer in a corner, as Unsplash asks.
    type: 'fullscreen-photo', name: 'source-unsplash', kind: 'networked', stubKey: 'unsplash',
    config: { photoSource: { kind: 'unsplash', query: 'mountains lake' } },
    expect: async (mod) => {
      await expect(mod.locator('img[src$="RAEAOw=="]').first()).toBeAttached();
      await expect(mod.getByTestId('photo-credit')).toHaveText('Ana Ruiz / Unsplash');
    },
  },
  {
    // NASA's pictures of the day list through the nasa stub (its gif ends ADs=).
    type: 'fullscreen-photo', name: 'source-nasa', kind: 'networked', stubKey: 'nasa',
    config: { photoSource: { kind: 'nasa' } },
    expect: async (mod) => {
      await expect(mod.locator('img[src$="ADs="]').first()).toBeAttached();
    },
  },
  {
    type: 'fullscreen-photo', name: 'source-art', kind: 'networked', stubKey: 'art',
    config: { photoSource: { kind: 'art', artist: 'van Gogh', genre: 'landscape', orientation: 'portrait', fit: 'matte' } },
    expect: async (mod) => {
      await expect(mod.getByTestId('photo-credit')).toHaveText('Irises, Vincent van Gogh, 1889 / J. Paul Getty Museum');
    },
  },

  // ================= video =================
  // The stub serves the media list; the <video> element's own media fetch 404s
  // under the stub, so assertions are attribute/property-level (matching the
  // hasImgSrc rationale for images).
  {
    // source 'url' bypasses the media-list fetch and renders the URL verbatim
    // (same-origin path so the element's media request never leaves the app).
    type: 'video', name: 'url-source', kind: 'network-free',
    config: { source: 'url', url: '/e2e-direct.mp4' },
    expect: child('video[src="/e2e-direct.mp4"]'),
  },
  {
    // A YouTube URL flips the render path from <video> to the iframe embed
    // player. allowsExternal: the iframe's (blocked) load targets YouTube.
    type: 'video', name: 'youtube-url', kind: 'network-free', allowsExternal: true,
    config: { source: 'url', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    expect: async (mod) => {
      await child('iframe[src*="youtube-nocookie.com/embed/dQw4w9WgXcQ"]')(mod);
      await count('video', 0)(mod);
    },
  },
  {
    type: 'video', name: 'object-fit-contain', kind: 'networked', stubKey: 'backgrounds-videos',
    config: { source: 'file', file: 'e2e-clip.mp4', objectFit: 'contain' },
    expect: async (mod) => { await expect(mod.locator('video').first()).toHaveCSS('object-fit', 'contain'); },
  },
  {
    // muted:false clears the DOM muted property (VideoLayer syncs it imperatively).
    type: 'video', name: 'sound-on', kind: 'networked', stubKey: 'backgrounds-videos',
    config: { source: 'file', file: 'e2e-clip.mp4', muted: false },
    expect: async (mod) => { await expect(mod.locator('video').first()).toHaveJSProperty('muted', false); },
  },
  {
    // loop:false drops the loop attribute (default true sets it).
    type: 'video', name: 'loop-off', kind: 'networked', stubKey: 'backgrounds-videos',
    config: { source: 'file', file: 'e2e-clip.mp4', loop: false },
    expect: child('video:not([loop])'),
  },

  // ================= mixed-media slideshows =================
  // A single-video list keeps the <video> layer stably attached: the sandbox
  // can't serve real decodable bytes, so a multi-item list would error the
  // clip and force-advance to the next slide (detaching the src) before the
  // assertion can observe it. With one item, advance() is a no-op and the
  // layer loops in place, proving mediaTypes flipped the pipeline to
  // rendering a <video> slide instead of an <img>.
  {
    type: 'photo-slideshow', name: 'media-videos-video-slide', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [{ url: '/api/backgrounds/serve?file=e2e-clip.mp4&mt=e2e-token', type: 'video' }],
    config: { mediaTypes: 'videos' },
    expect: child('video[src*="e2e-clip.mp4"]'),
  },
  {
    // Same pipeline flip for the fullscreen viewer.
    type: 'fullscreen-photo', name: 'media-videos-video-slide', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [{ url: '/api/backgrounds/serve?file=e2e-clip.mp4&mt=e2e-token', type: 'video' }],
    config: { mediaTypes: 'videos' },
    expect: child('video[src*="e2e-clip.mp4"]'),
  },

  // ================= Live Photos =================
  // The clip rides on an `image` entry, so the still is what the module
  // draws and the motion plays over it. Each module proves both ends: the
  // setting decides whether the second element appears at all. Both modules
  // draw their slides through the shared SlideLayer.
  {
    type: 'photo-slideshow', name: 'live-photos-once-plays', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [{ url: TINY_GIF, type: 'image', liveUrl: '/api/backgrounds/serve?file=e2e-still.live.mov&mt=e2e-token' }],
    config: { livePhotos: 'once' },
    expect: async (mod) => {
      // The still is a data URL so it really renders; a path to a file the
      // sandbox does not serve would 404 and prove nothing.
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
      await child('[data-testid="live-photo-motion"] video[src*="e2e-still.live.mov"]')(mod);
    },
  },
  {
    // `still` is the opt-out: the same slide, with nothing playing over it.
    type: 'photo-slideshow', name: 'live-photos-still-holds', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [{ url: TINY_GIF, type: 'image', liveUrl: '/api/backgrounds/serve?file=e2e-still.live.mov&mt=e2e-token' }],
    config: { livePhotos: 'still' },
    expect: async (mod) => {
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
      await count('video', 0)(mod);
    },
  },
  {
    type: 'fullscreen-photo', name: 'live-photos-once-plays', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [{ url: TINY_GIF, type: 'image', liveUrl: '/api/backgrounds/serve?file=e2e-still.live.mov&mt=e2e-token' }],
    config: { livePhotos: 'once' },
    expect: async (mod) => {
      // The still is a data URL so it really renders; a path to a file the
      // sandbox does not serve would 404 and prove nothing.
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
      await child('[data-testid="live-photo-motion"] video[src*="e2e-still.live.mov"]')(mod);
    },
  },
  {
    // `still` is the opt-out: the same slide, with nothing playing over it.
    type: 'fullscreen-photo', name: 'live-photos-still-holds', kind: 'networked', stubKey: 'backgrounds',
    stubBody: [{ url: TINY_GIF, type: 'image', liveUrl: '/api/backgrounds/serve?file=e2e-still.live.mov&mt=e2e-token' }],
    config: { livePhotos: 'still' },
    expect: async (mod) => {
      await expect(mod.locator('img').first()).toHaveAttribute('src', /^data:image\/gif/);
      await count('video', 0)(mod);
    },
  },
];

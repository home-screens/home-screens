import type { CSSProperties } from 'react';
import type { Metadata } from 'next';
// Self-hosted from src/app/fonts, NOT next/font/google.
//
// next/font/google downloads every family from fonts.gstatic.com during the
// build. CI builds once per E2E shard, so that was dozens of requests to
// Google per run, and one 404 from their CDN failed the whole build with
// errors that read like a code defect. The bytes served to the
// browser are identical: next/font/google was already self-hosting these in
// the build output, so this only changes where the files come from.
//
// Run `node scripts/generate/fetch-fonts.mjs` to refresh or add a family.
import localFont from 'next/font/local';
import ThemeListener from '@/components/ThemeListener';
import { RenderInstantProvider } from '@/hooks/useRenderInstant';
import { readConfig } from '@/lib/config';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import './globals.css';
// Self-hosted Font Awesome 7 free. Importing the package CSS lets Next process
// its `@font-face` URLs through the asset pipeline: the woff2 fonts are
// bundled, hashed, and served alongside the build output. No CDN, no postinstall
// copy step for the CSS/fonts (the slim search manifest still needs the postinstall).
import '@fortawesome/fontawesome-free/css/all.min.css';

// Variable families: one file spans the whole weight axis, so the range
// below must cover every weight the app actually uses.
const inter = localFont({
  src: './fonts/inter-variable.woff2',
  weight: '100 900',
  variable: '--font-inter',
  display: 'swap',
});
const roboto = localFont({
  src: './fonts/roboto-variable.woff2',
  weight: '100 900',
  variable: '--font-roboto',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
const playfair = localFont({
  src: './fonts/playfair-display-variable.woff2',
  weight: '400 900',
  variable: '--font-playfair',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
const lora = localFont({
  src: './fonts/lora-variable.woff2',
  weight: '400 700',
  variable: '--font-lora',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
const jetbrains = localFont({
  src: './fonts/jetbrains-mono-variable.woff2',
  weight: '100 800',
  variable: '--font-jetbrains',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
const caveat = localFont({
  src: './fonts/caveat-variable.woff2',
  weight: '400 700',
  variable: '--font-caveat',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
// Metric-compatible substitute for Georgia, which is a Microsoft core font and
// is not installed on Raspberry Pi OS. Sits behind real Georgia in the stack,
// so desktop browsers still get Georgia and a kiosk gets an identical-metric
// face instead of falling through to whatever the generic `serif` alias maps to.
const gelasio = localFont({
  src: './fonts/gelasio-variable.woff2',
  weight: '400 700',
  variable: '--font-gelasio',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});

// Static families: a distinct file per weight.
const poppins = localFont({
  src: [
    { path: './fonts/poppins-400.woff2', weight: '400', style: 'normal' },
    { path: './fonts/poppins-600.woff2', weight: '600', style: 'normal' },
    { path: './fonts/poppins-700.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-poppins',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
const dmSerif = localFont({
  src: './fonts/dm-serif-display-400.woff2',
  weight: '400',
  variable: '--font-dm-serif',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
const bebas = localFont({
  src: './fonts/bebas-neue-400.woff2',
  weight: '400',
  variable: '--font-bebas',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});
const pacifico = localFont({
  src: './fonts/pacifico-400.woff2',
  weight: '400',
  variable: '--font-pacifico',
  display: 'swap',
  // Loaded when a module uses it; preloading every family on every page
  // made the browser warn about a dozen unused preloads on the wall.
  preload: false,
});

// The letters the files above leave out and Polish needs (ą, ę, ł, ż and the
// rest), one face per family. The range is what keeps them free for everybody
// else: a browser fetches a face only once the page shows a letter inside it.
// It leaves out ı, Œ and œ, which the files above already have, so French
// fetches nothing either. It is written out each time because the font loader
// reads its options at build time and takes only plain values.
const interExt = localFont({
  src: './fonts/inter-variable-latin-ext.woff2',
  weight: '100 900',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const robotoExt = localFont({
  src: './fonts/roboto-variable-latin-ext.woff2',
  weight: '100 900',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const playfairExt = localFont({
  src: './fonts/playfair-display-variable-latin-ext.woff2',
  weight: '400 900',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const loraExt = localFont({
  src: './fonts/lora-variable-latin-ext.woff2',
  weight: '400 700',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const jetbrainsExt = localFont({
  src: './fonts/jetbrains-mono-variable-latin-ext.woff2',
  weight: '100 800',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const caveatExt = localFont({
  src: './fonts/caveat-variable-latin-ext.woff2',
  weight: '400 700',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const gelasioExt = localFont({
  src: './fonts/gelasio-variable-latin-ext.woff2',
  weight: '400 700',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const poppinsExt = localFont({
  src: [
    { path: './fonts/poppins-400-latin-ext.woff2', weight: '400', style: 'normal' },
    { path: './fonts/poppins-600-latin-ext.woff2', weight: '600', style: 'normal' },
    { path: './fonts/poppins-700-latin-ext.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const dmSerifExt = localFont({
  src: './fonts/dm-serif-display-400-latin-ext.woff2',
  weight: '400',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const bebasExt = localFont({
  src: './fonts/bebas-neue-400-latin-ext.woff2',
  weight: '400',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});
const pacificoExt = localFont({
  src: './fonts/pacifico-400-latin-ext.woff2',
  weight: '400',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0100-0130, U+0132-0151, U+0154-024F, U+1E00-1E9F' }],
});

const FONT_VARIABLES = [
  inter.variable,
  roboto.variable,
  poppins.variable,
  playfair.variable,
  lora.variable,
  dmSerif.variable,
  gelasio.variable,
  jetbrains.variable,
  bebas.variable,
  caveat.variable,
  pacifico.variable,
].join(' ');

type LoadedFont = { style: { fontFamily: string } };

const withExtra = (extra: LoadedFont, font: LoadedFont) => `${extra.style.fontFamily}, ${font.style.fontFamily}`;

/**
 * Each family's variable again, with its extra letters in front. In front
 * because the variable ends in a resized Arial, which has those letters too
 * and would win. Set on the body itself, so it beats the classes above.
 */
const FONT_STACKS = {
  '--font-inter': withExtra(interExt, inter),
  '--font-roboto': withExtra(robotoExt, roboto),
  '--font-playfair': withExtra(playfairExt, playfair),
  '--font-lora': withExtra(loraExt, lora),
  '--font-jetbrains': withExtra(jetbrainsExt, jetbrains),
  '--font-caveat': withExtra(caveatExt, caveat),
  '--font-gelasio': withExtra(gelasioExt, gelasio),
  '--font-poppins': withExtra(poppinsExt, poppins),
  '--font-dm-serif': withExtra(dmSerifExt, dmSerif),
  '--font-bebas': withExtra(bebasExt, bebas),
  '--font-pacifico': withExtra(pacificoExt, pacifico),
} as CSSProperties;

export const metadata: Metadata = {
  title: 'Home Screens',
  description: 'Smart home display system',
};

// The root `<html lang>` is driven by `settings.locale`, which is mutable
// at runtime. Opt out of static pre-rendering so a config change is
// reflected on the next request rather than after a redeploy.
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Read the active locale so `<html lang>` matches the rendered UI.
  // Without this, browser-level locale features (hyphenation, spellcheck,
  // screen-reader pronunciation, `:lang()` CSS selectors, and the "translate
  // this page?" prompt) all behave as English even when the UI is
  // rendering Spanish/German/French. The per-route layouts also re-read
  // this value to wire `<I18nProvider locale>`, so the document and the
  // provider stay in lockstep.
  const config = await readConfig().catch(() => null);
  const locale = config?.settings?.locale ?? DEFAULT_LOCALE;
  // Every clock on the page hydrates from this instant, the one its server
  // text was written at (see RenderInstantProvider).
  const renderedAt = Date.now();

  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        {/* Also marks the wall's pages (`data-wall`), which is how the
            stylesheet tells them from the editor and the phone pages. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){
      try {
        var p = location.pathname;
        if (p === '/display' || p.indexOf('/display/') === 0) document.documentElement.setAttribute('data-wall', '');
        var key = (p.indexOf('/remote') === 0 || p.indexOf('/chores') === 0 || (p === '/login' && /[?&]from=(%2F|\\/)remote/i.test(location.search))) ? 'hs-theme-remote' : 'hs-theme';
        var stored = localStorage.getItem(key);
        var resolved;
        if (stored === 'light' || stored === 'dark') {
          resolved = stored;
        } else if (stored === 'system' || key === 'hs-theme-remote') {
          resolved = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
        } else {
          resolved = 'dark';
        }
        document.documentElement.setAttribute('data-theme', resolved);
      } catch (e) {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
    })();`,
          }}
        />
      </head>
      <body className={`${FONT_VARIABLES} antialiased`} style={FONT_STACKS}>
        <ThemeListener />
        <RenderInstantProvider instant={renderedAt}>{children}</RenderInstantProvider>
      </body>
    </html>
  );
}

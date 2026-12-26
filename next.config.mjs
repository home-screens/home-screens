import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'));
const projectRoot = dirname(fileURLToPath(import.meta.url));

/** @type {import("next").NextConfig} */
const nextConfig = {
  // Standalone output only where something ships it: the tarball workflow
  // and the Dockerfile set HS_STANDALONE=1. Everywhere else (CI and E2E,
  // deploy.sh, the git-path upgrade and start-display.sh on a Pi, a plain
  // `npm run build`) the tree is served with `next start`, and the
  // standalone copy was pure cost: Turbopack's tracer cannot fold the
  // cwd-derived data and public roots, so it swept the whole project root
  // into .next/standalone, the live data/ with secrets.json and OAuth
  // tokens and every family photo included.
  output: process.env.HS_STANDALONE === '1' ? 'standalone' : undefined,
  // `next dev` otherwise appends a block of AI-agent rules to CLAUDE.md on
  // every start, dirtying the file that carries this project's own guidance.
  agentRules: false,
  // Pin the file-tracing root to this project directory. Without this, Next.js
  // walks upward looking for the first parent lockfile and picks THAT as the
  // implicit workspace root — so if a stray package-lock.json sits in
  // /Users/bryan/Github/ (or wherever this repo is cloned), traced paths get a
  // `./home-screens/` prefix, the standalone bundle nests one level deep, and
  // Turbopack's cache keys end up wrong. Pinning the root here makes the
  // project self-contained regardless of parent-directory state.
  outputFileTracingRoot: projectRoot,
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
  },
  serverExternalPackages: ['node-ical', '@googleapis/calendar'],
  // Nothing uses next/image (pictures are plain <img> from the hub's own
  // routes), so the /_next/image resizer is switched off rather than left
  // answering requests for a feature the app does not have.
  images: { unoptimized: true },
  experimental: {
    workerThreads: false,
    cpus: 2,
    // From 16.5 on, `next build` and `next dev` otherwise write an AGENTS.md
    // with upgrade reminders into the project on every machine that builds:
    // a stray file in the tree on a Pi that updates from git, and in CI.
    agentUpgrade: false,
    // The proxy (src/proxy.ts) buffers request bodies with a 10MB default cap
    // and silently TRUNCATES anything larger, which made >10MB video uploads
    // die in formData() parsing with a 500. Sized above the 200MB per-video
    // upload limit (plus multipart overhead) so /api/backgrounds' own friendly
    // 413 is the only size gate a user ever hits.
    proxyClientMaxBodySize: '205mb',
  },
  outputFileTracingIncludes: {
    '/api/calendar': ['./node_modules/temporal-polyfill/**/*'],
  },
  // Next's file tracer sweeps trees the server never reads from disk into
  // the standalone output: source, tests, docs, the marketing site,
  // historical release notes. Only src/translations/*.json is a real runtime
  // dependency (src/i18n/file-reader.ts reads it for /api/i18n), so
  // everything else under src/ is safe to drop.
  //
  // INERT ON THIS BUILD: Next 16 skips collect-build-traces entirely for
  // Turbopack builds, and that module is the only thing that reads these
  // two options, so neither the excludes below nor the includes above have
  // any effect on `next build`. The tarball is pruned in
  // .github/workflows/build-tarball.yml instead. Kept here so the intent
  // survives if the Turbopack tracer ever grows the same hook.
  //
  // CAUTION if it ever goes live again: the tracer matches these globs as
  // unanchored substrings (picomatch contains: true), so a pattern like
  // './docs/**' also deletes any node_modules path containing a 'docs/'
  // segment. That stripped the Google Docs API out of the full googleapis
  // package and broke calendar in v1.11.0-rc.1. The '/**' key (all routes)
  // also avoids Next's internal 'next-server' entry, which a bare '*' key
  // would additionally match.
  outputFileTracingExcludes: {
    '/**': [
      './src/app/**',
      './src/components/**',
      './src/contexts/**',
      './src/hooks/**',
      './src/i18n/**',
      './src/lib/**',
      './src/stores/**',
      './src/types/**',
      './src/*.ts',
      './docs/**',
      './e2e/**',
      './website/**',
      './mockups/**',
      './scripts/**',
      './RELEASE_NOTES/**',
      './infrastructure/**',
      './README.md',
      './LICENSE',
      './CLAUDE.md',
      './tsconfig.tsbuildinfo',
    ],
  },
  async headers() {
    const isDev = process.env.NODE_ENV !== 'production';
    const scriptSrc = isDev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self' 'unsafe-inline'";
    // The family's pages as the phone app's web view loads them, and the
    // sign-in page it shows. Everything they ask for is this hub's own: no
    // script, style, font, frame, form or request of any kind goes to another
    // address, a hop of a redirect included, and no socket either. The app's
    // web view on Android cannot hold a page to that by itself, and at home
    // the page arrives over plain http. One exception, and only for a
    // picture: the painting a wall is showing ("On the wall now") comes
    // straight from Wikimedia Commons, over https.
    const phonePages = [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data: https://commons.wikimedia.org https://upload.wikimedia.org",
      "media-src 'self' blob:",
      // `next dev` keeps a socket open to reload the page.
      isDev ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
      "font-src 'self' data:",
      "manifest-src 'self'",
      "worker-src 'self'",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ');
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              scriptSrc,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' blob: https: http: data:",
              // Mirrors img-src: a video given by its web address plays straight
              // from that server. Without this, <video> falls back to
              // default-src 'self' and every cross-origin clip is blocked.
              "media-src 'self' blob: https: http: data:",
              "connect-src 'self' https: http://localhost:*",
              "frame-src 'self' https: http:",
              "font-src 'self' data:",
              "object-src 'none'",
              "base-uri 'self'",
            ].join('; '),
          },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
        ],
      },
      // Pictures from the library, on their own in a tab. An SVG can hold a
      // script, and from this address it would run as whoever is signed in.
      // Said here because these headers win over the ones a route sets. The
      // library is in `public`, so Next hands it out at the second address too.
      ...['/api/backgrounds/serve', '/backgrounds/:path*'].map((source) => ({
        source,
        headers: [
          { key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; sandbox" },
        ],
      })),
      // After the rule for every page: the last one that matches is sent.
      ...['/remote', '/remote/:path*', '/chores', '/chores/:path*', '/login'].map((source) => ({
        source,
        headers: [{ key: 'Content-Security-Policy', value: phonePages }],
      })),
    ];
  },
};

export default nextConfig;

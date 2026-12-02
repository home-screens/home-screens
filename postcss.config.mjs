import path from "node:path";

// By full path: the build runs this config from its own output folder, so a
// relative plugin path is not found. A build always starts in the project root.
const TV_EMPTY_FALLBACKS = path.join(process.cwd(), "postcss", "tv-empty-fallbacks.cjs");

const config = {
  plugins: {
    "@tailwindcss/postcss": {},
    // Gives browsers before Chromium 111 a form of Tailwind's optional
    // filter, backdrop and digit parts that they accept.
    [TV_EMPTY_FALLBACKS]: {},
    // Tailwind v4 puts everything in `@layer`, which a browser before
    // Chromium 99 ignores whole, so a smart TV from 2022 or 2023 draws the
    // wall unstyled. This rewrites the layers into plain rules with the same
    // order of precedence. The build target for scripts is `browserslist`
    // in package.json.
    "@csstools/postcss-cascade-layers": {},
  },
};

export default config;

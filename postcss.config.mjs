import path from "node:path";

// By full path: the build runs this config from its own output folder, so a
// relative plugin path is not found. A build always starts in the project root.
const TV_EMPTY_FALLBACKS = path.join(process.cwd(), "postcss", "tv-empty-fallbacks.cjs");
const TV_PLAIN_SIDES = path.join(process.cwd(), "postcss", "tv-plain-sides.cjs");
const TV_BASE_LAYER_FIRST = path.join(process.cwd(), "postcss", "tv-base-layer-first.cjs");
const config = {
  plugins: {
    // Outside a build, `optimize` makes Tailwind flatten nested rules the way
    // a build already does: the cascade-layers step below drops a nested
    // `@supports` whole, which turned every tinted colour
    // (`bg-hs-warning/10`) solid under `next dev`. A build keeps its default.
    "@tailwindcss/postcss": process.env.NODE_ENV === "production" ? {} : { optimize: { minify: false } },
    // Gives browsers before Chromium 111 a form of Tailwind's optional
    // filter, backdrop and digit parts that they accept.
    [TV_EMPTY_FALLBACKS]: {},
    // Writes plain sides before each `inset`, `padding-block` and the like,
    // which Chromium 85 (a 2022 Samsung TV) does not know.
    [TV_PLAIN_SIDES]: {},
    // Keeps Tailwind's reset at its own weight through the step below, so a
    // module's own `<style>` block or a plugin's stylesheet still beats it.
    [TV_BASE_LAYER_FIRST]: {},
    // Tailwind v4 puts everything in `@layer`, which a browser before
    // Chromium 99 ignores whole, so a smart TV from 2022 or 2023 draws the
    // wall unstyled. This rewrites the layers into plain rules with the same
    // order of precedence. The build target for scripts is `browserslist`
    // in package.json.
    "@csstools/postcss-cascade-layers": {},
  },
};

export default config;

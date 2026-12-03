# Modules

Detail for work under `src/components/modules/`; the root `CLAUDE.md` has the project-wide rules.

## Adding a built-in module

Adding a built-in module touches these places; the `meta` E2E project (`npx playwright test --project=meta`) names the E2E ones still missing, and tsc and `npm test` name the rest:

1. Component in `src/components/modules/`
2. Type added to the `BuiltinModuleType` union and a config interface in `src/types/config.ts`, with a JSDoc comment on every field (the first paragraph is shown on the website, so keep it plain; developer notes go after a blank line), then `npm run docs:schema`
3. Registry entry in `src/lib/module-registry.ts` (type, label, icon, category, `defaultConfig`, `defaultSize`; set `autoSizesText` if the component uses `useScaledFontSize` / `useFitFontSize`)
4. Dynamic import in `src/lib/module-components.ts`
5. Config section in `src/components/editor/config-sections/` (one file per module, exported from the barrel, dispatched in `PropertyPanel.tsx`)
6. Optional API route under `src/app/api/`
7. Fixture row in `e2e/helpers/module-fixtures.ts`; a JSON stub under `e2e/fixtures/module-data/` plus a `stubKey` if it fetches data; a `CONFIG_VARIANTS` row per config field (or a reasoned `FIELD_DECISIONS` entry in `e2e/meta/coverage.spec.ts`); an `EXTRA_DISCRIMINATORS` row or a `DISCRIMINATOR_UNION_DECISIONS` entry for any other string union its config uses; an `EMPTY_STATE_FIXTURES` row if it uses `ModuleEmptyState` / `LocationRequired` / `WeatherEmptyState`
8. A `buildModuleInstance('<type>')` field-edit case in `e2e/editor/config-editing.spec.ts`
9. If it declares a `*View` union: a `VIEW_MATRIX` row in `e2e/helpers/view-matrix.ts` (rendered by `e2e/display/module-views.spec.ts`) or a `SINGLE_VIEW_TESTED_MODULES` entry in `e2e/meta/coverage.spec.ts`
10. The places the meta project does not check, which tsc or `npm test` catch: `MODULE_DOCS_ANCHOR` (`src/lib/module-docs.ts`), `BUILTIN_MODULE_TYPE_MAP` (`src/lib/validate-config.ts`), `registry.types.<type>`, `registry.descriptions.<type>` and `registry.keywords.<type>` in every locale's `editor.json`, `ALL_MODULE_TYPES` and the counts in `src/lib/__tests__/module-registry.test.ts`, and the website's `MODULE_COUNT` (`website/src/lib/stats.ts`) and `MODULE_SHOWCASE` (`website/src/lib/module-showcase-data.ts`)

## Wall building blocks

In `src/components/modules/shared/`: `WallButton` for every tap target, `useWallSheet` / `WallOverlay` for a sheet, `FullscreenStateShell` / `fullscreenStateStyle` for a full-screen module's loading, setup and empty states, `ModuleTitleRow`, `MemberBadge`, `WallNotice`, `HoldConfirmButton` for an action a passing tap must not set off, `WallTextField` / `useWallTyping` for typing on the wall's keyboard, `WallChoiceChips` for one-of-many choices in a sheet, `WallPersonSheet` for "Whose calendar?", `useTouchReveal` for controls a tap brings up and idle time takes away, `useFitCount` / `MoreLine` for a list cut to its card with "and N more".

## Older wall browsers

The wall is built to run in Chromium 85 and up, because people open `/display` in a smart TV's own browser (2022 LG and Samsung TVs are Chromium 87 and 85) and it can never be updated. These hold that floor, and only for the wall:

- `browserslist` in `package.json` sets the script target, and three steps in `postcss.config.mjs` fix the stylesheet: `@csstools/postcss-cascade-layers` rewrites Tailwind's `@layer` into plain rules, `postcss/tv-empty-fallbacks.cjs` covers Tailwind's `var(--tw-x,)` parts, and `postcss/tv-plain-sides.cjs` writes plain sides beside `inset`, `padding-block` and the like. So a Tailwind class is safe.
- An inline style is not rewritten by any of that, so it must be written the old way. A `color-mix()` goes through `mixSafe` (`src/lib/color-mix-safe.ts`), or through `ink()` / `withAlpha()`, which use it; a ratio is `...aspectBox(4, 3)` (`src/lib/aspect-box.ts`), not `aspectRatio`; `inset`, `paddingInline`, `paddingBlock`, `marginInline` and `marginBlock` are written as their plain sides. `ColorMixFallback` and `AspectRatioFallback` on the wall hand an old browser the colour and the shape; a current browser never runs them. Guards in `shared-ui-guards.test.ts` fail on a bare one.
- Anything else newer than Chromium 85 in a wall style (`subgrid`, container queries and `cq*` units) needs a fallback beside it, and a function newer than Chromium 85 needs a line in `src/lib/old-browser-polyfills.ts`.
- `npm run test:e2e:old-browser` (after `npm run build`) fetches a real Chromium 85 and runs every module view and the floor probes (`e2e/display/old-browser-floor.spec.ts`) in it. Run it after touching the build config, a fallback, or a wall style that uses something new.

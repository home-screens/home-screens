import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss, { type AcceptedPlugin, type Root, type Rule } from 'postcss';
import config from '../../postcss.config.mjs';

/**
 * The stylesheet as the build makes it, checked for the weight each rule
 * ends up with once the cascade-layers step has flattened Tailwind's layers.
 * A rule the build never sees (a module's own `<style>` block, a plugin's
 * stylesheet) has no extra weight, so anything given some beats it.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GLOBALS = path.join(repoRoot, 'src/app/globals.css');
const TAILWIND = '@tailwindcss/postcss';
const CASCADE = '@csstools/postcss-cascade-layers';
const LAYER_MARK = '--test-from-layer';

type PluginOptions = Record<string, unknown>;
type PluginFactory = (options?: PluginOptions) => AcceptedPlugin;

async function loadPlugin(name: string): Promise<PluginFactory> {
  const mod = await import(name);
  return (mod.default ?? mod) as PluginFactory;
}

/** Marks each rule with the layer it was written in, just before the layers are flattened. */
function markLayers(): AcceptedPlugin {
  return {
    postcssPlugin: 'test-mark-layers',
    OnceExit(root) {
      root.walkRules((rule) => {
        let layer = 'none';
        for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) {
          if (p.type !== 'atrule') continue;
          const name = (p as { name: string }).name;
          if (name === 'keyframes') return;
          if (name === 'layer') { layer = (p as { params: string }).params; break; }
        }
        rule.append({ prop: LAYER_MARK, value: layer });
      });
    },
  };
}

/** Runs postcss.config.mjs over globals.css; `optimize` as `next dev` (from the config) or as `next build` (Tailwind's default there). */
async function buildGlobals(form: 'dev' | 'build'): Promise<Root> {
  const plugins: AcceptedPlugin[] = [];
  for (const [name, options] of Object.entries(config.plugins as Record<string, PluginOptions>)) {
    if (name === CASCADE) plugins.push(markLayers());
    const create = await loadPlugin(name);
    if (name === TAILWIND) {
      // Scan the real tree for classes, as a build in the project root does.
      plugins.push(create(form === 'build' ? { base: repoRoot, optimize: true } : { ...options, base: repoRoot }));
    } else {
      plugins.push(create(options));
    }
  }
  const result = await postcss(plugins).process(fs.readFileSync(GLOBALS, 'utf8'), { from: GLOBALS });
  return result.root;
}

const layerOf = (rule: Rule) => rule.nodes.find((n) => n.type === 'decl' && n.prop === LAYER_MARK)?.toString().split(':')[1]?.trim();
const declsOf = (rule: Rule) => rule.nodes.flatMap((n) => (n.type === 'decl' && n.prop !== LAYER_MARK ? [n] : []));
/** The extra ids the cascade-layers step wrote into a selector; the stylesheet itself uses none. */
const addedIds = (selector: string) => selector.split(':not(#\\#)').length - 1;

describe.each(['dev', 'build'] as const)('the stylesheet as `next %s` makes it', (form) => {
  const rules: Rule[] = [];
  beforeAll(async () => {
    const root = await buildGlobals(form);
    root.walkRules((rule) => { rules.push(rule); });
  }, 60_000);

  const inLayer = (layer: string) => rules.filter((r) => layerOf(r) === layer);

  it('keeps the reset Tailwind puts on every element at its own weight, so a one-class rule from anywhere beats it', () => {
    const reset = rules.filter((r) => {
      const d = Object.fromEntries(declsOf(r).map((x) => [x.prop, x.value]));
      return d.padding === '0' && d.margin === '0' && d['box-sizing'] === 'border-box';
    });
    expect(reset.length).toBeGreaterThan(0);
    for (const rule of reset) {
      expect(layerOf(rule)).toBe('base');
      for (const selector of rule.selectors) expect(addedIds(selector), selector).toBe(0);
    }
  });

  it('gives no rule of Tailwind\'s base layer any extra weight', () => {
    const base = inLayer('base');
    // Preflight alone is a few dozen rules; far fewer means the marking broke.
    expect(base.length).toBeGreaterThan(30);
    for (const rule of base) {
      for (const selector of rule.selectors) expect(addedIds(selector), selector).toBe(0);
    }
  });

  it('keeps the scrollbar every element gets below a one-class rule, so a surface can still turn it off', () => {
    const thin = rules.filter((r) => declsOf(r).some((d) => d.prop === 'scrollbar-width' && d.value === 'thin') && r.selectors.includes('*'));
    expect(thin.length).toBe(1);
    expect(layerOf(thin[0])).toBe('base');
    expect(addedIds(thin[0].selector)).toBe(0);
  });

  it('still puts every utility above the reset', () => {
    const utilities = inLayer('utilities');
    expect(utilities.length).toBeGreaterThan(100);
    for (const rule of utilities) {
      for (const selector of rule.selectors) expect(addedIds(selector), selector).toBeGreaterThan(0);
    }
  });

  it('moves the base layer only below layers that set none of its properties', () => {
    const props = (layer: string) => new Set(inLayer(layer).flatMap((r) => declsOf(r).map((d) => d.prop)));
    const base = props('base');
    for (const layer of ['properties', 'theme']) {
      const shared = [...props(layer)].filter((p) => base.has(p));
      expect(shared, `base and ${layer} both set these, so their order matters`).toEqual([]);
    }
  });
});

describe('tv-base-layer-first', () => {
  async function run(css: string): Promise<string> {
    const first = await loadPlugin(path.join(repoRoot, 'postcss/tv-base-layer-first.cjs'));
    const cascade = await loadPlugin(CASCADE);
    return (await postcss([first(), cascade()]).process(css, { from: undefined })).css;
  }

  it('leaves a stylesheet with no base layer as it was', async () => {
    expect(await run('.fa-solid { font-weight: 900; }')).toBe('.fa-solid { font-weight: 900; }');
  });

  it('makes base the first layer whatever order the stylesheet names them in', async () => {
    const out = await run('@layer theme, base, utilities; @layer theme { :root { --x: 1; } } @layer base { * { padding: 0; } } @layer utilities { .p-2 { padding: 8px; } }');
    expect(out).toContain('* { padding: 0; }');
    expect(out).toMatch(/\.p-2:not\(#\\#\):not\(#\\#\) \{ padding: 8px; \}/);
  });
});

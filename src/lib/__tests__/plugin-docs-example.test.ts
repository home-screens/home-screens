import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

/**
 * The plugin guide tells people to copy its example, build it with one command
 * and install the result. Built here from the page's own words, so a flag that
 * makes a bundle no browser can start fails here instead of on their wall.
 */
const PAGE = fs.readFileSync(path.resolve(__dirname, '../../../website/content/docs/plugin-development.md'), 'utf8');

/** The code blocks in one language under a heading, in order. */
function blocks(heading: string, language: string): string[] {
  const start = PAGE.indexOf(`\n${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  return [...PAGE.slice(start).matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, 'g'))].map((m) => m[1]);
}

/** `--name=value` and `--alias:from=to` from the page's esbuild command. */
function flags(command: string) {
  const alias: Record<string, string> = {};
  const external: string[] = [];
  const plain: Record<string, string> = {};
  for (const [, name, value] of command.matchAll(/--([a-z-]+(?::[a-z-]+)?)(?:=(\S+))?/g)) {
    if (name.startsWith('alias:')) alias[name.slice(6)] = value;
    else if (name.startsWith('external:')) external.push(name.slice(9));
    else plain[name] = value ?? 'true';
  }
  return { alias, external, plain };
}

describe('the plugin guide example', () => {
  it('builds with the documented command into a bundle a browser can start', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-plugin-docs-'));
    try {
      fs.mkdirSync(path.join(dir, 'src'));
      const source = `${blocks('### Writing the Component', 'tsx')[0]}\n${blocks('### Custom Config Section', 'tsx')[0]}`;
      fs.writeFileSync(path.join(dir, 'src/index.tsx'), source);
      for (const file of blocks('### Building the Bundle', 'js')) {
        const name = /^\/\/ (src\/\S+)/.exec(file)?.[1];
        if (name) fs.writeFileSync(path.join(dir, name), file);
      }

      const command = blocks('### Building the Bundle', 'bash')[0].split('npx esbuild')[1];
      const { alias, external, plain } = flags(command);
      const result = await build({
        absWorkingDir: dir,
        entryPoints: ['src/index.tsx'],
        bundle: plain.bundle === 'true',
        format: plain.format as 'iife',
        globalName: plain['global-name'],
        jsx: plain.jsx as 'transform',
        alias,
        external,
        write: false,
        logLevel: 'silent',
      });

      const drawn: unknown[] = [];
      const page: Record<string, unknown> = {
        React: { createElement: (type: unknown) => { drawn.push(type); return {}; }, useState: (value: unknown) => [value, () => {}], useEffect: () => {} },
        ReactDOM: {},
        __HS_SDK__: { ModuleLoadingState: 'loading', AccordionSection: 'section', getHostSettings: () => ({ timezone: 'UTC' }) },
      };
      page.window = page;
      vm.runInNewContext(result.outputFiles[0].text, page);

      const plugin = page.__HS_PLUGIN__ as Record<string, (props: unknown) => unknown>;
      const manifest = JSON.parse(blocks('## Plugin Manifest', 'json')[0]);
      plugin[manifest.exports.component]({ config: manifest.defaultConfig });
      plugin[manifest.exports.configSection]({ config: manifest.defaultConfig, onChange: () => {} });
      expect(drawn).toEqual(expect.arrayContaining(['loading', 'h2', 'section', 'input']));

      // The proxy refuses an address the manifest does not list.
      const asked = [...source.matchAll(/url: '(https:[^']+)'/g)].map((m) => new URL(m[1]).hostname);
      expect(asked.length).toBeGreaterThan(0);
      for (const host of asked) expect(manifest.allowedDomains).toContain(host);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

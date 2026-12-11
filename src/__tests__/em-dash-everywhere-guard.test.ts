import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';

/**
 * No em-dash anywhere in what is committed: comments, test names, log lines
 * and scripts as much as the words on screen (those have their own guards,
 * which also know about entities and escapes). Write the sentence with a
 * comma, a colon, brackets or a full stop instead.
 *
 * A file may hold the character only because it works with it: a parser
 * that reads it from someone else's text, a fixture of such text, or a guard
 * that looks for it. Each such file is named below with its reason, and a
 * name that no longer holds one fails too.
 */

const DASH = String.fromCharCode(0x2014);

const ROOTS = ['src', 'e2e', 'scripts', 'website/src', 'infrastructure'];

/** Folders that hold other people's code or files a tool writes. */
const SKIPPED_DIRS = new Set(['node_modules', '.next', '.wrangler', 'generated', 'dist', 'out']);

/** Code, styles and scripts. Dictionaries and pages are read by the guards for words. */
const READ = /\.(ts|tsx|js|jsx|cjs|mjs|sh|css|toml|sql|ya?ml|service|conf)$/;

const ALLOWED: Record<string, string> = {
  'src/__tests__/shared-ui-guards.test.ts': 'the guard for words on screen, with samples of what it finds',
  'src/__tests__/source-guards.ts': 'the table of entities the guards decode',
  'src/i18n/__tests__/no-em-dash.test.ts': 'the guard for the dictionaries',
  'src/app/(remote)/remote/components/__tests__/chore-form-copy.test.ts': 'asserts a sentence holds none',
  'src/lib/__tests__/docs-schema.test.ts': 'asserts the generated docs hold none',
  'src/lib/__tests__/starter-chores.test.ts': 'asserts the starter chores hold none',
  'src/lib/__tests__/shared-state-template.test.ts': 'a sample of text a household may type',
  'src/lib/timetable-import.ts': 'reads timetables other programs write with one',
  'src/lib/meal-week-cell.ts': 'reads meal names typed with one',
  'src/lib/news/sanitize.ts': 'cleans headlines that arrive with one',
  'src/lib/news/__tests__/sanitize.test.ts': 'a headline as a feed sends it',
};

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (READ.test(name)) out.push(full);
  }
  return out;
}

describe('em-dashes in committed code', () => {
  const root = process.cwd();
  const holding = new Map<string, number[]>();
  for (const base of ROOTS) {
    for (const file of files(path.join(root, base))) {
      const rel = path.relative(root, file).split(path.sep).join('/');
      if (rel === 'src/__tests__/em-dash-everywhere-guard.test.ts') continue;
      const lines = readFileSync(file, 'utf8').split('\n').flatMap((text, i) => (text.includes(DASH) ? [i + 1] : []));
      if (lines.length > 0) holding.set(rel, lines);
    }
  }

  it('holds none outside the files that work with the character', () => {
    const hits = [...holding].filter(([file]) => !(file in ALLOWED)).map(([file, lines]) => `${file}:${lines.join(',')}`);
    expect(hits, 'Write the sentence with a comma, a colon, brackets or a full stop').toEqual([]);
  });

  it('names no file that has stopped holding one', () => {
    expect(Object.keys(ALLOWED).filter((file) => !holding.has(file))).toEqual([]);
  });
});

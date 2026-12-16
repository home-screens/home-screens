import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import { applyAllowances, describeHits, type GuardAllowance, type GuardHit } from './source-guards';

/**
 * Committed text explains itself. Working notes (plans, audits, mockups) are
 * never committed, so a comment that points at one by number, by decision
 * code or by file path sends the reader to something they cannot open. Say
 * the rule the pointer stood for, or drop it.
 *
 * This reads comments and strings alike, in code, tests, scripts and docs.
 */

const ROOTS = ['src', 'e2e', 'scripts', 'website/src', 'infrastructure'];

/** Folders that hold other people's code or files a tool writes. */
const SKIPPED_DIRS = new Set(['node_modules', '.next', '.wrangler', 'generated', 'dist', 'out']);

/** Files a tool writes, and this file, whose samples are the very text it looks for. */
const SKIPPED_FILES = new Set(['package-lock.json', 'plan-reference-guard.test.ts']);

/** Pictures, fonts, sound and archives: nothing to read. */
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|svgz|woff2?|ttf|otf|eot|mp3|mp4|mov|webm|wav|ogg|pdf|zip|gz|tgz|tar|bin|img|wasm)$/i;

/** Larger than any hand-written file here; a bundle or a data dump. */
const MAX_BYTES = 2 * 1024 * 1024;

interface Rule {
  name: string;
  pattern: RegExp;
}

const RULES: Rule[] = [
  { name: 'a path into the working notes', pattern: /\.claude\/(plans(-finished)?|mockups)\b/g },
  { name: 'a plan by number', pattern: /\bplans? #?\d+/gi },
  { name: 'an audit or review by number', pattern: /\b(audit|review) #?\d+\b/gi },
  { name: 'an item of an audit, review or plan', pattern: /\b(audit|review|plan|finding)('s)? (items?|findings?) #?\d+/gi },
  { name: 'an item by number', pattern: /\b(items?|findings?) #?\d+[a-z]? (of|from|in) the (audit|review|plan)/gi },
  { name: 'a decision by its code', pattern: /\bdecision [A-Z]\d+\b/g },
  // After a space, as prose writes it; `toBe(T0)` is a call, not a code.
  { name: 'a decision code in brackets', pattern: /(?<=\s)\([A-Z]\d{1,2}(\)|: )/g },
  { name: 'a mockup variant by letter', pattern: /\b[Vv]ariant [A-Z]\b/g },
  { name: 'an audit by name', pattern: /\b(usability|tech[- ]debt|security|performance|docs) audit\b/gi },
];

const ALLOWED: GuardAllowance[] = [
  {
    file: 'src/app/(remote)/remote/components/__tests__/phone-primitives.test.tsx',
    match: 'Plan 3',
    reason: 'The label of a made-up tab in a test of the phone tab strip, not a working note.',
  },
  {
    file: 'src/lib/__tests__/timetable-import.test.ts',
    match: '(R12)',
    reason: 'A room number in a sample school timetable, the text the importer has to read.',
  },
  {
    file: 'src/lib/photo-sources/art-collection.json',
    match: '(F2)',
    reason: "A painting's catalogue number, part of its file name at the museum.",
  },
];

function textFiles(roots: string[]): string[] {
  const repo = process.cwd();
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) return SKIPPED_DIRS.has(name) ? [] : walk(full);
      if (SKIPPED_FILES.has(name) || BINARY.test(name) || stat.size > MAX_BYTES) return [];
      return [full];
    });
  return roots.flatMap((root) => walk(path.join(repo, root))).map((full) => path.relative(repo, full)).sort();
}

function hitsIn(file: string, source: string): Array<GuardHit & { rule: string }> {
  // A file with a NUL in it is not text, whatever it is called.
  if (source.includes('\0')) return [];
  const lines = source.split('\n');
  return lines.flatMap((text, index) =>
    RULES.flatMap((rule) =>
      [...text.matchAll(rule.pattern)].map((m) => ({ file, line: index + 1, text: m[0], rule: rule.name })),
    ),
  );
}

describe('pointers to working notes in committed text', () => {
  const files = textFiles(ROOTS);

  it('are written out as the rule they stand for', () => {
    const hits = files.flatMap((file) => hitsIn(file, readFileSync(path.join(process.cwd(), file), 'utf8')));
    const { offenders, stale } = applyAllowances(hits, ALLOWED);
    expect(
      offenders,
      `Plans, audits and mockups are not committed, so nobody can follow these. Say what the rule is in plain words, or drop the pointer.\n${describeHits(offenders)}`,
    ).toEqual([]);
    expect(stale, 'These allowances no longer allow anything; remove them.').toEqual([]);
    // Reads every text file in the repo, which a busy CI runner cannot always do in the default 5 s.
  }, 30_000);

  it('still reads every kind of committed text', () => {
    expect(files.length).toBeGreaterThan(2000);
    for (const sample of ['src/lib/iso-date.ts', 'e2e/helpers/api.ts', 'scripts/upgrade.sh', 'src/components/modules/CLAUDE.md', 'website/src/lib/hub-return.ts', 'infrastructure/telemetry-worker/worker.ts']) {
      expect(files, sample).toContain(sample);
    }
    expect(files.some((file) => file.includes('node_modules'))).toBe(false);
  });

  it('finds each kind of pointer and leaves ordinary words alone', () => {
    const found = (text: string) => hitsIn('src/lib/sample.ts', text).map((h) => h.rule);
    const dot = '.';
    expect(found(`// see ${dot}claude/mockups/frame.html`)).toEqual(['a path into the working notes']);
    expect(found(`// see ${dot}claude/plans/12-notes.md`)).toEqual(['a path into the working notes']);
    expect(found("// moves by the same amount (plan 288's rule)")).toEqual(['a plan by number']);
    expect(found('// hides itself (audit 39 item 75)')).toEqual(['an audit or review by number']);
    expect(found('// the numeral fill (audit items 3, 3b, 4)')).toEqual(['an item of an audit, review or plan']);
    expect(found('// item 4 of the review')).toEqual(['an item by number']);
    expect(found('// nothing is shown (decision A8)')).toEqual(['a decision by its code']);
    expect(found('// turned on (S9: the module can say no)')).toEqual(['a decision code in brackets']);
    expect(found('// stale for 5 seconds (B2) and')).toEqual(['a decision code in brackets']);
    expect(found('// Variant B of the approved mockup')).toEqual(['a mockup variant by letter']);
    expect(found('// items from the usability audit')).toEqual(['an audit by name']);

    expect(found('// the meal plan holds 3 dinners')).toEqual([]);
    expect(found('// matches the mockup')).toEqual([]);
    expect(found('// its PKCE challenge (S256)')).toEqual([]);
    expect(found('// the audit log keeps 50 lines')).toEqual([]);
    expect(found('// a variant of the same rule')).toEqual([]);
    expect(found("const [a, b] = key.split(':');")).toEqual([]);
    expect(found('expect(s.stepStartedAt).toBe(T0);')).toEqual([]);
  });
});

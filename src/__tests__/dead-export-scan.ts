import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import path from 'path';
import ts from 'typescript';

/**
 * Finds code nothing runs: a source file that only tests import, and an
 * exported function or const that no other source file uses. It reads the
 * import and export lines of every file once and follows them by name; it
 * does not type-check, so the whole walk takes a second or two.
 *
 * What counts as a user: any file that is not a test, under `src/`,
 * `scripts/` or `e2e/`, plus the config files at the top of the repo. The
 * pages and routes under `src/app`, `src/proxy.ts` and the instrumentation
 * files are where Next starts, so whatever they import is in use. A file's
 * own use of its export is not a user (the `export` is then not needed), and
 * neither is a test.
 */

/** Folders whose files and exports are checked. */
export const CHECKED_ROOTS = ['src/lib', 'src/components', 'src/hooks', 'src/stores', 'src/i18n'];

/** Folders and files whose imports count as use. */
const USER_ROOTS = ['src', 'scripts', 'e2e', 'next.config.mjs', 'playwright.config.ts', 'vitest.config.ts', 'eslint.config.mjs'];

const CODE_FILE = /\.(ts|tsx|mts|mjs|cjs|js)$/;
const SKIPPED_DIRS = new Set(['node_modules', 'translations', '.next']);
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '/index.ts', '/index.tsx'];

export function isTestFile(file: string): boolean {
  return /(^|\/)__tests__\//.test(file) || /\.test\.[cm]?[tj]sx?$/.test(file) || /(^|\/)test-utils\.tsx?$/.test(file);
}

/** One dead thing: `name` is the export, or absent when the whole file is dead. */
export interface DeadExport {
  file: string;
  name?: string;
  line: number;
}

interface NamedUse {
  spec: string;
  name: string;
}

interface FileFacts {
  /** Exported functions and consts declared here, by exported name, with their line. */
  declared: Map<string, number>;
  /** Every name exported from here whatever its kind, so a type is never looked for further down a barrel. */
  exportedNames: Set<string>;
  /** `export { a as b } from './x'`, and an imported binding exported again: exported name to where it comes from. */
  forwarded: Map<string, NamedUse>;
  /** `export * from './x'`. */
  starForwards: string[];
  /** Every module this file names in any way. */
  edges: Set<string>;
  /** `import { a } from './x'` and `import a from './x'` (as `default`). */
  namedUses: NamedUse[];
  /** `import * as x`, `import('./x')`, `require('./x')`: any export may be reached, so the file's own words decide. */
  wholeUses: Set<string>;
  text: string;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function bindingNames(name: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : bindingNames(el.name)));
}

const DYNAMIC_IMPORT = /\b(?:import|require)\s*\(/;

function readFacts(file: string, text: string): FileFacts {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : undefined);
  const facts: FileFacts = {
    declared: new Map(), exportedNames: new Set(), forwarded: new Map(), starForwards: [],
    edges: new Set(), namedUses: [], wholeUses: new Set(), text,
  };
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  /** Functions and consts declared at the top of the file, exported or not, for `export { a }` further down. */
  const localValues = new Map<string, number>();
  const importedBindings = new Map<string, NamedUse>();
  const exportedLocals: Array<{ local: string; exported: string }> = [];

  for (const node of sf.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      facts.edges.add(spec);
      const clause = node.importClause;
      if (!clause) continue;
      if (clause.name) {
        facts.namedUses.push({ spec, name: 'default' });
        importedBindings.set(clause.name.text, { spec, name: 'default' });
      }
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) facts.wholeUses.add(spec);
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          const use = { spec, name: (el.propertyName ?? el.name).text };
          facts.namedUses.push(use);
          importedBindings.set(el.name.text, use);
        }
      }
    } else if (ts.isExportDeclaration(node)) {
      const spec = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
      if (spec) facts.edges.add(spec);
      if (!node.exportClause) {
        if (spec) facts.starForwards.push(spec);
      } else if (ts.isNamespaceExport(node.exportClause)) {
        facts.exportedNames.add(node.exportClause.name.text);
        if (spec) facts.wholeUses.add(spec);
      } else {
        for (const el of node.exportClause.elements) {
          const local = (el.propertyName ?? el.name).text;
          facts.exportedNames.add(el.name.text);
          if (spec) facts.forwarded.set(el.name.text, { spec, name: local });
          else exportedLocals.push({ local, exported: el.name.text });
        }
      }
    } else if (ts.isExportAssignment(node)) {
      facts.exportedNames.add('default');
      if (ts.isIdentifier(node.expression)) exportedLocals.push({ local: node.expression.text, exported: 'default' });
      else facts.declared.set('default', lineOf(node));
    } else if (ts.isFunctionDeclaration(node)) {
      const exported = hasModifier(node, ts.SyntaxKind.ExportKeyword);
      const name = hasModifier(node, ts.SyntaxKind.DefaultKeyword) ? 'default' : node.name?.text;
      if (node.name && !localValues.has(node.name.text)) localValues.set(node.name.text, lineOf(node));
      if (exported && name) {
        facts.exportedNames.add(name);
        if (!facts.declared.has(name)) facts.declared.set(name, lineOf(node));
      }
    } else if (ts.isVariableStatement(node)) {
      const exported = hasModifier(node, ts.SyntaxKind.ExportKeyword);
      for (const decl of node.declarationList.declarations) {
        for (const id of bindingNames(decl.name)) {
          localValues.set(id.text, lineOf(decl));
          if (exported) {
            facts.exportedNames.add(id.text);
            facts.declared.set(id.text, lineOf(decl));
          }
        }
      }
    } else if (
      (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node))
      && hasModifier(node, ts.SyntaxKind.ExportKeyword)
    ) {
      facts.exportedNames.add(hasModifier(node, ts.SyntaxKind.DefaultKeyword) ? 'default' : node.name?.text ?? 'default');
    }
  }

  for (const { local, exported } of exportedLocals) {
    const line = localValues.get(local);
    const from = importedBindings.get(local);
    if (line !== undefined) facts.declared.set(exported, line);
    else if (from) facts.forwarded.set(exported, from);
  }

  if (DYNAMIC_IMPORT.test(text)) {
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node)
        && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
        && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])
      ) {
        facts.edges.add(node.arguments[0].text);
        facts.wholeUses.add(node.arguments[0].text);
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        facts.edges.add(node.argument.literal.text);
        facts.wholeUses.add(node.argument.literal.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return facts;
}

function walk(repo: string, root: string): string[] {
  const full = path.join(repo, root);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [root];
  return readdirSync(full).flatMap((name) => {
    if (SKIPPED_DIRS.has(name)) return [];
    const child = `${root}/${name}`;
    if (statSync(path.join(repo, child)).isDirectory()) return walk(repo, child);
    return CODE_FILE.test(name) ? [child] : [];
  });
}

/**
 * Everything dead under the checked folders. `files` stands in for the repo
 * in a test: repo-relative path to contents. `testsCount` lets a test be a
 * user too, which tells "only its tests use it" from "nothing uses it".
 */
export function findDeadExports({ files, testsCount = false }: { files?: Map<string, string>; testsCount?: boolean } = {}): DeadExport[] {
  const repo = process.cwd();
  const isUser = (file: string) => testsCount || !isTestFile(file);
  const sources = files ?? new Map(
    USER_ROOTS.flatMap((root) => walk(repo, root))
      .filter(isUser)
      .map((file) => [file, readFileSync(path.join(repo, file), 'utf8')] as const),
  );
  const facts = new Map<string, FileFacts>();
  for (const [file, text] of sources) if (isUser(file)) facts.set(file, readFacts(file, text));

  const resolve = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`;
    else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    else return null;
    for (const suffix of RESOLVE_SUFFIXES) if (facts.has(base + suffix)) return base + suffix;
    // `./thing.js` written for a `thing.ts` beside it.
    const bare = base.replace(/\.[cm]?js$/, '');
    if (bare !== base) for (const suffix of ['.ts', '.tsx', '.mts']) if (facts.has(bare + suffix)) return bare + suffix;
    return null;
  };

  const imported = new Set<string>();
  const used = new Set<string>();
  const seenWhole = new Set<string>();
  const words = new Map<string, Set<string>>();
  const wordsOf = (file: string) => {
    let set = words.get(file);
    if (!set) words.set(file, (set = new Set(facts.get(file)!.text.match(/[A-Za-z_$][\w$]*/g) ?? [])));
    return set;
  };

  const markName = (file: string, name: string, trail: Set<string>): void => {
    const key = `${file}#${name}`;
    if (trail.has(key)) return;
    trail.add(key);
    const target = facts.get(file)!;
    if (target.declared.has(name)) used.add(key);
    const forward = target.forwarded.get(name);
    if (forward) {
      const next = resolve(file, forward.spec);
      if (next) markName(next, forward.name, trail);
    } else if (!target.exportedNames.has(name) && name !== 'default') {
      for (const spec of target.starForwards) {
        const next = resolve(file, spec);
        if (next) markName(next, name, trail);
      }
    }
  };

  /** `user` holds the whole of `file`: each export whose name `user` writes somewhere is taken as used. */
  const markWhole = (user: string, file: string): void => {
    const key = `${user}>${file}`;
    if (seenWhole.has(key)) return;
    seenWhole.add(key);
    const target = facts.get(file)!;
    const mentioned = wordsOf(user);
    for (const name of [...target.declared.keys(), ...target.forwarded.keys()]) {
      if (name === 'default' || mentioned.has(name)) markName(file, name, new Set());
    }
    for (const spec of target.starForwards) {
      const next = resolve(file, spec);
      if (next) markWhole(user, next);
    }
  };

  for (const [user, own] of facts) {
    for (const spec of own.edges) {
      const target = resolve(user, spec);
      if (target && target !== user) imported.add(target);
    }
    for (const { spec, name } of own.namedUses) {
      const target = resolve(user, spec);
      if (target && target !== user) markName(target, name, new Set());
    }
    for (const spec of own.wholeUses) {
      const target = resolve(user, spec);
      if (target && target !== user) markWhole(user, target);
    }
  }

  const dead: DeadExport[] = [];
  for (const [file, own] of facts) {
    if (!CHECKED_ROOTS.some((root) => file.startsWith(`${root}/`)) || file.endsWith('.d.ts') || isTestFile(file)) continue;
    if (!imported.has(file)) {
      dead.push({ file, line: 1 });
      continue;
    }
    for (const [name, line] of own.declared) if (!used.has(`${file}#${name}`)) dead.push({ file, name, line });
  }
  return dead.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

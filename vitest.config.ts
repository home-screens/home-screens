import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    // Left alone, vitest takes every core but one, and two runs at once (a
    // second worktree, another session) bring the machine to a stop. Half
    // leaves room for both. CI has its machine to itself.
    maxWorkers: process.env.CI ? undefined : '50%',
    // Keeps transformed files on disk between runs (under node_modules), which
    // saves about a sixth of the CPU of a run. CI starts with none to reuse.
    // `npx vitest --clearCache` empties it.
    experimental: { fsModuleCache: !process.env.CI },
    // Sandbox every test file's cwd so nothing can write to the real data/
    // directory (see vitest.setup.ts for why per-test overrides fall short).
    setupFiles: ['./vitest.setup.ts'],
    // Gives the run one temp folder for those sandboxes and removes it when
    // the run ends, so they do not pile up until the next restart.
    globalSetup: ['./vitest.global-setup.ts'],
    // `**/e2e/**` catches both the source e2e/ dir and the copy that `next build`
    // places under .next/standalone/; `.next/**` keeps all build output out.
    // `.claude/**` is a local scratch directory that can hold Playwright specs
    // vitest must not try to run.
    exclude: [
      '.worktrees/**',
      '**/node_modules/**',
      '**/e2e/**',
      '.next/**',
      '.claude/**',
    ],
    // The shell-script tests run real bash against stub commands written fresh
    // into a temp folder per test. Each new executable is scanned by macOS on
    // its first run, so a test that takes 1-3s alone ran past the 5s default
    // with lint, types and the production build running beside it.
    // They get the time their own spawn timeouts already allow; unit tests
    // keep the default, so a slow one still shows up.
    projects: [
      { extends: true, test: { name: 'unit', exclude: ['scripts/**'] } },
      {
        extends: true,
        test: { name: 'scripts', include: ['scripts/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: [
        'src/**/__tests__/**',
        'src/**/test-utils.ts',
        'src/types/**',
      ],
    },
  },
});

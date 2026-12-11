import { settleFamilyMigration } from './family-data';
import { settleMealMigration } from './meal-data';
import { settleTodoMigration } from './todo-data';

/**
 * A host migration that moves data between files, so it cannot be a config
 * migration step and runs on the first use of its store instead.
 */
export interface LazyMigration {
  /** The store that owns it, relative to the repository root. */
  file: string;
  /** The line the update log shows once it has settled. */
  settledLine: string;
  /** Finish it now. Throws when it could not, so the update stops. */
  settle: () => Promise<void>;
}

/**
 * Every lazy host migration, in the order the update step settles them.
 *
 * A store that gains one exports a `settle...Migration` function and adds it
 * here; a test refuses an exported settle function that this list leaves out.
 * When each is settled and when they can be deleted is in
 * src/lib/migrations/CLAUDE.md.
 */
export const LAZY_MIGRATIONS: readonly LazyMigration[] = [
  { file: 'src/lib/family-data.ts', settledLine: 'Family data is up to date', settle: settleFamilyMigration },
  { file: 'src/lib/todo-data.ts', settledLine: 'To-do lists are up to date', settle: () => settleTodoMigration({ mustFinish: true }) },
  { file: 'src/lib/meal-data.ts', settledLine: 'Meal data is up to date', settle: settleMealMigration },
];

/**
 * Settle every lazy migration, one after another, reporting each as it
 * lands. The first failure stops the walk and is thrown to the caller.
 */
export async function settleLazyMigrations(report: (line: string) => void): Promise<void> {
  for (const migration of LAZY_MIGRATIONS) {
    await migration.settle();
    report(migration.settledLine);
  }
}

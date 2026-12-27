import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Forget the meals typed before, in the sandbox's own `meals.json`. The hub
 * remembers them across plan writes on purpose, so an earlier test in the same
 * worker would otherwise leave its words in the picker.
 */
export function clearTypedMeals(sandboxDir: string): void {
  const file = path.join(sandboxDir, 'data', 'meals.json');
  const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  delete data.typedMeals;
  writeFileSync(file, JSON.stringify(data, null, 2));
}

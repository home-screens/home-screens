import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const MODULES = path.join(process.cwd(), 'src/components/modules');

describe('big meal names on tight lines', () => {
  // Nothing here lays text out, so this holds the pairing instead: a name cut
  // to its lines at a line height this small slices its tails off without it.
  it.each([
    'fullscreen-meal-planner/MenuBoardView.tsx',
    'fullscreen-meal-planner/NextMealView.tsx',
    'fullscreen-meal-planner/TodayView.tsx',
    'shared/RecipeSheet.tsx',
  ])('%s gives the letters room inside the cut', (file) => {
    const source = readFileSync(path.join(MODULES, file), 'utf-8');
    const tight = source.split(/lineHeight: 1\.0\d/).slice(1).filter((after) => /clampLines|WebkitLineClamp/.test(after.slice(0, 400)));
    expect(tight.length).toBeGreaterThan(0);
    for (const after of tight) expect(after.slice(0, 500)).toContain('...TIGHT_NAME_ROOM');
  });
});

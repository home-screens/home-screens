import { describe, it, expect } from 'vitest';
import type { DisplayNode } from '@/types/config';
import { isOneWallHome } from '../one-wall-home';

const display = (id: string) => ({ id, name: id, screens: [] }) as unknown as DisplayNode;

describe('isOneWallHome', () => {
  it('is a home with no displays of its own', () => {
    expect(isOneWallHome(undefined)).toBe(true);
    expect(isOneWallHome(null)).toBe(true);
    expect(isOneWallHome([])).toBe(true);
  });

  it('is not a home whose list keeps only the main display after another was deleted', () => {
    expect(isOneWallHome([display('main')])).toBe(false);
  });

  it('is not a home with several displays', () => {
    expect(isOneWallHome([display('main'), display('kitchen')])).toBe(false);
  });
});

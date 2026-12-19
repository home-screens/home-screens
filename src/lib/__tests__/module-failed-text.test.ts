import { describe, it, expect } from 'vitest';
import { moduleFailedText } from '@/lib/module-registry';
import type { ModuleType } from '@/types/config';
import type { TranslateFn } from '@/i18n/types';

const t = ((key: string, vars?: Record<string, string | number>) => (vars?.name ? `${key}:${vars.name}` : key)) as TranslateFn;

describe('moduleFailedText', () => {
  it('keeps the plain line for a built-in card', () => {
    expect(moduleFailedText('clock', t, 'wall')).toBe('common.moduleFailed');
    expect(moduleFailedText('clock', t, 'editor')).toBe('common.moduleFailed');
  });

  it('names a plugin, and tells the editor what to do about it', () => {
    const plugin = 'plugin:weather-buddy' as ModuleType;
    expect(moduleFailedText(plugin, t, 'wall')).toBe('common.pluginFailed:weather-buddy');
    expect(moduleFailedText(plugin, t, 'editor')).toBe('common.pluginFailedEditor:weather-buddy');
  });
});

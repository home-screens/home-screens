import type { ModuleType } from '@/types/config';
import type { SecretKey } from '@/lib/secrets';
import type { TemplateMeta } from '@/lib/templates';

/**
 * The cards in the ready-made templates that show nothing until a key from
 * another service is saved, the keys any one of which is enough, and the
 * editor words that say so. A template that brings one of them says it on its
 * tile, before it is picked, while that key is still missing.
 */
const MODULE_KEY_NEEDS: Partial<Record<ModuleType, { anyOf: readonly SecretKey[]; textKey: string }>> = {
  traffic: { anyOf: ['google_maps_key', 'tomtom_key'], textKey: 'templatePicker.needs.traffic' },
  todoist: { anyOf: ['todoist_token'], textKey: 'templatePicker.needs.todoist' },
};

export interface TemplateKeyNeed {
  module: ModuleType;
  textKey: string;
}

/**
 * What a template still needs before every card in it works, given which
 * keys are saved (`/api/secrets` status). Empty once they are.
 */
export function templateKeyNeeds(template: Pick<TemplateMeta, 'moduleTypes'>, saved: Readonly<Record<string, boolean>>): TemplateKeyNeed[] {
  const needs: TemplateKeyNeed[] = [];
  for (const type of new Set(template.moduleTypes)) {
    const need = MODULE_KEY_NEEDS[type];
    if (need && !need.anyOf.some((key) => saved[key])) needs.push({ module: type, textKey: need.textKey });
  }
  return needs;
}

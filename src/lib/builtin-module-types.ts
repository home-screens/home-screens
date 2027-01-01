/**
 * The built-in module types as a list the code can walk. Data only, safe in
 * the browser: the config check reads it on the hub and the module manifest
 * reads it on every surface.
 */
import type { BuiltinModuleType } from '@/types/config';

// Exhaustive record over BuiltinModuleType; TS errors if the union grows
// without adding the matching key, so this set stays aligned automatically.
const BUILTIN_MODULE_TYPE_MAP: Record<BuiltinModuleType, true> = {
  'clock': true, 'calendar': true, 'weather': true, 'countdown': true,
  'dad-joke': true, 'text': true, 'image': true, 'video': true, 'quote': true,
  'todo': true, 'notes': true, 'sticky-note': true, 'greeting': true, 'news': true,
  'stock-ticker': true, 'crypto': true, 'word-of-day': true, 'history': true,
  'moon-phase': true, 'sunrise-sunset': true, 'photo-slideshow': true,
  'qr-code': true, 'year-progress': true, 'traffic': true, 'sports': true,
  'air-quality': true, 'todoist': true, 'rain-map': true, 'multi-month': true,
  'garbage-day': true, 'standings': true, 'affirmations': true, 'date': true,
  'display-control': true, 'meal-planner': true, 'iframe': true,
  'quick-timer': true, 'system-health': true,
  'icon': true, 'shape': true,
  'chore-chart': true, 'timetable': true,
  'fullscreen-calendar': true, 'fullscreen-chore-chart': true,
  'fullscreen-meal-planner': true, 'fullscreen-photo': true,
  'fullscreen-weather': true, 'fullscreen-news': true,
};
/** Every built-in module type, as plain strings. */
export const BUILTIN_MODULE_TYPES: ReadonlySet<string> = new Set(Object.keys(BUILTIN_MODULE_TYPE_MAP));

export function isBuiltinModuleType(type: unknown): type is BuiltinModuleType {
  return typeof type === 'string' && BUILTIN_MODULE_TYPES.has(type);
}

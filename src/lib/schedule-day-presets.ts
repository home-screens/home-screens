/**
 * The sets of days nearly every schedule uses, offered as one-click chips
 * above the week strip. `id` is also the word key under
 * `scheduleEditor.summary` that the schedule's own summary uses for the same
 * days, so a chip and the sentence under it can never name them differently.
 * `days: null` is every day, which a schedule stores as no days at all.
 */
export const DAY_PRESETS = [
  { id: 'everyDay', days: null },
  { id: 'weekdays', days: [1, 2, 3, 4, 5] },
  { id: 'weekends', days: [0, 6] },
] as const satisfies ReadonlyArray<{ id: string; days: readonly number[] | null }>;

export type DayPresetId = (typeof DAY_PRESETS)[number]['id'];

/** The preset these days are, in any order, or null for any other set. */
export function matchingDayPreset(daysOfWeek: readonly number[] | undefined): DayPresetId | null {
  const picked = new Set(daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6]);
  if (picked.size === 7) return 'everyDay';
  for (const preset of DAY_PRESETS) {
    if (preset.days && preset.days.length === picked.size && preset.days.every((d) => picked.has(d))) return preset.id;
  }
  return null;
}

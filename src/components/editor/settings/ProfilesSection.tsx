'use client';

import { useState } from 'react';
import { useDebouncedSave } from '@/hooks/useDebouncedSave';
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { useEditorStore } from '@/stores/editor-store';
import { getDisplayProfiles, getActiveProfileId } from '@/lib/display-filter';
import Button from '@/components/ui/Button';
import { useTranslate } from '@/i18n';
import { dragEndIndices, useSortableSensors } from '@/hooks/useDndSensors';
import SortableProfileCard from './SortableProfileCard';
import { logger } from '@/lib/logger';
import { SETTINGS_INPUT_CLASS } from '@/components/ui/input-classes';
import { SettingsSectionHeading } from '@/components/editor/settings/shared/SettingsPanel';
import FieldHint from '@/components/ui/FieldHint';
import Link from 'next/link';

const log = logger('profiles');

/* ─── Main section ───────────────────────────── */

interface ProfilesSectionProps {
  /** When rendered as an Automation-page tab, the parent owns the shared
   *  display picker and the active tab already names the section: suppress
   *  this section's own picker and heading (the description still renders). */
  embedded?: boolean;
}

export default function ProfilesSection({ embedded = false }: ProfilesSectionProps) {
  const t = useTranslate('editor');
  const { config, selectedDisplayId, setSelectedDisplay, addProfile, reorderProfiles, setActiveProfile, saveConfig } = useEditorStore();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  /** The profile whose name field should open on its next render. */
  const [pendingRenameId, setPendingRenameId] = useState<string | null>(null);

  const sensors = useSortableSensors();

  // Auto-save the slice of config this section can mutate. `config.profiles`
  // is the shared pool, `config.displays` covers per-display owned profiles
  // (the actual storage target in multi-display installs), and
  // `config.settings.activeProfile` is the global active field. Debounced
  // 500ms so rapid drag reorders or schedule-day toggles collapse into a
  // single PUT. Replaces the old explicit "Save Profiles" button.
  useDebouncedSave({
    values: [config?.profiles, config?.displays, config?.settings.activeProfile],
    debounceMs: 500,
    // See the matching note in RulesSection: switching `?panel=` tabs unmounts
    // this section, and without a flush an edit inside the debounce window is
    // cancelled rather than saved.
    flushOnUnmount: true,
    save: () => saveConfig(),
    onError: (err) => log.error('Profile auto-save failed:', err),
  });

  if (!config) return null;

  // Profiles are per-display in multi-display mode. The data model
  // can't support a "shared definitions with per-display active picker"
  // split:
  // every profile references screen IDs, and screens are owned per-
  // display, so a profile only has meaning in the context of one
  // display's screen list. `addDisplay`'s bootstrap reflects this: it
  // copies `config.profiles` onto `display.profiles` for every new
  // display, after which the global pool is vestigial.
  //
  // So this page follows the editor's `selectedDisplayId` and edits
  // whichever display the user is currently working on. Single-display
  // installs see no change because `selectedDisplayId` is null and the
  // helpers fall through to `config.profiles` / `config.screens`.
  // The store's profile actions (`addProfile` etc.) already consult
  // `selectedDisplayId` via `resolveProfileTarget`, so reads and writes
  // stay in sync.
  const activeDisplay = selectedDisplayId
    ? config.displays?.find((d) => d.id === selectedDisplayId) ?? null
    : null;
  const profiles = activeDisplay
    ? getDisplayProfiles(activeDisplay, config.profiles)
    : config.profiles ?? [];
  const activeProfileId = getActiveProfileId(config, selectedDisplayId);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // A new profile arrives with its name field already open. It used to land
  // as a collapsed row called "Profile 2", which said nothing about what it
  // was for and needed a second, separate click to rename.
  const handleAdd = () => {
    const before = new Set(profiles.map((p) => p.id));
    addProfile(t('settings.profilesPage.newProfileName', { number: profiles.length + 1 }));
    const live = useEditorStore.getState();
    const liveDisplay = live.selectedDisplayId
      ? live.config?.displays?.find((d) => d.id === live.selectedDisplayId) ?? null
      : null;
    const nextProfiles = liveDisplay
      ? getDisplayProfiles(liveDisplay, live.config?.profiles)
      : live.config?.profiles ?? [];
    const added = nextProfiles.find((p) => !before.has(p.id));
    if (added) {
      setPendingRenameId(added.id);
      setExpandedIds((prev) => new Set(prev).add(added.id));
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const move = dragEndIndices(event, profiles.map((p) => p.id));
    if (move) reorderProfiles(move.from, move.to);
  };

  // Display picker for multi-display installs. Profiles are per-display
  // because they reference per-display screens, so the page needs an
  // explicit "which display am I editing?" affordance: without it the
  // user would have to switch displays in the canvas first, then come
  // back to the settings page, which is a confusing workflow. Hidden
  // in single-display
  // mode where there's only one possible answer.
  const allDisplays = config.displays ?? [];
  const isMultiDisplay = allDisplays.length > 0;

  return (
    <section>
      {!embedded && (
        <SettingsSectionHeading>
          {t('settings.profilesPage.heading')}
        </SettingsSectionHeading>
      )}
      <FieldHint className="mb-4">
        {t('settings.profilesPage.description')}{' '}
        <Link href="/editor" className="text-hs-accent hover:underline" data-testid="profiles-open-editor">
          {t('settings.profilesPage.openEditor')}
        </Link>
      </FieldHint>

      {isMultiDisplay && !embedded && (
        <div className="mb-4 rounded-lg border border-hs-accent/20 bg-hs-accent/[0.07] px-3 py-2.5">
          <label className="block">
            <span className="text-[11px] uppercase tracking-wider text-hs-accent-hover font-medium">
              {t('settings.profilesPage.displayPicker.label')}
            </span>
            <select
              value={selectedDisplayId ?? allDisplays[0]?.id ?? ''}
              onChange={(e) => setSelectedDisplay(e.target.value || null)}
              className={`mt-1 block w-full ${SETTINGS_INPUT_CLASS}`}
            >
              {allDisplays.map((d) => (
                <option key={d.id} value={d.id}>
                  {t('settings.profilesPage.displayPicker.optionLabel', { name: d.name, id: d.id })}
                </option>
              ))}
            </select>
            <FieldHint className="mt-1.5">
              {t('settings.profilesPage.displayPicker.help')}
            </FieldHint>
          </label>
        </div>
      )}

      {/* Active profile selector */}
      {profiles.length > 0 && (
        <label className="block mb-4" data-field-id="profiles.activeProfile">
          <span className="text-xs text-hs-text-muted">
            {t('settings.profilesPage.active.label')}
          </span>
          <select
            value={activeProfileId ?? ''}
            onChange={(e) => setActiveProfile(e.target.value || undefined)}
            className={`block w-full ${SETTINGS_INPUT_CLASS} mt-1`}
          >
            <option value="">{t('settings.profilesPage.active.noneOption')}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <FieldHint className="mt-1">
            {t('settings.profilesPage.active.help')}
          </FieldHint>
        </label>
      )}

      {/* Sortable profile list */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={profiles.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          <div className="space-y-2" data-field-id="profiles.list">
            {profiles.map((profile, index) => (
              <SortableProfileCard
                key={profile.id}
                profile={profile}
                index={index}
                isExpanded={expandedIds.has(profile.id)}
                onToggleExpand={() => toggleExpand(profile.id)}
                startRenaming={pendingRenameId === profile.id}
                onRenameHandled={() => setPendingRenameId(null)}
                t={t}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {/* Priority note, below the list it describes rather than above it, and
          present from the first profile onward: the ordering rule used to
          appear only once a second profile existed, which is after the point
          where someone needed to know it. */}
      {profiles.length > 0 && (
        <FieldHint className="mt-2">
          {t('settings.profilesPage.priority.help')}
        </FieldHint>
      )}

      <div className="flex items-center gap-3 mt-4">
        <Button variant="secondary" onClick={handleAdd}>
          {t('settings.profilesPage.addButton')}
        </Button>
        {/* Save button removed: auto-save means every profile mutation
            persists via the useDebouncedSave hook at the top of this
            component. Status feedback lives in the parent settings page's
            header indicator which subscribes to the store's `isSaving` flag. */}
      </div>
    </section>
  );
}

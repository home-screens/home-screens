'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, Sun, Moon, Monitor } from 'lucide-react';
import { useTranslate } from '@/i18n';
import HomeScreensLogo from '@/components/brand/HomeScreensLogo';
import { getThemeChoice, setThemeChoice, type ThemeChoice } from '@/lib/theme';
import { useSettingsSaveFailedText, type SaveStatus } from '@/hooks/useSettingsAutosave';
import { useEditorStore } from '@/stores/editor-store';
import { SaveConflictNotice } from '@/components/editor/SaveStatus';
import Spinner from '@/components/ui/Spinner';
import StatusDot from '@/components/ui/StatusDot';

interface SettingsHeaderProps {
  onBack: () => void;
  /** Local auto-save flag from `useSettingsAutosave` (Defaults pages). */
  saving: boolean;
  saveMessage: SaveStatus;
  /** Store's live save flags, which also cover per-display subtab saves. */
  storeIsSaving: boolean;
  storeSaveError: string | null;
}

export default function SettingsHeader({
  onBack,
  saving,
  saveMessage,
  storeIsSaving,
  storeSaveError,
}: SettingsHeaderProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');

  // Header status indicator: visible whenever a save is in flight or
  // a recently-completed save is still being acknowledged. Replaces
  // the old per-tab Save button now that every settings surface
  // auto-saves. The indicator is presence-only in the steady state,
  // no visual clutter when the user isn't actively editing.
  //
  // The isSaving source-of-truth is the store, not the local `saving`
  // state. This way both the Defaults-page auto-save effect AND the
  // per-display subtab direct-save paths light up the same indicator.
  // Error state falls back to storeSaveError so per-display save
  // failures don't disappear just because local state said "Saved".
  const isActivelySaving = saving || storeIsSaving;
  const hasFailure = saveMessage === 'failed' || !!storeSaveError;
  const hasConflict = useEditorStore((s) => s.saveConflict !== null);
  const failedText = useSettingsSaveFailedText();
  const statusIndicator = hasConflict ? (
    <SaveConflictNotice />
  ) : isActivelySaving ? (
    <span className="text-xs text-hs-text-muted flex items-center gap-1.5">
      <Spinner />
      {tCore('status.saving')}
    </span>
  ) : hasFailure ? (
    <span className="min-w-0 text-xs text-hs-danger flex items-center gap-1.5" data-testid="settings-save-failed">
      <StatusDot tone="danger" size="sm" />
      <span className="max-w-md truncate" title={failedText}>{failedText}</span>
    </span>
  ) : saveMessage === 'saved' ? (
    <span className="text-xs text-hs-success flex items-center gap-1.5">
      <StatusDot tone="success" size="sm" />
      {t('common.saved')}
    </span>
  ) : null;

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-hs-border bg-hs-panel px-4">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-hs-text-muted transition-colors hover:bg-hs-hover hover:text-hs-text-body"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {t('settings.header.backToEditor')}
        </button>
        <div className="h-6 w-px shrink-0 bg-hs-border" aria-hidden="true" />
        <HomeScreensLogo contextLabel={t('settings.header.contextLabel')} markOnlyWhenNarrow />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {statusIndicator}
        <ThemeToggle />
      </div>
    </header>
  );
}

const THEME_CYCLE: ThemeChoice[] = ['dark', 'light', 'system'];
const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const;

function ThemeToggle() {
  const t = useTranslate('editor');
  const [choice, setChoice] = useState<ThemeChoice>('dark');
  useEffect(() => { setChoice(getThemeChoice()); }, []);

  const cycle = () => {
    const next = THEME_CYCLE[(THEME_CYCLE.indexOf(choice) + 1) % THEME_CYCLE.length];
    setChoice(next);
    setThemeChoice(next);
  };

  const Icon = THEME_ICON[choice];
  const label = t(`settings.header.theme.${choice}`);

  return (
    <button
      onClick={cycle}
      className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-hs-text-muted hover:text-hs-text-body hover:bg-hs-hover transition-colors"
      title={t('settings.header.theme.titleFormat', { label })}
    >
      <Icon className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslate } from '@/i18n';
import { useEditorStore } from '@/stores/editor-store';
import Button from '@/components/ui/Button';
import DataSection from '@/components/editor/settings/DataSection';
import { explainsLoadFailure, storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';

/**
 * What the editor and Settings show when the saved setup cannot be loaded at
 * all, in place of a "Loading…" that never ends. The usual cause is a damaged
 * data file, and the way out is a backup, so the backup tools are right here:
 * the Settings page that normally holds them needs the very setup that will
 * not load.
 */
export default function ConfigLoadError() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  // A hub that cannot write its folder, or cannot open its password file,
  // fails to open the setup too, and a backup would not help: say what is
  // really wrong, with no restore tools.
  const found = useStorageProblem();
  const storage = explainsLoadFailure(found) ? found : null;
  const detail = useEditorStore((s) => s.loadError?.detail ?? null);
  const loadConfig = useEditorStore((s) => s.loadConfig);
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    try {
      await loadConfig();
    } finally {
      setRetrying(false);
    }
  };

  // The hub named a problem that kept the setup from opening, and now says
  // it is fine again (the folder was fixed, the password was reset): open
  // the setup again without a click, as the wall's error screen reloads. Left
  // alone, the page would fall back to "a file is damaged, put back a backup"
  // for a problem that has just been put right.
  const hadStorageProblem = useRef(false);
  useEffect(() => {
    if (storage) {
      hadStorageProblem.current = true;
      return;
    }
    if (!hadStorageProblem.current) return;
    hadStorageProblem.current = false;
    void loadConfig();
  }, [storage, loadConfig]);

  return (
    <div className="h-screen overflow-y-auto bg-hs-body" data-testid="config-load-error">
      <div className="mx-auto max-w-3xl px-6 py-10">
        <div role="alert" className="rounded-lg border border-hs-border-strong bg-hs-panel p-5">
          <h1 className="text-lg font-semibold text-hs-text-primary">{t('page.loadError.title')}</h1>
          <p className="mt-2 text-sm text-hs-text-secondary">
            {storage ? storageProblemText(storage, tCore) : t('page.loadError.body')}
          </p>
          {detail && !storage && (
            <p className="mt-3 text-xs text-hs-text-faint" data-testid="config-load-error-detail">
              {t('page.loadError.detailLabel')}: {detail}
            </p>
          )}
          <div className="mt-4">
            <Button variant="primary" onClick={() => void retry()} disabled={retrying}>
              {retrying ? t('page.loadError.retrying') : t('page.loadError.retry')}
            </Button>
          </div>
        </div>
        {!storage && (
          <div className="mt-8">
            <DataSection onSettingsImported={() => {}} />
          </div>
        )}
      </div>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { useTranslate } from '@/i18n';
import { editorFetch } from '@/lib/editor-fetch';
import { MAX_HUB_NAME_LENGTH } from '@/lib/home-name';
import { useEditorStore } from '@/stores/editor-store';
import LabeledInput from '@/components/ui/LabeledInput';

/**
 * What the hub is called on phones and the website, set against the
 * displays it runs, which are listed under it with names of their own. Left
 * empty, the hub goes by its main display's name, shown greyed in the box.
 */
export default function HubNameField() {
  const t = useTranslate('core');
  const own = useEditorStore((s) => s.config?.settings.homeName ?? '');
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const [unnamed, setUnnamed] = useState('');

  useEffect(() => {
    let gone = false;
    editorFetch('/api/hub-name')
      .then((res) => (res.ok ? res.json() : null))
      .then((said) => { if (!gone && typeof said?.unnamed === 'string') setUnnamed(said.unnamed); })
      .catch(() => { /* The box works without the greyed name. */ });
    return () => { gone = true; };
  }, []);

  return (
    <div className="max-w-[480px] mb-6" data-testid="hub-name-field">
      <LabeledInput
        label={t('hubName.label')}
        value={own}
        placeholder={unnamed}
        onChange={(typed) => updateSettings({ homeName: typed.slice(0, MAX_HUB_NAME_LENGTH) || undefined })}
        hint={t('hubName.help')}
      />
    </div>
  );
}

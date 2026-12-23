'use client';

import { useEffect } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { useRouter } from 'next/navigation';
import { editorFetch } from '@/lib/editor-fetch';
import { settingsPath } from '@/lib/settings-route';
import { useUpdateNotification } from '@/hooks/useUpdateNotification';
import { useTranslate } from '@/i18n';
import { parseUpdateChannel } from '@/lib/semver';
import { Download } from 'lucide-react';
import { useUpdateBadgesStore } from '@/stores/update-badges-store';
import Toast from '@/components/ui/Toast';

export default function UpdateAvailableToast() {
  const t = useTranslate('editor');
  const router = useRouter();

  // The switch is for this pop-up only. The check itself always runs, because
  // the badges on Settings show whether or not anyone asked for the pop-up.
  const popupOn = useEditorStore((s) => s.config?.settings?.updateNotification?.enabled ?? false);
  // Before the config is read the channel is unknown, so there is nothing to ask.
  const configLoaded = useEditorStore((s) => s.config != null);
  const channel = useEditorStore((s) => parseUpdateChannel(s.config?.settings?.updateChannel));
  const canSelfUpdate = useEditorStore((s) => s.hostCapabilities.selfUpdate);

  const { shouldShow, updateWaiting, latestVersion, handleDismiss } = useUpdateNotification({
    enabled: configLoaded,
    fetchFn: editorFetch,
    pollIntervalMs: 3_600_000,
    channel,
  });

  // This is the editor's one check for a new version, so it also feeds the
  // badges on Settings and the System row. They outlive a closed toast.
  const setHubUpdateVersion = useUpdateBadgesStore((s) => s.setHubUpdateVersion);
  useEffect(() => {
    setHubUpdateVersion(updateWaiting ? latestVersion : null);
  }, [setHubUpdateVersion, updateWaiting, latestVersion]);

  if (!popupOn || !shouldShow || !latestVersion) return null;

  return (
    <Toast
      tone="warning"
      message={t('updateAvailable.message', { version: latestVersion })}
      action={{
        // Where nothing here can install it, the button only shows the way.
        label: canSelfUpdate ? t('updateAvailable.updateButton') : t('updateAvailable.seeHowButton'),
        icon: canSelfUpdate ? Download : undefined,
        onClick: () => router.push(settingsPath({ kind: 'defaults', page: 'system' })),
      }}
      onDismiss={handleDismiss}
      dismissLabel={t('updateAvailable.dismiss')}
    />
  );
}

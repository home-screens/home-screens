'use client';

import { ChevronDown } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { PHONE_APP_SETTINGS_URL } from '@/lib/phone-app';
import { usePhoneSignIn } from '../phone-sign-in';
import TabHeader, { GearButton } from './TabHeader';

interface HeaderProps {
  isConnected: boolean;
  onSettingsOpen: () => void;
}

export default function StatusBar({ isConnected, onSettingsOpen }: HeaderProps) {
  const t = useTranslate('remote');
  const { oneOfSeveral } = usePhoneSignIn();
  return (
    <header className="px-5 pt-2">
      <TabHeader
        namesHome
        title={oneOfSeveral ? (
          // The app's settings start with the list of them.
          <a
            href={PHONE_APP_SETTINGS_URL}
            aria-label={t('statusBar.switch', { name: oneOfSeveral })}
            data-testid="phone-app-switch"
            className="inline-flex min-h-11 max-w-full items-center gap-1.5"
          >
            <span className="truncate">{oneOfSeveral}</span>
            <ChevronDown size={18} aria-hidden="true" className="shrink-0 text-hs-text-muted" />
          </a>
        ) : t('statusBar.title')}
        leading={(
          <>
            {/* Hub reachability only: a green dot does NOT mean any display is on.
                Display liveness is the hero's job (Offline / last seen). */}
            <span
              title={t(isConnected ? 'statusBar.hubConnected' : 'statusBar.hubDisconnected')}
              className={`w-2 h-2 rounded-full shrink-0 ${
                isConnected
                  ? 'bg-hs-success shadow-[0_0_8px_color-mix(in_srgb,var(--hs-success)_40%,transparent)]'
                  : 'bg-hs-danger shadow-[0_0_8px_color-mix(in_srgb,var(--hs-danger)_40%,transparent)]'
              }`}
            />
            <span className="sr-only">
              {t(isConnected ? 'statusBar.hubConnected' : 'statusBar.hubDisconnected')}
            </span>
          </>
        )}
        actions={<GearButton label={t('statusBar.settingsAriaLabel')} onClick={onSettingsOpen} />}
      />
    </header>
  );
}

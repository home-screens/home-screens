'use client';

import AccordionSection from './AccordionSection';
import PropertyGroup from './PropertyGroup';
import PluginSecretsSection from './PluginSecretsSection';
import PluginAuthSection from './PluginAuthSection';
import PluginAccountSection from './PluginAccountSection';
import { useTranslate } from '@/i18n';
import type { PluginAuth, PluginManifest } from '@/types/plugins';

/**
 * The secret keys the OAuth connection itself needs: its client id and, when
 * the provider issues one, its client secret, and for a password sign-in the
 * username and password. They render beside the connect button rather than
 * in the general secrets list. Garmin signs in with a
 * typed password and declares none.
 */
function getAuthSecretKeys(auth: PluginAuth | undefined): string[] {
  if (auth?.type !== 'oauth2') return [];
  return [auth.secrets.clientId, auth.secrets.clientSecret, auth.secrets.username, auth.secrets.password]
    .filter((k): k is string => Boolean(k));
}

/**
 * The Connection and Secrets accordions of a plugin module: the sign-in with
 * the credentials it needs, then whatever other secrets the manifest declares.
 */
export default function PluginSettingsSections({
  manifest,
  memberId,
  onMemberChange,
}: {
  manifest: PluginManifest;
  /** Whose account this card shows, for a plugin with a sign-in per person. */
  memberId?: string;
  onMemberChange: (memberId: string | undefined) => void;
}) {
  const t = useTranslate('editor');
  const auth = manifest.auth;
  const authSecretKeys = getAuthSecretKeys(auth);
  const declaredSecrets = manifest.secrets ?? [];
  const otherKeys = declaredSecrets.map((s) => s.key).filter((k) => !authSecretKeys.includes(k));

  return (
    <>
      {auth && (
        <AccordionSection title={t('propertyPanel.sections.connection')} defaultOpen>
          {authSecretKeys.length > 0 && (
            <PropertyGroup title={t('propertyPanel.sections.connectionSetup')} accent={2}>
              <div className="space-y-3">
                <PluginSecretsSection pluginId={manifest.id} secrets={declaredSecrets} keyFilter={authSecretKeys} />
              </div>
            </PropertyGroup>
          )}
          <PropertyGroup title={t('propertyPanel.sections.settings')} accent={1}>
            {auth.perPerson
              ? <PluginAccountSection pluginId={manifest.id} auth={auth} memberId={memberId} onMemberChange={onMemberChange} />
              : <PluginAuthSection pluginId={manifest.id} auth={auth} />}
          </PropertyGroup>
        </AccordionSection>
      )}

      {otherKeys.length > 0 && (
        <AccordionSection title={t('propertyPanel.sections.secrets')} defaultOpen={false}>
          <PropertyGroup title={t('propertyPanel.sections.credentials')} accent={2}>
            <div className="space-y-3">
              <PluginSecretsSection pluginId={manifest.id} secrets={declaredSecrets} keyFilter={otherKeys} />
            </div>
          </PropertyGroup>
        </AccordionSection>
      )}
    </>
  );
}

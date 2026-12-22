'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { editorFetch } from '@/lib/editor-fetch';
import LabeledSelect from '@/components/ui/LabeledSelect';
import FieldHint from '@/components/ui/FieldHint';
import PluginAuthSection from './PluginAuthSection';
import { useTranslate } from '@/i18n';
import { settingsPath, settingsPlaceText } from '@/lib/settings-route';
import { logger } from '@/lib/logger';
import type { PluginAuth } from '@/types/plugins';
import type { PluginAccountMember } from '@/lib/plugin-auth-types';

const log = logger('plugin-auth-ui');
const KEY = 'settings.pluginAuth.account';
const FAMILY_PAGE = settingsPath({ kind: 'defaults', page: 'family' });

/** The select's value for the sign-in that belongs to nobody in particular; no saved id is empty. */
const SHARED = '';

/**
 * Whose account a card shows, for a plugin where each person can sign in
 * themselves, and under it the sign-in of whoever is picked. The choice is
 * the card's; the sign-in is the person's, shared by every card set to them.
 */
export default function PluginAccountSection({
  pluginId,
  auth,
  memberId,
  onMemberChange,
}: {
  pluginId: string;
  auth: PluginAuth;
  memberId?: string;
  onMemberChange: (memberId: string | undefined) => void;
}) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const [members, setMembers] = useState<PluginAccountMember[] | null>(null);

  const readMembers = useCallback(async () => {
    try {
      const res = await editorFetch(`/api/plugins/auth/${encodeURIComponent(pluginId)}/status`);
      if (res.ok) setMembers((await res.json()).members ?? []);
    } catch (err) {
      log.debug('Failed to fetch who has signed in:', err);
    }
  }, [pluginId]);

  useEffect(() => { readMembers(); }, [readMembers]);

  if (members === null) return <FieldHint>{t('settings.pluginAuth.loading')}</FieldHint>;

  const picked = members.find((member) => member.id === memberId);
  const gone = memberId !== undefined && !picked;
  const options = [
    { value: SHARED, label: t(`${KEY}.shared`) },
    ...members.map(({ id, name, connected }) => ({
      value: id,
      label: connected ? name : t(`${KEY}.notConnected`, { name }),
    })),
    ...(gone ? [{ value: memberId, label: t('configSections.calendarPeople.peopleFilterStaleMember') }] : []),
  ];

  return (
    <div className="space-y-3">
      <div>
        <LabeledSelect
          label={t(`${KEY}.label`)}
          value={memberId ?? SHARED}
          onChange={(value) => onMemberChange(value === SHARED ? undefined : value)}
          options={options}
        />
        {gone ? (
          <FieldHint tone="warning" className="mt-1">{t(`${KEY}.gone`)}</FieldHint>
        ) : picked ? (
          <FieldHint className="mt-1">{t(`${KEY}.personHint`, { name: picked.name })}</FieldHint>
        ) : members.length > 0 ? (
          <FieldHint className="mt-1">{t(`${KEY}.sharedHint`)}</FieldHint>
        ) : (
          <FieldHint className="mt-1"><NoFamilyLine text={t(`${KEY}.noFamily`)} place={settingsPlaceText(tCore, 'family')} /></FieldHint>
        )}
      </div>
      {!gone && (
        <div className="border-t border-hs-border pt-3">
          <PluginAuthSection
            key={memberId ?? SHARED}
            pluginId={pluginId}
            auth={auth}
            memberId={memberId}
            onStatusChange={readMembers}
          />
        </div>
      )}
    </div>
  );
}

/** The sentence with its `{place}` as a link to the Family page. */
function NoFamilyLine({ text, place }: { text: string; place: string }) {
  const [before, after = ''] = text.split('{place}');
  return <>{before}<Link href={FAMILY_PAGE} className="text-hs-accent hover:underline">{place}</Link>{after}</>;
}

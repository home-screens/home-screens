'use client';

import { useTranslate } from '@/i18n';
import Toggle from '@/components/ui/Toggle';
import Slider from '@/components/ui/Slider';
import RefreshIntervalSlider from './RefreshIntervalSlider';
import ViewSelect from '@/components/editor/ViewSelect';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import { INPUT_CLASS } from '@/components/editor/PropertyPanel';
import { CHECKBOX_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import { useEditorData } from '@/hooks/useEditorData';
import { standingsUrl } from '@/lib/fetch-keys';
import { toggleStandingsGroup } from '@/lib/standings-groups';
import { SPORTS_LEAGUES } from '@/lib/espn';
import { FavoriteTeamsPicker } from './FavoriteTeamsPicker';
import type { ModuleInstance, StandingsView, StandingsGrouping } from '@/types/config';

export function StandingsConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');
  const { config: c, set } = useModuleConfig<{
    view?: StandingsView;
    league?: string;
    grouping?: StandingsGrouping;
    onlyGroups?: string[];
    favoriteTeams?: string[];
    teamsToShow?: number;
    showPlayoffLine?: boolean;
    rotationIntervalMs?: number;
    refreshIntervalMs?: number;
  }>(mod, screenId);

  const STANDINGS_VIEWS: { value: StandingsView; label: string }[] = [
    { value: 'table', label: t('configSections.standings.viewTable') },
    { value: 'compact', label: t('configSections.standings.viewCompact') },
    { value: 'conference', label: t('configSections.standings.viewConference') },
  ];

  const STANDINGS_GROUPINGS: { value: StandingsGrouping; label: string }[] = [
    { value: 'division', label: t('configSections.standings.groupingDivision') },
    { value: 'conference', label: t('configSections.standings.groupingConference') },
    { value: 'league', label: t('configSections.standings.groupingLeague') },
  ];

  const grouping = c.grouping ?? 'conference';
  const picked = c.onlyGroups ?? [];
  // The league's own divisions or conferences, from the same address the wall reads.
  const { data: standings } = useEditorData<{ groups: { name: string }[] }>(
    grouping === 'league' ? null : standingsUrl(c),
  );
  const groupNames = (standings?.groups ?? []).map((g) => g.name);
  const canPick = grouping !== 'league' && groupNames.length > 1;

  return (
    <>
      <ViewSelect
        value={c.view ?? 'table'}
        onChange={(v) => set({ view: v })}
        options={STANDINGS_VIEWS}
      />
      <div className="space-y-1">
        <span className="text-xs text-hs-text-muted">{t('configSections.standings.league')}</span>
        <select
          value={c.league ?? 'nba'}
          onChange={(e) => set({ league: e.target.value, onlyGroups: [] })}
          className={INPUT_CLASS}
        >
          {SPORTS_LEAGUES.map((l) => (
            <option key={l.id} value={l.id}>{l.label}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <span className="text-xs text-hs-text-muted">{t('configSections.standings.grouping')}</span>
        <select
          value={grouping}
          onChange={(e) => set({ grouping: e.target.value as StandingsGrouping, onlyGroups: [] })}
          className={INPUT_CLASS}
        >
          {STANDINGS_GROUPINGS.map((g) => (
            <option key={g.value} value={g.value}>{g.label}</option>
          ))}
        </select>
      </div>
      {canPick && (
        <div className="space-y-1" data-field-id="onlyGroups">
          <span className="text-xs text-hs-text-muted">{t('configSections.standings.showOnly')}</span>
          <div
            role="group"
            aria-label={t('configSections.standings.showOnly')}
            className="grid grid-flow-col grid-cols-2 gap-x-2 gap-y-0.5"
            // Read down each column, so a league's two halves sit side by side.
            style={{ gridTemplateRows: `repeat(${Math.ceil(groupNames.length / 2)}, auto)` }}
          >
            {groupNames.map((name) => (
              <label
                key={name}
                className="flex items-center gap-1.5 rounded px-1 py-0.5 text-xs text-hs-text-body cursor-pointer hover:bg-hs-hover"
              >
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={picked.some((p) => p.trim().toLowerCase() === name.trim().toLowerCase())}
                  onChange={() => set({ onlyGroups: toggleStandingsGroup(picked, name, groupNames) })}
                />
                <span className="min-w-0 break-words">{name}</span>
              </label>
            ))}
          </div>
          <FieldHint>
            {grouping === 'division'
              ? t('configSections.standings.showOnlyHintDivision')
              : t('configSections.standings.showOnlyHintConference')}
          </FieldHint>
        </div>
      )}
      <FavoriteTeamsPicker
        leagues={[c.league ?? 'nba']}
        value={c.favoriteTeams ?? []}
        onChange={(next) => set({ favoriteTeams: next })}
        help={t('configSections.standings.favoriteTeamsHelp')}
      />
      <Toggle
        label={t('configSections.standings.playoffCutoffLine')}
        checked={c.showPlayoffLine !== false}
        onChange={(v) => set({ showPlayoffLine: v })}
      />
      <Slider
        label={t('configSections.standings.teamsToShow')}
        value={c.teamsToShow ?? 0}
        min={0}
        max={32}
        step={1}
        onChange={(v) => set({ teamsToShow: v })}
      />
      <Slider
        label={t('configSections.standings.rotationSeconds')}
        value={(c.rotationIntervalMs ?? 10000) / 1000}
        min={5}
        max={60}
        step={5}
        onChange={(v) => set({ rotationIntervalMs: v * 1000 })}
      />
      <RefreshIntervalSlider
        value={c.refreshIntervalMs}
        onChange={(ms) => set({ refreshIntervalMs: ms })}
        fetchKey="standings"
        fallbackMs={300_000}
        unit="minutes"
        min={1}
        max={60}
        step={1}
      />
    </>
  );
}

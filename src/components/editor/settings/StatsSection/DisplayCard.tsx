'use client';

import { AlertTriangle, Monitor } from 'lucide-react';
import { formatNumber, useFormattingLocale, useTranslate } from '@/i18n';
import { formatAgeWords } from '@/lib/time-format';
import type { DisplayNode } from '@/types/config';
import type { DisplayStatus } from '@/lib/display-commands';
import { SectionIcon } from './shared/SectionIcon';
import StatusPill from '@/components/ui/StatusPill';
import type { StatusTone } from '@/components/ui/StatusDot';
import Notice from '@/components/ui/Notice';
import { isWallBrowserTooOld } from '@/lib/wall-browser-floor';
import type { OwnScreenAnswer } from '@/lib/own-screen-check';
import { DIAGNOSTICS_CARD_ID } from './DiagnosticsCard';

const OLD_BROWSER_DOCS = 'https://homescreens.dev/docs/troubleshooting#the-wall-looks-wrong-in-a-tvs-own-browser';

/** How the pill reads for what a display last said it was doing. */
const DISPLAY_STATE: Record<DisplayStatus['displayState'], { tone: StatusTone; key: string }> = {
  active: { tone: 'success', key: 'settings.statsSection.displayStates.active' },
  dimmed: { tone: 'warning', key: 'settings.statsSection.displayStates.dimmed' },
  asleep: { tone: 'neutral', key: 'settings.statsSection.displayStates.asleep' },
};

interface DisplayCardProps {
  displayStatus: DisplayStatus | null;
  displayConnected: boolean;
  displayState: DisplayStatus['displayState'] | undefined;
  statusAge: number | null;
  isMultiDisplay: boolean;
  displays: DisplayNode[];
  selectedDisplayId: string | null;
  setSelectedDisplay: (id: string | null) => void;
  activeDisplay: DisplayNode | null;
  /** What the hub's own screen check found wrong, when this card is that screen's; null otherwise. */
  ownScreen: OwnScreenAnswer | null;
}

export function DisplayCard({
  displayStatus,
  displayConnected,
  displayState,
  statusAge,
  isMultiDisplay,
  displays,
  selectedDisplayId,
  setSelectedDisplay,
  activeDisplay,
  ownScreen,
}: DisplayCardProps) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  return (
    <div className="md:col-span-2 rounded-xl bg-hs-panel border border-hs-border-strong p-4 min-w-0 overflow-hidden">
      {/* flex-wrap so the status pill can drop to its own line instead of
          being overlapped by the display picker at minimum browser width. */}
      <div className="flex flex-wrap items-center justify-between mb-3 gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <SectionIcon icon={Monitor} />
          <span className="text-[10px] uppercase tracking-[0.08em] text-hs-text-faint">
            {t('settings.statsSection.displayTitle')}
          </span>
          {displayConnected && displayState ? (
            <StatusPill tone={DISPLAY_STATE[displayState].tone} dot={displayState === 'active' ? 'pulse' : true} className="ml-1">
              {t(DISPLAY_STATE[displayState].key)}
            </StatusPill>
          ) : (
            <StatusPill tone="neutral" dot className="ml-1">
              {t('settings.statsSection.offline')}
            </StatusPill>
          )}
        </div>
        {isMultiDisplay && (
          <select
            value={selectedDisplayId ?? ''}
            onChange={(e) => setSelectedDisplay(e.target.value || null)}
            className="rounded-md border border-hs-border-strong bg-hs-card px-2 py-1 text-[11px] text-hs-text-body hover:bg-hs-hover transition-colors cursor-pointer shrink-0"
            aria-label={t('settings.statsSection.switchDisplay')}
          >
            {displays.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        )}
      </div>

      {displayConnected && displayStatus ? (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-xs">
          <div className="text-hs-text-faint">{t('settings.statsSection.screen')}</div>
          <div className="text-hs-text-body truncate">
            {displayStatus.screenCount > 0 ? (
              <>
                {displayStatus.currentScreen.name}
                <span className="text-hs-text-faint ml-1">
                  {t('settings.statsSection.indexOf', { index: displayStatus.currentScreen.index + 1, total: displayStatus.screenCount })}
                </span>
              </>
            ) : (
              <span className="text-hs-text-faint">{t('settings.statsSection.noScreensYet')}</span>
            )}
          </div>

          {displayStatus.activeProfile && (
            <>
              <div className="text-hs-text-faint">{t('settings.statsSection.profile')}</div>
              <div className="text-hs-text-secondary">{displayStatus.activeProfile}</div>
            </>
          )}

          {displayStatus.browserStats && (
            <>
              <div className="text-hs-text-faint">{t('settings.statsSection.viewport')}</div>
              <div className="text-hs-text-secondary font-mono tabular-nums whitespace-nowrap truncate">
                {displayStatus.browserStats.viewportWidth}×{displayStatus.browserStats.viewportHeight} @ {formatNumber(displayStatus.browserStats.devicePixelRatio, { locale })}×
              </div>

              <div className="text-hs-text-faint">{t('settings.statsSection.browser')}</div>
              <div className="text-hs-text-secondary font-mono truncate">
                {displayStatus.browserStats.chromiumVersion ? `Chromium ${displayStatus.browserStats.chromiumVersion}` : t('settings.statsSection.notChromium')}
              </div>

              {isWallBrowserTooOld(displayStatus.browserStats.chromiumVersion) && (
                <Notice tone="warning" size="sm" className="col-span-2" testId="display-old-browser">
                  {t('settings.statsSection.oldBrowserNote')}{' '}
                  <a href={OLD_BROWSER_DOCS} target="_blank" rel="noopener noreferrer" className="underline">
                    {t('settings.statsSection.oldBrowserWhatToDo')}
                  </a>
                </Notice>
              )}
            </>
          )}

          <div className="text-hs-text-faint">{t('settings.statsSection.lastSeen')}</div>
          <div className="text-hs-text-secondary">{t('settings.statsSection.timeAgo', { age: formatAgeWords(statusAge!, locale) })}</div>
        </div>
      ) : displayStatus && statusAge !== null && ownScreen ? (
        // The check knows why the wall is quiet, so "is it switched on and on
        // the Wi-Fi" would send someone the wrong way: only when it was last here.
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-xs" data-testid="display-last-seen">
          <div className="text-hs-text-faint">{t('settings.statsSection.lastSeen')}</div>
          <div className="text-hs-text-secondary">{t('settings.statsSection.timeAgo', { age: formatAgeWords(statusAge, locale) })}</div>
        </div>
      ) : displayStatus && statusAge !== null ? (
        // The hub has heard from this wall, just not lately: when it was last
        // here and what to check, rather than first-setup advice.
        <p className="text-xs text-hs-text-muted" data-testid="display-last-seen">
          {displayStatus.currentScreen.name
            ? t('settings.statsSection.lastSeenAway', { age: formatAgeWords(statusAge, locale), screen: displayStatus.currentScreen.name })
            : t('settings.statsSection.lastSeenAwayNoScreen', { age: formatAgeWords(statusAge, locale) })}
        </p>
      ) : displayStatus ? (
        // Something under this display's name reports (its Pi's hardware
        // reporter, say), but the wall itself never has.
        <p className="text-xs text-hs-text-muted" data-testid="display-not-heard">
          {t('settings.statsSection.notHeardYet')}
        </p>
      ) : ownScreen ? (
        // Nothing has reported since the hub started, and the check says why:
        // "open /display to start" would be the wrong advice.
        null
      ) : (
        <p className="text-xs text-hs-text-faint">
          {activeDisplay
            ? t('settings.statsSection.noDisplayForNamePrefix', { name: activeDisplay.name })
            : t('settings.statsSection.noDisplayPrefix')}
          {' '}
          <span className="font-mono text-hs-text-muted">
            /display{activeDisplay ? `/${activeDisplay.id}` : ''}
          </span>
          {' '}
          {t('settings.statsSection.noDisplayOpenSuffix')}
        </p>
      )}
      {ownScreen && <OwnScreenNotice answer={ownScreen} />}
    </div>
  );
}

/**
 * Why this computer's own screen is dark, from the check that runs on it.
 * The service is healthy the whole time a sign-in or a browser is missing,
 * so without this the page reads fine while the wall is black.
 */
function OwnScreenNotice({ answer }: { answer: OwnScreenAnswer }) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  // A cable is the answer to an unplugged screen; everything else may clear with a restart.
  const unplugged = answer.problem === 'no-screen';
  return (
    <Notice tone="warning" size="sm" icon={AlertTriangle} className="mt-3 first:mt-0" testId="display-own-screen" title={t('settings.statsSection.ownScreen.title')}>
      {t(`settings.statsSection.ownScreen.problems.${answer.problem}`)}
      {!unplugged && (
        <>
          {' '}{t('settings.statsSection.ownScreen.restart')}{' '}{t('settings.statsSection.ownScreen.keepsHappening')}{' '}
          <button
            type="button"
            className="underline cursor-pointer"
            onClick={() => document.getElementById(DIAGNOSTICS_CARD_ID)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          >
            {t('settings.statsSection.ownScreen.diagnosticsLink')}
          </button>
        </>
      )}
      <span className="mt-1.5 block text-[11px] text-hs-text-faint" data-testid="display-own-screen-checked">
        {t('settings.statsSection.ownScreen.checked', { age: formatAgeWords(Math.max(0, Date.now() - Date.parse(answer.checkedAt)), locale) })}
      </span>
    </Notice>
  );
}

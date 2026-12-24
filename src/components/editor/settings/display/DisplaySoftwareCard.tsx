'use client';

import { AlertTriangle, Check, Copy } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { useCopyFlash } from '@/hooks/useCopyFlash';
import { useOriginStatus } from '@/hooks/useOrigin';
import {
  buildDisplaySoftwareSetupCommand,
  buildDisplaySshCommand,
  DEFAULT_PI_SSH_USER,
  displaySetupOrigin,
  resolveDisplaySoftwareState,
} from '@/lib/display-software-status';
import type { DisplaySoftwareInfo } from '@/lib/displays-api-types';
import { SettingsSectionHeading } from '@/components/editor/settings/shared/SettingsPanel';
import HubAddressUnknownNotice, { ForHomeHint } from '@/components/editor/HubAddressUnknownNotice';
import StatusDot from '@/components/ui/StatusDot';

interface DisplaySoftwareCardProps {
  displayId: string;
  displaySoftware: DisplaySoftwareInfo | undefined;
  /** The hub's own version, from the same /api/displays poll. */
  hubVersion: string | undefined;
  /** Source IP of this display's browser heartbeat, if it has checked in. */
  reporterIp?: string | null;
}

/**
 * "Display software": the state of the small set of programs that run
 * locally on a display's Pi, as opposed to the web app it shows (which is
 * served by the hub and is therefore always current).
 *
 * Four of the five states are passive status and render as a quiet card.
 * The fifth (a Pi set up before automatic updates existed) is the only
 * thing in this feature that asks the user to *do* something, so it gets
 * the warning treatment the Displays index already uses for the same fact,
 * and its heading states the task rather than naming the panel.
 *
 * Deliberately jargon-free per the project's copy rules: no "bundle",
 * "kiosk", "spoke", or "systemd" reaches the screen.
 */
export default function DisplaySoftwareCard({
  displayId,
  displaySoftware,
  hubVersion,
  reporterIp,
}: DisplaySoftwareCardProps) {
  const t = useTranslate('editor');
  // The address the display's Pi has to fetch from: the page's own, or the
  // hub's address on the home network when the editor is open at localhost.
  const hub = useOriginStatus();
  const { origin, addressUnknown } = hub;
  const hubOrigin = displaySetupOrigin(origin);

  const state = resolveDisplaySoftwareState(displaySoftware, hubVersion);
  const setupCommand = hubOrigin ? buildDisplaySoftwareSetupCommand(hubOrigin, displayId) : null;
  const sshCommand = buildDisplaySshCommand(reporterIp);

  if (state.kind === 'needs-setup') {
    return (
      <div className="rounded-lg border border-hs-warning/30 bg-hs-warning/10 p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-hs-warning-ink mb-2.5">
          {t('settings.perDisplayPage.displaySoftware.heading')}
        </div>
        <div className="flex items-center gap-2 mb-1.5">
          <AlertTriangle size={16} className="text-hs-warning-ink shrink-0" aria-hidden="true" />
          <span className="text-[15px] font-semibold text-hs-text-primary">
            {t('settings.perDisplayPage.displaySoftware.needsSetupTitle')}
          </span>
        </div>
        <div className="text-sm text-hs-text-muted mb-3.5">
          {t('settings.perDisplayPage.displaySoftware.needsSetupBody')}
        </div>

        {sshCommand ? (
          <CommandRow
            label={t('settings.perDisplayPage.displaySoftware.connectLabel')}
            command={sshCommand}
            testId="display-software-ssh"
            t={t}
          />
        ) : (
          // No heartbeat means no address, and a command with a placeholder
          // in it is worse than no command: it copies cleanly and then fails.
          <div className="text-sm text-hs-text-muted mb-3">
            {t('settings.perDisplayPage.displaySoftware.connectUnknown', {
              user: DEFAULT_PI_SSH_USER,
            })}
          </div>
        )}

        {setupCommand ? (
          <CommandRow
            label={t('settings.perDisplayPage.displaySoftware.runLabel')}
            command={setupCommand}
            testId="display-software-command"
            t={t}
          />
        ) : addressUnknown || hub.noAnswer ? (
          // A hub in a container that was never told its address: a command
          // made from localhost would make the display's Pi fetch from itself.
          <HubAddressUnknownNotice hub={hub} audience="display" size="sm" />
        ) : null}
        <ForHomeHint hub={hub} className="mt-3" />
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-hs-border bg-hs-panel/40 p-4">
      <SettingsSectionHeading>
        {t('settings.perDisplayPage.displaySoftware.heading')}
      </SettingsSectionHeading>
      <div className="flex items-center gap-2.5">
        <StatusDot tone={SOFTWARE_TONE[state.kind]} />
        <div>
          <div className="text-base text-hs-text-primary font-medium">
            {state.kind === 'current' &&
              t('settings.perDisplayPage.displaySoftware.upToDate', { version: state.version })}
            {state.kind === 'outdated' &&
              t('settings.perDisplayPage.displaySoftware.updateWaiting', { version: state.version })}
            {state.kind === 'pending' && t('settings.perDisplayPage.displaySoftware.pending')}
            {state.kind === 'unreported' && t('settings.perDisplayPage.displaySoftware.unreported')}
          </div>
          {state.kind === 'outdated' && (
            <div className="text-sm text-hs-text-muted mt-0.5">
              {t('settings.perDisplayPage.displaySoftware.updateWaitingHint', {
                version: state.hubVersion,
              })}
            </div>
          )}
          {state.kind === 'pending' && (
            <div className="text-sm text-hs-text-muted mt-0.5">
              {t('settings.perDisplayPage.displaySoftware.pendingHint')}
            </div>
          )}
          {state.kind === 'unreported' && (
            <div className="text-sm text-hs-text-muted mt-0.5">
              {t('settings.perDisplayPage.displaySoftware.unreportedHint')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * One labelled, copyable command.
 *
 * The command wraps rather than scrolling. These are pasted into a terminal
 * and one of them pipes to `bash`: anyone who wants to read it before
 * running it must be able to see all of it, and a horizontal scrollbar in a
 * code block is easy to miss entirely.
 */
function CommandRow({
  label,
  command,
  testId,
  t,
}: {
  label: string;
  command: string;
  testId: string;
  t: ReturnType<typeof useTranslate>;
}) {
  const tCore = useTranslate('core');
  // The hub is usually reached over plain HTTP on the LAN, where the async
  // clipboard API is missing; the shared copy carries the fallback.
  const { copied, copy } = useCopyFlash();
  const handleCopy = () => void copy(command);

  return (
    <div className="mb-3 last:mb-0">
      <div className="text-[11px] text-hs-text-faint mb-1.5">{label}</div>
      <div className="flex items-stretch gap-2">
        <code
          data-testid={testId}
          className="flex-1 min-w-0 whitespace-pre-wrap break-all rounded-md border border-hs-border bg-hs-input px-3 py-2 text-xs leading-relaxed text-hs-text-primary font-mono"
        >
          {command}
        </code>
        <button
          type="button"
          onClick={handleCopy}
          className="shrink-0 self-start inline-flex items-center gap-1.5 rounded-md border border-hs-border bg-hs-panel px-3 py-2 text-xs text-hs-text-secondary hover:text-hs-text-primary hover:border-hs-border-strong transition-colors"
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied
            ? tCore('status.copied')
            : t('settings.perDisplayPage.displaySoftware.copy')}
        </button>
      </div>
    </div>
  );
}

const SOFTWARE_TONE = { current: 'success', outdated: 'warning', pending: 'info', unreported: 'neutral' } as const;

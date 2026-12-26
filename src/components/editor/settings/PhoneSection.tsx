'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Home, Info, ListChecks, Printer, QrCode, Smartphone, Wifi, type LucideIcon } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { useEditorStore } from '@/stores/editor-store';
import { useAppAddresses, useOriginStatus, type AppAddresses } from '@/hooks/useOrigin';
import { editorFetch } from '@/lib/editor-fetch';
import { logger } from '@/lib/logger';
import { UI_MONO_STACK } from '@/lib/font-registry';
import { resolveChoreModuleConfig } from '@/lib/chore-module-config';
import { settingsHref } from '@/lib/settings-route';
import { phoneSurfaceLabel, phoneSurfaceUrl, type PhoneSurface } from '@/lib/phone-surfaces';
import Button from '@/components/ui/Button';
import PhoneSurfaceQrCode from '@/components/phone-surfaces/PhoneSurfaceQrCode';
import PasswordModal from '@/components/editor/settings/SecuritySection/PasswordModal';
import { CopyLinkButton, CopyTextButton } from '@/components/editor/PhoneSurfaceLinks';
import { PHONE_APP_BUTTONS, homeAddressInWords, phoneAppJoinLink } from '@/lib/phone-app';
import Notice from '@/components/ui/Notice';
import { SettingsSubHeading } from '@/components/editor/settings/shared/SettingsPanel';
import FieldHint from '@/components/ui/FieldHint';
import HubAddressUnknownNotice, { ForHomeHint } from '@/components/editor/HubAddressUnknownNotice';

const log = logger('phone-settings');

const BOX = 'rounded-lg border border-hs-border bg-hs-panel p-3.5';

/**
 * Defaults › On your phone.
 *
 * The two ways a phone uses Home Screens at home, each said once: the app
 * first, because the app sends people here for "the code and the address",
 * then the two pages for the phone's browser (`/chores` and `/remote`). The
 * password is one row for both at the foot, since it is one password. Named
 * for what it is rather than for any route, and the phone apps say this name:
 * "open Settings, then On your phone".
 */
export default function PhoneSection() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const router = useRouter();
  const hub = useOriginStatus();
  const app = useAppAddresses(hub);
  const { origin, addressUnknown, outside } = hub;
  // A code made from this computer's own address scans to nothing on a
  // phone, so none is drawn while the hub cannot tell its home address.
  const codeOrigin = addressUnknown ? '' : origin;
  const config = useEditorStore((s) => s.config);
  const inDocker = useEditorStore((s) => s.hostCapabilities.install === 'docker');
  const [authEnabled, setAuthEnabled] = useState<boolean | null>(null);
  const [showPasswordModal, setShowPasswordModal] = useState(false);

  // Same helper /chores and /remote resolve their own chore config with, so
  // this page cannot disagree with the surface about whether it has anything
  // to show.
  const hasChoreChart = config ? resolveChoreModuleConfig(config) !== null : false;

  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await editorFetch('/api/auth/status');
        if (res.ok) setAuthEnabled((await res.json()).authEnabled === true);
      } catch (err) {
        log.debug('Failed to check auth status:', err);
      }
    }
    checkAuth();
  }, []);

  const toSecurity = () => router.push(
    settingsHref({ kind: 'defaults', page: 'security' }, { from: window.location.search }),
  );

  return (
    <>
      {(addressUnknown || hub.noAnswer) && <HubAddressUnknownNotice hub={hub} codesHidden className="mb-3" />}
      <ForHomeHint hub={hub} className="mb-3" />
      {app.fromBrowser && (
        <Notice tone="info" icon={Info} className="mb-3" testId="phone-from-browser" title={t('settings.phonePage.fromBrowser.title')}>
          <p>{t('settings.phonePage.fromBrowser.body')}</p>
        </Notice>
      )}

      <SectionHeading
        icon={QrCode}
        fieldId="onYourPhone.app"
        title={t('settings.phonePage.app.title')}
        description={t('settings.phonePage.app.description')}
      />
      <AddTheApp app={app} inDocker={inDocker} authEnabled={authEnabled} />

      <SectionHeading
        icon={Smartphone}
        fieldId="onYourPhone.browser"
        title={t('settings.phonePage.browser.title')}
        description={t('settings.phonePage.browser.description')}
        className="mt-[26px]"
      />
      <div className={BOX}>
        <SurfaceRow
          surface="chores"
          origin={origin}
          codeOrigin={codeOrigin}
          outside={outside}
          // The kids' page falls back to ChoresEmptyState until a chore module
          // exists somewhere, so its card greys out rather than disappearing.
          // Hiding it would recreate the discoverability problem this page is
          // here to fix.
          disabled={!hasChoreChart}
          disabledNote={t('settings.phonePage.chores.needsChoreChart')}
        />
        <SurfaceRow surface="remote" origin={origin} codeOrigin={codeOrigin} outside={outside} />

        <div className="mt-0.5 flex items-center justify-between gap-4" data-field-id="onYourPhone.print">
          <div>
            <div className="text-[12.5px] text-hs-text-body">{t('settings.phonePage.print.label')}</div>
            <FieldHint className="mt-0.5 !text-[11px]">{t('settings.phonePage.print.description')}</FieldHint>
          </div>
          <Button size="sm" disabled={!codeOrigin} onClick={() => window.print()}>
            <Printer className="mr-1.5 inline h-3 w-3" aria-hidden="true" />
            {t('settings.phonePage.print.action')}
          </Button>
        </div>
      </div>

      {/* One password for both ways in, so it is said once, under both. */}
      <div className={`${BOX} mt-3.5 flex items-center justify-between gap-4`} data-testid="phone-password" data-field-id="onYourPhone.password">
        <div>
          <div className="text-[12.5px] text-hs-text-body">{t('settings.phonePage.password.label')}</div>
          <div className="mt-0.5 text-[11px] text-hs-text-faint">
            {authEnabled === null
              ? t('settings.phonePage.password.checking')
              : authEnabled
                ? t('settings.phonePage.password.on')
                : t('settings.phonePage.password.off')}
          </div>
        </div>
        {/* Set up opens the dialog here rather than navigating to Security,
            whose copy is about the editor and API endpoints and never
            mentions the remote, so the destination read as the wrong page.
            Managing an existing password still goes to Security, which is
            where the rest of those controls live. */}
        <Button size="sm" onClick={() => (authEnabled ? toSecurity() : setShowPasswordModal(true))}>
          {authEnabled ? t('settings.phonePage.password.manageAction') : t('settings.phonePage.password.setUpAction')}
        </Button>
      </div>

      <FieldHint className="mt-3">
        {withParts(t('settings.phonePage.phones', { security: SLOT }), [
          <a
            key="security"
            href={settingsHref({ kind: 'defaults', page: 'security' })}
            onClick={(event) => { event.preventDefault(); toSecurity(); }}
            className="text-hs-accent underline"
          >
            {tCore('settingsPages.security')}
          </a>,
        ])}
      </FieldHint>

      <PrintableCodes origin={codeOrigin} includeChores={hasChoreChart} />

      {showPasswordModal && (
        <PasswordModal
          mode="set"
          onClose={() => setShowPasswordModal(false)}
          onStatusChange={(status) => {
            setAuthEnabled(status.authEnabled);
            setShowPasswordModal(false);
          }}
          onDisplayTokenChange={() => {}}
        />
      )}
    </>
  );
}

/** Where a sentence leaves room for something that is not words: a button's name in bold, a link. */
const SLOT = '\uE000';

/** A translated sentence with each `SLOT` in it filled, in order, by one of `parts`. */
function withParts(sentence: string, parts: ReactNode[]): ReactNode {
  return sentence.split(SLOT).map((words, index) => (
    <Fragment key={index}>
      {words}
      {index < parts.length ? parts[index] : null}
    </Fragment>
  ));
}

/** One of the page's two sections: what it is, and for whom. A sidebar search lands on it. */
function SectionHeading({ icon: Icon, title, description, fieldId, className = '' }: {
  icon: LucideIcon;
  title: string;
  description: string;
  fieldId: string;
  className?: string;
}) {
  return (
    <div className={`mb-2.5 ${className}`} data-field-id={fieldId}>
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-hs-text-primary">
        <Icon className="h-4 w-4 text-hs-accent-hover" aria-hidden="true" />
        {title}
      </h2>
      <p className="mt-[3px] text-xs text-hs-text-faint">{description}</p>
    </div>
  );
}

/**
 * The app's box: the code and the address a phone joins at, then what to do
 * on the phone. The code holds the address and nothing secret
 * (`phoneAppJoinLink`), and only addresses the app takes are shown
 * (`useAppAddresses`). With none to show there is nothing to scan or type, so
 * the steps are left out as well and the box says when they come back.
 */
function AddTheApp({ app, inDocker, authEnabled }: { app: AppAddresses; inDocker: boolean; authEnabled: boolean | null }) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const P = 'settings.phonePage.app';
  const bold = (words: string) => <b key={words} className="font-semibold text-hs-text-primary">{words}</b>;

  if (app.known && app.addresses.length === 0) {
    return (
      <div className={BOX} data-testid="phone-app">
        <FieldHint data-testid="phone-app-no-address">{t(`${P}.noAddress`)}</FieldHint>
      </div>
    );
  }

  const steps: ReactNode[] = [
    t(`${P}.steps.get`),
    withParts(t(`${P}.steps.open`, { button: SLOT }), [bold(PHONE_APP_BUTTONS.useAtHome)]),
    // In a container nothing announces this hub on the network, so the app is not said to find it.
    withParts(t(`${P}.steps.${inDocker ? 'scan' : 'pick'}`, { button: SLOT }), [bold(PHONE_APP_BUTTONS.typeAddress)]),
  ];
  // Not said until the hub has answered: the wrong one of the two would send somebody looking for a password box.
  if (authEnabled === true) steps.push(t(`${P}.steps.password`));
  if (authEnabled === false) steps.push(withParts(t(`${P}.steps.noPassword`, { button: SLOT }), [bold(PHONE_APP_BUTTONS.addIt)]));
  const finds = inDocker ? 'findsNot' : 'finds';
  const link = phoneAppJoinLink(app.addresses[0] ?? '') ?? '';

  return (
    <div className={BOX} data-testid="phone-app">
      <div className="flex gap-3.5 rounded-lg border border-hs-border bg-hs-card p-3.5">
        {/* `data-link` says what the code holds, for a test: the squares cannot be read back. */}
        <div className="shrink-0 self-start" data-testid="phone-app-code" data-link={link}>
          <PhoneSurfaceQrCode link={link} label={t(`${P}.codeLabel`)} size={132} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="mb-2 flex items-center gap-2 text-[13.5px] font-semibold text-hs-text-primary">
            <Home className="h-4 w-4 text-hs-accent-hover" aria-hidden="true" />
            {t(`${P}.cardTitle`)}
          </p>
          {app.addresses.map((address, index) => (
            <div key={address} className="mb-1.5 flex flex-wrap items-center gap-2.5">
              {index > 0 && <span className="-mb-1 -mt-0.5 w-full text-[11.5px] text-hs-text-faint">{t(`${P}.orByName`)}</span>}
              <span className="select-all break-all font-mono text-[15px] text-hs-accent-hover" data-testid="phone-app-address">
                {homeAddressInWords(address)}
              </span>
              <CopyTextButton text={homeAddressInWords(address)} label={tCore('launcher.copy')} />
            </div>
          ))}
          {app.addresses.length > 0 && (
            <p className="mt-2 text-[11.5px] leading-relaxed text-hs-text-muted">
              {t(`${P}.${app.addresses.length > 1 ? 'sayBoth' : 'sayOne'}`)}
            </p>
          )}
        </div>
      </div>

      <SettingsSubHeading className="mb-2.5 mt-4">{t(`${P}.onThePhone`)}</SettingsSubHeading>
      <ol className="space-y-2.5" data-testid="phone-app-steps">
        {steps.map((step, index) => (
          <li key={index} className="flex items-start gap-2.5 text-[13px] text-hs-text-body">
            <span
              className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-hs-border-strong bg-hs-card text-center text-[10px] font-semibold leading-[14px] text-hs-text-muted"
              aria-hidden="true"
            >
              {index + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>

      <div className="mt-3.5 flex items-start gap-2 border-t border-hs-border pt-3" data-testid={`phone-app-${finds}`}>
        <Wifi className="mt-0.5 h-3.5 w-3.5 shrink-0 text-hs-text-faint" aria-hidden="true" />
        <div>
          <div className="text-[12.5px] text-hs-text-body">{t(`${P}.${finds}.title`)}</div>
          <div className="mt-0.5 text-[11px] text-hs-text-faint">{t(`${P}.${finds}.body`)}</div>
        </div>
      </div>
    </div>
  );
}

function SurfaceRow({
  surface,
  origin,
  codeOrigin,
  outside,
  disabled = false,
  disabledNote,
}: {
  surface: PhoneSurface;
  origin: string;
  /** The origin to draw the scan code from, or `''` for no code. */
  codeOrigin: string;
  /** Open from outside the home, where the address at home does not answer. */
  outside: boolean;
  disabled?: boolean;
  disabledNote?: string;
}) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const isKid = surface === 'chores';
  const Icon = isKid ? ListChecks : Smartphone;

  return (
    <div
      data-testid={`phone-surface-${surface}`}
      className={`mb-2.5 flex gap-3.5 rounded-lg border p-3.5 ${
        disabled
          ? 'border-hs-border bg-hs-card opacity-60'
          : isKid
            ? 'border-hs-kid-ring bg-hs-kid-soft'
            : 'border-hs-border bg-hs-card'
      }`}
    >
      {disabled ? (
        <div
          className="flex h-[128px] w-[128px] shrink-0 items-center justify-center rounded-md border border-dashed border-hs-border-strong text-hs-text-faint"
          aria-hidden="true"
        >
          <Icon className="h-6 w-6" />
        </div>
      ) : (
        <div className="shrink-0 self-start">
          <PhoneSurfaceQrCode surface={surface} origin={codeOrigin} size={116} />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <p className="mb-0.5 flex items-center gap-2 text-[13.5px] font-semibold text-hs-text-primary">
          <Icon
            className={`h-4 w-4 ${disabled ? 'text-hs-text-muted' : isKid ? 'text-hs-kid' : 'text-hs-accent-hover'}`}
            aria-hidden="true"
          />
          {tCore(`launcher.${surface}.title`)}
        </p>
        <p
          className={`mb-1.5 font-mono text-[11.5px] ${
            disabled ? 'text-hs-text-muted' : isKid ? 'text-hs-kid' : 'text-hs-accent-hover'
          }`}
        >
          {phoneSurfaceLabel(surface, origin)}
        </p>
        <p className="mb-2 text-[11.5px] leading-relaxed text-hs-text-muted">
          {t(`phoneSurfaces.surfaces.${surface}.description`)}
        </p>

        {disabled ? (
          <FieldHint className="flex items-center gap-1.5">
            <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
            {disabledNote}
          </FieldHint>
        ) : (
          <div className="flex gap-1.5">
            <CopyLinkButton surface={surface} origin={origin} />
            <a
              href={phoneSurfaceUrl(surface, outside ? '' : origin)}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-hs-border-strong bg-hs-card px-2 py-1 text-xs text-hs-text-body transition-colors hover:bg-hs-hover"
            >
              {t('settings.phonePage.open')}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Print-only sheet of the codes, for sticking on the fridge next to the
 * display. Hidden on screen and the only thing on the page when printing:
 * `window.print()` on the settings page itself would spool the sidebar, the
 * editor chrome, and two dark backgrounds.
 */
function PrintableCodes({ origin, includeChores }: { origin: string; includeChores: boolean }) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const surfaces: PhoneSurface[] = includeChores ? ['chores', 'remote'] : ['remote'];

  return (
    <div className="hs-print-only" aria-hidden="true">
      <style>{`
        .hs-print-only { display: none; }
        @media print {
          body * { visibility: hidden; }
          .hs-print-only, .hs-print-only * { visibility: visible; }
          .hs-print-only {
            display: block;
            position: absolute;
            top: 0; right: 0; bottom: 0; left: 0;
            padding: 32px;
            background: #fff;
            color: #000;
          }
        }
      `}</style>
      <h2 style={{ fontSize: 22, fontWeight: 600, marginBottom: 24 }}>
        {t('settings.phonePage.print.sheetTitle')}
      </h2>
      {surfaces.map((surface) => (
        <div key={surface} style={{ display: 'flex', gap: 24, alignItems: 'center', marginBottom: 32 }}>
          <PhoneSurfaceQrCode surface={surface} origin={origin} size={150} />
          <div>
            <p style={{ fontSize: 17, fontWeight: 600, margin: '0 0 4px' }}>
              {tCore(`launcher.${surface}.title`)}
            </p>
            <p style={{ fontFamily: UI_MONO_STACK, fontSize: 14, margin: '0 0 6px' }}>
              {phoneSurfaceLabel(surface, origin)}
            </p>
            <p style={{ fontSize: 13, margin: 0, maxWidth: 380 }}>
              {t(`phoneSurfaces.surfaces.${surface}.description`)}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

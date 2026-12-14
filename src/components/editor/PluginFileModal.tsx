'use client';

import { useRef, useState } from 'react';
import { AlertTriangle, ArrowUpCircle, CheckCircle2, FileArchive, Upload } from 'lucide-react';
import clsx from 'clsx';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import Notice from '@/components/ui/Notice';
import Spinner from '@/components/ui/Spinner';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import PluginInstallPreview from '@/components/editor/PluginInstallPreview';
import { editorFetch } from '@/lib/editor-fetch';
import { readJson, refusalSentence, HubUnreachableError } from '@/lib/hub-request';
import { formatBytes } from '@/lib/format-bytes';
import { compareSemver } from '@/lib/semver';
import { MAX_PLUGIN_TARBALL_BYTES } from '@/lib/plugin-limits';
import { usedPluginModuleTypes } from '@/lib/plugin-modules';
import { useEditorStore } from '@/stores/editor-store';
import { useFormattingLocale, useTranslate } from '@/i18n';
import type { InstalledPlugin, PluginPermission, PluginSecretDeclaration } from '@/types/plugins';

interface PluginFileModalProps {
  /** The plugin being updated; leave out to install a new one from a file. */
  plugin?: InstalledPlugin;
  /** What the person calls the plugin being updated, as its row in the list does (`pluginName`). */
  name?: string;
  onClose: () => void;
  /** Called after a successful install or update so the parent can refresh. */
  onDone: () => void;
}

type Step = 'choose' | 'checking' | 'review' | 'installing' | 'done';

/** What the hub found inside the file, before anything is installed. */
interface Checked {
  file: File;
  sha256: string;
  installedVersion: string | null;
  plugin: {
    id: string;
    name: string;
    /** The manifest's card type, without `plugin:`. */
    moduleType: string;
    description: string;
    author: string;
    version: string;
    license?: string;
    permissions: PluginPermission[];
    secrets: PluginSecretDeclaration[];
    requiresConnection: boolean;
  };
}

interface Problem {
  text: string;
  /** The hub's own reason (what is missing from the file), for the plugin's author: shown with advanced options on. */
  detail?: string;
}

const MAX_MB = MAX_PLUGIN_TARBALL_BYTES / (1024 * 1024);
const isPluginFileName = (name: string) => /\.(tgz|tar\.gz)$/i.test(name);

/**
 * Install a plugin from a file on this computer, or update one with a newer
 * file. Choosing a file only lets the hub look inside it: the plugin's
 * summary is shown first, and nothing is installed until Install is pressed.
 * A file the hub turns away leaves the window on the choose step with the
 * reason, ready for another file.
 */
export default function PluginFileModal({ plugin, name, onClose, onDone }: PluginFileModalProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const updating = plugin !== undefined;
  const inputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>('choose');
  const [checkingName, setCheckingName] = useState('');
  const [checked, setChecked] = useState<Checked | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [installedVersion, setInstalledVersion] = useState('');

  const busy = step === 'checking' || step === 'installing';
  const failed = t(updating ? 'externalUpdateModal.updateFailed' : 'installFromUrlModal.installFailed');
  // The hub's own reason for turning a file away ("manifest.json is missing")
  // is for the plugin's author and stays in English, like the rest of what
  // plugin developer mode shows. A household gets the plain sentence alone.
  const showsAuthorDetail = useEditorStore((s) => s.config?.settings?.advancedMode ?? false);

  /** Send the file to the hub. `check` only looks inside it. */
  async function send(file: File, query: Record<string, string>): Promise<Record<string, unknown>> {
    const params = new URLSearchParams(query);
    if (plugin) params.set('expect', plugin.id);
    const res = await editorFetch(`/api/plugins/install-file?${params}`, {
      method: 'POST',
      // A big file on slow WiFi takes as long as it takes.
      timeoutMs: null,
      headers: { 'Content-Type': 'application/gzip' },
      body: file,
    });
    const data = (await readJson(res)) as Record<string, unknown> | null;
    if (!res.ok || !data) {
      const detail = typeof data?.detail === 'string' ? data.detail : undefined;
      throw Object.assign(new Error(refusalSentence(data, tCore) ?? failed), { detail });
    }
    return data;
  }

  function backToChoose(err: unknown) {
    const text = err instanceof HubUnreachableError
      ? tCore('refusals.unreachable')
      : err instanceof Error ? err.message : failed;
    const detail = err instanceof Error ? (err as Error & { detail?: string }).detail : undefined;
    setProblem({ text, detail });
    setChecked(null);
    setStep('choose');
  }

  async function handleFile(file: File) {
    setProblem(null);
    if (!isPluginFileName(file.name)) {
      setProblem({ text: t('installFromFileModal.wrongKind', { name: file.name }) });
      return;
    }
    if (file.size > MAX_PLUGIN_TARBALL_BYTES) {
      setProblem({ text: tCore('refusals.plugins.tooBig', { max: MAX_MB }) });
      return;
    }
    setCheckingName(file.name);
    setStep('checking');
    try {
      const data = await send(file, { check: '1' });
      setChecked({
        file,
        sha256: String(data.sha256),
        installedVersion: typeof data.installedVersion === 'string' ? data.installedVersion : null,
        plugin: data.plugin as Checked['plugin'],
      });
      setStep('review');
    } catch (err) {
      backToChoose(err);
    }
  }

  async function handleInstall() {
    if (!checked) return;
    setStep('installing');
    try {
      const data = await send(checked.file, { sha256: checked.sha256 });
      setInstalledVersion(String(data.version));
      setStep('done');
      onDone();
    } catch (err) {
      backToChoose(err);
    }
  }

  /** How the file's version sits against the one installed, in words. */
  function versionLine(found: Checked): { title?: string; text: string } | null {
    const from = found.installedVersion;
    const to = found.plugin.version;
    if (from === null) return null;
    if (from === to) return { text: t('installFromFileModal.sameVersion', { version: to }) };
    if (compareSemver(to, from) < 0) return { text: t('installFromFileModal.olderVersion', { file: to, installed: from }) };
    return {
      title: t('installFromFileModal.versionChange', { from, to }),
      text: t('installFromFileModal.settingsKept'),
    };
  }

  const title = updating ? t('externalUpdateModal.title', { name: name ?? plugin.id }) : t('installFromFileModal.title');
  const versions = checked ? versionLine(checked) : null;
  // A file that replaces a plugin already here is an update, whichever door it came in by.
  const replaces = updating || checked?.installedVersion != null;
  // A plugin a restore was waiting for: its cards stayed on the screens and
  // draw again on their own, so there is nothing to add.
  const cardsOnScreens = useEditorStore((s) => {
    const moduleType = checked?.plugin.moduleType;
    return Boolean(moduleType && s.config && usedPluginModuleTypes(s.config).includes(moduleType));
  });

  return (
    <ModalFrame
      label={title}
      onClose={onClose}
      // Closing mid-upload would leave it running with nothing showing it.
      closable={!busy}
      className="w-full max-w-md"
    >
      <ModalPanel>
        <ModalHeader titleId="plugin-file-title" title={title} onClose={onClose} closable={!busy} />

        <ModalBody>
          {step === 'choose' && (
            <div className="space-y-3">
              {problem && (
                <Notice tone="danger" icon={AlertTriangle} role="alert">
                  {problem.text}
                  {problem.detail && showsAuthorDetail && (
                    <span className="block mt-1 text-xs text-hs-text-muted break-words">{problem.detail}</span>
                  )}
                </Notice>
              )}

              {updating && (
                <div className="p-3 rounded-lg bg-hs-hover border border-hs-border-strong text-xs text-hs-text-muted">
                  {t('externalUpdateModal.currentVersionLabel')}{' '}
                  <span className="text-hs-text-primary">v{plugin.version}</span>
                </div>
              )}

              <div>
                <div className="block text-xs font-medium text-hs-text-secondary mb-1.5">
                  {t(updating ? 'installFromFileModal.newFileLabel' : 'installFromFileModal.fileLabel')}
                </div>
                <div
                  data-testid="plugin-file-drop"
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const file = e.dataTransfer.files[0];
                    if (file) void handleFile(file);
                  }}
                  className={clsx(
                    'flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center',
                    dragOver ? 'border-hs-accent bg-hs-accent-soft' : 'border-hs-border-strong',
                  )}
                >
                  <Upload className={clsx('w-6 h-6', dragOver ? 'text-hs-accent-hover' : 'text-hs-text-faint')} />
                  <p className="text-sm text-hs-text-body">{t('installFromFileModal.dropHere')}</p>
                  <Button size="sm" onClick={() => inputRef.current?.click()}>
                    {t('installFromFileModal.chooseButton')}
                  </Button>
                  <FieldHint>
                    {t('installFromFileModal.fileHint', { max: MAX_MB })}
                  </FieldHint>
                  <input
                    ref={inputRef}
                    type="file"
                    accept=".tgz,.tar.gz,application/gzip,application/x-gzip"
                    className="hidden"
                    data-testid="plugin-file-input"
                    aria-label={t(updating ? 'installFromFileModal.newFileLabel' : 'installFromFileModal.fileLabel')}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      // Cleared so choosing the same file again (a rebuilt one) still fires.
                      e.target.value = '';
                      if (file) void handleFile(file);
                    }}
                  />
                </div>
              </div>

              {!updating && (
                <Notice tone="warning" icon={AlertTriangle}>
                  {t('installFromUrlModal.externalSourceWarning')}
                </Notice>
              )}
            </div>
          )}

          {busy && (
            <div role="status" className="flex flex-col items-center justify-center py-10 gap-3 text-hs-text-muted">
              <Spinner size="lg" />
              <p className="text-sm text-hs-text-muted">
                {step === 'checking'
                  ? t('installFromFileModal.checkingMessage', { name: checkingName })
                  : t(replaces ? 'installFromFileModal.updatingMessage' : 'installFromFileModal.installingMessage')}
              </p>
            </div>
          )}

          {step === 'review' && checked && (
            <div className="space-y-3">
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-hs-input border border-hs-border-strong">
                <FileArchive className="w-4 h-4 text-hs-text-muted shrink-0" />
                <span className="min-w-0 truncate font-mono text-xs text-hs-text-body" title={checked.file.name}>{checked.file.name}</span>
                <span className="ml-auto shrink-0 text-[11px] text-hs-text-faint">{formatBytes(checked.file.size, locale)}</span>
                <button
                  type="button"
                  onClick={() => { setChecked(null); setStep('choose'); }}
                  className="shrink-0 text-[11px] text-hs-accent-hover hover:underline"
                >
                  {t('installFromFileModal.chooseAnother')}
                </button>
              </div>

              {versions && (
                <Notice tone="info" icon={ArrowUpCircle} title={versions.title} testId="plugin-file-versions">
                  {versions.text}
                </Notice>
              )}

              <PluginInstallPreview
                name={checked.plugin.name}
                description={checked.plugin.description}
                author={checked.plugin.author}
                version={checked.plugin.version}
                license={checked.plugin.license}
                permissions={checked.plugin.permissions}
                secrets={checked.plugin.secrets}
                requiresConnection={checked.plugin.requiresConnection}
                // The warning was read when the plugin first came in from outside the marketplace.
                external={!replaces}
                sha256={checked.sha256}
              />
            </div>
          )}

          {step === 'done' && checked && (
            <Notice tone="success" icon={CheckCircle2} role="status">
              {replaces
                ? t('externalUpdateModal.updatedToVersion', { version: installedVersion })
                : t(cardsOnScreens ? 'installFromFileModal.backOnScreensMessage' : 'installFromFileModal.installedMessage', { name: checked.plugin.name, version: installedVersion })}
            </Notice>
          )}
        </ModalBody>

        {step === 'choose' && <ModalFooter onCancel={onClose} />}
        {step === 'review' && (
          <ModalFooter
            onCancel={onClose}
            primary={{
              label: t(replaces ? 'settings.pluginStorePanel.updates.updateButton' : 'settings.pluginStorePanel.browse.installButton'),
              onClick: handleInstall,
            }}
          />
        )}
        {step === 'done' && (
          <ModalFooter primary={{ label: t('installFromUrlModal.doneButton'), onClick: onClose }} />
        )}
      </ModalPanel>
    </ModalFrame>
  );
}

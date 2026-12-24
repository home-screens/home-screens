'use client';

import { Copy, Check } from 'lucide-react';
import { useEditorOrigin } from '@/hooks/useOrigin';
import { useCopyFlash } from '@/hooks/useCopyFlash';
import { useTranslate } from '@/i18n';

/**
 * The hub's editor address with a copy button, for a phone visitor who needs
 * to carry it to a laptop. Rendered on the phone launcher at `/` and on the
 * editor's too-narrow screen. Copy hands over the whole address; the box
 * shows the short form and stays selectable, so a long-press works when
 * copying is refused.
 */
export default function EditorAddressCard({ className }: { className?: string }) {
  const t = useTranslate('core');
  const origin = useEditorOrigin();
  const { copied, copy: copyFlash } = useCopyFlash();
  const address = origin ? `${origin}/editor` : '';
  const shown = origin.replace(/^https?:\/\//, '');

  const copy = () => void copyFlash(address);

  return (
    <div className={className} data-testid="editor-address-card">
      <p className="text-xs text-hs-text-faint mb-1.5">{t('launcher.editorAddressHint')}</p>
      <div className="flex items-stretch gap-1.5">
        {/* The short form a person types: no http:// and no /editor, since the
            front page sends a laptop to the editor. It wraps; a one-line box
            cut the end of the port off on a phone. */}
        <div
          role="textbox"
          aria-readonly="true"
          aria-label={t('launcher.editorAddressLabel')}
          data-testid="editor-address"
          className="min-w-0 flex-1 select-all break-all rounded-md bg-hs-card border border-hs-border-strong px-3 py-2 text-sm font-mono text-hs-text-body"
        >
          {shown}
        </div>
        <button
          type="button"
          onClick={copy}
          disabled={!address}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-md bg-hs-card border border-hs-border-strong px-3 text-sm text-hs-text-body hover:bg-hs-hover disabled:opacity-50"
        >
          {copied ? <Check className="w-4 h-4 text-hs-success" /> : <Copy className="w-4 h-4" />}
          {copied ? t('status.copied') : t('launcher.copy')}
        </button>
      </div>
    </div>
  );
}

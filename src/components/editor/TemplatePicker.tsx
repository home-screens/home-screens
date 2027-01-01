'use client';

import { useEffect, useState } from 'react';
import { TEMPLATE_CATALOG, TEMPLATE_CATEGORIES, loadTemplate, loadTemplateSketches, getDisplayOrientation } from '@/lib/templates';
import type { TemplateSketchData } from '@/lib/template-sketch';
import TemplateSketch from '@/components/templates/TemplateSketch';
import type { TemplateMeta } from '@/lib/templates';
import { anyModuleOffered } from '@/lib/module-manifest';
import { useModuleOffer } from '@/hooks/useModuleOffer';
import type { LayoutExport } from '@/types/layout-export';
import { getModuleDefinition, resolveModuleLabel } from '@/lib/module-registry';
import { useEditorStore } from '@/stores/editor-store';
import { getActiveDimensions } from '@/lib/editor-multi-display';
import { useTranslate } from '@/i18n';
import { useSecretStatus } from '@/hooks/useSecretStatus';
import { templateKeyNeeds } from '@/lib/template-needs';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import Notice from '@/components/ui/Notice';

interface TemplatePickerProps {
  onSelect: (layout: LayoutExport) => void;
  onClose: () => void;
  /**
   * The screen shape to offer templates for, when it is not yet the saved
   * one: a switch to landscape made a moment ago in Settings.
   */
  size?: { width: number; height: number };
}

export default function TemplatePicker({ onSelect, onClose, size }: TemplatePickerProps) {
  const tEditor = useTranslate('editor');
  const tCore = useTranslate('core');
  const config = useEditorStore((s) => s.config);
  const selectedDisplayId = useEditorStore((s) => s.selectedDisplayId);
  const { status: secretStatus, hasStatus: secretsKnown } = useSecretStatus();
  const [category, setCategory] = useState<string>('All');
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dims = size ?? (config
    ? getActiveDimensions(config, selectedDisplayId)
    : { width: 1080, height: 1920 });
  const displayWidth = dims.width;
  const displayHeight = dims.height;
  const orientation = getDisplayOrientation(displayWidth, displayHeight);
  // Where each template's cards sit, drawn beside its name once the files are read.
  const [sketches, setSketches] = useState<Record<string, TemplateSketchData>>({});
  useEffect(() => {
    let cancelled = false;
    void loadTemplateSketches(orientation).then((found) => { if (!cancelled) setSketches(found); });
    return () => { cancelled = true; };
  }, [orientation]);

  // A template with none of its modules offered on this hub is not listed;
  // one with some of them comes in without the rest.
  const offer = useModuleOffer();
  const catalog = TEMPLATE_CATALOG.filter((t) => anyModuleOffered(offer, t.moduleTypes));
  const filtered =
    category === 'All'
      ? catalog
      : catalog.filter((t) => t.category === category);

  // The catalog's own names are English; the picker shows them in the
  // household's language.
  const nameOf = (template: TemplateMeta) => tEditor(`templatePicker.templates.${template.id}.name`);

  const handleSelect = async (template: TemplateMeta) => {
    setLoading(template.id);
    setError(null);
    try {
      const layout = await loadTemplate(template, orientation, tEditor);
      onSelect(layout);
    } catch {
      setError(tEditor('templatePicker.loadFailed', { name: nameOf(template) }));
    } finally {
      setLoading(null);
    }
  };

  return (
    <ModalFrame labelledBy="template-picker-title" onClose={onClose} className="w-full max-w-2xl">
      <ModalPanel className="h-[80vh]">
        <ModalHeader titleId="template-picker-title" title={tEditor('templatePicker.title')} onClose={onClose} />

        {/* Category tabs */}
        <div className="flex gap-1 px-5 pt-3 pb-2 overflow-x-auto">
          {TEMPLATE_CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                category === cat
                  ? 'bg-hs-accent text-white'
                  : 'bg-hs-card text-hs-text-muted hover:text-hs-text-body'
              }`}
            >
              {tEditor(`templatePicker.categories.${cat}`)}
            </button>
          ))}
        </div>

        {/* Grid */}
        <ModalBody className="py-3">
          {error && <Notice tone="danger" role="alert" className="mb-3">{error}</Notice>}
          <div className="grid grid-cols-2 gap-3">
            {filtered.map((template) => (
              <button
                key={template.id}
                onClick={() => handleSelect(template)}
                disabled={loading === template.id}
                className="flex gap-3 text-left rounded-lg border border-hs-border-strong bg-hs-hover p-4 hover:bg-hs-active transition-colors disabled:opacity-50"
              >
                {sketches[template.id] && (
                  <div className={orientation === 'landscape' ? 'w-24 shrink-0' : 'w-14 shrink-0'}>
                    <TemplateSketch sketch={sketches[template.id]} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2 mb-1.5">
                  <span className="text-sm font-medium text-hs-text-body">
                    {nameOf(template)}
                  </span>
                  <span className="shrink-0 rounded-full bg-hs-card/60 px-2 py-0.5 text-[10px] text-hs-text-muted">
                    {tEditor(`templatePicker.categories.${template.category}`)}
                  </span>
                </div>
                <p className="text-xs text-hs-text-faint mb-3 line-clamp-2">
                  {tEditor(`templatePicker.templates.${template.id}.description`)}
                </p>
                <div className="flex items-center gap-1.5">
                  {template.moduleTypes.slice(0, 5).map((type) => {
                    const def = getModuleDefinition(type);
                    if (!def) return null;
                    const Icon = def.icon;
                    const titleText = resolveModuleLabel(type, tEditor);
                    return (
                      <div
                        key={type}
                        title={titleText}
                        className="rounded bg-hs-hover p-1"
                      >
                        <Icon className="w-3.5 h-3.5 text-hs-text-muted" />
                      </div>
                    );
                  })}
                  {template.moduleTypes.length > 5 && (
                    <span className="text-[10px] text-hs-text-faint">
                      +{template.moduleTypes.length - 5}
                    </span>
                  )}
                </div>
                {/* Said before the template is picked, while the key is still
                    missing: a card that needs one would otherwise arrive blank. */}
                {secretsKnown && templateKeyNeeds(template, secretStatus).map((need) => (
                  <span key={need.module} className="mt-2 block text-[11px] text-hs-warning-ink" data-testid="template-needs-key">
                    {tEditor(need.textKey, { module: resolveModuleLabel(need.module, tEditor) })}
                  </span>
                ))}
                {loading === template.id && (
                  <span className="text-xs text-hs-accent-hover mt-2 block">{tCore('loading')}</span>
                )}
                </div>
              </button>
            ))}
          </div>
        </ModalBody>

        <ModalFooter onCancel={onClose} cancelLabel={tCore('actions.close')} />
      </ModalPanel>
    </ModalFrame>
  );
}

'use client';

import { useState, useRef } from 'react';
import { uploadLibraryFiles, uploadFailureText } from '@/lib/library-client';
import { LIBRARY_PICKER_ACCEPT } from '@/lib/media-formats';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import LabeledInput from '@/components/ui/LabeledInput';
import LabeledSelect from '@/components/ui/LabeledSelect';
import Button from '@/components/ui/Button';
import PicturePicker from '@/components/editor/picture-picker/PicturePicker';
import { tileThumbnailUrl } from '@/lib/media-paths';
import { useTranslate } from '@/i18n';
import type { ModuleInstance, PictureFrame } from '@/types/config';
import PictureFrameFields from './PictureFrameFields';
import { useObjectFitOptions } from './option-hooks';

export function ImageConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const OBJECT_FIT_OPTIONS = useObjectFitOptions();

  const { config: c, set } = useModuleConfig<{ src?: string; objectFit?: string; alt?: string; frame?: PictureFrame; tilt?: number; caption?: string }>(mod, screenId);
  const [tab, setTab] = useState<'url' | 'library'>(() => {
    const src = (c.src as string) || '';
    return src.startsWith('/api/backgrounds/serve') ? 'library' : 'url';
  });
  const [showBrowser, setShowBrowser] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadError, setUploadError] = useState<string | null>(null);

  // The library grid's own upload path, into the library's top level.
  const handleQuickUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    const { uploaded, errors: [error] } = await uploadLibraryFiles([file], '');
    if (uploaded[0]) set({ src: uploaded[0] });
    else if (error) setUploadError(uploadFailureText(error, tCore, tCore('errors.uploadFailed')));
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <>
      {/* Tab toggle */}
      <div>
        <span className="text-xs text-hs-text-muted">{t('configSections.image.imageSource')}</span>
        <div className="flex gap-1 bg-hs-card rounded-md p-0.5 mt-1">
          <button
            onClick={() => setTab('url')}
            className={`flex-1 text-xs py-1 rounded ${
              tab === 'url' ? 'bg-hs-hover text-hs-text-primary' : 'text-hs-text-muted hover:text-hs-text-secondary'
            }`}
          >
            {t('configSections.image.tabUrl')}
          </button>
          <button
            onClick={() => setTab('library')}
            className={`flex-1 text-xs py-1 rounded ${
              tab === 'library' ? 'bg-hs-hover text-hs-text-primary' : 'text-hs-text-muted hover:text-hs-text-secondary'
            }`}
          >
            {tCore('settingsPages.media')}
          </button>
        </div>
      </div>

      {tab === 'url' ? (
        <LabeledInput
          label={t('configSections.image.imageUrl')}
          value={(c.src as string) || ''}
          onChange={(v) => set({ src: v })}
          placeholder="https://example.com/photo.jpg"
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-1.5">
            <Button size="sm" onClick={() => setShowBrowser(true)} className="flex-1">
              {t('configSections.image.browseLibrary')}
            </Button>
            <input ref={fileInputRef} type="file" accept={LIBRARY_PICKER_ACCEPT.image} onChange={handleQuickUpload} className="hidden" />
            <Button size="sm" onClick={() => fileInputRef.current?.click()} disabled={uploading} className="flex-1">
              {uploading ? t('configSections.image.uploading') : t('configSections.image.uploadImage')}
            </Button>
          </div>
          {uploadError && <p className="text-xs text-hs-danger">{uploadError}</p>}
        </div>
      )}

      {/* Preview */}
      {c.src && (
        <div>
          <span className="text-xs text-hs-text-muted">{t('configSections.image.preview')}</span>
          <div className="mt-1 rounded-md overflow-hidden border border-hs-border-strong">
            <img
              src={tileThumbnailUrl(c.src as string)}
              alt={(c.alt as string) || ''}
              className="w-full max-h-28 object-cover"
            />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <LabeledSelect
          label={t('common.objectFit')}
          value={((c.objectFit as string) || 'cover') as 'cover' | 'contain' | 'fill'}
          onChange={(v) => set({ objectFit: v })}
          options={OBJECT_FIT_OPTIONS}
          fieldClassName="flex-1"
        />
        <PictureFrameFields value={c} onChange={set} caption />
        <LabeledInput
          label={t('configSections.image.altText')}
          value={(c.alt as string) || ''}
          onChange={(v) => set({ alt: v })}
          fieldClassName="flex-1"
        />
      </div>

      {showBrowser && (
        <PicturePicker
          mode="pick-image"
          currentValue={(c.src as string) || undefined}
          onSelectImage={(url) => set({ src: url })}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </>
  );
}

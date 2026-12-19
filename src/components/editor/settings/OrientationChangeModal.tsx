'use client';

import { useId } from 'react';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import Notice from '@/components/ui/Notice';
import Button from '@/components/ui/Button';
import { useTranslate } from '@/i18n';

interface OrientationChangeModalProps {
  offCanvasCount: number;
  totalModuleCount: number;
  newWidth: number;
  newHeight: number;
  onScaleToFit: () => void;
  onSwitchAnyway: () => void;
  /** Switch, then choose a template made for the new shape. Left out where no catalog can follow. */
  onPickTemplate?: () => void;
  onCancel: () => void;
}

export default function OrientationChangeModal({
  offCanvasCount,
  totalModuleCount,
  newWidth,
  newHeight,
  onScaleToFit,
  onSwitchAnyway,
  onPickTemplate,
  onCancel,
}: OrientationChangeModalProps) {
  const t = useTranslate('editor');
  const titleId = useId();

  return (
    <ModalFrame
      labelledBy={titleId}
      onClose={onCancel}
      className="w-full max-w-md"
    >
      <ModalPanel>
        <ModalHeader titleId={titleId} title={t('modals.orientation.title')} onClose={onCancel} />

        <ModalBody>
          <Notice tone="warning" className="mb-4">
            {t('modals.orientation.warning', { offCanvasCount, totalModuleCount, newWidth, newHeight })}
          </Notice>

          <p className="text-sm text-hs-text-muted">
            <strong className="text-hs-text-secondary">{t('modals.orientation.scaleToFit')}</strong>{' '}
            {t('modals.orientation.scaleToFitDescription')}{' '}
            <strong className="text-hs-text-secondary">{t('modals.orientation.switchAnyway')}</strong>{' '}
            {t('modals.orientation.switchAnywayDescription')}
          </p>

          {onPickTemplate && (
            <div className="mt-4 border-t border-hs-border pt-3">
              <p className="mb-2 text-sm text-hs-text-muted">{t('modals.orientation.pickTemplateDescription')}</p>
              <Button type="button" variant="secondary" size="sm" onClick={onPickTemplate} data-testid="orientation-pick-template">
                {t('modals.orientation.pickTemplate')}
              </Button>
            </div>
          )}
        </ModalBody>

        <ModalFooter
          onCancel={onCancel}
          alternate={{ label: t('modals.orientation.switchAnyway'), onClick: onSwitchAnyway }}
          primary={{ label: t('modals.orientation.scaleToFit'), onClick: onScaleToFit }}
        />
      </ModalPanel>
    </ModalFrame>
  );
}

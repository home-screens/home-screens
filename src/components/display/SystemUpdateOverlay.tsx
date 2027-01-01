'use client';

import { useTranslate } from '@/i18n';
import { DISPLAY_LAYERS } from '@/lib/display-layers';
import { useRaspberryPiUpdateStore } from '@/stores/raspberry-pi-update-store';

/**
 * Covers the wall from the moment the Raspberry Pi starts installing its own
 * updates until it restarts, so nobody pulls the plug. Part of the page that
 * is already up, with nothing to fetch: the browser's files are being replaced
 * while it shows.
 */
export default function SystemUpdateOverlay({ scale }: { scale: number }) {
  const updating = useRaspberryPiUpdateStore((s) => s.updating);
  const t = useTranslate('core');
  if (!updating) return null;

  return (
    <div
      role="status"
      data-testid="system-update-overlay"
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: DISPLAY_LAYERS.systemUpdate,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: `0 ${100 * scale}px`,
        textAlign: 'center',
        background: '#0b0f16',
        color: '#fff',
      }}
    >
      <div
        aria-hidden="true"
        className="animate-spin"
        style={{
          width: 132 * scale,
          height: 132 * scale,
          marginBottom: 64 * scale,
          borderRadius: '50%',
          border: `${10 * scale}px solid #263142`,
          borderTopColor: '#6aa5ff',
        }}
      />
      <p style={{ margin: 0, fontSize: 92 * scale, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.15 }}>
        {t('systemUpdate.title')}
      </p>
      <p style={{ margin: `${28 * scale}px 0 0`, maxWidth: 1000 * scale, fontSize: 46 * scale, lineHeight: 1.35, color: '#c3cad6' }}>
        {t('systemUpdate.line')}
      </p>
    </div>
  );
}

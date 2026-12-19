'use client';

import { Undo2, Redo2, ZoomIn, ZoomOut, Maximize, Grid3x3, Lock, LockOpen } from 'lucide-react';
import { useTranslate, type TranslateFn } from '@/i18n';
import { settingsPlaceText } from '@/lib/settings-route';
import { MIN_ZOOM, MAX_ZOOM } from '@/hooks/useCanvasZoom';

interface CanvasToolbarProps {
  t: TranslateFn;
  canUndo: boolean;
  canRedo: boolean;
  snapEnabled: boolean;
  /** The screen on the canvas has its layout locked. */
  layoutLocked: boolean;
  userZoom: number;
  onUndo: () => void;
  onRedo: () => void;
  onToggleSnap: () => void;
  onToggleLayoutLock: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
}

export default function CanvasToolbar({
  t,
  canUndo,
  canRedo,
  snapEnabled,
  layoutLocked,
  userZoom,
  onUndo,
  onRedo,
  onToggleSnap,
  onToggleLayoutLock,
  onZoomIn,
  onZoomOut,
  onResetZoom,
}: CanvasToolbarProps) {
  const tCore = useTranslate('core');
  // Undo lives in this tab and starts empty: say where yesterday's screens are.
  const undoTitle = canUndo
    ? t('canvas.undoTitle')
    : t('canvas.undoNothingTitle', { place: settingsPlaceText(tCore, 'data'), saves: t('settings.dataPage.earlierSaves.title') });
  return (
    <div className="absolute bottom-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-hs-border-strong bg-hs-panel/90 px-1 py-0.5 backdrop-blur-sm">
      <button
        onClick={onUndo}
        disabled={!canUndo}
        className="rounded p-1.5 text-hs-text-muted transition-colors hover:bg-hs-card hover:text-hs-text-body disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-hs-text-muted"
        title={undoTitle}
        aria-label={t('canvas.undoAriaLabel')}
      >
        <Undo2 className="h-3.5 w-3.5" />
      </button>
      <button
        onClick={onRedo}
        disabled={!canRedo}
        className="rounded p-1.5 text-hs-text-muted transition-colors hover:bg-hs-card hover:text-hs-text-body disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-hs-text-muted"
        title={t('canvas.redoTitle')}
        aria-label={t('canvas.redoAriaLabel')}
      >
        <Redo2 className="h-3.5 w-3.5" />
      </button>

      <div className="mx-0.5 h-4 w-px bg-hs-card" />

      <button
        onClick={onToggleSnap}
        className={`rounded p-1.5 transition-colors ${
          snapEnabled
            ? 'text-hs-accent-hover hover:bg-hs-card hover:text-hs-accent-hover'
            : 'text-hs-text-muted hover:bg-hs-card hover:text-hs-text-body'
        }`}
        title={snapEnabled ? t('canvas.snapOnTitle') : t('canvas.snapOffTitle')}
        aria-label={snapEnabled ? t('canvas.snapOnTitle') : t('canvas.snapOffTitle')}
        aria-pressed={snapEnabled}
      >
        <Grid3x3 className="h-3.5 w-3.5" />
      </button>
      {/* Lit and spelled out while on: it is the screen's own sign that
          nothing on it will move, beside the padlock on its tab. */}
      <button
        onClick={onToggleLayoutLock}
        data-testid="layout-lock-toggle"
        className={`flex items-center gap-1.5 rounded transition-colors ${
          layoutLocked
            ? 'bg-hs-accent-soft py-1 pl-1.5 pr-2 text-hs-accent-hover hover:bg-hs-card'
            : 'p-1.5 text-hs-text-muted hover:bg-hs-card hover:text-hs-text-body'
        }`}
        title={layoutLocked ? t('canvas.lock.unlockLayoutTitle') : t('canvas.lock.lockLayoutTitle')}
        aria-label={t('canvas.lock.lockLayoutTitle')}
        aria-pressed={layoutLocked}
      >
        {layoutLocked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
        {layoutLocked && <span className="whitespace-nowrap text-xs font-medium">{t('canvas.lock.layoutLocked')}</span>}
      </button>

      <div className="mx-0.5 h-4 w-px bg-hs-card" />

      <button
        onClick={onZoomOut}
        disabled={userZoom <= MIN_ZOOM}
        className="rounded p-1.5 text-hs-text-muted transition-colors hover:bg-hs-card hover:text-hs-text-body disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-hs-text-muted"
        title={t('canvas.zoomOutTitle')}
        aria-label={t('canvas.zoomOutAriaLabel')}
      >
        <ZoomOut className="h-3.5 w-3.5" />
      </button>
      {/* 1.0 is "as big as the window allows", not "actual size": reading
          "100%" there made zooming in look like going past normal. */}
      <span
        className="min-w-[3.25rem] select-none text-center text-xs tabular-nums text-hs-text-muted"
        title={t('canvas.zoomHint')}
        data-testid="canvas-zoom-readout"
      >
        {userZoom === 1
          ? t('canvas.zoomFit')
          : t('canvas.zoomPercent', { percent: Math.round(userZoom * 100) })}
      </span>
      <button
        onClick={onZoomIn}
        disabled={userZoom >= MAX_ZOOM}
        className="rounded p-1.5 text-hs-text-muted transition-colors hover:bg-hs-card hover:text-hs-text-body disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-hs-text-muted"
        title={t('canvas.zoomInTitle')}
        aria-label={t('canvas.zoomInAriaLabel')}
      >
        <ZoomIn className="h-3.5 w-3.5" />
      </button>

      {userZoom !== 1.0 && (
        <>
          <div className="mx-0.5 h-4 w-px bg-hs-card" />
          <button
            onClick={onResetZoom}
            className="rounded p-1.5 text-hs-text-muted transition-colors hover:bg-hs-card hover:text-hs-text-body"
            title={t('canvas.fitTitle')}
            aria-label={t('canvas.fitAriaLabel')}
          >
            <Maximize className="h-3.5 w-3.5" />
          </button>
        </>
      )}
    </div>
  );
}

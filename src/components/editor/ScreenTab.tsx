'use client';

import { useRef, useEffect } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Clock, Eye, Lock, MoreHorizontal, X } from 'lucide-react';
import { useTranslate, type TranslateFn } from '@/i18n';
import type { Screen } from '@/types/config';
import { showsOnlyWhenOpened } from '@/lib/on-demand-screen';
import StatusPill from '@/components/ui/StatusPill';

/** Fingers and trackpads alike: every control on a tab is a 24px square. */
const TAB_CONTROL = 'flex h-6 w-6 shrink-0 items-center justify-center rounded text-hs-text-faint transition-colors hover:bg-hs-hover';

function DurationBadge({ ms, t }: { ms: number; t: TranslateFn }) {
  if (ms === 0) {
    // A screen that never rotates on its own says so in a word; "0s" read
    // as a warning about a broken duration.
    return (
      <StatusPill tone="warning" size="sm" className="ml-1" aria-hidden>
        {t('screenTabs.stickyBadge')}
      </StatusPill>
    );
  }
  const sec = Math.round(ms / 1000);
  // Sub-second durations keep the raw "ms" suffix, too short to round to
  // whole seconds without losing information. Translation surface stays at
  // the seconds-suffix level to avoid a separate sub-second key for an edge
  // case that already uses a non-localized number suffix.
  const label = sec < 1 ? `${ms}ms` : t('screenTabs.secondsSuffix', { seconds: sec });
  return (
    <StatusPill tone="info" size="sm" className="ml-1" aria-hidden>
      {label}
    </StatusPill>
  );
}

interface ScreenTabProps {
  screen: Screen;
  /** True when the screen shows only when opened and nothing opens it. */
  orphaned?: boolean;
  /** True when the screen is the one the display rests on while dimmed. */
  isScreensaver?: boolean;
  isSelected: boolean;
  isEditing: boolean;
  editValue: string;
  onSelect: () => void;
  onStartEditing: () => void;
  onEditChange: (value: string) => void;
  onCommitRename: () => void;
  onCancelEditing: () => void;
  onDelete: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  canDelete: boolean;
  /** Automatic rotation is off for this display, so a screen's own time is ignored and its badge would mislead. */
  rotationOff: boolean;
}

export default function ScreenTab({
  screen,
  orphaned = false,
  isScreensaver = false,
  isSelected,
  isEditing,
  editValue,
  onSelect,
  onStartEditing,
  onEditChange,
  onCommitRename,
  onCancelEditing,
  onDelete,
  onContextMenu,
  canDelete,
  rotationOff,
}: ScreenTabProps) {
  const t = useTranslate('editor');
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: screen.id });

  // Lock to horizontal axis (y: 0 prevents clipping by overflow-y-hidden)
  // and preserve original size (scaleX/Y: 1 prevents resizing to match target slot)
  const clampedTransform = transform ? { ...transform, y: 0, scaleX: 1, scaleY: 1 } : null;

  const isDisabled = screen.enabled === false;
  const isConditional = (screen.visibility?.conditions.length ?? 0) > 0;
  const opensOnly = showsOnlyWhenOpened(screen);
  const stranded = opensOnly && orphaned;

  const style = {
    transform: CSS.Transform.toString(clampedTransform),
    transition,
    zIndex: isDragging ? 10 : undefined,
    // A switched-off screen is faded as unused, unless the screensaver shows it.
    opacity: isDragging ? 0.5 : (isDisabled && !isSelected && !isScreensaver ? 0.45 : undefined),
  };

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-active={isSelected}
      title={(() => {
        const parts: string[] = [screen.name];
        if (stranded) parts.push(t('screenTabs.orphanedTooltip'));
        else if (opensOnly) parts.push(t('screenTabs.opensOnlyTooltip'));
        else if (screen.rotationDurationMs === 0) parts.push(t('screenTabs.stickyTooltip'));
        else if (screen.rotationDurationMs != null) parts.push(t('screenTabs.secondsSuffix', { seconds: Math.round(screen.rotationDurationMs / 1000) }));
        if (screen.schedule) parts.push(t('screenTabs.scheduledTooltip'));
        if (isConditional) parts.push(t('screenTabs.conditionalTooltip'));
        if (isScreensaver) parts.push(t('screenTabs.screensaverTooltip'));
        if (isDisabled) parts.push(t('screenTabs.disabledTooltip'));
        if (screen.layoutLocked) parts.push(t('canvas.lock.layoutLocked'));
        return parts.join(' · ');
      })()}
      className={`group flex shrink-0 items-center gap-1 rounded-t-md py-1 pl-3 pr-1.5 text-sm cursor-pointer transition-colors ${
        isSelected
          ? 'bg-hs-card text-hs-text-primary'
          : 'bg-hs-panel text-hs-text-muted hover:text-hs-text-body'
      }`}
      onClick={onSelect}
      onDoubleClick={onStartEditing}
      onContextMenu={onContextMenu}
      {...attributes}
      {...listeners}
    >
      {isEditing ? (
        <input
          ref={inputRef}
          value={editValue}
          onChange={(e) => onEditChange(e.target.value)}
          onBlur={onCommitRename}
          onKeyDown={(e) => {
            // The tab carries the drag handle's key listeners: Space would
            // start a keyboard drag instead of typing a space.
            e.stopPropagation();
            if (e.key === 'Enter') onCommitRename();
            if (e.key === 'Escape') onCancelEditing();
          }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="w-28 border-b border-hs-border-strong bg-transparent text-sm text-hs-text-primary outline-none"
        />
      ) : (
        <>
          <span className="max-w-32 truncate">{screen.name}</span>
          {screen.layoutLocked && (
            <Lock
              className="ml-0.5 h-3 w-3 text-hs-text-muted"
              aria-hidden="true"
              data-testid="screen-tab-locked"
            />
          )}
          {opensOnly ? (
            <StatusPill
              tone={stranded ? 'warning' : 'info'}
              size="sm"
              className="ml-1"
              data-testid={stranded ? 'screen-tab-orphaned' : 'screen-tab-opens-only'}
              aria-hidden
            >
              {t(stranded ? 'screenTabs.orphanedBadge' : 'screenTabs.opensOnlyBadge')}
            </StatusPill>
          ) : screen.rotationDurationMs != null && !rotationOff && <DurationBadge ms={screen.rotationDurationMs} t={t} />}
          {screen.schedule && (
            <Clock
              className="ml-0.5 h-3 w-3 text-hs-text-faint"
              aria-hidden="true"
            />
          )}
          {isConditional && (
            <Eye
              className="ml-0.5 h-3 w-3 text-hs-text-faint"
              aria-hidden="true"
              data-testid="screen-tab-conditional"
            />
          )}
          {isScreensaver && (
            <StatusPill tone="info" size="sm" className="ml-1" data-testid="screen-tab-screensaver" aria-hidden>
              {t('screenTabs.screensaverBadge')}
            </StatusPill>
          )}
          {isDisabled && (
            <StatusPill
              tone="neutral"
              size="sm"
              className="ml-1 line-through decoration-hs-text-faint/60"
              aria-label={t('screenTabs.disabledIndicatorAriaLabel')}
            >
              {t('screenTabs.disabledBadge')}
            </StatusPill>
          )}
          {isSelected && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onContextMenu(e);
              }}
              className={`ml-0.5 ${TAB_CONTROL} hover:text-hs-text-body`}
              title={t('screenTabs.screenOptionsTitle')}
              aria-label={t('screenTabs.screenOptionsAriaLabel', { name: screen.name })}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          )}
        </>
      )}
      {/* Delete is only offered where it can be seen coming: on the active
          tab, or once the pointer is already on the tab. */}
      {canDelete && !isEditing && (
        <button
          type="button"
          onClick={onDelete}
          className={`${TAB_CONTROL} hover:text-hs-danger ${
            isSelected ? '' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100'
          }`}
          title={t('screenTabs.deleteTabAriaLabel', { name: screen.name })}
          aria-label={t('screenTabs.deleteTabAriaLabel', { name: screen.name })}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

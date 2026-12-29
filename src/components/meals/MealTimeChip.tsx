'use client';

import { useState, useRef, useEffect } from 'react';
import { X } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import type { MealSlotType, TimeFormat } from '@/types/config';
import { formatMealTime, getSlotTimePresets } from '@/lib/meal-constants';
import { withAlpha } from '@/lib/hex-color';
import { useBackGesture } from '@/app/(remote)/remote/hooks/useBackGesture';
import { REMOTE_ACCENT_INK } from '@/app/(remote)/remote/components/remote-styles';

/**
 * Inline time picker chip for a single planned meal.
 *
 * The chip itself is always rendered. When clicked, a popover opens as a
 * sibling overlay anchored relative to the chip, so the chip's layout slot
 * never collapses while editing, and the popover position is predictable.
 *
 * Three visual states:
 *   1. empty:   ghost chip "Set time" (no time set)
 *   2. set:     filled chip showing the formatted time
 *   3. editing: popover overlay below the chip with native time input,
 *                slot-aware presets, and clear button
 *
 * Visual: inline styles only: works inside both Tailwind and non-Tailwind contexts.
 */

export interface MealTimeChipProps {
  /** Current "HH:MM" 24-hour value, or undefined when no time set */
  value: string | undefined;
  /** Called with the new value, or undefined when cleared */
  onChange: (value: string | undefined) => void;
  /** Slot context: drives the quick presets */
  slot: MealSlotType;
  /** Display format for the chip face (24h or 12h), already resolved */
  timeFormat: TimeFormat;
  /**
   * Visual variant: "editor" for the editor's meal planner, "phone" for
   * /remote. Both follow the light or dark theme; the phone's popover is
   * sized for a finger.
   */
  variant?: 'editor' | 'phone';
  /** Accent for the open chip's edge and the chosen preset's words (defaults to the phone's amber ink) */
  accentColor?: string;
  /** Optional aria-label override */
  ariaLabel?: string;
  /** Compact mode shrinks the chip for tight grids */
  compact?: boolean;
  /**
   * Which side of the chip the popover anchors to.
   * - 'left'  (default): popover's left edge aligns with chip's left edge, grows rightward
   * - 'right': popover's right edge aligns with chip's right edge, grows leftward
   *
   * Use 'right' when the chip is on the right edge of a layout (e.g. /remote meal rows)
   * to keep the popover within the viewport.
   */
  align?: 'left' | 'right';
}

/**
 * The open popover's order among the rows and grid cells beside the chip. It
 * is drawn inside the chip, not portalled, so this is a local order and not
 * a page layer: the popover sits in whatever sheet or window holds the chip.
 */
const POPOVER_Z = 60;

const VARIANT_COLORS = {
  // The editor's meal planner: a translucent chip on the grid's cells, on the
  // theme's tokens so it turns light with the rest of the window.
  editor: {
    chipBg: withAlpha('var(--hs-bg-card)', 0.6),
    chipBgHover: withAlpha('var(--hs-border-strong)', 0.8),
    chipBorder: 'var(--hs-border-strong)',
    chipText: 'var(--hs-text-secondary)',
    // "Set time" is something to tap, so it reads at the muted level, not the faint one.
    ghostText: 'var(--hs-text-muted)',
    popoverBg: 'var(--hs-bg-body)',
    popoverBorder: 'var(--hs-border)',
    presetBg: withAlpha('var(--hs-bg-card)', 0.8),
    presetBgHover: 'var(--hs-border-strong)',
    presetText: 'var(--hs-text-secondary)',
    inputBg: 'var(--hs-bg-panel)',
    inputBorder: 'var(--hs-border)',
    inputText: 'var(--hs-text-primary)',
    clearText: 'var(--hs-text-muted)',
  },
  // The phone's own tokens, so the chip and its popover flip with the phone's theme.
  phone: {
    chipBg: 'var(--hs-bg-panel)',
    chipBgHover: 'var(--hs-bg-hover)',
    chipBorder: 'var(--hs-border-strong)',
    chipText: 'var(--hs-text-body)',
    // "Set time" is something to tap, so it reads at the muted level, not the faint one.
    ghostText: 'var(--hs-text-secondary)',
    popoverBg: 'var(--hs-bg-panel)',
    popoverBorder: 'var(--hs-border)',
    presetBg: 'var(--hs-bg-card)',
    presetBgHover: 'var(--hs-bg-hover)',
    presetText: 'var(--hs-text-body)',
    inputBg: 'var(--hs-bg-input)',
    inputBorder: 'var(--hs-border)',
    inputText: 'var(--hs-text-primary)',
    clearText: 'var(--hs-text-muted)',
  },
} as const;

export default function MealTimeChip({
  value,
  onChange,
  slot,
  timeFormat,
  variant = 'editor',
  accentColor = REMOTE_ACCENT_INK,
  ariaLabel,
  compact = false,
  align = 'left',
}: MealTimeChipProps) {
  // Core, not the phone's list: the editor draws this chip too, and loads
  // `remote` only after the page is up, so the words arrived late there.
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const [isEditing, setIsEditing] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Closing the popover takes its focused box away; focus goes back to the
  // chip rather than to the page, so Escape still reaches the sheet around it.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (isEditing) {
      wasEditing.current = true;
      return;
    }
    if (!wasEditing.current) return;
    wasEditing.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) triggerRef.current?.focus();
  }, [isEditing]);
  const colors = VARIANT_COLORS[variant];
  // The phone's chip is tapped, so its popover's presets, time box and clear
  // button are a full finger tall; the editor's stay compact for a mouse.
  const touch = variant === 'phone';
  // On the phone, Back closes the open popover and leaves the sheet around it.
  useBackGesture(() => {
    setIsEditing(false);
    return false;
  }, { active: isEditing && touch });

  useEffect(() => {
    if (!isEditing) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsEditing(false);
      }
    };
    // Defer attaching listener so the click that opened the popover doesn't immediately close it
    const id = setTimeout(() => document.addEventListener('mousedown', handleClickOutside), 0);
    return () => {
      clearTimeout(id);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isEditing]);

  useEffect(() => {
    if (!isEditing) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsEditing(false);
    };
    document.addEventListener('keydown', handleEsc);
    inputRef.current?.focus();
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isEditing]);

  const presets = getSlotTimePresets(slot);
  const formattedValue = value ? formatMealTime(value, timeFormat, locale) : '';
  const padding = compact ? '2px 6px' : '6px 10px';
  const fontSize = compact ? 10 : 12;
  // The chip reads as a small label but is tapped with a thumb on the phone.
  // Keep the painted box at 36px and stretch the hit box to 44 with a
  // transparent overlay inside the button, so neighbouring rows keep their
  // spacing while the target meets the touch minimum.
  const hitAreaExtender = compact ? null : (
    <span aria-hidden style={{ position: 'absolute', left: 0, right: 0, top: -4, bottom: -4 }} />
  );

  // ── Chip face (rendered in all three states; popover overlays it when editing) ──
  const chipButton = value ? (
    <button
      ref={triggerRef}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setIsEditing((v) => !v);
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        position: 'relative',
        gap: 4,
        padding,
        minHeight: compact ? 22 : 36,
        borderRadius: 5,
        border: `1px solid ${isEditing ? accentColor : colors.chipBorder}`,
        background: isEditing
          ? `color-mix(in srgb, ${accentColor} 12%, transparent)`
          : colors.chipBg,
        color: colors.chipText,
        fontSize,
        fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
        cursor: 'pointer',
        fontFamily: 'inherit',
        transition: 'background 0.15s, border-color 0.15s',
        whiteSpace: 'nowrap',
      }}
      onMouseEnter={(e) => {
        if (!isEditing) e.currentTarget.style.background = colors.chipBgHover;
      }}
      onMouseLeave={(e) => {
        if (!isEditing) e.currentTarget.style.background = colors.chipBg;
      }}
      aria-label={ariaLabel ?? t('mealTimeChip.servingTimeAria', { time: formattedValue })}
      aria-expanded={isEditing}
      aria-haspopup="dialog"
      title={t('mealTimeChip.servingTimeTitle', { time: formattedValue })}
    >
      <svg width={compact ? 9 : 10} height={compact ? 9 : 10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="10" />
        <polyline points="12 6 12 12 16 14" />
      </svg>
      <span>{formattedValue}</span>
      {hitAreaExtender}
    </button>
  ) : (
    <button
      ref={triggerRef}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setIsEditing((v) => !v);
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        position: 'relative',
        gap: 3,
        padding,
        minHeight: compact ? 22 : 36,
        borderRadius: 5,
        border: `1px dashed ${isEditing ? accentColor : colors.chipBorder}`,
        background: isEditing
          ? `color-mix(in srgb, ${accentColor} 12%, transparent)`
          : 'transparent',
        color: isEditing ? colors.chipText : colors.ghostText,
        fontSize,
        fontWeight: 500,
        cursor: 'pointer',
        fontFamily: 'inherit',
        transition: 'all 0.15s',
        whiteSpace: 'nowrap',
      }}
      onMouseEnter={(e) => {
        if (isEditing) return;
        e.currentTarget.style.background = colors.chipBg;
        e.currentTarget.style.color = colors.chipText;
      }}
      onMouseLeave={(e) => {
        if (isEditing) return;
        e.currentTarget.style.background = 'transparent';
        e.currentTarget.style.color = colors.ghostText;
      }}
      aria-label={ariaLabel ?? t('mealTimeChip.setServingTime')}
      aria-expanded={isEditing}
      aria-haspopup="dialog"
    >
      <svg width={compact ? 9 : 10} height={compact ? 9 : 10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="10" />
        <polyline points="12 6 12 12 16 14" />
      </svg>
      <span>{compact ? t('mealTimeChip.servingTime') : t('mealTimeChip.setTime')}</span>
      {hitAreaExtender}
    </button>
  );

  const popoverPositionStyle: React.CSSProperties = align === 'right'
    ? { right: 0, top: 'calc(100% + 4px)' }
    : { left: 0, top: 'calc(100% + 4px)' };

  return (
    <span
      ref={wrapperRef}
      style={{
        position: 'relative',
        display: 'inline-block',
        // Ensure stacking context so the popover sits above adjacent rows
        ...(isEditing ? { zIndex: POPOVER_Z } : {}),
      }}
    >
      {chipButton}

      {isEditing && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            ...popoverPositionStyle,
            zIndex: POPOVER_Z,
            background: colors.popoverBg,
            border: `1px solid ${colors.popoverBorder}`,
            borderRadius: 8,
            padding: 8,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            minWidth: 180,
            fontFamily: 'inherit',
          }}
          role="dialog"
          aria-label={t('mealTimeChip.setMealTime')}
        >
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              ref={inputRef}
              type="time"
              value={value ?? ''}
              onChange={(e) => onChange(e.target.value || undefined)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') setIsEditing(false);
              }}
              style={{
                flex: 1,
                padding: '6px 8px',
                minHeight: touch ? 44 : 32,
                borderRadius: 6,
                border: `1px solid ${colors.inputBorder}`,
                background: colors.inputBg,
                color: colors.inputText,
                fontSize: 13,
                fontFamily: 'inherit',
              }}
              aria-label={t('mealTimeChip.servingTime')}
            />
            {value && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(undefined);
                  setIsEditing(false);
                }}
                style={{
                  width: touch ? 44 : 28,
                  height: touch ? 44 : 28,
                  borderRadius: 6,
                  border: `1px solid ${colors.inputBorder}`,
                  background: 'transparent',
                  color: colors.clearText,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                }}
                aria-label={t('mealTimeChip.clearTime')}
                title={t('mealTimeChip.clearTime')}
              >
                <X size={touch ? 18 : 14} strokeWidth={2} aria-hidden />
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 4 }}>
            {presets.map((preset) => {
              const isSelected = preset === value;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(preset);
                    setIsEditing(false);
                  }}
                  style={{
                    padding: '6px 8px',
                    minHeight: touch ? 44 : 30,
                    borderRadius: 6,
                    border: `1px solid ${isSelected ? accentColor : colors.popoverBorder}`,
                    background: isSelected
                      ? `color-mix(in srgb, ${accentColor} 15%, transparent)`
                      : colors.presetBg,
                    color: isSelected ? accentColor : colors.presetText,
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer',
                    fontVariantNumeric: 'tabular-nums',
                    fontFamily: 'inherit',
                    transition: 'all 0.15s',
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) e.currentTarget.style.background = colors.presetBgHover;
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected) e.currentTarget.style.background = colors.presetBg;
                  }}
                >
                  {formatMealTime(preset, timeFormat, locale)}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </span>
  );
}

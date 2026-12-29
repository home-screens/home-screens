'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Monitor, Plus, RefreshCw, X } from 'lucide-react';
import { useLocale, useTranslate } from '@/i18n';
import { useEditorStore } from '@/stores/editor-store';
import HubNameField from './HubNameField';
import Button from '@/components/ui/Button';
import {
  declaredCanvasDimensions,
  isMainDisplay,
  isSupportedDisplayDimension,
  isValidDisplayId,
  MAX_DISPLAY_DIMENSION,
  MIN_DISPLAY_DIMENSION,
  orientDimensions,
  RESERVED_DISPLAY_IDS,
} from '@/lib/display-filter';
import { formatLastSeen } from '@/lib/time-format';
import { heartbeatPill, type HeartbeatState } from '@/lib/display-liveness';
import { settingsHref } from '@/lib/settings-route';
import { DEFAULT_DISPLAY_WIDTH, DEFAULT_DISPLAY_HEIGHT, deriveDisplayTransform, NO_VALUE } from '@/lib/constants';
import type { DisplayNode } from '@/types/config';
import type {
  DisplayApiEntry,
  ReportedViewport,
  ViewportReport,
} from '@/lib/displays-api-types';
import { useDisplayHeartbeats } from '@/hooks/useDisplayHeartbeats';
import { useWalls } from '@/hooks/useWalls';
import { WaitingWallsNotice, WallsBlock, WindowWallsNotice, wallsShowing } from '@/components/editor/settings/display/WallsPanels';
import { wallsLetInByThemselves } from '@/lib/walls-api-types';
import { displaySetupOrigin, resolveDisplaySoftwareState } from '@/lib/display-software-status';
import { dashSlug } from '@/lib/slug';
import { startingCanvasForWindow } from '@/lib/display-canvas-size';
import { SETTINGS_INPUT_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import { formatClientAddress } from '@/lib/client-address';
import Notice from '@/components/ui/Notice';
import { useOriginStatus } from '@/hooks/useOrigin';
import HubAddressUnknownNotice, { ForHomeHint } from '@/components/editor/HubAddressUnknownNotice';
import { useSettingsSaveFailedText } from '@/hooks/useSettingsAutosave';
import { canGoBackToOneWall, isOneWallHome, mainDisplayHasOwnSettings, screensAfterGoingBack } from '@/lib/one-wall-home';
import { takesOverHome } from '@/lib/editor-multi-display';
import { useConfirmStore } from '@/stores/confirm-store';
import StatusPill from '@/components/ui/StatusPill';

// Lives in `src/lib/client-address.ts`; re-exported for the callers and tests that import it from here.
export { formatClientAddress };

export interface CollapsedReport {
  width: number;
  height: number;
  lastSeen: number;
  clientAddress?: string;
  /** How many raw client reports collapsed into this row (usually 1). */
  count: number;
}

/**
 * Group raw per-client viewport reports by (source address, dimensions).
 * Two chromium tabs at the same URL produce two distinct `clientId`s but
 * obviously come from the same machine at the same resolution, so they
 * should display as one row with a "(×2)" badge rather than two
 * identical-looking entries. Dimensions alone isn't enough to collapse:
 * we want to keep "two different devices" distinct when they happen to
 * match resolution, so the source IP is part of the key.
 *
 * The grouping key uses the NORMALIZED address (via `formatClientAddress`)
 * so raw aliases like `::1` and `127.0.0.1` collapse together instead of
 * showing up as two separate "same machine" rows.
 */
export function collapseReports(reports: ViewportReport[]): CollapsedReport[] {
  const grouped = new Map<string, CollapsedReport>();
  for (const r of reports) {
    // Normalize the address the same way the UI does so "::1" and
    // "localhost" collapse into a single row instead of rendering twice.
    const addrKey = formatClientAddress(r.clientAddress) ?? '';
    const key = `${addrKey}|${r.width}x${r.height}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.count += 1;
      if (r.lastSeen > existing.lastSeen) existing.lastSeen = r.lastSeen;
    } else {
      grouped.set(key, {
        width: r.width,
        height: r.height,
        lastSeen: r.lastSeen,
        clientAddress: r.clientAddress,
        count: 1,
      });
    }
  }
  return [...grouped.values()].sort((a, b) => b.lastSeen - a.lastSeen);
}

/** One piece of a translated sentence: literal text, or a slot to render into. */
export type SentencePart = { text: string } | { name: string };

/**
 * Split a translated sentence on its named `{slots}` so the caller can render
 * something other than text in them (a code sample, a styled label) without
 * chopping the sentence into several keys. Splicing keys around the styled
 * piece is what produced "appear below as an display waiting to be added
 * waiting to be added", and it cannot survive a translation that puts the
 * pieces in a different order. Braces that are not named slots stay as text.
 */
export function splitPlaceholders(template: string, names: string[]): SentencePart[] {
  const pattern = new RegExp(`\\{(${names.join('|')})\\}`, 'g');
  const parts: SentencePart[] = [];
  let cursor = 0;
  for (const match of template.matchAll(pattern)) {
    if (match.index > cursor) parts.push({ text: template.slice(cursor, match.index) });
    parts.push({ name: match[1] });
    cursor = match.index + match[0].length;
  }
  if (cursor < template.length) parts.push({ text: template.slice(cursor) });
  return parts;
}

/** Which field an add/edit form complaint belongs to, so it can be pointed at. */
export type DisplayFormField = 'name' | 'id' | 'width' | 'height';

export interface DisplayFormProblem {
  field: DisplayFormField;
  messageKey: string;
  params?: Record<string, string | number>;
}

/**
 * The first thing wrong with what is typed into the add/edit display form, or
 * null when it can be saved. Pure, and the only place the form's rules live:
 * a resolution that slips through here reaches the canvas, and a canvas built
 * from a resolution with a digit missing is too small to lay anything out on.
 */
export function displayFormProblem(input: {
  name: string;
  id: string;
  width: number;
  height: number;
  /** An existing display keeps its own id, so it is not a conflict with itself. */
  isEdit: boolean;
  takenIds: Set<string>;
}): DisplayFormProblem | null {
  if (!input.name.trim()) {
    return { field: 'name', messageKey: 'settings.displaysIndex.formErrorName' };
  }
  // Checked ahead of isValidDisplayId, which folds the reserved set into its
  // boolean: without this, a reserved id gets the format message even though
  // its format is fine.
  if (RESERVED_DISPLAY_IDS.has(input.id)) {
    return { field: 'id', messageKey: 'settings.displaysIndex.formErrorIdReserved', params: { id: input.id } };
  }
  if (!isValidDisplayId(input.id)) {
    return { field: 'id', messageKey: 'settings.displaysIndex.formErrorId' };
  }
  if (!input.isEdit && input.takenIds.has(input.id)) {
    return { field: 'id', messageKey: 'settings.displaysIndex.formErrorIdTaken', params: { id: input.id } };
  }
  const bounds = { min: MIN_DISPLAY_DIMENSION, max: MAX_DISPLAY_DIMENSION };
  if (!isSupportedDisplayDimension(input.width)) {
    return { field: 'width', messageKey: 'settings.displaysIndex.formErrorWidth', params: bounds };
  }
  if (!isSupportedDisplayDimension(input.height)) {
    return { field: 'height', messageKey: 'settings.displaysIndex.formErrorHeight', params: bounds };
  }
  return null;
}

/** Returns the screen count for a display. */
function displayScreenCount(display: DisplayNode): number {
  return display.screens.length;
}

/* ─── Add / edit form ──────────────────────────────── */

interface DisplayFormProps {
  initial?: DisplayNode;
  prefilledId?: string;
  prefilledViewport?: ReportedViewport;
  onCancel: () => void;
  onSubmit: (display: DisplayNode) => void;
  takenIds: Set<string>;
}

function DisplayForm({ initial, prefilledId, prefilledViewport, onCancel, onSubmit, takenIds }: DisplayFormProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const { config } = useEditorStore();
  const [name, setName] = useState(initial?.name ?? '');
  const [id, setId] = useState(initial?.id ?? prefilledId ?? '');
  const [idTouched, setIdTouched] = useState(!!initial || !!prefilledId);

  // Default dimensions: existing display value > self-reported viewport > global setting > default.
  // For an existing display we also orient the initial values to match its
  // stored rotation so the form shows the actual canvas shape, not the raw
  // numbers in whatever order they happened to be stored.
  //
  // Note: a polling Pi can legitimately report `window.innerWidth === 0`
  // during initial layout or in a zero-sized popup, so we treat any
  // non-positive viewport value as "missing" rather than letting `??` lock
  // the form at width 0 and rejecting the user on submit.
  const viewportW =
    prefilledViewport?.width && prefilledViewport.width > 0 ? prefilledViewport.width : undefined;
  const viewportH =
    prefilledViewport?.height && prefilledViewport.height > 0 ? prefilledViewport.height : undefined;
  // A display that reported itself standing up starts standing up: the
  // rotation decides which side is the long one, so starting it lying down
  // would swap the size it just reported.
  const reportedUpright = viewportW !== undefined && viewportH !== undefined && viewportH > viewportW;
  // An iPad and many TVs report far fewer pixels than they have, and a canvas
  // that small makes every module's text large: they start on a usual size.
  const starting =
    viewportW !== undefined && viewportH !== undefined ? startingCanvasForWindow(viewportW, viewportH) : undefined;
  const initialTransform: 'normal' | '90' | '180' | '270' =
    initial?.displayTransform ?? deriveDisplayTransform(reportedUpright ? 'portrait' : 'landscape', false);
  const initialRawW =
    initial?.displayWidth
    ?? starting?.width
    ?? viewportW
    ?? config?.settings.displayWidth
    ?? DEFAULT_DISPLAY_WIDTH;
  const initialRawH =
    initial?.displayHeight
    ?? starting?.height
    ?? viewportH
    ?? config?.settings.displayHeight
    ?? DEFAULT_DISPLAY_HEIGHT;
  const initialOriented = orientDimensions(initialRawW, initialRawH, initialTransform);
  const [width, setWidth] = useState<number>(initialOriented.width);
  const [height, setHeight] = useState<number>(initialOriented.height);
  const [transform, setTransform] = useState<'normal' | '90' | '180' | '270'>(initialTransform);

  // Called `main` before the home has one, this is the wall it already has, so
  // its size is not a question: `addDisplay` keeps the home's.
  const isOwnWall = !initial && takesOverHome(config, id);

  const [error, setError] = useState<{ field: DisplayFormField; message: string } | null>(null);

  /**
   * Change the rotation and auto-swap the dimensions if the new orientation
   * doesn't match. Keeps the form visibly consistent with the rotation label
   * ("Normal (landscape)" always shows a wider-than-tall canvas, etc.).
   */
  const handleTransformChange = (next: 'normal' | '90' | '180' | '270') => {
    setTransform(next);
    const oriented = orientDimensions(width, height, next);
    setWidth(oriented.width);
    setHeight(oriented.height);
  };

  // Auto-derive ID from name until the user types into the ID field
  useEffect(() => {
    if (!idTouched && !initial) {
      setId(dashSlug(name));
    }
  }, [name, idTouched, initial]);

  const handleSubmit = () => {
    setError(null);
    const trimmedName = name.trim();
    const size = isOwnWall ? { width: DEFAULT_DISPLAY_WIDTH, height: DEFAULT_DISPLAY_HEIGHT } : { width, height };
    const problem = displayFormProblem({ name, id, ...size, isEdit: !!initial, takenIds });
    if (problem) {
      setError({ field: problem.field, message: t(problem.messageKey, problem.params) });
      return;
    }

    if (isOwnWall) {
      onSubmit({ id, name: trimmedName, screens: [] });
      return;
    }

    // Normalize the stored dimensions so the long edge is on whichever axis
    // the rotation demands. This keeps data consistent even if something
    // upstream (tests, imports, hand-edits) passed a contradictory pair.
    const { width: finalWidth, height: finalHeight } = orientDimensions(width, height, transform);

    // Edits: preserve the existing screens list via the `...initial` spread.
    // Creates: no `initial`, so the store's `addDisplay` defaults
    // `screens: []` for a fresh display.
    onSubmit({
      ...(initial ?? { screens: [] }),
      id,
      name: trimmedName,
      displayWidth: finalWidth,
      displayHeight: finalHeight,
      displayTransform: transform,
    });
  };

  return (
    <div className="rounded-lg border border-hs-border-strong bg-hs-hover p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-medium text-hs-text-body">
          {initial
            ? t('settings.displaysIndex.formEditTitle')
            : prefilledId
              ? t('settings.displaysIndex.formAdoptTitle', { id: prefilledId })
              : t('settings.displaysIndex.formAddTitle')}
        </h4>
        <button
          onClick={onCancel}
          className="text-hs-text-faint hover:text-hs-text-secondary transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <label className="block">
        <span className="text-xs text-hs-text-muted">{t('settings.displaysIndex.formNameLabel')}</span>
        <input
          type="text"
          value={name}
          // The form opens below the cards, often under the fold: starting in
          // its first box brings it into view.
          autoFocus={!initial}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('settings.displaysIndex.formNamePlaceholder')}
          // The field the message is about gets the danger border, so a
          // four-digit typo is findable.
          aria-invalid={error?.field === 'name'}
          className={`mt-1 block w-full ${SETTINGS_INPUT_CLASS}`}
        />
      </label>

      <label className="block">
        <span className="text-xs text-hs-text-muted">
          {t('settings.displaysIndex.formIdLabel')} <span className="text-hs-text-faint">{t('settings.displaysIndex.formIdHint')}</span>
        </span>
        <input
          type="text"
          value={id}
          // Lock the ID for both edits and adoptions: editing breaks existing
          // bookmarks, and adopting under a different ID would silently fail
          // because the polling Pi keeps using its original ID.
          disabled={!!initial || !!prefilledId}
          onChange={(e) => {
            setId(e.target.value);
            setIdTouched(true);
          }}
          placeholder={t('settings.displaysIndex.formIdPlaceholder')}
          aria-invalid={error?.field === 'id'}
          className={`mt-1 block w-full font-mono disabled:opacity-50 ${SETTINGS_INPUT_CLASS}`}
        />
        {prefilledId && !initial && (
          <FieldHint className="mt-1">
            {t('settings.displaysIndex.formIdLocked')}
          </FieldHint>
        )}
      </label>

      {isOwnWall ? (
        <FieldHint>{t('settings.displaysIndex.formOwnWall')}</FieldHint>
      ) : (<>
      {/* Per-display dimensions */}
      <div>
        <span className="text-xs text-hs-text-muted block mb-2">
          {t('common.resolution')}
          {prefilledViewport && (
            <span className="ml-2 text-hs-text-faint">
              {t('settings.displaysIndex.formReportedViewport', { width: prefilledViewport.width, height: prefilledViewport.height })}
            </span>
          )}
        </span>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[11px] text-hs-text-faint">{t('settings.displaysIndex.formWidth')}</span>
            <input
              type="number"
              min={MIN_DISPLAY_DIMENSION}
              max={MAX_DISPLAY_DIMENSION}
              value={width}
              onChange={(e) => setWidth(Number(e.target.value) || 0)}
              aria-invalid={error?.field === 'width'}
              className={`mt-1 block w-full tabular-nums ${SETTINGS_INPUT_CLASS}`}
            />
          </label>
          <label className="block">
            <span className="text-[11px] text-hs-text-faint">{t('settings.displaysIndex.formHeight')}</span>
            <input
              type="number"
              min={MIN_DISPLAY_DIMENSION}
              max={MAX_DISPLAY_DIMENSION}
              value={height}
              onChange={(e) => setHeight(Number(e.target.value) || 0)}
              aria-invalid={error?.field === 'height'}
              className={`mt-1 block w-full tabular-nums ${SETTINGS_INPUT_CLASS}`}
            />
          </label>
        </div>
        <FieldHint className="mt-2">
          {t('settings.displaysIndex.formResolutionHint')}
        </FieldHint>
        {!initial && starting?.looksLike && (
          <FieldHint className="mt-1">
            {t(starting.looksLike === 'tv' ? 'settings.displaysIndex.formTvSize' : 'settings.displaysIndex.formIPadSize', { width: starting.width, height: starting.height })}
          </FieldHint>
        )}
      </div>

      <label className="block">
        <span className="text-xs text-hs-text-muted">{t('fields.rotation')}</span>
        <select
          value={transform}
          onChange={(e) =>
            handleTransformChange(e.target.value as 'normal' | '90' | '180' | '270')
          }
          className={`mt-1 block w-full ${SETTINGS_INPUT_CLASS}`}
        >
          <option value="normal">{t('settings.displaysIndex.formRotationNormal')}</option>
          <option value="90">{t('settings.displaysIndex.formRotation90')}</option>
          <option value="180">{t('settings.displaysIndex.formRotation180')}</option>
          <option value="270">{t('settings.displaysIndex.formRotation270')}</option>
        </select>
        <FieldHint className="mt-1">
          {t('settings.displaysIndex.formRotationHint')}
        </FieldHint>
      </label>
      </>)}

      {error && (
        <Notice tone="danger" role="alert">{error.message}</Notice>
      )}

      <div className="flex items-center gap-2 justify-end">
        <Button variant="secondary" onClick={onCancel}>{t('settings.displaysIndex.formCancel')}</Button>
        <Button variant="primary" onClick={handleSubmit}>
          {initial ? tCore('actions.save') : t('settings.displaysIndex.formAddDisplay')}
        </Button>
      </div>
    </div>
  );
}

/* ─── Main section ────────────────────────────────── */

/**
 * The "All displays" landing page reachable from the sidebar's
 * `Per display → All displays` entry.
 *
 * A 2-column card grid: each card is clickable and navigates to the
 * per-display drill-down page (`?section=display&id=<id>&subtab=overview`)
 * where editing, renaming, deleting, and screen layout live. The cards
 * carry no edit, delete or edit-screens buttons of their own, because
 * `PerDisplayPage`'s Identity / Display / Header subtabs are the one home
 * for those changes.
 *
 * The Add / Adopt paths stay inline because `PerDisplayPage` doesn't
 * have an entry point for creating or adopting displays: that flow
 * only makes sense on an index page. The unadopted section and the
 * multi-reporter warning are also preserved since they're the primary
 * reason this page still has any mutating affordances at all.
 */
export default function DisplaysIndexPage({ addAsked = false, onAddOpened }: {
  /** The sidebar's "+" was pressed: open the add form. */
  addAsked?: boolean;
  /** The form is open, so coming back to this page later does not open it again. */
  onAddOpened?: () => void;
} = {}) {
  const t = useTranslate('editor');
  // The other Pi has to reach this hub at an address that works from the
  // network, with the port it is really on: the one the editor was opened at,
  // or the hub's address on the home network when that is this computer's own
  // name for itself. Until one is known there is no command to give, and a
  // made-up address in one copies cleanly and then fails.
  const hub = useOriginStatus();
  const { origin, addressUnknown } = hub;
  const hubOrigin = displaySetupOrigin(origin);
  // A hub that shows a display itself becomes the hub when a second Pi is
  // added; one with no screen of its own (a container, a Pi in a cupboard)
  // already is, and every display is a Pi of its own.
  const hubHasScreen = useEditorStore((s) => s.hostCapabilities.hubScreen);
  const locale = useLocale();
  const tCore = useTranslate('core');
  const router = useRouter();
  const { config, addDisplay, goBackToOneWall, saveConfig } = useEditorStore();

  // Heartbeat poll for the card grid and the unadopted section. Pauses on
  // hidden tabs (previously this page kept polling from a background tab);
  // see useDisplayHeartbeats for the cadence/caching contract. `refresh`
  // also backs the manual Refresh button and the post-save reload.
  const { data: apiData, refresh, refreshing } = useDisplayHeartbeats();
  // Which browsers have been let in as walls, and which are waiting. Empty
  // on a hub with no password, where every browser is let in.
  const { data: wallsData, letIn, remove: removeWall } = useWalls();
  const [adding, setAdding] = useState(false);
  const [adoptingId, setAdoptingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<'saved' | 'failed' | 'oneWall' | null>(null);
  const failedText = useSettingsSaveFailedText();
  const addFormRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!addAsked) return;
    setAdoptingId(null);
    setAdding(true);
    // Pressed again with the form already open: point at it.
    addFormRef.current?.querySelector('input')?.focus();
    onAddOpened?.();
  }, [addAsked, onAddOpened]);

  if (!config) return null;

  const displays = config.displays ?? [];
  const takenIds = new Set(displays.map((d) => d.id));
  const unadopted = apiData?.unadopted ?? [];
  const heartbeats = new Map(apiData?.displays.map((d) => [d.id, d]) ?? []);
  const walls = wallsData?.walls ?? [];
  // "for Kitchen" on a waiting row. A hub with one display has no names to
  // give, and a name the hub does not know yet is the "waiting to be added"
  // list's business.
  const displayNameFor = (displayId: string | null): string | null => {
    if (displays.length === 0) return null;
    const match = displays.find((d) => (displayId === null ? isMainDisplay(d.id) : d.id === displayId));
    return match?.name ?? null;
  };
  // A wall waiting under a name the hub does not have is let in by Add, in
  // the list below; it is not offered a second button here.
  const knownIds = new Set(displays.map((d) => d.id));
  const waitingForKnown = walls.filter((w) => w.status === 'waiting' && (w.displayId === null || knownIds.has(w.displayId) || displays.length === 0 && isMainDisplay(w.displayId)));

  /**
   * Run a local mutation and immediately persist it to disk. Display CRUD
   * auto-saves (unlike profiles, which use a separate Save button) because
   * the user's mental model is "I added this display, now it exists", and
   * anything less means a navigation to `/display/<id>` reads stale config
   * from disk and hits DisplayNotFound even though the UI shows success.
   */
  const mutateAndSave = async (mutate: () => void, done: 'saved' | 'oneWall' = 'saved') => {
    mutate();
    setSaving(true);
    setSaveMessage(null);
    try {
      await saveConfig();
      setSaveMessage(done);
      setTimeout(() => setSaveMessage(null), done === 'saved' ? 2000 : 6000);
      refresh();
    } catch {
      setSaveMessage('failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = async (display: DisplayNode) => {
    setAdding(false);
    setAdoptingId(null);
    await mutateAndSave(() => addDisplay(display, t('settings.displaysIndex.mainDisplayName')));
  };

  // A main display with no screens gives the home back the ones it had before.
  const goingBack = screensAfterGoingBack(config);
  const screensComeBack = () => t('settings.displaysIndex.oneWall.confirmBack', { count: goingBack.count, name: displays[0].name });

  /**
   * Fold the main display back into a home with one wall. No screen that a
   * wall shows is thrown away, so the question has the plain button and not
   * the red one.
   */
  const handleGoBack = async () => {
    const main = displays[0];
    const ok = await useConfirmStore.getState().confirm({
      title: t('settings.displaysIndex.oneWall.confirmTitle'),
      message: [
        goingBack.from === 'home'
          ? `${screensComeBack()} ${t('settings.displaysIndex.oneWall.confirmList')}`
          : `${t('settings.displaysIndex.oneWall.confirmScreens', { count: goingBack.count })} ${t('settings.displaysIndex.oneWall.confirmRest')}`,
        ...(goingBack.older > 0 ? [t('settings.displaysIndex.oneWall.confirmOlder', { count: goingBack.older })] : []),
        [
          ...(mainDisplayHasOwnSettings(config) ? [t('settings.displaysIndex.oneWall.confirmOwn', { name: main.name })] : []),
          t('settings.displaysIndex.oneWall.confirmLater'),
        ].join(' '),
      ].join('\n\n'),
      confirmLabel: t('settings.displaysIndex.oneWall.button'),
      variant: 'primary',
    });
    if (!ok) return;
    setAdding(false);
    setAdoptingId(null);
    await mutateAndSave(goBackToOneWall, 'oneWall');
  };

  /**
   * Open a display's per-display detail page. Single source of truth for
   * editing name / resolution / rotation / screens: all the affordances
   * that used to live as inline buttons on each row.
   */
  const openDisplay = (id: string) => {
    router.push(settingsHref({ kind: 'display', displayId: id, subtab: 'overview' }));
  };

  // First-visit copy vs. the concise header existing multi-display installs
  // already understand. The empty-state version has to answer three questions
  // a new user will ask the moment they land here: "what is this?", "why would
  // I want it?", and "is it safe to click Add?". The populated version assumes
  // the user already knows the answers and gets out of the way.
  const isEmpty = isOneWallHome(displays);

  return (
    <section>
      <div className="flex items-start justify-between mb-5">
        <div className="max-w-2xl">
          <div className="text-[10px] uppercase tracking-wider text-hs-text-faint mb-1">{t('settings.displaysIndex.breadcrumb')}</div>
          <h1 className="text-xl font-semibold text-hs-text-primary">
            {isEmpty
              ? t('settings.displaysIndex.heroNew')
              : t('settings.displaysIndex.heroExisting', { count: displays.length })}
          </h1>
          {isEmpty ? (
            <p className="text-sm text-hs-text-faint mt-1 leading-relaxed">
              {t('settings.displaysIndex.emptyLead')}
            </p>
          ) : (
            <p className="text-sm text-hs-text-faint mt-1">
              {t('settings.displaysIndex.populatedDescriptionPrefix')}
              <a
                href={settingsHref({ kind: 'defaults', page: 'screen' })}
                onClick={(e) => {
                  e.preventDefault();
                  router.push(settingsHref({ kind: 'defaults', page: 'screen' }));
                }}
                className="text-hs-accent hover:text-hs-accent-hover underline decoration-dashed underline-offset-2"
              >
                {t('settings.displaysIndex.defaultsLink')}
              </a>
              {t('settings.displaysIndex.populatedDescriptionSuffix')}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button
            onClick={refresh}
            disabled={refreshing}
            className="text-xs text-hs-text-faint hover:text-hs-text-secondary flex items-center gap-1 disabled:opacity-50"
            title={t('settings.displaysIndex.refreshHeartbeatsTitle')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </button>
          {!adding && (
            <button
              onClick={() => setAdding(true)}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md bg-hs-card border border-hs-border-strong text-hs-text-secondary hover:text-hs-text-primary hover:bg-hs-hover transition-colors"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
              {t('settings.displaysIndex.addDisplay')}
            </button>
          )}
        </div>
      </div>

      <HubNameField />

      <WaitingWallsNotice walls={waitingForKnown} displayName={displayNameFor} onLetIn={letIn} />
      {wallsData && (
        <WindowWallsNotice
          data={wallsData}
          places={displays
            .filter((display) => wallsShowing(wallsLetInByThemselves(walls), display.id).length > 0)
            .map((display) => ({
              id: display.id,
              name: display.name,
              href: settingsHref({ kind: 'display', displayId: display.id, subtab: 'overview' }),
            }))}
        />
      )}
      {/* A hub with one display has no card to open, so its walls are listed here. */}
      {isEmpty && <WallsBlock walls={walls} displayId={null} onRemove={removeWall} className="mb-5" />}

      {/* Registered displays: 2-column card grid, or first-visit explainer */}
      {!isEmpty ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-5">
          {displays.map((display) => (
            <DisplayCard
              key={display.id}
              display={display}
              heartbeat={heartbeats.get(display.id) ?? null}
              hubVersion={apiData?.hubVersion}
              showingIn={wallsData?.passwordSet ? wallsShowing(walls, display.id).length : null}
              onOpen={() => openDisplay(display.id)}
            />
          ))}
        </div>
      ) : (
        !adding && (
          // First-visit explainer. We deliberately keep this card visually
          // heavier than the old one-liner: a new user lands here with no
          // context, and the opt-in step (Add display → auto-bootstrap of
          // "Main") is irreversible enough that it deserves a paragraph of
          // reassurance rather than a single neutral-500 line.
          <div className="rounded-lg border border-hs-border bg-hs-panel/40 px-5 py-5 mb-5">
            <div className="text-sm font-medium text-hs-text-body mb-1.5">
              {t('settings.displaysIndex.emptyTitle')}
            </div>
            <p className="text-[13px] text-hs-text-muted leading-relaxed mb-3">
              {t('settings.displaysIndex.emptyParagraphPart1')}
              <span className="text-hs-text-body font-medium">{t('settings.displaysIndex.mainDisplayName')}</span>
              {t('settings.displaysIndex.emptyParagraphPart2')}
            </p>
            <ul className="text-[13px] text-hs-text-muted space-y-1.5 mb-3">
              <li className="flex gap-2">
                <span className="text-hs-text-faint shrink-0">→</span>
                <span>
                  {t('settings.displaysIndex.emptyBullet1Prefix')}
                  <span className="text-hs-text-body font-medium">{t('settings.displaysIndex.addDisplay')}</span>
                  {t('settings.displaysIndex.emptyBullet1Suffix')}
                </span>
              </li>
            </ul>
            {/* What the second Pi needs is for the day there is one: closed
                until asked for, so a one-wall home is not handed an install
                command and the word "hub" on its first visit. */}
            <details className="text-[13px] text-hs-text-muted" data-testid="other-pi-setup">
              <summary className="cursor-pointer text-hs-text-faint hover:text-hs-text-muted">
                {t(hubHasScreen ? 'settings.displaysIndex.otherPiSummary' : 'settings.displaysIndex.otherPiSummaryNoHubScreen')}
              </summary>
              <div className="mt-2 space-y-1.5 leading-relaxed">
                <p>{t(hubHasScreen ? 'settings.displaysIndex.otherPiHub' : 'settings.displaysIndex.otherPiHubNoHubScreen')}</p>
                <p data-testid="other-pi-command">
                  {splitPlaceholders(
                    t(hubOrigin
                      ? (hubHasScreen ? 'settings.displaysIndex.emptyBullet2' : 'settings.displaysIndex.emptyBullet2NoHubScreen')
                      : (hubHasScreen ? 'settings.displaysIndex.emptyBullet2NoAddress' : 'settings.displaysIndex.emptyBullet2NoAddressNoHubScreen')),
                    ['command', 'label'],
                  ).map((part, i) => {
                    if ('text' in part) return <span key={i}>{part.text}</span>;
                    if (part.name === 'command') {
                      return (
                        <code key={i} className="text-[12px] px-1 py-0.5 rounded bg-hs-card text-hs-text-secondary">
                          {`install.sh --display-only --backend ${hubOrigin}`}
                        </code>
                      );
                    }
                    return (
                      <span key={i} className="text-hs-warning-ink">
                        {t('settings.displaysIndex.unadoptedLabel')}
                      </span>
                    );
                  })}
                </p>
                {/* A hub in a container that was never told its address: say
                    why there is no command and how to give it one. */}
                {!hubOrigin && (addressUnknown || hub.noAnswer) && (
                  <HubAddressUnknownNotice hub={hub} audience="display" size="sm" />
                )}
                <ForHomeHint hub={hub} />
              </div>
            </details>
          </div>
        )
      )}

      {/* The way back for a home whose list holds only the main display. */}
      {canGoBackToOneWall(displays) && !adding && (
        <div
          className="rounded-lg border border-hs-border bg-hs-panel/40 px-5 py-4 mb-5 flex items-center gap-5"
          data-testid="back-to-one-wall"
        >
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-hs-text-body mb-1">{t('settings.displaysIndex.oneWall.title')}</div>
            <p className="text-[13px] text-hs-text-muted leading-relaxed">{goingBack.from === 'home' ? screensComeBack() : t('settings.displaysIndex.oneWall.body')}</p>
          </div>
          <Button variant="secondary" className="shrink-0" disabled={saving} onClick={handleGoBack}>
            {t('settings.displaysIndex.oneWall.button')}
          </Button>
        </div>
      )}

      {/* Add form */}
      {adding && !adoptingId && (
        <div className="mb-5" ref={addFormRef}>
          <DisplayForm
            takenIds={takenIds}
            onCancel={() => setAdding(false)}
            onSubmit={handleAdd}
          />
        </div>
      )}

      {/* Unadopted: unchanged from the mockup, which renders this block
          identically to the current implementation. */}
      {unadopted.length > 0 && (
        <Notice tone="warning" icon={Monitor} title={t('settings.displaysIndex.unadoptedWaiting', { count: unadopted.length })}>
          <FieldHint className="mb-3">
            {t('settings.displaysIndex.unadoptedHintPrefix')}
            <strong>{t('settings.displaysIndex.adoptStrong')}</strong>
            {t('settings.displaysIndex.unadoptedHintSuffix')}
          </FieldHint>
          <div className="space-y-2">
            {unadopted.map((un) => {
              const isAdopting = adoptingId === un.id;
              if (isAdopting) {
                return (
                  <DisplayForm
                    key={un.id}
                    prefilledId={un.id}
                    prefilledViewport={un.reportedViewport}
                    takenIds={takenIds}
                    onCancel={() => setAdoptingId(null)}
                    onSubmit={handleAdd}
                  />
                );
              }
              const viewports = collapseReports(un.viewportReports ?? []);
              const multipleReporters = viewports.length > 1;
              const soleReporter = viewports.length === 1 ? viewports[0] : null;
              return (
                <div
                  key={un.id}
                  data-testid={`unadopted-display-${un.id}`}
                  className="rounded-md border border-hs-border-strong bg-hs-card px-3 py-2.5 flex items-start gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <code className="text-xs font-mono text-hs-warning-ink">{un.id}</code>
                    <div className="flex items-center gap-3 text-[11px] text-hs-text-faint mt-0.5 flex-wrap">
                      {un.lastSeen && <span>{t('settings.displaysIndex.lastSeenLabel', { time: formatLastSeen(un.lastSeen, locale) })}</span>}
                      {soleReporter && (
                        <>
                          <span className="tabular-nums">
                            {t('settings.displaysIndex.reportedDimensions', { width: soleReporter.width, height: soleReporter.height })}
                          </span>
                          {formatClientAddress(soleReporter.clientAddress) && (
                            <span className="font-mono text-hs-text-faint">
                              {t('settings.displaysIndex.reportedFrom', { address: formatClientAddress(soleReporter.clientAddress) ?? '' })}
                            </span>
                          )}
                        </>
                      )}
                      {viewports.length === 0 && un.reportedViewport && (
                        <span className="tabular-nums">
                          {t('settings.displaysIndex.reportedDimensions', { width: un.reportedViewport.width, height: un.reportedViewport.height })}
                        </span>
                      )}
                    </div>
                    {multipleReporters && (
                      <Notice tone="warning" size="sm" className="mt-2" title={t('settings.displaysIndex.multipleClientsHeading', { count: viewports.length })}>
                        <ul className="mt-1 space-y-0.5 text-hs-text-muted">
                          {viewports.map((v, i) => {
                            const addr = formatClientAddress(v.clientAddress);
                            return (
                              <li key={`${v.clientAddress ?? '?'}-${v.width}x${v.height}-${i}`} className="tabular-nums">
                                {addr && (
                                  <span className="font-mono text-hs-warning-ink/80">{addr}</span>
                                )}
                                {addr && <span className="text-hs-text-faint"> · </span>}
                                {v.width}×{v.height}
                                <span className="text-hs-text-faint"> · {formatLastSeen(v.lastSeen, locale)}</span>
                              </li>
                            );
                          })}
                        </ul>
                        <p className="text-hs-text-faint mt-1">
                          {t('settings.displaysIndex.multipleClientsParagraphPrefix')}
                          <code>--display-id</code>
                          {t('settings.displaysIndex.multipleClientsParagraphSuffix')}
                        </p>
                      </Notice>
                    )}
                  </div>
                  <Button variant="secondary" onClick={() => setAdoptingId(un.id)}>
                    {t('settings.displaysIndex.adoptButton')}
                  </Button>
                </div>
              );
            })}
          </div>
        </Notice>
      )}

      {/* Auto-save status toast */}
      {(saving || saveMessage) && (
        <div className="flex items-center gap-2 mt-6 border-t border-hs-border pt-4 text-xs">
          {saving && <span className="text-hs-text-faint">{tCore('status.saving')}</span>}
          {!saving && saveMessage && (
            <span className={saveMessage === 'failed' ? 'text-hs-danger' : 'text-hs-success'} data-testid="displays-save-status">
              {saveMessage === 'saved'
                ? t('common.saved')
                : saveMessage === 'oneWall'
                  ? t('settings.displaysIndex.oneWall.done')
                  : failedText}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

/* ─── Display card (2-column grid) ────────────────── */

/**
 * One card in the displays grid. Mockup structure:
 *
 *   +------------------------------------------------+
 *   | [thumb]  Name               | [status pill]   |
 *   |          code                                  |
 *   +------------------------------------------------+
 *   | 1920×1080 · normal · 4 screens · 192.168.…    |
 *   +------------------------------------------------+
 *
 * The entire card is a button: clicking it navigates to
 * `?section=display&id=<id>&subtab=overview`. Main gets a subtle blue
 * ring so the user can pick it out at a glance. Multi-reporter cards
 * get a warning strip below the metadata row.
 */
const STATUS_LABEL_KEY: Record<HeartbeatState, string> = {
  online: 'settings.displaysIndex.statusOnline',
  idle: 'settings.displaysIndex.statusIdle',
  offline: 'settings.displaysIndex.statusOffline',
};

function DisplayCard({
  display,
  heartbeat,
  hubVersion,
  showingIn,
  onOpen,
}: {
  display: DisplayNode;
  heartbeat: DisplayApiEntry | null;
  hubVersion?: string;
  /** How many browsers have been let in for this display; null on a hub with no password. */
  showingIn: number | null;
  onOpen: () => void;
}) {
  const t = useTranslate('editor');
  const locale = useLocale();
  const lastSeen = heartbeat?.lastSeen ?? null;
  // Only the two states the user can or should act on get a chip here. A
  // display that is up to date, still settling in, or simply not running the
  // reporter has nothing worth spending a line of the card on: the detail
  // page carries the full story.
  const software = resolveDisplaySoftwareState(heartbeat?.displaySoftware, hubVersion);
  const oriented = display.displayWidth && display.displayHeight
    ? declaredCanvasDimensions(display.displayWidth, display.displayHeight, display.displayTransform)
    : null;
  const dimensions = oriented ? `${oriented.width}×${oriented.height}` : null;
  const screenCount = displayScreenCount(display);
  const currentScreenName = heartbeat?.status?.currentScreen?.name || null;
  const isMain = isMainDisplay(display.id);

  const reports = collapseReports(heartbeat?.viewportReports ?? []);
  const primaryReporter = reports[0];
  const reporterIp = formatClientAddress(primaryReporter?.clientAddress);
  const multipleReporters = reports.length > 1;

  const pill = heartbeatPill(lastSeen);
  const status = {
    tone: pill.tone,
    bordered: pill.bordered,
    // Never heard from: the word alone, since there is no time to give.
    label: pill.kind === 'never' || !lastSeen
      ? t('settings.perDisplayPage.header.statusOffline')
      : t(STATUS_LABEL_KEY[pill.kind], { time: formatLastSeen(lastSeen, locale) }),
  };

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`text-left rounded-xl border px-5 py-4 transition-colors ${
        isMain
          ? 'border-hs-accent/30 bg-hs-panel/50 hover:border-hs-accent/50 hover:bg-hs-card/60'
          : 'border-hs-border bg-hs-panel/40 hover:border-hs-border-strong hover:bg-hs-card/60'
      }`}
    >
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-hs-text-primary truncate">{display.name}</div>
          <code className="text-[10px] text-hs-text-faint font-mono">{display.id}</code>
        </div>
        <StatusPill tone={status.tone} bordered={status.bordered} dot>
          {status.label}
        </StatusPill>
      </div>
      <div className="flex items-center gap-3 text-[11px] text-hs-text-faint flex-wrap">
        {dimensions && <span className="tabular-nums">{dimensions}</span>}
        <span>
          {display.displayTransform && display.displayTransform !== 'normal'
            ? t('settings.displaysIndex.rotationDegrees', { degrees: display.displayTransform })
            : t('settings.displaysIndex.rotationNormal')}
        </span>
        <span>
          {t('settings.displaysIndex.screenCount', { count: screenCount })}
        </span>
        {/* What it showed last is not what it shows now once it stops checking in. */}
        {currentScreenName && pill.kind !== 'offline' && pill.kind !== 'never' && (
          <span className="truncate">
            {t('settings.displaysIndex.currentScreenLabel', { name: currentScreenName })}
          </span>
        )}
        {showingIn !== null && showingIn > 0 && (
          <span className="text-hs-text-secondary" data-testid="display-showing-in">
            {t('settings.walls.showingIn', { count: showingIn })}
          </span>
        )}
        {reporterIp ? (
          <span className="font-mono text-hs-text-faint">{reporterIp}</span>
        ) : (
          <span className="font-mono text-hs-text-faint">{NO_VALUE}</span>
        )}
        {(software.kind === 'outdated' || software.kind === 'needs-setup') && (
          <StatusPill tone="warning" dot data-testid="display-software-chip">
            {software.kind === 'outdated'
              ? t('settings.displaysIndex.softwareUpdateWaiting')
              : t('settings.displaysIndex.softwareNeedsSetup')}
          </StatusPill>
        )}
      </div>
      {/* With a password set, "Showing in N places" and the display's own
          page say who is showing it; this older list is for a hub without
          one, where no walls are kept. */}
      {multipleReporters && showingIn === null && (
        <Notice tone="warning" size="sm" className="mt-3" title={t('settings.displaysIndex.multipleClientsCardHeading', { count: reports.length })}>
          <ul className="mt-1 space-y-0.5 text-hs-text-muted">
            {reports.map((v, i) => {
              const addr = formatClientAddress(v.clientAddress);
              return (
                <li
                  key={`${v.clientAddress ?? '?'}-${v.width}x${v.height}-${i}`}
                  className="tabular-nums"
                >
                  {addr && <span className="font-mono text-hs-warning-ink/80">{addr}</span>}
                  {addr && <span className="text-hs-text-faint"> · </span>}
                  {v.width}×{v.height}
                  {v.count > 1 && <span className="text-hs-text-faint"> · {t('settings.displaysIndex.tabsSuffix', { count: v.count })}</span>}
                  <span className="text-hs-text-faint"> · {formatLastSeen(v.lastSeen, locale)}</span>
                </li>
              );
            })}
          </ul>
        </Notice>
      )}
    </button>
  );
}

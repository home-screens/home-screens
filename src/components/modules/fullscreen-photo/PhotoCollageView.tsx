'use client';

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaListItem, PictureFrame } from '@/types/config';
import { useFetchData } from '@/hooks/useFetchData';
import { useModuleCommand } from '@/hooks/useModuleCommand';
import type { MediaRotationControls } from '@/hooks/useRotatingIndex';
import { useAuthImageState } from '@/components/display/useAuthImage';
import { DISPLAY_FETCH_LONG_TIMEOUT_MS } from '@/lib/display-fetch';
import { photoSlideshowUrl, FETCH_KEY_REGISTRY } from '@/lib/fetch-keys';
import type { PictureBox } from '@/lib/media-paths';
import { collageClockBackdrop, photoThemeTokens } from '@/lib/fullscreen-photo-theme';
import { normalizePhotoSource } from '@/lib/photo-source';
import {
  COLLAGE_BOARDS,
  advanceCollageWall,
  COLLAGE_AHEAD_MS,
  collageArrivalDelayMs,
  collagePictureShape,
  collageSettings,
  collageStep,
  collageStepMs,
  msToNextCollageStep,
  replaceCollagePicture,
  upcomingCollagePictures,
  type CollagePicture,
  type CollageWall,
} from '@/lib/photo-collage';
import { collagePictureUrl, collagePlan, placedPrint, planHasSlot, type CollagePlan } from '@/lib/collage-places';
import { useTranslate } from '@/i18n';
import { useSetupSentence } from '../ModuleStates';
import { useModuleSurface } from '../module-surface';
import { assetKey } from '../shared/usePhotoList';
import { handleSlideshowCommand } from '../shared/slideshow-commands';
import { readyWhenDecoded } from '../shared/useCrossfadeLayers';
import FramedPicture from '../shared/FramedPicture';
import { PhotoControls, photoAlbumName } from '../shared/PhotoControls';
import { ClockOverlay, photoListState } from './FullscreenPhotoParts';
import { CollageArrangingContext, type CollageArranging } from './collage-arranging';
import CollageArrangeBox from './CollageArrangeBox';
import type { FullscreenPhotoModuleProps } from './FullscreenPhotoModule';

/** The canvas the collage is laid out for until the box size is known: a portrait 1080p wall. */
const DEFAULT_CANVAS: PictureBox = { w: 1080, h: 1920 };
const NO_ITEMS: MediaListItem[] = [];

/** How long a print takes to fade in once its picture is painted, and to fade out once its replacement is. */
const FADE_MS = 900;
/** How soon after the collage is put up an opening picture must be ready to count as arriving with the screen. */
const WITH_SCREEN_MS = 700;
/** A print that is leaving goes anyway after this long, when its replacement never loads. */
const LEAVE_ANYWAY_MS = 8_000;

/**
 * A picture the next change will bring, fetched and decoded before it is
 * needed. It holds the picture in the wall's shared cache until the print
 * that shows it takes over, so the print has it at once.
 */
function PictureAhead({ src }: { src: string | undefined }) {
  const { url } = useAuthImageState(src);
  // Kept, so the browser does not throw the decoded picture away before the print asks for it.
  const decoded = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!url) return;
    const img = new Image();
    img.src = url;
    if (typeof img.decode === 'function') img.decode().catch(() => { /* the print reports a picture that cannot be shown */ });
    decoded.current = img;
    return () => { decoded.current = null; };
  }, [url]);
  return null;
}

interface PrintProps {
  picture: CollagePicture;
  item: MediaListItem;
  /** Where the collage's pictures go. One that is leaving keeps the plan it was put up with. */
  plan: CollagePlan;
  frame: PictureFrame;
  /** Set while the collage is being arranged in the editor: the print gets its handles. */
  arranging: CollageArranging | null;
  root: React.RefObject<HTMLDivElement | null>;
  /** How long to wait before the picture is put in the print: its turn in a whole deal. */
  delayMs: number;
  /** One of the pictures the collage opened with: up with the screen when it is in hand, not faded in. */
  opening: boolean;
  /** On its way out: another print has its slot. It stays whole until `go`. */
  leaving: boolean;
  /** Its replacement is painted (or there is none): fade now. */
  go: boolean;
  onReady: (id: string) => void;
  onFailed: (id: string) => void;
  /** Faded out and ready to be taken down. */
  onGone: (id: string) => void;
}

/**
 * One print of the collage. Its picture is fetched and decoded while the
 * print is still see-through, and only then is the print's shape known (the
 * list does not say how wide a picture is), so it is sized, placed and faded
 * in together: nothing on the wall jumps.
 */
function CollagePrintView({ picture, item, plan, frame, arranging, root, delayMs, opening, leaving, go, onReady, onFailed, onGone }: PrintProps) {
  const { url, status } = useAuthImageState(collagePictureUrl(plan, picture.slot, item.url));
  const [shape, setShape] = useState<number | null>(null);
  // The picture is fetched right away and put in the print on its turn, so
  // the browser prepares one picture a frame and not the whole deal at once.
  const [turn, setTurn] = useState(delayMs <= 0);
  useEffect(() => {
    if (turn) return;
    const timer = setTimeout(() => setTurn(true), delayMs);
    return () => clearTimeout(timer);
  }, [turn, delayMs]);
  // An opening picture that is ready while the screen is still arriving is
  // simply there, as part of the screen. A later one fades in as any other.
  const mountedAt = useRef(0);
  useEffect(() => { mountedAt.current = performance.now(); }, []);
  const [withScreen, setWithScreen] = useState(false);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  useEffect(() => {
    if (status === 'failed') failedRef.current(picture.id);
  }, [status, picture.id]);

  // Leaving: whole until the print that took its slot is painted, then a
  // fade, then down. One that waits too long goes anyway.
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const fading = leaving && (go || waitedTooLong);
  useEffect(() => {
    if (!leaving) return;
    const timer = fading
      ? setTimeout(() => onGone(picture.id), FADE_MS + 100)
      : setTimeout(() => setWaitedTooLong(true), LEAVE_ANYWAY_MS);
    return () => clearTimeout(timer);
  }, [leaving, fading, picture.id, onGone]);

  const print = placedPrint(plan, picture, shape ?? 1);
  if (!print) return null;
  const shown = shape !== null && !fading;
  const spot = plan.kind === 'arranged' ? plan.spots[picture.slot] : undefined;
  return (
    <>
    <FramedPicture
      left={print.left}
      top={print.top}
      width={print.width}
      height={print.height}
      frame={frame}
      tilt={print.angle}
      zIndex={print.z}
      testId="collage-print"
      // Each print keeps a layer of its own. Without it the browser gives a
      // fading print a layer when the fade starts and takes it back when it
      // ends, and every print lying over it is drawn again both times: on a
      // Pi 4 that was two stalls of about a tenth of a second for each
      // picture that changed. A print that is not fading costs nothing.
      style={{ opacity: shown ? 1 : 0, transition: withScreen && !fading ? 'none' : `opacity ${FADE_MS}ms ease-in-out`, willChange: 'opacity' }}
    >
      <img
        src={(turn && url) || undefined}
        alt=""
        className="w-full h-full"
        style={{ display: 'block', objectFit: 'cover' }}
        onLoad={(event) => {
          const img = event.currentTarget;
          readyWhenDecoded(
            img,
            () => {
              if (opening && performance.now() - mountedAt.current < WITH_SCREEN_MS) setWithScreen(true);
              setShape(collagePictureShape(img.naturalWidth, img.naturalHeight));
              readyRef.current(picture.id);
            },
            () => failedRef.current(picture.id),
          );
        }}
        onError={() => failedRef.current(picture.id)}
      />
    </FramedPicture>
    {arranging && spot && !leaving && <CollageArrangeBox slot={picture.slot} spot={spot} print={print} arranging={arranging} root={root} />}
    </>
  );
}

interface Leaving {
  picture: CollagePicture;
  item: MediaListItem;
  /** The plan it was put up with, which it keeps on its way out. */
  plan: CollagePlan;
  /** The print that took its slot; this one goes once that one is painted. */
  replacedBy: string | null;
}

/**
 * The Full-Screen Photo's collage mode: many pictures at once, scattered,
 * tilted and overlapping, with new ones on the household's clock. A collage
 * that is not changing is a still picture; a change is a fade of the prints
 * that change and nothing else moves.
 */
export default function PhotoCollageView({ config, style, timezone, fullscreenTheme, timeFormat, screenId, moduleId, boxSize }: FullscreenPhotoModuleProps) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const setupSentence = useSetupSentence();
  const surface = useModuleSurface();
  const onWall = !!(screenId && moduleId);
  const showClock = config.showClock ?? true;
  const settings = useMemo(() => collageSettings(config), [config]);
  const box = boxSize ?? DEFAULT_CANVAS;

  const listUrl = photoSlideshowUrl(config);
  const refreshMs = config.refreshIntervalMs ?? FETCH_KEY_REGISTRY['fullscreen-photo']?.ttlMs ?? 600_000;
  const [data, error] = useFetchData<MediaListItem[]>(listUrl, refreshMs, { timeoutMs: DISPLAY_FETCH_LONG_TIMEOUT_MS });
  // Stills only: a source that sent a film anyway is not asked to play it.
  const items = useMemo(() => (data ?? NO_ITEMS).filter((item) => item.type === 'image'), [data]);
  const keys = useMemo(() => items.map(assetKey), [items]);
  // Every picture this collage has been dealt, so a print outlives a list
  // read that no longer names it (a cloud album deals a new set each read).
  const known = useRef(new Map<string, MediaListItem>());
  for (const item of items) known.current.set(assetKey(item), item);

  // ── The clock, and a hand on it ──
  const shown = Math.min(settings.count, items.length);
  const stepMs = collageStepMs(settings, shown);
  // The step is kept with the step length it was read at. One at a time, a
  // step's length follows how many pictures are up, which is not known until
  // the list is in: a step read at the old length is a different count
  // altogether, and dealing by it put a collage up only to replace every
  // picture a moment later.
  const [clock, setClock] = useState(() => ({ stepMs, step: collageStep(new Date(), timezone, stepMs) }));
  const step = clock.step;
  const onStep = clock.stepMs === stepMs;
  const [paused, setPaused] = useState(false);
  const [skipped, setSkipped] = useState(0);
  // The step whose pictures are being fetched ahead; it only counts while it is the next one.
  const [ahead, setAhead] = useState<number | null>(null);
  useEffect(() => {
    const read = () => setClock((was) => {
      const now = collageStep(new Date(), timezone, stepMs);
      return was.stepMs === stepMs && was.step === now ? was : { stepMs, step: now };
    });
    if (paused) {
      // Held where it is, unless the step length itself changed under it.
      setClock((was) => (was.stepMs === stepMs ? was : { stepMs, step: collageStep(new Date(), timezone, stepMs) }));
      return;
    }
    read();
    let timer: ReturnType<typeof setTimeout>;
    let aheadTimer: ReturnType<typeof setTimeout>;
    const arm = () => {
      const wait = msToNextCollageStep(new Date(), timezone, stepMs);
      // Shortly before the change, start fetching what it will bring.
      aheadTimer = setTimeout(() => setAhead(collageStep(new Date(), timezone, stepMs) + 1), Math.max(0, wait - COLLAGE_AHEAD_MS));
      // A little past the boundary, so the reading is on the new step.
      timer = setTimeout(() => {
        read();
        arm();
      }, wait + 60);
    };
    arm();
    return () => {
      clearTimeout(timer);
      clearTimeout(aheadTimer);
    };
  }, [timezone, stepMs, paused]);

  const controls: MediaRotationControls = useMemo(() => ({
    next: () => setSkipped((n) => n + 1),
    back: () => setSkipped((n) => n - 1),
    paused,
    setPaused,
  }), [paused]);
  useModuleCommand('fullscreen-photo', (action) => handleSlideshowCommand(controls, action));

  // ── The wall ──
  const [wall, setWall] = useState<CollageWall | null>(null);
  const [leaving, setLeaving] = useState<Leaving[]>([]);
  const [painted, setPainted] = useState<ReadonlySet<string>>(() => new Set());
  // Pictures that would not load, left out of every later deal of this list.
  const bad = useRef(new Set<string>());
  const plan = useMemo(() => collagePlan(config, box, shown), [config, box, shown]);
  // Only in the editor, and only while this collage's pictures are being arranged there.
  const arrangingNow = useContext(CollageArrangingContext);
  const arranging = plan.kind === 'arranged' ? arrangingNow : null;
  const root = useRef<HTMLDivElement | null>(null);
  // The pictures the collage opened with, which come up with the screen and are not dealt in.
  const openingIds = useRef<Set<string> | null>(null);
  const planRef = useRef(plan);
  planRef.current = plan;

  useEffect(() => {
    if (!onStep) return;
    const usable = keys.filter((key) => !bad.current.has(key));
    setWall((was) => {
      const next = advanceCollageWall(was, usable, { shown: Math.min(shown, usable.length), change: settings.change, step, skipped });
      if (openingIds.current === null && next.pictures.length > 0) openingIds.current = new Set(next.pictures.map((picture) => picture.id));
      if (was && next !== was) {
        const still = new Set(next.pictures.map((picture) => picture.id));
        const gone = was.pictures.filter((picture) => !still.has(picture.id));
        if (gone.length > 0) {
          setLeaving((list) => [
            ...list,
            ...gone.flatMap((picture) => {
              const item = known.current.get(picture.key);
              if (!item || !planHasSlot(planRef.current, picture.slot)) return [];
              return [{ picture, item, plan: planRef.current, replacedBy: next.pictures.find((fresh) => fresh.slot === picture.slot)?.id ?? null }];
            }),
          ]);
        }
      }
      return next;
    });
  }, [keys, shown, settings.change, step, skipped, onStep]);

  const upcoming = useMemo(() => {
    if (paused || !onStep || ahead !== step + 1) return [];
    const usable = keys.filter((key) => !bad.current.has(key));
    return upcomingCollagePictures(wall, usable, { shown: Math.min(shown, usable.length), change: settings.change, step, skipped });
  }, [paused, onStep, ahead, step, keys, wall, shown, settings.change, skipped]);

  const printReady = useCallback((id: string) => {
    setPainted((was) => (was.has(id) ? was : new Set(was).add(id)));
  }, []);
  const printFailed = useCallback((id: string) => {
    setWall((was) => {
      if (!was) return was;
      const failed = was.pictures.find((picture) => picture.id === id);
      if (!failed) return was;
      bad.current.add(failed.key);
      return replaceCollagePicture(was, id, Array.from(known.current.keys()).filter((key) => !bad.current.has(key)));
    });
    // Whatever it was replacing has nothing to wait for now.
    setPainted((was) => new Set(was).add(id));
  }, []);
  const printGone = useCallback((id: string) => {
    setLeaving((list) => list.filter((entry) => entry.picture.id !== id));
  }, []);

  // ── What is behind it ──
  const theme = photoThemeTokens(config.theme, fullscreenTheme);
  const clockBackdrop = { clockBackdrop: config.clockBackdrop ?? collageClockBackdrop(theme, config.clockBackdropColor), clockBackdropColor: config.clockBackdropColor };
  const board = settings.background === 'theme' ? null : COLLAGE_BOARDS[settings.background];
  const ground: React.CSSProperties = board
    ? { backgroundColor: board.under, backgroundImage: `url(${board.src})`, backgroundSize: `${board.tile}px ${board.tile}px`, backgroundRepeat: 'repeat' }
    : { backgroundColor: theme.bg, backgroundImage: theme.bgImage ?? 'none' };

  const state = photoListState({ data, error, empty: data !== null && items.length === 0, config, theme, style, box, t, setupSentence, surface });
  if (state) return state;

  return (
    <div ref={root} data-testid="photo-collage" data-collage-background={settings.background} data-collage-layout={plan.kind} className="relative w-full h-full overflow-hidden" style={ground}>
      {board && (
        // The board is darker toward its edges, as a real one lit from the room is. Still, so it costs nothing to draw.
        <div className="pointer-events-none absolute" style={{ left: 0, top: 0, right: 0, bottom: 0, boxShadow: `inset 0 0 ${Math.round(Math.min(box.w, box.h) * 0.2)}px rgba(0,0,0,0.45)` }} />
      )}
      {/* Its own stacking order: the pile's z-indexes stay under the clock and the controls. */}
      <div className="absolute" style={{ left: 0, top: 0, right: 0, bottom: 0, isolation: 'isolate', zIndex: 0 }}>
        {arranging && (
          // Behind the prints while they are being arranged: a press on the board lets go of the chosen picture and moves nothing.
          <div
            data-testid="collage-arrange-board"
            className="absolute"
            style={{ left: 0, top: 0, right: 0, bottom: 0, zIndex: 0, pointerEvents: 'auto' }}
            onPointerDown={(event) => { event.stopPropagation(); arranging.pick(null); }}
            onClick={(event) => event.stopPropagation()}
          />
        )}
        {/* One list, so a print keeps its picture and its shape when it starts to leave. */}
        {[
          ...leaving.map((entry) => ({ ...entry, leaving: true })),
          ...(wall?.pictures ?? []).flatMap((picture) => {
            const item = known.current.get(picture.key);
            return item && planHasSlot(plan, picture.slot) ? [{ picture, item, plan, replacedBy: null, leaving: false }] : [];
          }),
        ].map((entry) => (
          <CollagePrintView
            key={entry.picture.id}
            picture={entry.picture}
            item={entry.item}
            plan={entry.plan}
            frame={settings.frame}
            arranging={arranging}
            root={root}
            delayMs={openingIds.current?.has(entry.picture.id) ? 0 : collageArrivalDelayMs(entry.picture, shown)}
            opening={openingIds.current?.has(entry.picture.id) ?? false}
            leaving={entry.leaving}
            go={entry.replacedBy === null || painted.has(entry.replacedBy)}
            onReady={printReady}
            onFailed={printFailed}
            onGone={printGone}
          />
        ))}
      </div>

      {upcoming.map((picture) => {
        const item = known.current.get(picture.key);
        return item ? <PictureAhead key={picture.id} src={collagePictureUrl(plan, picture.slot, item.url)} /> : null;
      })}

      {showClock && <ClockOverlay theme={theme} box={box} backdrop={clockBackdrop} timezone={timezone} timeFormat={timeFormat} />}

      {/* Back, pause and next for a finger: next deals a new collage now, pause holds this one. */}
      <PhotoControls
        controls={controls}
        position={null}
        album={photoAlbumName(normalizePhotoSource(config.photoSource), tCore('library.mainFolder'))}
        box={box}
        enabled={onWall && config.interactive !== false}
        ownSwipe={false}
        stepsWithoutPosition
      />
    </div>
  );
}

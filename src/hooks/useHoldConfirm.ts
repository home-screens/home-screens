import { useCallback, useEffect, useRef, useState } from 'react';
import { spendHeldKey, type KeyPressLike } from '@/lib/spent-keys';
import { TAP_SLOP_PX } from '@/lib/swipe-gesture';

export interface UseHoldConfirmOptions {
  durationMs: number;
  onConfirm: () => void;
  /** How long `releasedEarly` stays true after a short tap. */
  earlyHintMs?: number;
}

export interface UseHoldConfirmResult {
  /** 0..1 progress value for UI rendering. */
  progress: number;
  /** Whether a hold is currently in progress. */
  isHolding: boolean;
  /**
   * True for a moment after the finger lifted before the hold completed, so
   * the button can say "keep holding" instead of silently doing nothing.
   */
  releasedEarly: boolean;
  /** Given the event, it notes where the finger landed, for `onPointerMove`. */
  onPointerDown: (e?: HoldPointerEvent) => void;
  /**
   * A finger (or a held mouse button) that moves further than a tap's slop
   * from where it landed is dragging, not holding: the hold stops, says
   * nothing, and stays stopped until the next press. Needed on the wall,
   * where a drag that starts on the button must not sleep the display.
   */
  onPointerMove: (e: HoldPointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  /**
   * Enter or Space held on the focused button: the same hold as a finger's,
   * for a wall worked from a keyboard or a remote. Letting go early is a
   * short tap (the hint shows); repeats of the held key do nothing.
   */
  onKeyDown: (e: HoldKeyEvent) => void;
  onKeyUp: (e: HoldKeyEvent) => void;
  /** Focus left in the middle of a key hold: it stops, like a finger sliding off. */
  onBlur: () => void;
}

/** What the key handlers read from a keyboard event. */
interface HoldKeyEvent extends KeyPressLike {
  repeat: boolean;
  preventDefault: () => void;
}

/** What the pointer handlers read from a pointer event. */
interface HoldPointerEvent {
  clientX: number;
  clientY: number;
  pointerId?: number;
}

/** The keys that press a button. */
const HOLD_KEYS = new Set(['Enter', ' ']);

// ─── Testable timing core ────────────────────────────────────────────────────

interface HoldTimerOptions {
  durationMs: number;
  onConfirm: () => void;
  onProgress: (progress: number) => void;
}

interface HoldTimer {
  start: () => void;
  /** Release. Returns true when a hold was still in progress (a short tap). */
  stop: () => boolean;
  /** Browser took the pointer away (scroll, palm): reset without reporting a short tap. */
  cancel: () => void;
}

/**
 * Pure timing core for hold-to-confirm.  Exposed as a static property so
 * unit tests can drive it directly without a React renderer.
 *
 * Uses setInterval (16 ms ticks ≈ 60 fps) so Vitest fake-timers can
 * advance it deterministically in a `node` environment.
 */
function createHoldTimer({ durationMs, onConfirm, onProgress }: HoldTimerOptions): HoldTimer {
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let completionId: ReturnType<typeof setTimeout> | null = null;
  let startTime: number | null = null;
  let fired = false;
  let stopped = false;

  function tick() {
    if (startTime === null || stopped) return;
    const elapsed = Date.now() - startTime;
    const p = Math.min(1, elapsed / durationMs);
    onProgress(p);
  }

  function complete() {
    if (fired || stopped) return;
    fired = true;
    cleanup(false);
    onProgress(1);
    onConfirm();
  }

  function cleanup(resetProgress: boolean) {
    stopped = true;
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (completionId !== null) {
      clearTimeout(completionId);
      completionId = null;
    }
    startTime = null;
    if (resetProgress) onProgress(0);
  }

  return {
    start() {
      if (intervalId !== null) return; // already running
      fired = false;
      stopped = false;
      startTime = Date.now();
      // Progress ticks at ~60fps for smooth UI
      intervalId = setInterval(tick, 16);
      // Guaranteed completion at exactly durationMs
      completionId = setTimeout(complete, durationMs);
    },
    stop() {
      const interrupted = startTime !== null && !fired;
      cleanup(true);
      return interrupted;
    },
    cancel() {
      cleanup(true);
    },
  };
}

// ─── React hook ──────────────────────────────────────────────────────────────

/**
 * Hold-to-confirm primitive. Caller wires handlers to a button element and
 * renders any UI they want driven by `progress` (e.g. a ring fill).
 *
 * onConfirm fires exactly once per completed hold; re-triggering requires a
 * release + re-press cycle.
 */
export function useHoldConfirm(options: UseHoldConfirmOptions): UseHoldConfirmResult {
  const { durationMs, onConfirm, earlyHintMs = 1500 } = options;
  const [progress, setProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const [releasedEarly, setReleasedEarly] = useState(false);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
  }, []);

  // Keep stable refs so the timer callbacks don't go stale
  const onConfirmRef = useRef(onConfirm);
  useEffect(() => {
    onConfirmRef.current = onConfirm;
  }, [onConfirm]);

  const timerRef = useRef<HoldTimer | null>(null);
  // The key holding the button down, so its own release ends the hold and
  // its repeats (a held key repeats) do not start it again.
  const heldKeyRef = useRef<KeyPressLike | null>(null);
  // Where the finger holding the button landed, so a drag can stop the hold.
  const startRef = useRef<{ x: number; y: number; pointerId?: number } | null>(null);

  // (Re-)create timer when durationMs changes
  useEffect(() => {
    timerRef.current = createHoldTimer({
      durationMs,
      onConfirm: () => {
        setIsHolding(false);
        startRef.current = null;
        // The key is still down as the hold acts. Its repeats and release
        // must press nothing else: the button that gets focus once a
        // takeover closes, or the wall that Sleep just put to sleep.
        const key = heldKeyRef.current;
        heldKeyRef.current = null;
        if (key) spendHeldKey(key);
        onConfirmRef.current();
      },
      onProgress: (p) => {
        setProgress(p);
        if (p === 0) setIsHolding(false);
      },
    });
    return () => {
      timerRef.current?.stop();
    };
  }, [durationMs]);

  const onPointerDown = useCallback((e?: HoldPointerEvent) => {
    // A second finger on the button does not move where the hold began.
    if (!startRef.current && e && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      startRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    }
    setIsHolding(true);
    timerRef.current?.start();
  }, []);

  const onPointerUp = useCallback(() => {
    startRef.current = null;
    if (!timerRef.current?.stop()) return;
    setReleasedEarly(true);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => {
      hintTimerRef.current = null;
      setReleasedEarly(false);
    }, earlyHintMs);
  }, [earlyHintMs]);

  const onPointerCancel = useCallback(() => {
    startRef.current = null;
    timerRef.current?.cancel();
  }, []);

  const onPointerMove = useCallback((e: HoldPointerEvent) => {
    const start = startRef.current;
    if (!start || (start.pointerId !== undefined && e.pointerId !== undefined && e.pointerId !== start.pointerId)) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) <= TAP_SLOP_PX) return;
    // Dragged away: as if the browser took the finger, with no "keep holding".
    onPointerCancel();
  }, [onPointerCancel]);

  const onKeyDown = useCallback((e: HoldKeyEvent) => {
    if (!HOLD_KEYS.has(e.key)) return;
    // The browser would press the button at once (Enter) or scroll (Space).
    e.preventDefault();
    if (e.repeat || heldKeyRef.current !== null) return;
    heldKeyRef.current = { key: e.key, code: e.code };
    onPointerDown();
  }, [onPointerDown]);

  const onKeyUp = useCallback((e: HoldKeyEvent) => {
    if (e.key !== heldKeyRef.current?.key) return;
    e.preventDefault();
    heldKeyRef.current = null;
    onPointerUp();
  }, [onPointerUp]);

  const onBlur = useCallback(() => {
    if (heldKeyRef.current === null) return;
    heldKeyRef.current = null;
    onPointerCancel();
  }, [onPointerCancel]);

  return { progress, isHolding, releasedEarly, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onKeyDown, onKeyUp, onBlur };
}

// Expose timing core for unit tests (node env, no React renderer available)
useHoldConfirm._createHoldTimer = createHoldTimer;

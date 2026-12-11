/**
 * How long a test waits before checking that something did NOT happen: long
 * enough that a screen change, an overlay or a late answer would have shown
 * up by now. Only for that. A wait for something that should happen polls
 * for it instead, and a wait that stands for a real delay in the app (a
 * debounce, a hold, a guard window) keeps its own number.
 *
 * One number so a slow machine can be given more time in one place.
 */
export const SETTLE_MS = 500;

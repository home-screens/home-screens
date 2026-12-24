/** How many of the hub's latest answers are weighed. */
const KEPT = 5;
/** No answer is this long on its way. Two that differ by more mean that somebody set a clock, and the older one is wrong now. */
const CLOCK_WAS_SET_MS = 10_000;

/**
 * The hub's clock, as far as this device can tell. A timer's times are the
 * hub's, and a phone's own clock is often a second or more off: read against
 * that, a timer of 30 seconds would begin at 31.
 */
export class HubClock {
  private ahead: number[] = [];

  /** `hubNow` is the hub's time as it answered. */
  hear(hubNow: unknown): void {
    if (typeof hubNow !== 'number' || !Number.isFinite(hubNow)) return;
    const newest = hubNow - Date.now();
    this.ahead = [...this.ahead.filter((one) => Math.abs(one - newest) < CLOCK_WAS_SET_MS), newest].slice(-KEPT);
  }

  /** An answer only gets older on its way here, so the one that puts the hub furthest ahead came quickest and is the nearest. */
  now(): number {
    return Date.now() + (this.ahead.length > 0 ? Math.max(...this.ahead) : 0);
  }
}

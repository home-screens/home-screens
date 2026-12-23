const WINDOW_MS = 60_000;

/**
 * How many requests each plugin has made in the minute that is running, in
 * memory. One counter per kind of request, so a plugin saving its data does
 * not use up what it may fetch.
 */
export function createPluginRateLimit() {
  const windows = new Map<string, { count: number; windowStart: number }>();
  return {
    /** Count one request. False when the plugin has already made `max` this minute. */
    take(pluginId: string, max: number): boolean {
      const now = Date.now();
      const entry = windows.get(pluginId);
      if (!entry || now - entry.windowStart > WINDOW_MS) {
        windows.set(pluginId, { count: 1, windowStart: now });
        // Evict stale entries while we're here
        for (const [id, e] of windows) {
          if (now - e.windowStart > WINDOW_MS) windows.delete(id);
        }
        return true;
      }
      if (entry.count >= max) return false;
      entry.count++;
      return true;
    },
  };
}

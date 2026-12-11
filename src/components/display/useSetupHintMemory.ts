'use client';

import { useEffect, useState } from 'react';

/**
 * Whether this display showed real content before, remembered per display in
 * this browser, since the config itself cannot tell a deleted screen from one
 * that never existed. `showHint` is whether the setup watermark is up now:
 * any render without it is content, and is remembered from then on.
 */
export function useSetupHintMemory(displayId: string | undefined, showHint: boolean): boolean {
  const hadContentKey = `hs:had-content:${displayId ?? 'default'}`;
  const [hadContentBefore, setHadContentBefore] = useState(false);
  useEffect(() => {
    try { setHadContentBefore(window.localStorage.getItem(hadContentKey) === '1'); } catch { /* storage blocked */ }
  }, [hadContentKey]);
  useEffect(() => {
    if (showHint) return;
    setHadContentBefore(true);
    try { window.localStorage.setItem(hadContentKey, '1'); } catch { /* storage blocked */ }
  }, [showHint, hadContentKey]);
  return hadContentBefore;
}

'use client';

import { useState, type ReactNode } from 'react';
import type { ModuleManifest } from '@/lib/module-manifest';
import { setModuleOffer } from '@/lib/module-offer-store';

/**
 * Hands a page what the hub offers before anything inside it draws, on the
 * server and again in the browser, so both draw the same thing. The store is
 * one value for the whole process: a page that left it to whoever drew last
 * would be drawn on the server with the modules file applied and in the
 * browser without it.
 */
export default function ModuleOfferSeed({ offer, children }: { offer: ModuleManifest | null; children: ReactNode }) {
  useState(() => setModuleOffer(offer));
  return <>{children}</>;
}

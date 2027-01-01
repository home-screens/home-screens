import { NextResponse } from 'next/server';
import type { PhotoSourceKind, PickImportKind } from '@/lib/photo-source';
import { UnsupportedImageFormatError } from '@/lib/library-import';
import type { MediaListItem, PhotoSource, SlideshowMediaTypes } from '@/types/config';
import { isModuleSourceId } from '@/lib/module-sources';
import { requireSource } from '@/lib/module-offer-refusal';
import { libraryPhotoSource } from './library';
import { immichPhotoSource } from './immich';
import { icloudPhotoSource } from './icloud';
import { onedrivePhotoSource } from './onedrive';
import { unsplashPhotoSource } from './unsplash';
import { nasaPhotoSource } from './nasa';
import { artPhotoSource, artPickableSource } from './art';
import { wallPhotoSource } from './wall';
import { PhotoSourceError, type PhotoSourceAdapter, type PickableSource, type PickedPicture } from './types';

export * from './types';

const ADAPTERS: { [K in PhotoSourceKind]: PhotoSourceAdapter<K> } = {
  library: libraryPhotoSource,
  immich: immichPhotoSource,
  icloud: icloudPhotoSource,
  onedrive: onedrivePhotoSource,
  unsplash: unsplashPhotoSource,
  nasa: nasaPhotoSource,
  art: artPhotoSource,
  wall: wallPhotoSource,
};

const PICKABLE: Record<PickImportKind, PickableSource> = {
  immich: immichPhotoSource,
  unsplash: unsplashPhotoSource,
  nasa: nasaPhotoSource,
  art: artPickableSource,
};

/**
 * A photo source that reaches outside the hub is one of the services its
 * modules file can leave out. Checked at the three doors every slideshow,
 * background and the picture picker come through; the hub's own library and
 * the pictures sent from phones are always there.
 */
function requireOfferedKind(kind: PhotoSourceKind): void {
  if (isModuleSourceId(kind)) requireSource(kind);
}

/** The adapter that browses and copies single pictures for the picker. */
export function getPickableSource(kind: PickImportKind): PickableSource {
  requireOfferedKind(kind);
  return PICKABLE[kind];
}

/** A refresh of `source`, through its adapter. */
export function listPhotoSource(source: PhotoSource, count: number, media: SlideshowMediaTypes): Promise<MediaListItem[]> {
  requireOfferedKind(source.kind);
  const adapter = ADAPTERS[source.kind] as PhotoSourceAdapter<PhotoSourceKind>;
  return adapter.list({ source, count, media });
}

/** One still picture from `source` for a rotating background, through its adapter. */
export function pickOneFromSource(source: PhotoSource, canvas: { w: number; h: number }, previous?: string): Promise<PickedPicture | null> {
  requireOfferedKind(source.kind);
  const adapter = ADAPTERS[source.kind] as PhotoSourceAdapter<PhotoSourceKind>;
  return adapter.pickOne({ source, canvas, previous });
}

/** A route's answer for a failure a source explained, or null for anything else. */
export function photoSourceErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof PhotoSourceError) return NextResponse.json(error.body, { status: error.status });
  if (error instanceof UnsupportedImageFormatError) return NextResponse.json({ error: error.message }, { status: 415 });
  return null;
}

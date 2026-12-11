'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import { isSessionExpired } from '@/lib/editor-fetch';
import { refusalSentence } from '@/lib/hub-request';
import {
  createLibraryFolder,
  deleteLibraryFiles,
  deleteLibraryFolder,
  invalidateLibraryReads,
  moveLibraryFiles,
  pairLiveClips,
  renameLibraryFolder,
  uploadFailureText,
  uploadLibraryFiles,
} from '@/lib/library-client';
import {
  applyLibraryRewrite,
  lastPictureUse,
  movedFilesMap,
  renamedFolderMap,
  type LibraryPathMap,
} from '@/lib/library-outcomes';
import { buildLibraryDeleteConfirm } from '@/lib/delete-confirmations';
import { useConfirmStore } from '@/stores/confirm-store';
import { useEditorStore } from '@/stores/editor-store';
import { useTranslate } from '@/i18n';
import type { MediaInventoryItem } from '@/lib/media-inventory';
import type { MediaUse } from '@/lib/media-usage';
import { fileNameOf } from '@/lib/media-paths';
import { LIBRARY_PICKER_ACCEPT, picturesWithClips } from '@/lib/media-formats';
import { logger } from '@/lib/logger';

const log = logger('media-library');

/** One file a delete or move left where it was, and the slideshow (if any)
 *  whose last picture it is. */
export interface KeptFile {
  path: string;
  file: string;
  slideshow?: string;
}

/** What the page says once a change is done, or why it was not. */
export interface MediaOutcome {
  ok: boolean;
  text: string;
}

/** The folder form as the page holds it: a new folder, or a new name for the one on view. */
export interface MediaFolderForm {
  mode: 'create' | 'rename';
  name: string;
}

/** iPhone exports in one folder still waiting to be paired with their pictures. */
export interface PairableFolder {
  folder: string;
  renames: { from: string; to: string }[];
}

/** A 409's where-used list as a kept file: a slideshow in it means the file
 *  was that slideshow's last picture (nothing else about a slideshow blocks). */
function keptFile(t: ReturnType<typeof useTranslate>, path: string, usage: readonly MediaUse[]): KeptFile {
  const slideshow = lastPictureUse(usage);
  return {
    path,
    file: fileNameOf(path),
    ...(slideshow ? { slideshow: slideshow.name || t('settings.mediaPage.unnamed') } : {}),
  };
}

/**
 * The server rewrote config references on disk; the editor's copy must not
 * lag behind or "Open in the editor" shows old paths and the next save
 * conflicts (see adoptHubRewrite).
 */
function adoptConfigChange(revisions: { previousRevision: string; revision: string }, map: LibraryPathMap) {
  void useEditorStore.getState().adoptHubRewrite({
    rewrite: (config) => applyLibraryRewrite(config, map),
    previousRevision: revisions.previousRevision ?? null,
    revision: revisions.revision,
  });
}

interface MediaLibraryActionsOptions {
  /** Every file in the library, for telling which pictures carry a Live Photo clip. */
  items: readonly MediaInventoryItem[];
  /** The files ticked in the grid. */
  selected: ReadonlySet<string>;
  /** The Live Photo exports on view that can be paired. */
  pairable: readonly PairableFolder[];
  /** The folder on view, or null for All and the top level. */
  currentFolder: string | null;
  /** The folder the upload panel saves into. */
  uploadDir: string;
  folderForm: MediaFolderForm | null;
  /** Reload the inventory. */
  refresh: () => Promise<void>;
  /** What a finished change does to the page around it. */
  view: {
    clearSelection: () => void;
    /** Back to every folder with no filter, so new files are on screen. */
    showEverything: () => void;
    closeUpload: () => void;
    showFolder: (folder: string) => void;
    closeFolderForm: () => void;
  };
}

/**
 * Every change the media page makes to the library (upload, replace, delete,
 * pair Live Photos, move, folder create, rename and delete), with the one
 * `busy` flag they share and what each has to say afterwards. The page keeps
 * the filters, the selection and the layout.
 */
export function useMediaLibraryActions(options: MediaLibraryActionsOptions) {
  const { items, selected, pairable, currentFolder, uploadDir, folderForm, refresh, view } = options;
  const t = useTranslate('editor');
  // The hub's reasons for refusing a move or a folder change, shared with the phone.
  const tCore = useTranslate('core');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<KeptFile[]>([]);
  const [deleteFailed, setDeleteFailed] = useState(0);
  const [outcome, setOutcome] = useState<MediaOutcome | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  /** Videos held back from the last upload because the wall cannot play them. */
  const [wontPlay, setWontPlay] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);

  const clearOutcome = () => {
    setRefused([]);
    setDeleteFailed(0);
    setOutcome(null);
  };

  /** Every mutation ends the same way: canvas previews forget their listing,
   *  the inventory reloads, and the page tells the user what happened. */
  const finish = async (result: MediaOutcome | null) => {
    invalidateLibraryReads();
    if (result) setOutcome(result);
    await refresh();
  };

  const uploadFiles = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    // Reset the picker synchronously (the File objects are already captured)
    // so re-picking the same file later fires a change event even when the
    // early return below skips the upload.
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (files.length === 0 || busy) return;
    setBusy(true);
    setUploadError(null);
    clearOutcome();
    try {
      // A video the wall cannot play stays behind with the reason and the rest go.
      const { uploaded, unplayable, errors } = await uploadLibraryFiles(files, uploadDir);
      setWontPlay(unplayable);
      // Every file that did not go, each named: three refused pictures are three lines, not one.
      if (errors.length > 0) {
        setUploadError(errors.map((e) => uploadFailureText(e, tCore, tCore('errors.uploadFailedFor', { name: e.file }))).join(' '));
      }
      if (uploaded.length === 0) return;
      // Kept open while it says why a file stayed behind.
      if (unplayable.length === 0 && errors.length === 0) view.closeUpload();
      // Back to the unfiltered view so freshly uploaded files are on screen
      // instead of hidden behind a filter that predates them.
      view.showEverything();
      await finish(null);
    } catch (err) {
      if (!isSessionExpired(err)) {
        setUploadError(tCore('errors.uploadFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  /** Overwrite one library file in place; every reference keeps working
   *  because the name does not change. */
  const replaceFile = async (path: string, file: File) => {
    if (busy) return;
    setBusy(true);
    clearOutcome();
    const name = fileNameOf(path);
    try {
      // Same rule as an upload: a video the wall cannot play never replaces one it can.
      const { uploaded, unplayable, errors: [error] } = await uploadLibraryFiles([file], '', { replacePath: path });
      if (unplayable.length > 0) {
        setOutcome({ ok: false, text: t('settings.mediaPage.wontPlay', { name: file.name }) });
        return;
      }
      if (uploaded.length === 0) {
        setOutcome({ ok: false, text: error ? uploadFailureText(error, tCore, t('settings.mediaPage.replaceFailed', { file: name })) : t('settings.mediaPage.replaceFailed', { file: name }) });
        return;
      }
      await finish({ ok: true, text: t('settings.mediaPage.replaced', { file: name }) });
    } catch (err) {
      if (!isSessionExpired(err)) {
        setOutcome({ ok: false, text: t('settings.mediaPage.replaceFailed', { file: name }) });
      }
    } finally {
      setBusy(false);
    }
  };

  /** The tile's Replace button opens one shared hidden picker; the target
   *  is remembered until the pick lands. */
  const pickReplacement = (path: string, itemKind: MediaInventoryItem['kind']) => {
    replaceTargetRef.current = path;
    const input = replaceInputRef.current;
    if (!input) return;
    input.accept = itemKind === 'video' ? LIBRARY_PICKER_ACCEPT.video : LIBRARY_PICKER_ACCEPT.image;
    input.click();
  };

  /** The shared hidden picker's pick, for the tile remembered by `pickReplacement`. */
  const onReplacementPicked = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = replaceTargetRef.current;
    e.target.value = '';
    replaceTargetRef.current = null;
    if (file && target) void replaceFile(target, file);
  };

  /** Confirm, then delete the given files one by one; both the batch button
   *  and the per-tile buttons land here. */
  const deleteFiles = async (paths: string[]) => {
    if (paths.length === 0 || busy) return;
    const clips = picturesWithClips(paths, items.map((item) => item.path));
    const confirmed = await useConfirmStore.getState().confirm(buildLibraryDeleteConfirm(paths.map(fileNameOf), t, tCore, clips));
    if (!confirmed) return;
    setBusy(true);
    clearOutcome();
    let refusedNow: KeptFile[] = [];
    let failedNow = 0;
    try {
      // A refusal: a screen depends on the file, or it is the last picture a
      // slideshow still has once the ones before it in this batch are gone.
      const result = await deleteLibraryFiles(paths);
      refusedNow = result.kept.map((kept) => keptFile(t, kept.path, kept.usage));
      failedNow = result.failed;
    } catch (err) {
      // An expired session is already on its way to the login page.
      log.debug('Failed to delete background:', err);
    }
    view.clearSelection();
    setRefused(refusedNow);
    setDeleteFailed(failedNow);
    await refresh();
    // Busy clears only after the post-delete refresh settles, so no upload can
    // slip a refresh into the gap and have the delete's slower response
    // superseded (or the buttons un-disable early).
    setBusy(false);
  };

  /** Pair every waiting iPhone export on view with its picture, folder by folder. */
  const pairLivePhotos = async () => {
    if (busy || pairable.length === 0) return;
    setBusy(true);
    clearOutcome();
    try {
      let paired = 0;
      let rewritten = 0;
      for (const { folder: f } of pairable) {
        const result = await pairLiveClips(f);
        if (!result.ok || !result.data) {
          setOutcome({ ok: false, text: refusalSentence(result, tCore) ?? t('settings.mediaPage.pairFailed') });
          await refresh();
          return;
        }
        paired += result.data.paired.length;
        rewritten += result.data.rewritten;
        adoptConfigChange(result.data, movedFilesMap(result.data.paired));
      }
      const refsText = rewritten > 0 ? ` ${t('settings.mediaPage.placesUpdated', { count: rewritten })}` : '';
      await finish({ ok: true, text: t('settings.mediaPage.paired', { count: paired }) + refsText });
    } catch (err) {
      if (!isSessionExpired(err)) setOutcome({ ok: false, text: t('settings.mediaPage.pairFailed') });
    } finally {
      setBusy(false);
    }
  };

  /** Move the selection into a folder; the server rewrites every reference. */
  const moveSelected = async (directory: string) => {
    const paths = [...selected];
    if (paths.length === 0 || busy) return;
    // A Live Photo's clip goes with its picture, and the question says so.
    const clips = picturesWithClips(paths, items.map((item) => item.path));
    const moveMessage = t('settings.mediaPage.moveMessage', { count: paths.length });
    const confirmed = await useConfirmStore.getState().confirm({
      title: t('settings.mediaPage.moveTitle', { count: paths.length }),
      message: clips > 0 ? `${moveMessage} ${t('settings.mediaPage.clipsGoToo', { count: clips })}` : moveMessage,
      confirmLabel: t('settings.mediaPage.moveConfirm'),
      variant: 'primary',
    });
    if (!confirmed) return;
    setBusy(true);
    clearOutcome();
    try {
      const result = await moveLibraryFiles(paths, directory);
      if (!result.ok || !result.data) {
        setOutcome({ ok: false, text: refusalSentence(result, tCore) ?? t('settings.mediaPage.moveFailed') });
        return;
      }
      view.clearSelection();
      adoptConfigChange(result.data, movedFilesMap(result.data.moved));
      // Counted as the family chose them: a clip that went with its picture is not one more file.
      const chosen = new Set(paths);
      const movedText = t('settings.mediaPage.moved', { count: result.data.moved.filter((m) => chosen.has(m.from)).length });
      const refsText = result.data.rewritten > 0
        ? ` ${t('settings.mediaPage.placesUpdated', { count: result.data.rewritten })}`
        : '';
      // Each slideshow's last picture stays where it was, so no wall goes blank.
      setRefused(result.data.kept.map((k) => keptFile(t, k.path, k.usage)));
      await finish({ ok: true, text: movedText + refsText });
    } catch (err) {
      if (!isSessionExpired(err)) setOutcome({ ok: false, text: t('settings.mediaPage.moveFailed') });
    } finally {
      setBusy(false);
    }
  };

  const submitFolderForm = async () => {
    if (!folderForm || busy) return;
    const name = folderForm.name.trim();
    if (!name) return;
    setBusy(true);
    clearOutcome();
    try {
      if (folderForm.mode === 'create') {
        // A new folder goes under the folder being viewed, so the chips read
        // as a tree; at the top level (or All) it goes at the top level.
        const result = await createLibraryFolder(name, currentFolder ?? undefined);
        if (!result.ok || !result.data) {
          setOutcome({ ok: false, text: refusalSentence(result, tCore) ?? t('settings.mediaPage.createFolderFailed') });
          return;
        }
        view.closeFolderForm();
        view.showFolder(result.data.path);
        await finish({ ok: true, text: t('settings.mediaPage.folderCreated', { name: result.data.path }) });
      } else if (currentFolder) {
        const result = await renameLibraryFolder(currentFolder, name);
        if (!result.ok || !result.data) {
          setOutcome({ ok: false, text: refusalSentence(result, tCore) ?? t('settings.mediaPage.renameFolderFailed') });
          return;
        }
        view.closeFolderForm();
        view.showFolder(result.data.to);
        adoptConfigChange(result.data, renamedFolderMap(result.data.from, result.data.to));
        const refsText = result.data.rewritten > 0
          ? ` ${t('settings.mediaPage.placesUpdated', { count: result.data.rewritten })}`
          : '';
        await finish({ ok: true, text: t('settings.mediaPage.folderRenamed', { name: result.data.to }) + refsText });
      }
    } catch (err) {
      if (!isSessionExpired(err)) {
        setOutcome({ ok: false, text: t(folderForm.mode === 'create' ? 'settings.mediaPage.createFolderFailed' : 'settings.mediaPage.renameFolderFailed') });
      }
    } finally {
      setBusy(false);
    }
  };

  const deleteCurrentFolder = async () => {
    if (!currentFolder || busy) return;
    const confirmed = await useConfirmStore.getState().confirm({
      title: t('settings.mediaPage.deleteFolderTitle', { name: currentFolder }),
      message: t('settings.mediaPage.deleteFolderMessage'),
      confirmLabel: t('settings.mediaPage.deleteConfirm'),
      variant: 'danger',
    });
    if (!confirmed) return;
    setBusy(true);
    clearOutcome();
    try {
      const result = await deleteLibraryFolder(currentFolder);
      if (!result.ok) {
        setOutcome({ ok: false, text: refusalSentence(result, tCore) ?? t('settings.mediaPage.deleteFolderFailed') });
        return;
      }
      view.showFolder('all');
      await finish({ ok: true, text: t('settings.mediaPage.folderDeleted', { name: currentFolder }) });
    } catch (err) {
      if (!isSessionExpired(err)) setOutcome({ ok: false, text: t('settings.mediaPage.deleteFolderFailed') });
    } finally {
      setBusy(false);
    }
  };

  return {
    busy,
    refused,
    deleteFailed,
    outcome,
    uploadError,
    wontPlay,
    fileInputRef,
    replaceInputRef,
    clearOutcome,
    uploadFiles,
    replaceFile,
    pickReplacement,
    onReplacementPicked,
    deleteFiles,
    pairLivePhotos,
    moveSelected,
    submitFolderForm,
    deleteCurrentFolder,
  };
}

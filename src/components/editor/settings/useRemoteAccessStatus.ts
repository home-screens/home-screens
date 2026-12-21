'use client';

import { useEffect } from 'react';
import { create } from 'zustand';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { readJson, refusalError } from '@/lib/hub-request';
import { remoteAccessView, type RemoteAccessStatus } from '@/lib/remote-access-view';
import { useEditorStore } from '@/stores/editor-store';

const STATUS_URL = '/api/remote-access';
const LINK_URL = '/api/remote-access/link';

/**
 * How often the page asks the hub: often while the grown-up is busy on the
 * website (a code on the screen, or the address still to choose there), so
 * the page moves on soon after they do, and seldom otherwise.
 */
const WAITING_POLL_MS = 3_000;
const IDLE_POLL_MS = 20_000;

interface RemoteAccessState {
  /** The last the hub said, or null before it has. */
  status: RemoteAccessStatus | null;
  /** The hub could not be asked at all. */
  loadFailed: boolean;
  setStatus(status: RemoteAccessStatus): void;
  setLoadFailed(): void;
}

/** One copy of the status for the page and the sidebar row, so they never disagree. */
const useRemoteAccessStore = create<RemoteAccessState>((set) => ({
  status: null,
  loadFailed: false,
  setStatus: (status) => set({ status, loadFailed: false }),
  setLoadFailed: () => set({ loadFailed: true }),
}));

/** Asks the hub with `method`, and keeps the status it answers. Throws the hub's refusal. */
async function ask(url: string, method: 'GET' | 'POST' | 'DELETE'): Promise<RemoteAccessStatus> {
  const res = await editorFetch(url, { method });
  const json = await readJson(res);
  if (!res.ok || !json) throw refusalError(json, res.status, 'Remote access request failed');
  const status = json as RemoteAccessStatus;
  useRemoteAccessStore.getState().setStatus(status);
  return status;
}

async function refresh(): Promise<void> {
  try {
    await ask(STATUS_URL, 'GET');
  } catch (error) {
    if (!isSessionExpired(error)) useRemoteAccessStore.getState().setLoadFailed();
  }
}

export interface RemoteAccessActions {
  /** Asks for a code. Answers the status with the code in it. */
  startLinking(): Promise<RemoteAccessStatus>;
  cancelLinking(): Promise<RemoteAccessStatus>;
  remove(): Promise<RemoteAccessStatus>;
}

const ACTIONS: RemoteAccessActions = {
  startLinking: () => ask(LINK_URL, 'POST'),
  cancelLinking: () => ask(LINK_URL, 'DELETE'),
  remove: () => ask(STATUS_URL, 'DELETE'),
};

/**
 * The Remote access page's status, kept fresh while the page is open: the
 * page asks the hub, and the hub is the one that asks the service.
 */
export function useRemoteAccessStatus(): { status: RemoteAccessStatus | null; loadFailed: boolean; actions: RemoteAccessActions } {
  const status = useRemoteAccessStore((s) => s.status);
  const loadFailed = useRemoteAccessStore((s) => s.loadFailed);
  const waiting = status?.linking != null || status?.linked?.step === 'chooseAddress';

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, waiting ? WAITING_POLL_MS : IDLE_POLL_MS);
    // Coming back from the website's tab is when the answer has most likely changed.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [waiting]);

  return { status, loadFailed, actions: ACTIONS };
}

/**
 * Whether the sidebar's Remote access row carries a count. Asks the hub once
 * when the sidebar mounts on a hub that offers remote access, and never on
 * one that does not.
 */
export function useRemoteAccessAttention(): boolean {
  const offered = useEditorStore((s) => s.remoteAccessOffered);
  const status = useRemoteAccessStore((s) => s.status);
  useEffect(() => {
    if (offered && useRemoteAccessStore.getState().status === null) void refresh();
  }, [offered]);
  return offered && status !== null && remoteAccessView(status).needsAttention;
}

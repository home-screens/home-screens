'use client';

import { useEffect } from 'react';
import { create } from 'zustand';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { readJson, refusalError } from '@/lib/hub-request';
import { remoteAccessView, type RemoteAccessStatus } from '@/lib/remote-access-view';
import { useEditorStore } from '@/stores/editor-store';

const STATUS_URL = '/api/remote-access';
const LINK_URL = '/api/remote-access/link';
const ON_URL = '/api/remote-access/on';

/**
 * How often the page asks the hub: often while the grown-up is busy on the
 * website (a code on the screen, or the address still to choose there) and
 * while the hub is working through turning on or trying to connect again, so
 * the page moves on soon after they do, and seldom otherwise.
 */
const WAITING_POLL_MS = 3_000;
const WORKING_POLL_MS = 1_500;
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

/**
 * Every ask has a number. A read that set off before the last change was
 * answered may be carrying how things were before it, so it is dropped: a
 * slow read must never put the old state back on the page.
 */
let asks = 0;
let newestChange = 0;

/** Asks the hub with `method`, and keeps the status it answers. Throws the hub's refusal. */
async function ask(url: string, method: 'GET' | 'POST' | 'DELETE'): Promise<RemoteAccessStatus> {
  const mine = ++asks;
  const change = method !== 'GET';
  let res: Response;
  try {
    res = await editorFetch(url, { method });
  } finally {
    if (change) newestChange = ++asks;
  }
  const json = await readJson(res);
  if (!res.ok || !json) throw refusalError(json, res.status, 'Remote access request failed');
  const status = json as RemoteAccessStatus;
  if (change || mine > newestChange) useRemoteAccessStore.getState().setStatus(status);
  return status;
}

/**
 * Keeps a status the hub answered to something the page asked itself. It
 * counts as a change, so a read that set off before it cannot put the old
 * state back.
 */
export function keepRemoteAccessStatus(status: RemoteAccessStatus): void {
  newestChange = ++asks;
  useRemoteAccessStore.getState().setStatus(status);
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
  /** Turns remote access on, or tries again after a step failed. */
  turnOn(): Promise<RemoteAccessStatus>;
  /** Turns it off for now, or cancels turning on. */
  turnOff(): Promise<RemoteAccessStatus>;
}

const ACTIONS: RemoteAccessActions = {
  startLinking: () => ask(LINK_URL, 'POST'),
  cancelLinking: () => ask(LINK_URL, 'DELETE'),
  remove: () => ask(STATUS_URL, 'DELETE'),
  turnOn: () => ask(ON_URL, 'POST'),
  turnOff: () => ask(ON_URL, 'DELETE'),
};

/**
 * The Remote access page's status, kept fresh while the page is open: the
 * page asks the hub, and the hub is the one that asks the service.
 */
export function useRemoteAccessStatus(): { status: RemoteAccessStatus | null; loadFailed: boolean; actions: RemoteAccessActions } {
  const status = useRemoteAccessStore((s) => s.status);
  const loadFailed = useRemoteAccessStore((s) => s.loadFailed);
  const access = status?.linked?.access;
  const working = access?.state === 'settingUp' || (access?.state === 'on' && access.link !== 'connected');
  const waiting = status?.linking != null || status?.linked?.step === 'chooseAddress';

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, working ? WORKING_POLL_MS : waiting ? WAITING_POLL_MS : IDLE_POLL_MS);
    // Coming back from the website's tab is when the answer has most likely changed.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [waiting, working]);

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

/** Whether the sidebar's row carries the quiet green dot: linked, and the service says the subscription is running. */
export function usePlusActive(): boolean {
  const offered = useEditorStore((s) => s.remoteAccessOffered);
  const linked = useRemoteAccessStore((s) => s.status?.linked ?? null);
  return offered && linked !== null && linked.reachable && linked.step !== 'subscribe';
}

/** Whether this hub is linked to an account, whatever its subscription says: the sidebar has asked by the time a page shows. */
export function useLinkedToPlus(): boolean {
  const offered = useEditorStore((s) => s.remoteAccessOffered);
  return useRemoteAccessStore((s) => s.status?.linked != null) && offered;
}

/** Reads the status again after something elsewhere in Settings may have changed it. */
export function refreshRemoteAccessStatus(): void {
  if (useEditorStore.getState().remoteAccessOffered) void refresh();
}

'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { currentAccess, externalApiUrl } from './api';
import { actingPageId } from './identity';
import { shellReadAt } from './shell-read';

/**
 * Live updates: one websocket per open app to the API (`/api/live`, `apps/api/src/live/live.ts`).
 * It says only what changed (`chat` with a conversation id, `activity` for the bell); screens then
 * read through the normal routes. Connected while the app is visible and signed in, closed when it
 * is hidden (a hidden app gets push notifications instead), and reconnected with a growing pause.
 *
 * The website reaches the API through Vercel's `/api`, which cannot carry a websocket, so the
 * socket goes straight to the API's own address (`externalApiUrl`), in the app and on the website.
 * Screens keep a slower poll while it is down, so nothing depends on it being up.
 */
export type LiveEvent =
  | { type: 'chat'; conversationId: string }
  | { type: 'activity'; kind?: 'friend' | 'post' | 'other' }
  /** This person's workout changed, perhaps on another of their devices (LP-374); `by`: the write's key (LP-403). */
  | { type: 'training'; by?: string }
  /** What the coach is doing in your answer now (LP-380). */
  | { type: 'coachStep'; steps: string[] }
  /** Someone you chat with came online or went away (both of you show it). */
  | { type: 'presence'; userId: string; online: boolean }
  /** The other member is typing in this conversation. */
  | { type: 'typing'; conversationId: string; userId?: string }
  /** (Re)connected: whatever happened while it was down, screens read again once. `returned`: the app was out of sight. */
  | { type: 'resync'; returned?: boolean };

type Status = 'off' | 'connecting' | 'live';

let status: Status = 'off';
let socket: WebSocket | null = null;
let account: string | null = null;
let retry = 0;
let retryTimer: number | undefined;
const listeners = new Set<(event: LiveEvent) => void>();
const statusListeners = new Set<() => void>();

function setStatus(next: Status) {
  if (status === next) return;
  status = next;
  for (const listener of statusListeners) listener();
}

export function liveUrl(base = externalApiUrl()): string {
  return `${base.replace(/^http/, 'ws')}/live`;
}

/** The pause before the n-th reconnect: 1, 2, 4 … 30 s, with some spread. Pure. */
export function reconnectDelay(attempt: number, random = Math.random()): number {
  return Math.round(Math.min(30_000, 1000 * 2 ** attempt) * (0.75 + random * 0.5));
}

/**
 * LP-397: whether screens must read again now that the connection is up. Not when the app has just
 * opened and the server says nothing happened to this account since it read the app's frame: that
 * second read of every counter came a moment after the first. Any doubt (a reconnect, a page, an
 * older server, a server started since) means yes.
 */
export async function missedSomething(first: boolean, changedAt: unknown): Promise<boolean> {
  if (!first || typeof changedAt !== 'number' || actingPageId()) return true;
  const readAt = await shellReadAt();
  return readAt === undefined || changedAt >= readAt;
}

/** No connection has been ready yet for this account: everything on screen was read just now. */
let first = true;
/** Closed by us because the app went out of sight, not dropped. */
let closedHere = false;

async function open() {
  if (socket || !account || document.visibilityState !== 'visible' || typeof WebSocket === 'undefined') return;
  setStatus('connecting');
  // After a reload on the website the access token is only in memory once a request refreshed it.
  const token = await currentAccess();
  if (!token || !account) {
    setStatus('off');
    return schedule();
  }
  let ws: WebSocket;
  try {
    ws = new WebSocket(liveUrl());
  } catch {
    setStatus('off');
    return schedule();
  }
  socket = ws;
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = (message) => {
    let event: { type?: string; conversationId?: string; changedAt?: unknown };
    try {
      event = JSON.parse(String(message.data)) as typeof event;
    } catch {
      return;
    }
    if (event.type === 'ready') {
      retry = 0;
      setStatus('live');
      // Anything that happened while it was down: screens read again once.
      const opened = first;
      first = false;
      const returned = closedHere;
      closedHere = false;
      void missedSomething(opened, event.changedAt).then((missed) => {
        if (missed) for (const listener of listeners) listener({ type: 'resync', ...(returned ? { returned } : {}) });
      });
      return;
    }
    const data = event as { type?: string; kind?: string; by?: unknown; conversationId?: string; userId?: string; online?: boolean; steps?: unknown };
    let out: LiveEvent | undefined;
    if (data.type === 'chat' && typeof data.conversationId === 'string') out = { type: 'chat', conversationId: data.conversationId };
    else if (data.type === 'activity') out = { type: 'activity', ...(data.kind === 'friend' || data.kind === 'post' || data.kind === 'other' ? { kind: data.kind } : {}) };
    else if (data.type === 'training') out = { type: 'training', ...(typeof data.by === 'string' ? { by: data.by } : {}) };
    else if (data.type === 'coachStep' && Array.isArray(data.steps)) out = { type: 'coachStep', steps: data.steps.filter((step) => typeof step === 'string') };
    else if (data.type === 'presence' && typeof data.userId === 'string') out = { type: 'presence', userId: data.userId, online: data.online === true };
    else if (data.type === 'typing' && typeof data.conversationId === 'string') out = { type: 'typing', conversationId: data.conversationId };
    if (out) for (const listener of listeners) listener(out);
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    setStatus('off');
    schedule();
  };
}

function schedule() {
  window.clearTimeout(retryTimer);
  if (!account || document.visibilityState !== 'visible') return;
  retryTimer = window.setTimeout(() => void open(), reconnectDelay(retry++));
}

function close() {
  closedHere = true;
  window.clearTimeout(retryTimer);
  const ws = socket;
  socket = null;
  ws?.close();
  setStatus('off');
}

const onVisibility = () => {
  if (document.visibilityState === 'visible') {
    retry = 0;
    void open();
  } else close();
};

/** Sends a small message on the socket when it is up (`typing`); nothing otherwise. */
export function sendLive(message: { type: 'typing'; conversationId: string }): void {
  if (status === 'live' && socket?.readyState === 1) socket.send(JSON.stringify(message));
}

/** Mounted once by the shell for the signed-in account; ends on sign-out. */
export function startLive(userId: string): () => void {
  account = userId;
  first = true;
  closedHere = false;
  retry = 0;
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onVisibility);
  void open();
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onVisibility);
    account = null;
    close();
  };
}

/** Whether the socket is up: screens poll slowly while it is, as before while it is not. */
export function useLiveConnected(): boolean {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => status === 'live',
    () => false,
  );
}

/** Calls `handler` for each live event while mounted. */
export function useLiveEvents(handler: (event: LiveEvent) => void) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const listener = (event: LiveEvent) => latest.current(event);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}

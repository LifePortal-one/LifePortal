'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { readShell } from './shell-read';
import { sendLive, useLiveEvents } from './live';

/**
 * Who of the people you chat with is online, and who is typing to you (live presence). Each only
 * between two people who both show it: "Show when I'm online" and "Show when I'm typing" are separate
 * settings (Settings → Privacy); turning one off means showing and seeing none of it. Held in memory
 * only, never kept on the device.
 */
const TYPING_SHOWN_MS = 5000;
const TYPING_SENT_EVERY_MS = 2500;

let online = new Set<string>();
let show: boolean | undefined;
let showTyping: boolean | undefined;
const typingUntil = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version += 1;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => version;

export async function loadPresence(): Promise<void> {
  try {
    const answer = (await (readShell('/messages/presence') ?? api.get('/messages/presence'))) as { show: boolean; showTyping: boolean; online: string[] };
    show = answer.show;
    showTyping = answer.showTyping;
    online = new Set(answer.online);
    changed();
  } catch {
    /* offline or no messages: nothing shown */
  }
}

export async function setShowOnline(next: boolean): Promise<void> {
  const answer = await api.put<{ show: boolean; showTyping: boolean; online: string[] }>('/messages/online', { show: next });
  show = answer.show;
  showTyping = answer.showTyping;
  online = new Set(answer.online);
  changed();
}

/** "Show when I'm typing", its own setting (owner, 2026-12-03); off shows and sees none. */
export async function setShowTyping(next: boolean): Promise<void> {
  const answer = await api.put<{ show: boolean; showTyping: boolean; online: string[] }>('/messages/typing', { show: next });
  showTyping = answer.showTyping;
  if (!answer.showTyping) typingUntil.clear();
  changed();
}

export function useShowTyping(): boolean | undefined {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  return showTyping;
}

/** The shell's: keeps the store in step with the socket. */
export function usePresenceBridge(enabled: boolean) {
  useEffect(() => {
    if (enabled) void loadPresence();
  }, [enabled]);
  useLiveEvents((event) => {
    if (!enabled) return;
    if (event.type === 'resync') void loadPresence();
    else if (event.type === 'presence') {
      if (event.online) online.add(event.userId);
      else online.delete(event.userId);
      changed();
    } else if (event.type === 'typing' && showTyping !== false) {
      typingUntil.set(event.conversationId, Date.now() + TYPING_SHOWN_MS);
      changed();
      window.setTimeout(changed, TYPING_SHOWN_MS + 50);
    } else if (event.type === 'chat') {
      // Their message arrived: they are no longer typing it.
      if (typingUntil.delete(event.conversationId)) changed();
    }
  });
}

export function useIsOnline(userId: string | undefined): boolean {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  return !!userId && online.has(userId);
}

export function useIsTyping(conversationId: string): boolean {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  return (typingUntil.get(conversationId) ?? 0) > Date.now();
}

/** Whether this person shows when they are online (undefined until known). */
export function useShowOnline(): boolean | undefined {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  return show;
}

const lastSent = new Map<string, number>();

/** Tells the other member you are typing, at most every 2.5 s; nothing if you hide it. */
export function typingIn(conversationId: string) {
  if (showTyping === false) return;
  const now = Date.now();
  if (now - (lastSent.get(conversationId) ?? 0) < TYPING_SENT_EVERY_MS) return;
  lastSent.set(conversationId, now);
  sendLive({ type: 'typing', conversationId });
}

/** Sign-out: nothing of the last account stays. */
export function forgetPresence() {
  online = new Set();
  show = undefined;
  showTyping = undefined;
  typingUntil.clear();
  lastSent.clear();
  changed();
}

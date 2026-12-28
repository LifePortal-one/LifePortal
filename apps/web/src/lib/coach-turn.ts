import { useSyncExternalStore } from 'react';
import type { AiChatMessage, AiChatSendResult } from '@life-portal/shared-types';
import { api, ApiError, NetworkError } from './api';
import { photosToSend, type CoachPhoto } from './coach-photos';
import { revalidate } from './hooks';
import { todayLocal } from './local-day';

/**
 * LP-558: the message being sent to the AI coach. An answer can take a minute, so the message, its
 * answer and its failure live here and not in the chat's screen, which goes away when the person looks
 * at something else. In memory only (the chat is not kept on the device), and gone at sign-out.
 */
export interface CoachTurn {
  /** The same when the message is sent again, so the server answers it once. */
  requestId: string;
  kind: 'message' | 'review';
  text: string;
  photos: CoachPhoto[];
  state: 'sending' | 'failed' | 'answered';
  error?: string;
  /** With `answered`: the message and its answer, until the chat has taken them. */
  messages?: AiChatMessage[];
}

let turn: CoachTurn | null = null;
const listeners = new Set<() => void>();
const set = (next: CoachTurn | null) => {
  turn = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const coachTurn = () => turn;
export const useCoachTurn = () => useSyncExternalStore(subscribe, coachTurn, () => null);

/** Forgets the turn: the chat has taken its messages, or the account signed out. */
export function forgetCoachTurn(): void {
  if (turn) set(null);
}

/** What the person sent, as its bubble shows it. */
export function turnLabel({ kind, text, photos }: { kind?: CoachTurn['kind']; text: string; photos: number }): string {
  if (kind === 'review') return 'Weekly look-back';
  return text || (photos > 1 ? `${photos} photos` : 'Photo');
}

const errorOf = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : error instanceof NetworkError ? 'No connection.' : fallback;

/** Until the app is in front again: a phone drops the requests of an app in the background. */
const inFront = () =>
  new Promise<void>((resolve) => {
    if (document.visibilityState === 'visible') return resolve();
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', look);
      resolve();
    };
    document.addEventListener('visibilitychange', look);
  });

async function ask({ requestId, kind, text, photos }: CoachTurn): Promise<AiChatSendResult> {
  const today = todayLocal();
  if (kind === 'review') return api.post<AiChatSendResult>(`/ai/chat/review?today=${today}`, { requestId });
  const files = await photosToSend(photos);
  // One goes the way it always did, so a server from before LP-499 takes it too.
  return api.post<AiChatSendResult>(`/ai/chat/messages?today=${today}`, { text, requestId, ...(files.length === 1 ? files[0] : files.length ? { photos: files } : {}) });
}

/** Sends a message (or asks for the look-back). Never throws: how it ends is in the turn. */
export async function sendToCoach(input: { kind?: CoachTurn['kind']; text?: string; photos?: CoachPhoto[]; requestId?: string }): Promise<void> {
  if (turn?.state === 'sending') return;
  const mine: CoachTurn = { requestId: input.requestId ?? crypto.randomUUID(), kind: input.kind ?? 'message', text: input.text ?? '', photos: input.photos ?? [], state: 'sending' };
  set(mine);
  try {
    let result: AiChatSendResult;
    try {
      result = await ask(mine);
    } catch (error) {
      // The connection went, perhaps after the message arrived. Asked once more with the same id: the
      // server gives the answer it is writing or has saved, and answers now only if it never came.
      if (!(error instanceof NetworkError) || error.notSent) throw error;
      await inFront();
      if (turn !== mine) return;
      result = await ask(mine);
    }
    if (turn !== mine) return;
    set({ ...mine, state: 'answered', messages: result.messages });
    // LP-519: what the coach did with its answer is in the diary already: Food and Home read it again.
    if (result.messages.some((message) => message.cards?.some((card) => card.status === 'logged'))) void revalidate('/nutrition');
  } catch (error) {
    if (turn !== mine) return;
    set({ ...mine, state: 'failed', error: errorOf(error, mine.kind === 'review' ? 'The look-back could not be done. Try again.' : 'The AI could not answer. Try again.') });
  }
  // The chat's own read: the new messages, or why the coach may not answer now.
  void revalidate('/ai/chat?');
}

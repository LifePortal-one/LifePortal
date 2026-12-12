'use client';

import { useEffect, useState } from 'react';
import { CloudOff } from 'lucide-react';
import { oldestDeviceCopy, onDeviceCopies } from '../lib/offline/device-copies';
import { KeepsPlace } from './keeps-place';

function when(at: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return `today ${time}`;
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (date.toDateString() === yesterday.toDateString()) return `yesterday ${time}`;
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

/**
 * LP-137: says so when what is on screen came from the phone, not the server: "Offline · last
 * updated today 10:42" (the oldest copy shown). Gone as soon as fresh answers replace them.
 * It sits above every screen, so it keeps the reader's place as it comes and goes (LP-388).
 */
export function OfflineCopyBar() {
  const [oldest, setOldest] = useState<number | undefined>(undefined);
  useEffect(() => {
    const update = () => setOldest(oldestDeviceCopy());
    update();
    return onDeviceCopies(update);
  }, []);
  if (oldest === undefined) return null;
  return (
    <KeepsPlace>
      <p role="status" className="mx-auto mb-3 flex max-w-2xl items-center gap-2 rounded-xl bg-surface-raised px-3 py-2 text-xs text-ink-muted">
        <CloudOff size={14} className="shrink-0" />
        <span>Offline · last updated {when(oldest)}</span>
      </p>
    </KeepsPlace>
  );
}

'use client';

import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { nativePluginAvailable } from './native';
import { readNativeFile } from './native-camera';

/**
 * LP-151 / LP-187: photos and videos shared to LifePortal from another app. The Android app and
 * the iPhone's share extension copy them (`LpShare`) and hand their files here; `ShareIn` asks what to do with them and opens the food
 * camera or the new post page, which take them with `takeShared()`. The files stay on the phone
 * until then; nothing is uploaded before the person chooses.
 */
interface LpSharePlugin {
  /** LP-457: a shared web link comes with no items, as `link` (and the page's `title`, if given). */
  addListener(event: 'shared', listener: (event: { items: { path: string; type: string }[]; link?: string; title?: string }) => void): Promise<PluginListenerHandle>;
}
const LpShare = registerPlugin<LpSharePlugin>('LpShare');

export function shareInAvailable(): boolean {
  return nativePluginAvailable('LpShare');
}

/** Calls `onFiles` with the shared files, once read. Returns the unsubscribe. */
export function onSharedFiles(onFiles: (files: File[]) => void): () => void {
  if (!shareInAvailable()) return () => undefined;
  const handle = LpShare.addListener('shared', ({ items }) => {
    if (!items?.length) return;
    void Promise.all(
      items.map(async (item, index) => {
        const blob = await readNativeFile(item.path).catch(() => null);
        if (!blob) return null;
        const ext = item.path.split('.').pop() ?? (item.type.startsWith('video/') ? 'mp4' : 'jpg');
        return new File([blob], `shared-${index + 1}.${ext}`, { type: item.type });
      }),
    ).then((files) => {
      const kept = files.filter((file): file is File => file !== null);
      if (kept.length) onFiles(kept);
    });
  });
  return () => void handle.then((h) => h.remove());
}

/** LP-457: calls `onLink` with a web link shared to the app (a shop's page). Returns the unsubscribe. */
export function onSharedLink(onLink: (link: { url: string; title: string }) => void): () => void {
  if (!shareInAvailable()) return () => undefined;
  const handle = LpShare.addListener('shared', ({ link, title }) => {
    if (link && /^https?:\/\//i.test(link)) onLink({ url: link, title: title ?? '' });
  });
  return () => void handle.then((h) => h.remove());
}

let waiting: File[] = [];

/** Holds the files for the screen the person chose. */
export function holdShared(files: File[]): void {
  waiting = files;
}

/** The files waiting for this screen, once: a second call gets nothing. */
export function takeShared(): File[] {
  const files = waiting;
  waiting = [];
  return files;
}

/** LP-380: a photo the phone has is drawn from its file, and from the network only when that fails. */
jest.mock('./native', () => ({ nativePluginAvailable: () => true }));
jest.mock('@capacitor/core', () => ({ Capacitor: { convertFileSrc: (file: string) => `capacitor://localhost/_file/${file}` }, CapacitorHttp: { get: jest.fn(async () => ({ status: 200, data: 'AAAA' })) } }));
const files = { writeFile: jest.fn(async ({ path }: { path: string }) => ({ uri: path })), deleteFile: jest.fn(async () => undefined), rmdir: jest.fn(async () => undefined) };
jest.mock('@capacitor/filesystem', () => ({ Filesystem: files, Directory: { Data: 'DATA' } }));

import { CapacitorHttp } from '@capacitor/core';
import { waitFor } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { TextEncoder } from 'node:util';
import { startImageFallback } from './image-fallback';
import { forgetMedia, startMediaCache } from './media-cache';

Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
Object.assign(globalThis, { TextEncoder });

const link = (signature: string) => `https://acct.r2.cloudflarestorage.com/bucket/posts/a.jpg?X-Amz-Signature=${signature}`;
/** LP-449: what must happen is waited for, however busy the machine; `settle` only gives what must not happen a chance to. */
const until = (check: () => void) => waitFor(check, { timeout: 5_000 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const photo = (src: string) => {
  const img = document.createElement('img');
  img.setAttribute('src', src);
  document.body.append(img);
  return img;
};

it('downloads a photo once, draws it from the file under its next link, and falls back when the file is gone', async () => {
  startImageFallback();
  const stop = startMediaCache('me');
  const first = photo(link('one'));
  await settle();
  // Not kept yet: from the network, and kept once it has loaded.
  expect(first.getAttribute('src')).toBe(link('one'));
  first.dispatchEvent(new Event('load'));
  await until(() => expect(files.writeFile).toHaveBeenCalledTimes(1));
  await settle(); // listed, once the file is written
  expect(CapacitorHttp.get).toHaveBeenCalledTimes(1);

  // An hour later the link is another one; the photo is the same.
  const again = photo(link('two'));
  await until(() => expect(again.getAttribute('src')).toMatch(/^capacitor:\/\/localhost\/_file\/media\/me\//));
  again.dispatchEvent(new Event('load'));
  await settle();
  expect(CapacitorHttp.get).toHaveBeenCalledTimes(1);

  // The file cannot be drawn: the network's photo, not the "no photo" tile.
  const heard = jest.fn();
  again.addEventListener('error', heard);
  again.dispatchEvent(new Event('error'));
  await until(() => expect(again.getAttribute('src')).toBe(link('two')));
  await settle();
  expect(again.hasAttribute('data-broken')).toBe(false);
  expect(heard).not.toHaveBeenCalled();
  // The network's photo failing too is for the tile.
  again.dispatchEvent(new Event('error'));
  expect(again.hasAttribute('data-broken')).toBe(true);

  stop();
  await forgetMedia('me');
  expect(localStorage.getItem('lp.media.kept:me')).toBeNull();
}, 30_000);

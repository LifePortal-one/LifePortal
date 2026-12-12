'use client';

import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';

/**
 * LP-377: a part of a screen whose code is fetched when it is first drawn (the charts, the page
 * manager's library). On the website without a connection the code may not be there: that part
 * says so, instead of the missing file taking the whole screen down. The apps carry every file.
 */
export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  return dynamic<P>(() => load().catch(() => NotHere as ComponentType<P>), { ssr: false });
}

function NotHere() {
  return <p className="p-4 text-sm text-ink-muted">This part could not be loaded. Reload the page when you are online.</p>;
}

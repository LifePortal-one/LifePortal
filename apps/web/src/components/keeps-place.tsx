'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * LP-387, LP-388: around a bar that comes and goes above something a person may have scrolled down.
 * It must not move what they read. Chrome's scroll anchoring sees to that; Safari has none, so
 * there the page is scrolled by the bar's height, before paint. Mount and unmount it with the bar.
 */
export function KeepsPlace({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || (typeof CSS !== 'undefined' && CSS.supports('overflow-anchor', 'auto'))) return;
    const shift = (direction: 1 | -1) => {
      const { top, height } = node.getBoundingClientRect();
      // Not from a tab out of sight: the scroll belongs to the one in front.
      if (top < 0 && height && !node.closest('[inert]')) window.scrollBy(0, direction * height);
    };
    shift(1);
    return () => shift(-1);
  }, []);
  return (
    <div ref={box} className="flow-root">
      {children}
    </div>
  );
}

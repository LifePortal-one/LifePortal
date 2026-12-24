'use client';

import { useState } from 'react';
import type { ReportScreenshot } from '@life-portal/shared-types';
import { PhotoViewer } from './photo-viewer';

/** LP-513: the screenshot that came with a report, in the feedback inbox and on the board. */
export function ReportScreenshotThumb({ screenshot }: { screenshot: ReportScreenshot }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="mt-3 block" onClick={() => setOpen(true)} aria-label="Open the screenshot">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={screenshot.url} width={screenshot.width} height={screenshot.height} alt="Screenshot from the report" loading="lazy" className="h-auto max-h-64 w-auto max-w-full rounded-lg border border-border" />
      </button>
      {open && <PhotoViewer url={screenshot.url} alt="Screenshot from the report" onClose={() => setOpen(false)} />}
    </>
  );
}

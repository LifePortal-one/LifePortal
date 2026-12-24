'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { FeedbackItem, PortalState } from '@life-portal/shared-types';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { ReportScreenshotThumb } from '../../../components/report-screenshot';
import { EmptyState, ErrorNote, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';
import { postTimeLabel } from '../../../lib/post-time';

export default function FeedbackPage() {
  return (
    <AppShell>
      <Inbox />
    </AppShell>
  );
}

/**
 * LP-256: what members reported from "Report a problem" (the shake or Menu), developer only.
 * New ones first; "Seen" files one away, "Make a task" puts it on the board as a bug (or a
 * feature, for an idea) with where it was seen.
 */
function Inbox() {
  const portal = useApi<PortalState>('/portal');
  const allowed = portal.data?.cohort === 'developer';
  const [all, setAll] = useState(false);
  const list = useApi<FeedbackItem[]>(allowed ? `/feedback${all ? '?all=1' : ''}` : null, { revalidateOnFocus: true });
  const action = useAction();
  if (!portal.data) return <Spinner />;
  if (!allowed) return <ErrorNote message="The feedback inbox is for the developer." />;
  const run = (fn: () => Promise<unknown>) => void action.run(async () => {
    await fn();
    await list.mutate();
  }, { revalidate: false });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Feedback inbox" />
      <div className="mb-4 flex gap-2" role="group" aria-label="Which reports">
        {([[false, 'New'], [true, 'All']] as const).map(([value, label]) => (
          <button
            key={label}
            type="button"
            aria-pressed={all === value}
            onClick={() => setAll(value)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${all === value ? 'border-transparent bg-accent-solid text-on-accent' : 'border-border text-ink-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {action.error && <ErrorNote message={action.error} />}
      {!list.data ? (
        <Spinner />
      ) : !list.data.length ? (
        <EmptyState message={all ? 'No reports yet. Reports from the shake and Menu → Report a problem land here.' : 'Nothing new.'} />
      ) : (
        <ul className="space-y-3">
          {list.data.map((item) => (
            <li key={item.id} className="card p-4">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint">
                <span className={`rounded-full px-2 py-0.5 font-semibold ${item.kind === 'idea' ? 'bg-info-solid/15 text-info' : 'bg-warning-solid/15 text-warning'}`}>
                  {item.kind === 'idea' ? 'Idea' : 'Problem'}
                </span>
                <Link href={`/people/${item.from.userId}`} className="font-medium text-ink-muted hover:underline">
                  {item.from.name ?? 'Someone'}
                </Link>
                <span>· {postTimeLabel(item.createdAt)}</span>
                {item.context?.path && <span>· {item.context.path}</span>}
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{item.text}</p>
              {item.screenshot && <ReportScreenshotThumb screenshot={item.screenshot} />}
              {item.context && (
                <p className="mt-2 break-words text-[11px] text-ink-faint">
                  {[item.context.viewport, item.context.theme, item.context.standalone ? 'installed app' : undefined, item.context.userAgent].filter(Boolean).join(' · ')}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {item.taskRef ? (
                  <Link href="/settings/tasks" className="text-sm text-accent hover:underline">
                    {item.taskRef} on the board
                  </Link>
                ) : (
                  <button type="button" className="btn-ghost" disabled={action.pending} onClick={() => run(() => api.post(`/feedback/${item.id}/task`, {}))}>
                    Make a task
                  </button>
                )}
                <button type="button" className="btn-ghost" disabled={action.pending} onClick={() => run(() => api.post(`/feedback/${item.id}/seen`, { seen: !item.seenAt }))}>
                  {item.seenAt ? 'Mark as new' : 'Seen'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

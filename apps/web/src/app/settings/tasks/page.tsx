'use client';

import clsx from 'clsx';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bug, CheckCircle2, CircleDot, ExternalLink, GitCommitHorizontal, Plus } from 'lucide-react';
import {
  TEAM_AI_VERDICTS,
  TEAM_AI_VERDICT_LABELS,
  TEAM_TASK_KINDS,
  TEAM_TASK_PRIORITIES,
  TEAM_TASK_PRIORITY_LABELS,
  TEAM_TASK_STATUSES,
  TEAM_TASK_STATUS_LABELS,
  type PortalState,
  type TeamAiVerdict,
  type TeamBoard,
  type TeamEpic,
  type TeamTask,
  type TeamTaskCommit,
  type TeamTaskKind,
  type TeamTaskPriority,
  type TeamTaskStatus,
  type TeamTaskSummary,
} from '@life-portal/shared-types';
import { AppShell } from '../../../components/app-shell';
import { PageHeader } from '../../../components/page-header';
import { ErrorNote, Field, Input, Modal, Select, Spinner, Textarea } from '../../../components/ui';
import { api } from '../../../lib/api';
import { revalidate, useAction, useApi } from '../../../lib/hooks';
import { ReportScreenshotThumb } from '../../../components/report-screenshot';
import { isTeam, openBugReport } from '../../../lib/team';
import { useCardDrag, type DropTarget } from '../../../lib/board-drag';

export default function TasksPage() {
  return (
    <AppShell>
      <Board />
    </AppShell>
  );
}

const KIND_LABEL: Record<TeamTaskKind, string> = { feature: 'Feature', bug: 'Bug', test: 'Test', chore: 'Chore' };
/** Class names in full, for Tailwind. */
const KIND_CHIP: Record<TeamTaskKind, string> = {
  feature: 'bg-accent-solid/15 text-accent',
  bug: 'bg-danger-solid/15 text-danger',
  test: 'bg-info-solid/15 text-info',
  chore: 'bg-ink-faint/15 text-ink-muted',
};
/** Priority chips: only the ones that need attention are coloured. */
const PRIORITY_CHIP: Record<TeamTaskPriority, string> = {
  1: 'bg-danger-solid/15 text-danger',
  2: 'bg-warning-solid/15 text-warning',
  3: 'bg-ink-faint/10 text-ink-muted',
  4: 'bg-ink-faint/10 text-ink-faint',
  5: 'bg-ink-faint/10 text-ink-faint',
};
/** LP-217: how an assistant's test ended. */
const AI_VERDICT_CHIP: Record<TeamAiVerdict, string> = {
  tested: 'bg-success-solid/15 text-success',
  blocked: 'bg-warning-solid/15 text-warning',
  cannot: 'bg-ink-faint/15 text-ink-muted',
};
const STATUS_DOT: Record<TeamTaskStatus, string> = {
  todo: 'bg-ink-faint',
  blocked: 'bg-danger-solid',
  inProgress: 'bg-warning-solid',
  aiTest: 'bg-accent-solid',
  toTest: 'bg-info-solid',
  testing: 'bg-special-solid',
  done: 'bg-success-solid',
};

/**
 * Spec 049: the team's board. One column per status, side by side and scrolled sideways on a
 * phone; each card opens the task with its commits, deploys, bugs and comments.
 */
function Board() {
  const portal = useApi<PortalState>('/portal');
  const allowed = isTeam(portal.data?.cohort);
  const board = useApi<TeamBoard>(allowed ? '/team/board' : null);
  const [epic, setEpic] = useState<string>('all');
  const [newEpic, setNewEpic] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const tasks = useMemo(() => (board.data?.tasks ?? []).filter((task) => epic === 'all' || task.epicId === epic), [board.data, epic]);
  const columns = useRef<HTMLDivElement>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  // A dropped card moves at once on screen; the server then renumbers the column.
  const drop = useCallback(
    (id: string, from: string, landing: DropTarget) => {
      const data = board.data;
      const moving = data?.tasks.find((task) => task.id === id);
      if (!data || !moving) return;
      const status = landing.column as TeamTaskStatus;
      const rest = data.tasks.filter((task) => task.id !== id);
      const column = rest.filter((task) => task.status === status);
      if (status === from && column.findIndex((task) => task.id === landing.beforeId) === data.tasks.filter((task) => task.status === status).findIndex((task) => task.id === id)) return;
      const before = landing.beforeId ? rest.findIndex((task) => task.id === landing.beforeId) : -1;
      const lastInColumn = rest.map((task) => task.status).lastIndexOf(status);
      const at = before >= 0 ? before : lastInColumn + 1;
      const next = [...rest.slice(0, at), { ...moving, status }, ...rest.slice(at)];
      void board.mutate({ ...data, tasks: next }, false);
      const beforeRef = landing.beforeId ? data.tasks.find((task) => task.id === landing.beforeId)?.ref : undefined;
      setMoveError(null);
      void api
        .post(`/team/tasks/${moving.ref}/move`, { status, ...(beforeRef ? { beforeRef } : {}) })
        .catch((caught: unknown) => setMoveError(caught instanceof Error ? caught.message : 'The card could not be moved.'))
        .finally(() => void board.mutate());
    },
    [board],
  );
  const { drag, target, handlers } = useCardDrag(columns, drop);
  if (!portal.data) return <Spinner />;
  if (!allowed) return <ErrorNote message="The board is for the team." />;
  if (board.error) return <ErrorNote message="The board could not be loaded." />;
  if (!board.data) return <Spinner label="Opening the board…" />;
  const epicName = new Map(board.data.epics.map((each) => [each.id, each.name]));
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Tasks"
        actions={
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={openBugReport}>
              <Bug size={16} aria-hidden /> Bug
            </button>
            <button type="button" className="btn-primary" onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden /> Task
            </button>
          </div>
        }
      />
      <div className="-mx-gutter mb-3 flex gap-1.5 overflow-x-auto px-gutter pb-1" data-no-tab-swipe>
        {[{ id: 'all', name: 'All' }, ...board.data.epics].map((each) => (
          <button
            key={each.id}
            type="button"
            aria-pressed={epic === each.id}
            onClick={() => setEpic(each.id)}
            className={clsx('shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium', epic === each.id ? 'border-accent-solid bg-accent-solid/15 text-accent' : 'border-border text-ink-muted')}
          >
            {each.name}
          </button>
        ))}
        <button type="button" onClick={() => setNewEpic(true)} className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-border px-3 py-1.5 text-xs font-medium text-ink-muted">
          <Plus size={12} aria-hidden /> Epic
        </button>
      </div>
      <NewEpic open={newEpic} onClose={() => setNewEpic(false)} onCreated={(id) => { setNewEpic(false); setEpic(id); }} />
      {moveError && <ErrorNote message={moveError} />}
      <div ref={columns} className={clsx('-mx-gutter flex items-start gap-3 overflow-x-auto px-gutter pb-4', !drag && 'snap-x snap-mandatory scroll-px-gutter')} data-no-tab-swipe>
        {TEAM_TASK_STATUSES.map((status) => {
          const column = tasks.filter((task) => task.status === status);
          return (
            <section
              key={status}
              aria-label={TEAM_TASK_STATUS_LABELS[status]}
              data-column={status}
              className={clsx('w-[82%] max-w-xs shrink-0 snap-start rounded-2xl p-2 transition-colors sm:w-72', drag && target?.column === status ? 'bg-accent-solid/10' : 'bg-ink/5')}
            >
              <h2 className="flex items-center gap-2 px-1.5 pb-2 pt-1 text-sm font-semibold">
                <span className={clsx('h-2 w-2 rounded-full', STATUS_DOT[status])} aria-hidden />
                {TEAM_TASK_STATUS_LABELS[status]}
                <span className="ml-auto text-xs font-normal text-ink-faint tabular">{column.length}</span>
              </h2>
              <ul className="space-y-2">
                {column.map((task) => (
                  <li key={task.id} className="space-y-2">
                    {drag && target?.column === status && target.beforeId === task.id && <DropGap />}
                    <div data-card={task.id} className={clsx(drag?.id === task.id && 'opacity-30')} {...handlers(task.id, status)}>
                      <Card task={task} epic={task.epicId ? epicName.get(task.epicId) : undefined} onOpen={() => setOpen(task.ref)} />
                    </div>
                  </li>
                ))}
                {drag && target?.column === status && !target.beforeId && (
                  <li>
                    <DropGap />
                  </li>
                )}
                {column.length === 0 && !(drag && target?.column === status) && <li className="px-1.5 py-4 text-center text-xs text-ink-faint">Nothing here.</li>}
              </ul>
            </section>
          );
        })}
      </div>
      {drag &&
        createPortal(
          <div
            aria-hidden
            className="pointer-events-none fixed left-0 top-0 z-[70] rotate-2 opacity-95 shadow-2xl"
            style={{ width: drag.width, transform: `translate(${drag.x - drag.dx}px, ${drag.y - drag.dy}px) rotate(2deg)` }}
          >
            {(() => {
              const task = board.data.tasks.find((each) => each.id === drag.id);
              return task ? <Card task={task} epic={task.epicId ? epicName.get(task.epicId) : undefined} onOpen={() => undefined} /> : null;
            })()}
          </div>,
          document.body,
        )}
      {open && <TaskSheet taskRef={open} board={board.data} onClose={() => setOpen(null)} onOpen={setOpen} />}
      <NewTask open={creating} board={board.data} epicId={epic === 'all' ? undefined : epic} onClose={() => setCreating(false)} onCreated={(ref) => {
        setCreating(false);
        setOpen(ref);
      }} />
    </div>
  );
}

/** Where the card will land. */
function DropGap() {
  return <div data-drop-gap className="h-14 rounded-xl border-2 border-dashed border-accent-solid/60 bg-accent-solid/5" aria-hidden />;
}

function Card({ task, epic, onOpen }: { task: TeamTaskSummary; epic?: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="card w-full select-none p-3 text-left transition [-webkit-touch-callout:none] active:scale-[0.98]">
      <span className="flex items-center gap-1.5 text-[11px] text-ink-faint">
        <span className="font-semibold tabular">{task.ref}</span>
        <span className={clsx('rounded-full px-1.5 py-0.5 font-semibold', KIND_CHIP[task.kind])}>{KIND_LABEL[task.kind]}</span>
        {task.priority !== 3 && (
          <span className={clsx('rounded-full px-1.5 py-0.5 font-semibold', PRIORITY_CHIP[task.priority])} title={`Priority ${task.priority}`}>
            {TEAM_TASK_PRIORITY_LABELS[task.priority]}
          </span>
        )}
        {epic && <span className="truncate">{epic}</span>}
      </span>
      <span className="mt-1 block text-sm font-medium leading-snug">{task.title}</span>
      {task.aiVerdict && (
        <span className={clsx('mt-1.5 inline-block rounded-full px-1.5 py-0.5 text-[11px] font-semibold', AI_VERDICT_CHIP[task.aiVerdict])}>{TEAM_AI_VERDICT_LABELS[task.aiVerdict]}</span>
      )}
      {task.blockedBy && (
        <span className="mt-1.5 flex items-center gap-1 text-[11px] text-danger">
          <span className="font-semibold">Waits for {task.blockedBy.ref}</span>
          <span className="truncate text-ink-faint">{task.blockedBy.title}</span>
        </span>
      )}
      <span className="mt-2 flex items-center gap-2 text-[11px] text-ink-faint">
        {task.assignee && <span className="truncate">{task.assignee.name}</span>}
        {task.commentCount > 0 && <span className="tabular">{task.commentCount} comment{task.commentCount === 1 ? '' : 's'}</span>}
        {task.latestCommit && <CommitBadges commit={task.latestCommit} small />}
      </span>
    </button>
  );
}

/**
 * A commit's checks and deploys: CI (GitHub), web (Vercel), API (Render). In the task's sheet each
 * one is a link to its run or deploy, and CI opens into one chip per workflow (LP-174); on a
 * board card (inside the card's own button) they are labels only.
 */
function CommitBadges({ commit, small = false, row = false }: { commit: Pick<TeamTaskCommit, 'sha' | 'ci' | 'web' | 'api' | 'checks' | 'webUrl' | 'apiUrl'>; small?: boolean; row?: boolean }) {
  const tone = (state: string, good: string[], bad: string[]) =>
    good.includes(state) ? 'bg-success-solid/15 text-success' : bad.includes(state) ? 'bg-danger-solid/15 text-danger' : 'bg-warning-solid/15 text-warning';
  const part = (label: string, state: string | undefined, good: string[], bad: string[], url?: string, title?: string) => {
    if (!state) return null;
    const className = clsx('rounded px-1 font-semibold', tone(state, good, bad), url && !small && 'underline-offset-2 hover:underline');
    const text = title ?? `${label}: ${state}`;
    return url && !small ? (
      <a key={label} href={url} target="_blank" rel="noreferrer" title={`${text}. Open`} className={className}>
        {label}
      </a>
    ) : (
      <span key={label} title={text} className={className}>
        {label}
      </span>
    );
  };
  const checks = commit.checks ?? [];
  const failing = checks.filter((check) => check.state === 'failure').map((check) => check.name);
  return (
    <span
      className={clsx(
        'flex flex-wrap items-center gap-1',
        // LP-222: in the sheet's Work list the chips take their own line on a phone, under the message.
        row ? 'min-w-0 flex-1 justify-start desk:ml-auto desk:flex-none desk:shrink-0 desk:justify-end' : 'ml-auto shrink-0 justify-end',
        small ? 'text-[10px]' : 'text-[11px]',
      )}
    >
      {!small && <span className="font-mono text-ink-faint">{commit.sha.slice(0, 7)}</span>}
      {small || !checks.length
        ? part('CI', commit.ci, ['success'], ['failure'], undefined, failing.length ? `CI failed: ${failing.join(', ')}` : undefined)
        : checks.map((check) => part(check.name, check.state, ['success'], ['failure'], check.url))}
      {part('Web', commit.web, ['ready'], ['failed'], commit.webUrl)}
      {part('API', commit.api, ['live'], ['failed'], commit.apiUrl)}
    </span>
  );
}

function TaskSheet({ taskRef, board, onClose, onOpen }: { taskRef: string; board: TeamBoard; onClose: () => void; onOpen: (ref: string) => void }) {
  const task = useApi<TeamTask>(`/team/tasks/${taskRef}`);
  const action = useAction();
  const [comment, setComment] = useState('');
  const [editing, setEditing] = useState<{ title: string; description: string } | null>(null);
  const save = (patch: Record<string, unknown>) =>
    void action.run(async () => {
      await api.patch(`/team/tasks/${taskRef}`, patch);
      await Promise.all([revalidate(`/team/tasks/${taskRef}`), revalidate('/team/board')]);
    });
  const data = task.data;
  return (
    <Modal open onClose={onClose} title={data ? `${data.ref} · ${KIND_LABEL[data.kind]}` : taskRef} wide>
      {!data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {editing ? (
            <div className="space-y-2">
              <Input aria-label="Title" value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} />
              <Textarea aria-label="Description" rows={6} value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} />
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={action.pending || !editing.title.trim()}
                  onClick={() => {
                    save({ title: editing.title, description: editing.description });
                    setEditing(null);
                  }}
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="block w-full text-left" onClick={() => setEditing({ title: data.title, description: data.description })}>
              <h3 className="text-lg font-semibold leading-snug">{data.title}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">{data.description || 'No description. Tap to add one.'}</p>
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            {/* Status and the AI test take a full row: their longest names do not fit half a phone. */}
            <div className="col-span-2">
              <Field label="Status">
                <Select value={data.status} onChange={(event) => save({ status: event.target.value })}>
                  {TEAM_TASK_STATUSES.map((status) => <option key={status} value={status}>{TEAM_TASK_STATUS_LABELS[status]}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Kind">
              <Select value={data.kind} onChange={(event) => save({ kind: event.target.value })}>
                {TEAM_TASK_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>)}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={data.priority} onChange={(event) => save({ priority: Number(event.target.value) })}>
                {TEAM_TASK_PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority} · {TEAM_TASK_PRIORITY_LABELS[priority]}</option>)}
              </Select>
            </Field>
            <Field label="Epic">
              <Select value={data.epicId ?? ''} onChange={(event) => save({ epicId: event.target.value || null })}>
                <option value="">None</option>
                {board.epics.map((epic) => <option key={epic.id} value={epic.id}>{epic.name}</option>)}
              </Select>
            </Field>
            <Field label="Assignee">
              <Select value={data.assignee?.id ?? ''} onChange={(event) => save({ assigneeId: event.target.value || null })}>
                <option value="">Nobody</option>
                {board.people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="AI test">
            <Select value={data.aiVerdict ?? ''} onChange={(event) => save({ aiVerdict: event.target.value || null })}>
              <option value="">Not tested</option>
              {TEAM_AI_VERDICTS.map((verdict) => <option key={verdict} value={verdict}>{TEAM_AI_VERDICT_LABELS[verdict]}</option>)}
            </Select>
          </Field>
          <Field label="Waits for">
            <Select value={data.blockedBy?.id ?? ''} onChange={(event) => save({ blockedById: event.target.value || null })}>
              <option value="">Nothing</option>
              {board.tasks
                .filter((task) => task.id !== data.id && (task.status !== 'done' || task.id === data.blockedBy?.id))
                .sort((a, b) => a.number - b.number)
                .map((task) => <option key={task.id} value={task.id}>{task.ref} {task.title}</option>)}
            </Select>
          </Field>
          {action.error && <ErrorNote message={action.error} />}

          {data.blocking.length > 0 && (
            <section>
              <h4 className="label">Waiting for this</h4>
              <ul className="space-y-1">
                {data.blocking.map((task) => (
                  <li key={task.id}>
                    <button type="button" className="flex items-center gap-2 text-sm" onClick={() => onOpen(task.ref)}>
                      <span className={clsx('h-2 w-2 rounded-full', STATUS_DOT[task.status])} aria-hidden />
                      <span className="font-semibold tabular">{task.ref}</span> {task.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.foundIn && (
            <p className="text-sm">
              Found while testing{' '}
              <button type="button" className="font-medium text-accent" onClick={() => onOpen(data.foundIn!.ref)}>{data.foundIn.ref} {data.foundIn.title}</button>
            </p>
          )}
          {data.bugs.length > 0 && (
            <section>
              <h4 className="label">Bugs found on it</h4>
              <ul className="space-y-1">
                {data.bugs.map((bug) => (
                  <li key={bug.id}>
                    <button type="button" className="flex items-center gap-2 text-sm" onClick={() => onOpen(bug.ref)}>
                      <span className={clsx('h-2 w-2 rounded-full', STATUS_DOT[bug.status])} aria-hidden />
                      <span className="font-semibold tabular">{bug.ref}</span> {bug.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <button type="button" className="btn-ghost w-full" onClick={() => openBugReport({ foundInId: data.id, foundInRef: data.ref })}>
            <Bug size={16} aria-hidden /> Report a bug found on this
          </button>

          {data.screenshot && <ReportScreenshotThumb screenshot={data.screenshot} />}
          {data.context && (
            <section className="rounded-xl bg-ink/5 p-3 text-xs text-ink-muted">
              <h4 className="mb-1 font-semibold text-ink">Where it was seen</h4>
              {data.context.path && <p>Screen: <span className="font-mono">{data.context.path}</span></p>}
              {data.context.viewport && <p>Screen size: {data.context.viewport}{data.context.standalone ? ' · installed app' : ' · browser'}{data.context.theme ? ` · ${data.context.theme}` : ''}</p>}
              {data.context.userAgent && <p className="break-words">{data.context.userAgent}</p>}
            </section>
          )}

          <section>
            <h4 className="label flex items-center gap-1.5"><GitCommitHorizontal size={14} aria-hidden /> Work</h4>
            {data.commits.length === 0 ? (
              <p className="text-xs text-ink-faint">No commits yet. A commit links itself by naming {data.ref} in its message.</p>
            ) : (
              <ul className="divide-y divide-border">
                {data.commits.map((commit) => (
                  <li key={commit.sha} className="flex flex-wrap items-start gap-x-2 gap-y-1 py-2 text-sm desk:flex-nowrap">
                    <span className="min-w-0 basis-full desk:basis-auto desk:flex-1">
                      <span className="block truncate">{commit.message.split('\n')[0] || commit.sha}</span>
                      <span className="text-xs text-ink-faint">{new Date(commit.at).toLocaleString()}</span>
                    </span>
                    <CommitBadges commit={commit} row />
                    {commit.url && (
                      <a href={commit.url} target="_blank" rel="noreferrer" aria-label="Open the commit" className="shrink-0 text-ink-faint">
                        <ExternalLink size={14} />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h4 className="label">Comments</h4>
            <ul className="space-y-2">
              {data.comments.map((each) => (
                <li key={each.id} className="rounded-xl bg-ink/5 px-3 py-2 text-sm">
                  <span className="block text-xs text-ink-faint">
                    {each.author?.name ?? 'Former team member'}
                    {each.viaAssistant ? ' · via assistant' : ''} · {new Date(each.createdAt).toLocaleString()}
                  </span>
                  <span className="whitespace-pre-wrap">{each.text}</span>
                </li>
              ))}
            </ul>
            <form
              className="mt-2 flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!comment.trim()) return;
                void action
                  .run(async () => {
                    await api.post(`/team/tasks/${taskRef}/comments`, { text: comment });
                    await Promise.all([revalidate(`/team/tasks/${taskRef}`), revalidate('/team/board')]);
                  })
                  .then((ok) => ok && setComment(''));
              }}
            >
              <Textarea aria-label="Comment" rows={2} placeholder="Add a comment" value={comment} onChange={(event) => setComment(event.target.value)} />
              <button type="submit" className="btn-primary shrink-0" disabled={action.pending || !comment.trim()}>Send</button>
            </form>
          </section>

          <p className="flex items-center gap-1.5 text-xs text-ink-faint">
            {data.status === 'done' ? <CheckCircle2 size={13} aria-hidden /> : <CircleDot size={13} aria-hidden />}
            {TEAM_TASK_STATUS_LABELS[data.status]} since {new Date(data.statusChangedAt).toLocaleDateString()}
            {data.reporter ? ` · created by ${data.reporter.name}` : ''}
          </p>
        </div>
      )}
    </Modal>
  );
}

function NewTask({ open, board, epicId, onClose, onCreated }: { open: boolean; board: TeamBoard; epicId?: string; onClose: () => void; onCreated: (ref: string) => void }) {
  const action = useAction();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<TeamTaskKind>('feature');
  const [priority, setPriority] = useState<TeamTaskPriority>(3);
  const [epic, setEpic] = useState(epicId ?? '');
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New task"
      submitLabel="Add"
      pending={action.pending}
      error={action.error}
      onSubmit={() =>
        void action.run(async () => {
          const made = await api.post<TeamTask>('/team/tasks', { title, description, kind, priority, ...(epic ? { epicId: epic } : {}) });
          await revalidate('/team/board');
          setTitle('');
          setDescription('');
          onCreated(made.ref);
        })
      }
    >
      <Field label="Title">
        <Input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Kind">
          <Select value={kind} onChange={(event) => setKind(event.target.value as TeamTaskKind)}>
            {TEAM_TASK_KINDS.map((each) => <option key={each} value={each}>{KIND_LABEL[each]}</option>)}
          </Select>
        </Field>
        <Field label="Epic">
          <Select value={epic} onChange={(event) => setEpic(event.target.value)}>
            <option value="">None</option>
            {board.epics.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
          </Select>
        </Field>
        <Field label="Priority">
          <Select value={priority} onChange={(event) => setPriority(Number(event.target.value) as TeamTaskPriority)}>
            {TEAM_TASK_PRIORITIES.map((each) => <option key={each} value={each}>{each} · {TEAM_TASK_PRIORITY_LABELS[each]}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Description">
        <Textarea rows={5} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What it is, and what to check." />
      </Field>
    </Modal>
  );
}

function NewEpic({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const action = useAction();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New epic"
      submitLabel="Add"
      pending={action.pending}
      error={action.error}
      onSubmit={() =>
        void action.run(async () => {
          const made = await api.post<TeamEpic>('/team/epics', { name, ...(description.trim() ? { description } : {}) });
          await revalidate('/team/board');
          setName('');
          setDescription('');
          onCreated(made.id);
        })
      }
    >
      <Field label="Name">
        <Input value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} placeholder="e.g. Barcode scanner" />
      </Field>
      <Field label="Description">
        <Textarea rows={3} maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="The area of work, in a sentence." />
      </Field>
    </Modal>
  );
}

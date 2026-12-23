'use client';

import clsx from 'clsx';
import Link from 'next/link';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  Camera,
  Check,
  CloudOff,
  Dumbbell,
  ImageIcon,
  Layers,
  Medal,
  Repeat,
  Send,
  Sparkles,
  Timer,
  Trophy,
  Weight,
} from 'lucide-react';
import type {
  RecapRecord,
  SessionDetail,
  WorkoutRecap,
  WorkoutTotals,
} from '@life-portal/shared-types';
import {
  formatDay,
  rankLabel,
  workoutTotals,
} from '@life-portal/shared-domain';
import { Modal } from '../ui';
import { useApi } from '../../lib/hooks';
import {
  RECORD_LABELS,
  formatDuration,
  formatRecordValue,
  formatWeight,
  recapKey,
  useTrainingProfile,
} from '../../lib/training';
import {
  hasUnsyncedWrites,
  trainingWrites,
  useTrainingSync,
  useTrainingWrites,
} from '../../lib/training-offline';
import { PlanDayUpdate } from './plan-day-update';
import {
  runAfterFinish,
  type AfterFinish,
  type AfterFinishStep,
} from '../../lib/after-finish';
import { SaveWorkoutToPlan } from './save-to-plan';
import { ShareTrainingLink } from './share-training';
import { RankEmblem } from './rank-emblem';
import { haptic } from '../../lib/haptics';
import { PhotoViewer } from '../photo-viewer';

/** How long after finishing a confirmed achievement may still animate in. */
const CELEBRATE_WITHIN_MS = 8000;

/**
 * Issue #25: the recap of a finished workout. Right after finishing (`celebrate`) it animates in;
 * from History it is the same recap, still. Only what the server confirms is celebrated: records
 * are the marks on the sets, rank-ups and the level come from their engines (`GET …/recap`). While
 * the workout is still on this device, its numbers are shown with a pending note, and anything
 * earned appears later, in History, without a delayed animation.
 */
export function WorkoutRecapView({
  session,
  celebrate = false,
  after,
  onClose,
}: {
  /** The workout as this device has it, for the numbers while the server's recap is not there. */
  session: SessionDetail;
  celebrate?: boolean;
  /** LP-116: the photo and post the finish sheet asked for, done once the workout is on the server. */
  after?: AfterFinish;
  onClose: () => void;
}) {
  const profile = useTrainingProfile();
  const writes = useTrainingWrites();
  const sync = useTrainingSync();
  const pending = hasUnsyncedWrites(writes, session.id);
  const {
    data: recap,
    error,
    isLoading,
  } = useApi<WorkoutRecap>(pending ? null : recapKey(session.id), {
    revalidateOnMount: true,
  });
  // Achievements animate only when the server's answer comes while the recap is still fresh: a
  // workout finished offline, or one that took long to sync, shows them still (never a delayed
  // "level up" out of nowhere).
  const opened = useRef(Date.now());
  const offlineAtOpen = useRef(sync.offline);
  const decided = useRef<boolean | null>(null);
  if (recap && decided.current === null) {
    decided.current =
      celebrate &&
      !offlineAtOpen.current &&
      Date.now() - opened.current < CELEBRATE_WITHIN_MS;
  }
  // LP-140: a workout finished and confirmed right now gets one tap from the phone.
  const celebrating = recap !== undefined && decided.current === true;
  useEffect(() => {
    if (celebrating) haptic('success');
  }, [celebrating]);
  const totals: WorkoutTotals = recap?.totals ?? workoutTotals(session);
  // LP-116: once the server has the workout (its recap answered), keep the photo and post it.
  const [steps, setSteps] = useState<
    Partial<
      Record<
        AfterFinishStep,
        { state: 'working' | 'done' | 'failed'; detail?: string }
      >
    >
  >({});
  const started = useRef(false);
  // LP-162: the photos taken at the finish (or the one kept with a past workout), opened full screen.
  const photos = after
    ? [
        after.photo?.previewUrl,
        ...(after.progress ?? []).map((item) => item.draft.previewUrl),
      ].filter((url): url is string => !!url)
    : [session.photo?.photoUrl ?? session.photo?.thumbUrl].filter(
        (url): url is string => !!url,
      );
  const [viewing, setViewing] = useState<number | null>(null);
  const runAfter = (only?: AfterFinishStep[]) => {
    if (!after) return;
    void runAfterFinish(
      session.id,
      session.day,
      after,
      (step, state, detail) =>
        setSteps((now) => ({ ...now, [step]: { state, detail } })),
      only,
    );
  };
  // LP-138: a workout not on the server yet (offline) keeps its photos in the outbox at once, so
  // closing this or the app loses nothing; they are sent after the workout.
  const queued = useRef(false);
  useEffect(() => {
    if (!after || !pending || queued.current || started.current) return;
    queued.current = true;
    if (after.photo) {
      const photo = after.photo;
      void trainingWrites
        .photo(session.id, photo)
        .then(() =>
          setSteps((now) => ({
            ...now,
            photo: { state: 'done', detail: 'queued' },
          })),
        )
        .catch(() =>
          setSteps((now) => ({ ...now, photo: { state: 'failed' } })),
        );
    }
    if (after.progress?.length) {
      const items = after.progress;
      void (async () => {
        for (const item of items)
          await trainingWrites.progressPhoto(session.id, session.day, {
            ...(item.angle ? { angle: item.angle } : {}),
            photo: item.draft.photo,
            thumb: item.draft.thumb,
            ...(item.draft.camera ? { camera: item.draft.camera } : {}),
          });
      })()
        .then(() =>
          setSteps((now) => ({
            ...now,
            progress: { state: 'done', detail: 'queued' },
          })),
        )
        .catch(() =>
          setSteps((now) => ({ ...now, progress: { state: 'failed' } })),
        );
    }
  }, [after, pending, session.id, session.day]);
  useEffect(() => {
    // The workout is on the server once nothing is waiting to sync and its recap answered, even
    // with an error: then the photo and post go ahead (they fail on their own, with a retry).
    if (!after || started.current || pending || (!recap && !error)) return;
    started.current = true;
    // Photos already queued went with the outbox.
    runAfter(queued.current ? ['post'] : undefined);
  }, [after, pending, recap, error]);
  const unit = profile.weightUnit;
  let step = 0;
  /** Merges the entrance into an element's own classes, staggered. */
  const stagger = (
    on: boolean,
    own?: string,
  ): { className?: string; style?: CSSProperties } =>
    on
      ? {
          className: clsx(own, 'recap-in'),
          style: { animationDelay: `${120 + step++ * 90}ms` },
        }
      : { className: own };
  /** The workout's own numbers: true from the start, so they may animate at once. */
  const enter = (own?: string) => stagger(celebrate, own);
  /** What was earned: only when confirmed in time (see above). */
  const earned = (own?: string) => stagger(decided.current === true, own);

  return (
    <Modal
      open
      onClose={onClose}
      title={celebrate ? 'Summary' : `Workout · ${formatDay(session.day)}`}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <span
            className={clsx(
              'flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-success-solid text-white shadow-lg shadow-success-solid/30',
              celebrate && 'recap-pop',
            )}
            aria-hidden
          >
            <Check className="h-6 w-6" strokeWidth={3} />
          </span>
          <div className="min-w-0">
            <p className="text-lg font-bold leading-tight">
              {celebrate ? 'Workout complete' : 'Workout recap'}
            </p>
            <p className="truncate text-sm text-ink-faint">
              {session.plan
                ? `${session.plan.workoutName} · ${session.plan.planName}`
                : formatDay(session.day)}
            </p>
          </div>
        </div>

        <dl {...enter('grid grid-cols-3 gap-2')}>
          <Stat
            icon={Timer}
            label="Time"
            value={formatDuration(totals.durationSeconds)}
          />
          <Stat
            icon={Weight}
            label="Volume"
            value={
              totals.volumeGrams ? formatWeight(totals.volumeGrams, unit) : '—'
            }
          />
          <Stat icon={Layers} label="Sets" value={String(totals.workingSets)} />
          <Stat icon={Repeat} label="Reps" value={String(totals.reps)} />
          <Stat
            icon={Dumbbell}
            label="Exercises"
            value={String(totals.exercises)}
          />
        </dl>

        {pending && !sync.offline ? (
          <p
            className="flex items-center gap-2 text-xs text-ink-faint"
            role="status"
          >
            <span
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-border border-t-info-solid motion-reduce:animate-none"
              aria-hidden
            />
            Saving to your account…
          </p>
        ) : pending ? (
          <p
            className="flex items-start gap-2 rounded-xl bg-warning-solid/10 p-3 text-xs text-warning"
            role="status"
          >
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            Saved on this device and waiting to sync. Records, ranks and your
            level appear here and in History once it reaches the server.
          </p>
        ) : isLoading ? (
          <p
            className="flex items-center gap-2 text-xs text-ink-faint"
            role="status"
          >
            <span
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-border border-t-info-solid motion-reduce:animate-none"
              aria-hidden
            />
            Loading records and ranks…
          </p>
        ) : error || !recap ? (
          <p className="text-xs text-ink-faint">
            Records and ranks could not be loaded. They are in History.
          </p>
        ) : (
          <Achievements recap={recap} unit={unit} enter={earned} />
        )}

        {totals.setsByMuscle.length > 0 && (
          <section {...enter()} aria-label="Sets by muscle">
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-faint">
              Sets by muscle
            </h4>
            <ul className="space-y-1">
              {totals.setsByMuscle.slice(0, 6).map((row) => (
                <li
                  key={row.muscle}
                  className="flex items-center gap-2 text-xs"
                >
                  <span className="w-24 shrink-0 truncate capitalize">
                    {row.muscle.replace(/_/g, ' ')}
                  </span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface">
                    <span
                      className="block h-full rounded-full bg-train-pull-solid"
                      style={{
                        width: `${Math.round((row.sets / totals.setsByMuscle[0].sets) * 100)}%`,
                      }}
                    />
                  </span>
                  <span className="w-6 text-right tabular-nums text-ink-faint">
                    {row.sets}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!celebrate && recap && (
          <p className="text-[11px] text-ink-faint">
            Worked out again now, as of this workout: ranks use the standards
            that applied on {formatDay(session.day)}, with your current
            weigh-ins and rank settings. Correcting a set or a weigh-in can
            change them.
          </p>
        )}

        {/* Issue #15, after the recap and never over it. */}
        {celebrate && session.plan && !pending && (
          <PlanDayUpdate sessionId={session.id} />
        )}
        {/* Not started from a plan: it can become a plan workout instead. */}
        {celebrate && !session.plan && !pending && (
          <SaveWorkoutToPlan sessionId={session.id} />
        )}

        {/* LP-162: a past workout's photo, opened from History. */}
        {!after && photos.length > 0 && (
          <section
            className="flex items-center gap-3 rounded-xl border border-border p-3"
            aria-label="Workout photo"
          >
            <PhotoThumb
              url={photos[0]}
              label="Open the workout photo"
              onOpen={() => setViewing(0)}
            />
            <p className="text-sm text-ink-faint">Tap to see the photo</p>
          </section>
        )}
        {viewing !== null && (
          <PhotoViewer
            urls={photos}
            start={Math.max(0, viewing)}
            alt="Workout photo"
            onClose={() => setViewing(null)}
          />
        )}

        {/* LP-116: the photo and the post asked for in the finish sheet. */}
        {after && (
          <section
            className="space-y-2 rounded-xl border border-border p-3"
            aria-label="Photo and post"
          >
            {after.photo && (
              <div className="flex items-center gap-3">
                <PhotoThumb
                  url={after.photo.previewUrl}
                  label="Open the workout photo"
                  onOpen={() =>
                    setViewing(0)
                  }
                />
                <AfterStatus
                  icon={ImageIcon}
                  step={steps.photo}
                  waiting={
                    pending
                      ? 'Kept once the workout is saved to your account. Keep this open.'
                      : 'Keeping your photo…'
                  }
                  working="Keeping your photo…"
                  done={
                    steps.photo?.detail === 'queued'
                      ? 'Photo saved on this phone; sent with the workout'
                      : 'Photo kept with this workout'
                  }
                  failed="The photo could not be kept."
                  onRetry={() => runAfter(['photo'])}
                />
              </div>
            )}
            {after.progress?.length ? (
              <div className="space-y-2">
                <div className="flex gap-2 overflow-x-auto" data-no-tab-swipe>
                  {after.progress.map((item, i) => (
                    <PhotoThumb
                      key={i}
                      url={item.draft.previewUrl}
                      label={`Open progress photo ${i + 1}`}
                      onOpen={() =>
                        setViewing(photos.indexOf(item.draft.previewUrl))
                      }
                    />
                  ))}
                </div>
                <AfterStatus
                  icon={Camera}
                  step={steps.progress}
                  waiting={
                    pending
                      ? 'Progress photos are kept once the workout is saved. Keep this open.'
                      : 'Keeping your progress photos…'
                  }
                  working="Keeping your progress photos…"
                  done={
                    steps.progress?.detail === 'queued'
                      ? 'Progress photos saved on this phone; sent with the workout'
                      : after.progress.length === 1
                        ? 'Progress photo kept'
                        : `${after.progress.length} progress photos kept`
                  }
                  failed="The progress photos could not be kept."
                  onRetry={() => runAfter(['progress'])}
                  link={
                    steps.progress?.state === 'done' &&
                    steps.progress.detail !== 'queued'
                      ? '/training/progress'
                      : undefined
                  }
                />
              </div>
            ) : null}
            {after.post && (
              <AfterStatus
                icon={Send}
                step={steps.post}
                waiting={
                  pending
                    ? 'Posted once the workout is saved to your account. Keep this open.'
                    : 'Posting…'
                }
                working="Posting…"
                done={
                  steps.post?.detail?.endsWith(':nophoto')
                    ? 'Posted, without the photo'
                    : 'Posted'
                }
                failed="The workout could not be posted."
                onRetry={() => runAfter(['post'])}
                link={
                  steps.post?.state === 'done' && steps.post.detail
                    ? `/posts/${steps.post.detail.replace(':nophoto', '')}`
                    : undefined
                }
              />
            )}
          </section>
        )}

        {/* Spec 036: a finished workout that has reached the server can be posted. */}
        {session.status === 'finished' && !pending && !after?.post && (
          <ShareTrainingLink
            selection={{ kind: 'workout', sessionId: session.id }}
            label="Share this workout"
            className="btn-ghost w-full justify-center"
          />
        )}
        <button
          type="button"
          className="btn-primary w-full justify-center"
          onClick={onClose}
        >
          Done
        </button>
      </div>
    </Modal>
  );
}

/** LP-116: one thing the finish sheet asked for, and how it is going. */
function AfterStatus({
  icon: Icon,
  step,
  waiting,
  working,
  done,
  failed,
  onRetry,
  link,
}: {
  icon: typeof Send;
  step?: { state: 'working' | 'done' | 'failed'; detail?: string };
  waiting: string;
  working: string;
  done: string;
  failed: string;
  onRetry: () => void;
  link?: string;
}) {
  return (
    <p className="flex min-w-0 flex-1 items-center gap-2 text-sm" role="status">
      <Icon
        className={clsx(
          'h-4 w-4 shrink-0',
          step?.state === 'done'
            ? 'text-success'
            : step?.state === 'failed'
              ? 'text-danger'
              : 'text-ink-faint',
        )}
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        {!step
          ? waiting
          : step.state === 'working'
            ? working
            : step.state === 'done'
              ? done
              : `${failed}${step.detail ? ` ${step.detail}` : ''}`}
      </span>
      {step?.state === 'failed' && (
        <button
          type="button"
          className="btn-ghost shrink-0 px-2 text-xs"
          onClick={onRetry}
        >
          Try again
        </button>
      )}
      {link && (
        <Link href={link} className="shrink-0 text-xs font-medium text-accent">
          Open
        </Link>
      )}
    </p>
  );
}

function Achievements({
  recap,
  unit,
  enter,
}: {
  recap: WorkoutRecap;
  unit: ReturnType<typeof useTrainingProfile>['weightUnit'];
  enter: (own?: string) => { className?: string; style?: CSSProperties };
}) {
  const rankUps = recap.rankUps ?? [];
  const levelUp = recap.level && recap.level.to > recap.level.from;
  return (
    <div className="space-y-2">
      {rankUps.map((up) => (
        <Highlight key={up.exerciseId} {...enter()} tone="rank">
          <RankEmblem
            tier={up.to.tier}
            division={up.to.division}
            size={36}
            label={rankLabel(up.to)}
          />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
              Rank up · {up.name}
            </p>
            <p className="font-bold">
              {up.from
                ? `${rankLabel(up.from)} → ${rankLabel(up.to)}`
                : `First rank: ${rankLabel(up.to)}`}
            </p>
            <p className="text-[11px] text-ink-faint">
              Strength rank on this exercise
            </p>
          </div>
        </Highlight>
      ))}

      {recap.level && (
        <Highlight {...enter()} tone={levelUp ? 'level' : 'quiet'}>
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent"
            aria-hidden
          >
            <Sparkles className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
              {levelUp ? 'You levelled up' : 'Training level'}
            </p>
            <p className="font-bold">
              {levelUp
                ? `Level ${recap.level.from} → ${recap.level.to}`
                : `Level ${recap.level.to}`}
              {recap.level.xpGained > 0 && (
                <span className="ml-2 text-sm font-medium text-ink-faint">
                  +{recap.level.xpGained} XP
                </span>
              )}
            </p>
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface"
              role="progressbar"
              aria-label="XP to the next level"
              aria-valuemin={0}
              aria-valuemax={recap.level.after.xpForLevel}
              aria-valuenow={recap.level.after.xpIntoLevel}
            >
              <div
                className="h-full rounded-full bg-accent"
                style={{
                  width: `${Math.round((recap.level.after.xpIntoLevel / Math.max(1, recap.level.after.xpForLevel)) * 100)}%`,
                }}
              />
            </div>
            <p className="mt-0.5 text-[11px] text-ink-faint">
              Overall training, all exercises
            </p>
          </div>
        </Highlight>
      )}

      {recap.records.length > 0 && (
        <Highlight {...enter()} tone="record">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-warning-solid/15 text-warning"
            aria-hidden
          >
            <Trophy className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
              {recap.records.length === 1
                ? 'Personal record'
                : `${recap.records.length} personal records`}
            </p>
            <ul className="mt-0.5 space-y-0.5 text-sm">
              {recordsByLift(recap.records).map((lift) => (
                <li key={lift[0].exerciseId} className="flex flex-wrap gap-x-1">
                  <span className="font-medium">{lift[0].name}&nbsp;·</span>
                  {lift.map((record, index) => (
                    <span key={record.kind} className="text-ink-faint">
                      {RECORD_LABELS[record.kind]}
                      {record.entry
                        ? ` ${formatRecordValue(record.entry, unit)}`
                        : ''}
                      {index < lift.length - 1 && ' ·'}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        </Highlight>
      )}

      {!recap.achievements && (
        <p {...enter('flex items-center gap-2 text-sm text-ink-muted')}>
          <Medal className="h-4 w-4 text-ink-faint" aria-hidden /> Done and
          logged. Every session counts.
        </p>
      )}
    </div>
  );
}

/** The recap's records, one group per exercise, in the recap's own order. */
function recordsByLift(records: readonly RecapRecord[]): RecapRecord[][] {
  const lifts = new Map<string, RecapRecord[]>();
  for (const record of records) {
    const lift = lifts.get(record.exerciseId);
    if (lift) lift.push(record);
    else lifts.set(record.exerciseId, [record]);
  }
  return [...lifts.values()];
}

function Highlight({
  children,
  tone,
  className,
  style,
}: {
  children: ReactNode;
  tone: 'rank' | 'level' | 'record' | 'quiet';
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={clsx(
        'flex items-center gap-3 rounded-xl border p-3',
        tone === 'rank' && 'border-train-pull/40 bg-train-pull/10',
        tone === 'level' && 'border-accent/40 bg-accent/10',
        tone === 'record' && 'border-warning-solid/40 bg-warning-solid/10',
        tone === 'quiet' && 'border-border',
        className,
      )}
      style={style}
    >
      {children}
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Timer;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl bg-surface px-2.5 py-2">
      <dt className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-ink-faint">
        <Icon className="h-3 w-3" aria-hidden /> {label}
      </dt>
      <dd className="text-sm font-bold tabular-nums">{value}</dd>
    </div>
  );
}

/** LP-162: a photo's thumbnail that opens it on the whole screen. */
function PhotoThumb({
  url,
  label,
  onOpen,
}: {
  url: string;
  label: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onOpen}
      className="shrink-0 overflow-hidden rounded-lg"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL or a signed link. */}
      <img src={url} alt="" className="h-12 w-12 object-cover" />
    </button>
  );
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ActivityAdjustment } from '@life-portal/shared-types';
import { api } from '../lib/api';
import { revalidate, useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth-context';
import {
  forgetHealthHere,
  healthAvailable,
  healthStore,
  healthConnectedHere,
  setWriting,
  syncHealth,
  SYNC_EVERY_MS,
  writeChoices,
  type WriteKind,
} from '../lib/native-health';
import { ErrorNote, Panel } from './ui';
import { HealthActivityChart } from './health-activity-chart';

/**
 * Apple Health (spec 010; LP-132). The iPhone app reads it itself (`lib/native-health.ts`); the
 * Shortcut is gone, on the website too. Everywhere, the panel shows the activity that came in and
 * what it does to the day's target; only the app can connect, sync and disconnect this phone.
 */
interface HealthStatus {
  paired: boolean;
  lastSync?: string;
  lastUploadAt?: string;
  lastReceivedCount?: number;
}

/** Fresh targets and Home after new Health data. */
async function refreshAfterSync() {
  await Promise.all([
    revalidate('/nutrition'),
    revalidate('/dashboard'),
    revalidate('/nutrition/health'),
    revalidate('/nutrition/weigh-ins'),
    revalidate('/training/external-workouts'),
    revalidate('/training/summary'),
  ]);
}

/**
 * Mounted by the shell: in the app, syncs when it opens and when it comes back after a while, for
 * an account this phone already syncs. Nothing on the website.
 */
export function HealthSyncBridge({ enabled }: { enabled: boolean }) {
  const { user } = useAuth();
  const last = useRef(0);
  useEffect(() => {
    if (!enabled || !user || !healthAvailable()) return;
    const run = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last.current < SYNC_EVERY_MS) return;
      last.current = Date.now();
      void syncHealth(user.id)
        .then((result) => (result ? refreshAfterSync() : undefined))
        .catch(() => undefined);
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, [enabled, user]);
  return null;
}

/** The Food page's small Sync button, in the app once this phone syncs. */
export function HealthSyncButton() {
  const { user } = useAuth();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setShown(!!user && healthAvailable() && healthConnectedHere(user.id)), [user]);
  if (!shown || !user) return null;
  return (
    <button
      type="button"
      disabled={busy}
      className="flex h-10 items-center gap-1 rounded-lg px-2 text-xs font-medium text-special hover:bg-special-solid/10"
      aria-label={`Sync ${healthStore().name}`}
      onClick={() => {
        setBusy(true);
        void syncHealth(user.id)
          .then(refreshAfterSync)
          .catch(() => undefined)
          .finally(() => setBusy(false));
      }}
    >
      <RefreshCw size={15} className={busy ? 'animate-spin' : undefined} /> Sync
    </button>
  );
}

/** Settings → Apple Health. */
export function HealthConnectionSettings() {
  return <AppleHealthPanel setupGuide />;
}

export function AppleHealthPanel({ activity, setupGuide = false }: { activity?: ActivityAdjustment; setupGuide?: boolean }) {
  const { user } = useAuth();
  const status = useApi<HealthStatus>('/nutrition/health', { revalidateOnFocus: true });
  const [inApp, setInApp] = useState(false);
  const [here, setHere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    setInApp(healthAvailable());
    setHere(!!user && healthConnectedHere(user.id));
  }, [user]);

  const sync = useCallback(
    async (ask: boolean) => {
      if (!user) return;
      // Apple Health belongs to the phone's owner, and once they allowed it iOS asks nobody again:
      // a person signed in on a borrowed phone would otherwise import the owner's data unawares.
      if (
        ask &&
        !window.confirm(
          `Connect this ${healthStore().device}'s ${healthStore().name} to ${user.name}'s account?\n\nOnly do this on your own ${healthStore().device}: ${healthStore().name} holds the steps, activity and weight of whoever owns it.`,
        )
      )
        return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await syncHealth(user.id, { ask });
        setHere(true);
        await refreshAfterSync();
        if (result) setNotice(`Synced · ${result.hours} hours of activity${result.weighIns ? ` · ${result.weighIns} weigh-ins` : ''}`);
      } catch (caught) {
        const code = (caught as { code?: string }).code;
        setError(
          code === 'unavailable'
            ? `${healthStore().name} is not available on this phone or in this build of the app.`
            : caught instanceof Error
              ? caught.message
              : `Could not read ${healthStore().name}.`,
        );
      } finally {
        setBusy(false);
      }
    },
    [user],
  );

  async function disconnect(withWeighIns = false) {
    if (!user) return;
    if (withWeighIns && !window.confirm(`Also delete every weigh-in that came from ${healthStore().name}? Weigh-ins you entered yourself stay.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.delete(withWeighIns ? '/nutrition/health?weighIns=imported' : '/nutrition/health');
      // LP-153: other apps' workouts came from the same connection.
      await api.delete(`/training/external-workouts?provider=${healthStore().provider}`).catch(() => undefined);
      forgetHealthHere(user.id);
      setHere(false);
      setNotice(null);
      await refreshAfterSync();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not disconnect.');
    } finally {
      setBusy(false);
    }
  }

  const paired = status.data?.paired ?? false;
  // On the website, a panel with nothing to say about an account that never connected is noise.
  if (!inApp && !paired && !activity) {
    return setupGuide ? (
      <Panel title="Apple Health & Health Connect">
        <p className="text-sm text-ink-muted">
          Connect Apple Health (iPhone) or Health Connect (Android) in the LifePortal app: your steps, activity and weight then adjust your
          food targets here too.
        </p>
      </Panel>
    ) : null;
  }

  return (
    <Panel title={inApp ? healthStore().name : 'Health'}>
      <div className="space-y-4 text-sm">
        {setupGuide && inApp && !here && (
          <p className="text-xs text-ink-muted">
            Your steps and active energy adjust each day&apos;s food target, and body weight from a smart scale arrives as weigh-ins. iPhone
            asks once which of these to share; health data never leaves LifePortal and is never used for advertising.
          </p>
        )}
        {status.error && <ErrorNote message={(status.error as Error).message} />}
        {error && <ErrorNote message={error} />}
        {notice && (
          <p role="status" className="text-xs text-ink-muted">
            {notice}
          </p>
        )}
        {activity && (
          <>
            <dl className="grid grid-cols-3 gap-2">
              {[
                [activity.estimatedFromStepsKcal ? 'Active kcal · est' : 'Active kcal', activity.recordedActiveKcal.toLocaleString()],
                ['Steps', activity.steps.toLocaleString()],
                ['Adjustment', `+${activity.adjustmentKcal.toLocaleString()} kcal`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-special-solid/10 p-3">
                  <dt className="text-[11px] text-ink-muted">{label}</dt>
                  <dd className="mt-1 font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {!!activity.estimatedFromStepsKcal && (
              <p className="text-[11px] text-ink-muted">
                Includes {activity.estimatedFromStepsKcal.toLocaleString()} kcal estimated from steps, your height and weight, for hours
                with no recorded active energy (no Watch).
              </p>
            )}
            <HealthActivityChart activity={activity} />
            <p className="text-xs text-ink-muted">
              Starting target {activity.startingTargetKcal.toLocaleString()} kcal → current target {activity.currentTargetKcal.toLocaleString()} kcal. The adjustment is
              already included.
            </p>
          </>
        )}
        <div className="flex items-center justify-between gap-3">
          <p role="status" className="text-xs text-ink-muted">
            {status.data?.lastSync
              ? `Last data · ${new Date(status.data.lastSync).toLocaleString()}`
              : inApp
                ? 'Not connected yet'
                : 'Connect from the LifePortal iPhone app'}
          </p>
          {inApp && (
            <button type="button" disabled={busy} className="btn-primary shrink-0" onClick={() => void sync(!here)}>
              {busy ? 'Reading Health…' : here ? 'Sync now' : `Connect ${healthStore().name}`}
            </button>
          )}
        </div>
        {inApp && here && user && <SaveToHealth userId={user.id} />}
        {paired && (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" className="text-xs text-danger underline" disabled={busy} onClick={() => void disconnect()}>
              Disconnect &amp; delete imported activity
            </button>
            <button type="button" className="text-xs text-danger underline" disabled={busy} onClick={() => void disconnect(true)}>
              …and the weigh-ins from Health
            </button>
          </div>
        )}
      </div>
    </Panel>
  );
}

const WRITE_KINDS: { kind: WriteKind; label: string; hint: string }[] = [
  { kind: 'workouts', label: 'Workouts', hint: 'Each finished workout, as strength training.' },
  { kind: 'weight', label: 'Weigh-ins', hint: 'The ones you enter here; never one that came from Health.' },
  { kind: 'nutrition', label: 'Meals', hint: 'Calories, protein, carbs and fat of what you log.' },
];

/** LP-132 step 2: what this phone saves to Apple Health, each its own switch and its own permission. */
function SaveToHealth({ userId }: { userId: string }) {
  const [choices, setChoices] = useState(() => writeChoices(userId));
  const [busy, setBusy] = useState<WriteKind | null>(null);
  const [refused, setRefused] = useState<WriteKind | null>(null);
  return (
    <fieldset className="space-y-2 rounded-xl border border-border p-3">
      <legend className="px-1 text-xs font-medium text-ink-muted">Save to {healthStore().name}</legend>
      {WRITE_KINDS.map(({ kind, label, hint }) => (
        <label key={kind} className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5 shrink-0 accent-accent-solid"
            checked={choices[kind]}
            disabled={busy !== null}
            onChange={(event) => {
              const on = event.target.checked;
              setBusy(kind);
              setRefused(null);
              void setWriting(userId, kind, on)
                .then((now) => {
                  setChoices(writeChoices(userId));
                  if (on && !now) setRefused(kind);
                })
                .catch(() => setRefused(kind))
                .finally(() => setBusy(null));
            }}
          />
          <span className="text-sm">
            {label}
            <span className="block text-xs text-ink-muted">{hint}</span>
            {refused === kind && (
              <span className="block text-xs text-warning">
                {healthStore().provider === 'healthConnect'
                  ? 'Not allowed. Turn it on in Health Connect → App permissions → LifePortal, then try again.'
                  : 'Not allowed. Turn it on in the Health app → Sharing → Apps → LifePortal, then try again.'}
              </span>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

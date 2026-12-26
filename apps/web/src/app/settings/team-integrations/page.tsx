'use client';

import { useState } from 'react';
import { CheckCircle2, CircleAlert } from 'lucide-react';
import type { PortalState, ScanCoverage, ScanReport, TeamIntegrations, WorldFoodStats } from '@life-portal/shared-types';
import { AppShell } from '../../../components/app-shell';
import { PageHeader } from '../../../components/page-header';
import { ErrorNote, Field, Input, Select, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { revalidate, useAction, useApi } from '../../../lib/hooks';

export default function TeamIntegrationsPage() {
  return (
    <AppShell>
      <Integrations />
    </AppShell>
  );
}

/**
 * Spec 049: the board's links. GitHub sends pushes, CI runs and Vercel's deploys through a webhook
 * signed with a secret made here (shown once). Render is asked for its deploys with an API key
 * pasted here. Neither key ever comes back from the API.
 */
function Integrations() {
  const portal = useApi<PortalState>('/portal');
  const developer = portal.data?.cohort === 'developer';
  const state = useApi<TeamIntegrations>(developer ? '/team/integrations' : null);
  if (!portal.data) return <Spinner />;
  if (!developer) return <ErrorNote message="Integrations are for the developer." />;
  if (!state.data) return <Spinner />;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="Team integrations" />
      <GithubCard state={state.data.github} />
      <RenderCard state={state.data.render} />
      <WorldFoodsCard />
    </div>
  );
}

function Status({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <p className={ok ? 'flex items-center gap-1.5 text-sm text-success' : 'flex items-center gap-1.5 text-sm text-ink-muted'}>
      {ok ? <CheckCircle2 size={16} className="shrink-0" aria-hidden /> : <CircleAlert size={16} className="shrink-0" aria-hidden />}
      {children}
    </p>
  );
}

function GithubCard({ state }: { state: TeamIntegrations['github'] }) {
  const action = useAction();
  const [secret, setSecret] = useState<string | null>(null);
  // The API's own address (Render): GitHub calls it directly, not through lifeportal.one.
  const url = state.webhookUrl;
  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">GitHub (commits, CI and Vercel)</h2>
      <Status ok={state.connected}>
        {state.connected ? (state.lastEventAt ? `Connected · last delivery ${new Date(state.lastEventAt).toLocaleString()}` : 'Connected · no delivery yet') : 'Not connected'}
      </Status>
      {secret ? (
        <div className="space-y-2 text-sm">
          <p>In the repository on GitHub: Settings → Webhooks → Add webhook, with:</p>
          <Field label="Payload URL">
            <Input readOnly value={url} onFocus={(event) => event.target.select()} />
          </Field>
          <p>Content type: <strong>application/json</strong></p>
          <Field label="Secret (shown only now)">
            <Input readOnly value={secret} onFocus={(event) => event.target.select()} />
          </Field>
          <p>Events: choose “Let me select individual events” and tick <strong>Pushes</strong>, <strong>Workflow runs</strong> and <strong>Deployment statuses</strong>.</p>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">A commit that names a task (like LP-12) in its message is linked to it, with its CI run and its Vercel deploy.</p>
      )}
      {action.error && <ErrorNote message={action.error} />}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={action.pending}
          onClick={() =>
            void action.run(async () => {
              const made = await api.post<{ secret: string }>('/team/integrations/github');
              setSecret(made.secret);
              await revalidate('/team/integrations');
            })
          }
        >
          {state.connected ? 'Make a new secret' : 'Connect GitHub'}
        </button>
        {state.connected && (
          <button
            type="button"
            className="btn-ghost"
            disabled={action.pending}
            onClick={() =>
              void action.run(async () => {
                await api.delete('/team/integrations/github');
                setSecret(null);
                await revalidate('/team/integrations');
              })
            }
          >
            Disconnect
          </button>
        )}
      </div>
    </section>
  );
}

function RenderCard({ state }: { state: TeamIntegrations['render'] }) {
  const action = useAction();
  const [key, setKey] = useState('');
  const [services, setServices] = useState<{ id: string; name: string }[] | null>(null);
  const list = useApi<{ services: { id: string; name: string }[] }>(state.connected && !services ? '/team/integrations/render/services' : null);
  const choices = services ?? list.data?.services ?? [];
  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Render (the API’s deploys)</h2>
      <Status ok={state.connected && !!state.serviceId && !state.error}>
        {!state.connected
          ? 'Not connected'
          : !state.serviceId
            ? 'Key saved · choose the service'
            : state.error
              ? `${state.serviceName}: ${state.error}`
              : `${state.serviceName}${state.lastCheckedAt ? ` · checked ${new Date(state.lastCheckedAt).toLocaleTimeString()}` : ''}`}
      </Status>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const answer = await api.put<{ services: { id: string; name: string }[] }>('/team/integrations/render/key', { key });
            setServices(answer.services);
            setKey('');
            await revalidate('/team/integrations');
          });
        }}
      >
        <Field label={state.connected ? 'Replace the API key' : 'Render API key'} hint="Render → Account settings → API keys. It is stored encrypted and never shown again.">
          <Input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} placeholder="rnd_…" />
        </Field>
        <button type="submit" className="btn-primary" disabled={action.pending || key.trim().length < 10}>
          Save key
        </button>
      </form>
      {state.connected && choices.length > 0 && (
        <Field label="The API’s service">
          <Select
            value={state.serviceId ?? ''}
            onChange={(event) =>
              void action.run(async () => {
                await api.put('/team/integrations/render/service', { serviceId: event.target.value });
                await revalidate('/team/integrations');
              })
            }
          >
            <option value="" disabled>
              Choose…
            </option>
            {choices.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {action.error && <ErrorNote message={action.error} />}
      {state.connected && (
        <button
          type="button"
          className="btn-ghost"
          disabled={action.pending}
          onClick={() =>
            void action.run(async () => {
              await api.delete('/team/integrations/render');
              setServices(null);
              await revalidate('/team/integrations');
            })
          }
        >
          Disconnect Render
        </button>
      )}
    </section>
  );
}

/**
 * Spec 050: the shared food catalogue. It grows by itself from every search and scan; the USDA's
 * basic foods (about 8,000) are imported once from here, in the background, carrying on by itself
 * after a limit or a restart.
 */
function WorldFoodsCard() {
  const action = useAction();
  const stats = useApi<WorldFoodStats>('/nutrition/world/stats', { refreshInterval: (latest) => (latest?.usda.status === 'running' || latest?.everyday.status === 'running' ? 5000 : 0) });
  const data = stats.data;
  if (!data) return null;
  const usda = data.usda;
  const status: Record<string, string> = {
    idle: 'Not imported yet',
    running: `Importing · page ${usda.page + 1}`,
    paused: 'Paused',
    done: 'Imported',
    failed: 'Stopped',
  };
  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">World food database</h2>
      <p className="text-sm text-ink-muted">
        <strong className="tabular text-ink">{data.total.toLocaleString()}</strong> foods: {data.bySource.off.toLocaleString()} from Open Food Facts
        (kept from searches and scans), {(data.bySource.usda + data.bySource.usdaBranded).toLocaleString()} from USDA. {data.used.toLocaleString()} added to someone’s foods.
      </p>
      <Status ok={usda.status === 'done'}>
        USDA basic foods: {status[usda.status]}
        {usda.imported > 0 && ` · ${usda.imported.toLocaleString()} foods`}
      </Status>
      {usda.error && <p className="text-xs text-warning">{usda.error}</p>}
      {!usda.keySet && (
        <p className="text-xs text-ink-muted">
          No USDA_API_KEY on Render, so the public demo key is used: about 30 pages an hour, so it finishes over a couple of hours. A free key from api.data.gov makes it a few minutes.
        </p>
      )}
      {/* LP-528: loaded and refreshed by the server on its own, so there is no button. */}
      <Status ok={data.usFoods.status === 'done'}>
        US packaged foods, by barcode: {data.usFoods.foods.toLocaleString()}
        {data.usFoods.date && ` · USDA file of ${data.usFoods.date}`}
        {data.usFoods.status === 'running' && ' · loading…'}
      </Status>
      {data.usFoods.error && <p className="text-xs text-warning">{data.usFoods.error}</p>}
      {action.error && <ErrorNote message={action.error} />}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={action.pending || usda.status === 'running'}
          onClick={() =>
            void action.run(async () => {
              await api.post('/nutrition/world/usda');
              await revalidate('/nutrition/world/stats');
            })
          }
        >
          {usda.status === 'idle' ? 'Import USDA foods' : usda.status === 'done' ? 'Import again' : 'Carry on'}
        </button>
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        {/* LP-261: about a hundred everyday foods under the names people say, checked, with a photo. */}
        <Status ok={data.everyday.status === 'done'}>
          Everyday foods: {data.everyday.named} of {data.everyday.total} named, {data.everyday.photos} with a photo
          {data.everyday.status === 'running' && ' · working…'}
        </Status>
        {data.everyday.missing.length > 0 && (
          <p className="text-xs text-ink-muted">
            Not among the basic foods yet: {data.everyday.missing.join(', ')}. They are tried again when the USDA import runs.
          </p>
        )}
        <button
          type="button"
          className="btn-ghost"
          disabled={action.pending || data.everyday.status === 'running'}
          onClick={() =>
            void action.run(async () => {
              await api.post('/nutrition/world/everyday');
              await revalidate('/nutrition/world/stats');
            })
          }
        >
          {data.everyday.named ? 'Apply the everyday foods again' : 'Name and photograph the everyday foods'}
        </button>
      </div>
      <ScanCoverageRows />
      <FoodPhotos />
    </section>
  );
}

/**
 * LP-529: the share of scanned barcodes that are found, US ones first (the goal is 99%), and the
 * codes people scan that we do not have. Counts only: nothing here says who scanned.
 */
function ScanCoverageRows() {
  const report = useApi<ScanReport>('/nutrition/scans/report');
  const [open, setOpen] = useState(false);
  if (!report.data) return null;
  const { days, markets, misses } = report.data;
  const row = (label: string, of: ScanCoverage) => (
    <p className="text-sm text-ink-muted">
      {label}:{' '}
      {of.scans === 0 ? (
        'no scans yet'
      ) : (
        <>
          <strong className="tabular text-ink">{(Math.floor((of.found / of.scans) * 1000) / 10).toLocaleString()}%</strong> found, {of.found.toLocaleString()} of{' '}
          {of.scans.toLocaleString()}
          {of.unusable > 0 && ` · ${of.unusable.toLocaleString()} without usable numbers`}
        </>
      )}
      {of.unanswered > 0 && ` · ${of.unanswered.toLocaleString()} could not be looked up`}
    </p>
  );
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <h3 className="text-sm font-semibold">Scans found, last {days} days</h3>
      {row('US barcodes', markets.us)}
      {row('Other countries', markets.other)}
      {markets.store.scans > 0 && row('Printed by the shop (weighed food)', markets.store)}
      <p className="text-xs text-ink-faint">Packets new to the person who scanned; one already in their foods opens on the phone and is not counted.</p>
      {misses.length > 0 && (
        <button type="button" className="btn-ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide the missing barcodes' : `Missing barcodes (${misses.length})`}
        </button>
      )}
      {open && (
        <ul className="space-y-1 text-sm">
          {misses.map((miss) => (
            <li key={miss.code} className="flex justify-between gap-3">
              <span className="tabular select-text">{miss.code}</span>
              <span className="text-ink-muted">
                {miss.market === 'us' ? 'US · ' : ''}
                {miss.count}×
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface NeedingPhoto {
  worldId: string;
  name: string;
  sourceName: string;
  uses: number;
}

/**
 * LP-261: the most added basic foods without a photo. A photo marks the usual entry in search, so
 * the common ones come first. Paste the https address of a JPEG whose licence allows it (public
 * domain, CC0, Pexels, Unsplash, or CC BY / BY-SA with its credit); the server fetches it once and keeps a
 * cleaned copy. The connector's curate_catalogue_food does the same for an assistant.
 */
function FoodPhotos() {
  const list = useApi<NeedingPhoto[]>('/nutrition/world/curate');
  const [open, setOpen] = useState(false);
  if (!list.data?.length) return null;
  return (
    <div className="border-t border-border pt-3">
      <button type="button" className="text-sm font-medium text-accent" onClick={() => setOpen((on) => !on)} aria-expanded={open}>
        Photos for common foods · {list.data.length} waiting
      </button>
      {open && (
        <ul className="mt-2 space-y-3">
          {list.data.map((row) => (
            <FoodPhotoRow key={row.worldId} row={row} />
          ))}
        </ul>
      )}
    </div>
  );
}

function FoodPhotoRow({ row }: { row: NeedingPhoto }) {
  const action = useAction();
  const [name, setName] = useState(row.name);
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoCredit, setPhotoCredit] = useState('');
  return (
    <li className="space-y-1.5 rounded-xl border border-border p-3 text-sm">
      <p className="text-xs text-ink-faint">
        {row.sourceName} · added {row.uses}×
      </p>
      <Input aria-label="Name people say" value={name} onChange={(event) => setName(event.target.value)} />
      <Input aria-label="Photo address" placeholder="https://… .jpg" value={photoUrl} onChange={(event) => setPhotoUrl(event.target.value)} />
      <Input aria-label="Photo credit" placeholder="Credit, when the licence asks (author, licence)" value={photoCredit} onChange={(event) => setPhotoCredit(event.target.value)} />
      {action.error && <ErrorNote message={action.error} />}
      <button
        type="button"
        className="btn-primary"
        disabled={action.pending || (!photoUrl.trim() && name.trim() === row.name)}
        onClick={() =>
          void action.run(async () => {
            await api.patch(`/nutrition/world/${row.worldId}`, {
              ...(name.trim() !== row.name ? { name: name.trim() } : {}),
              ...(photoUrl.trim() ? { photoUrl: photoUrl.trim(), photoCredit: photoCredit.trim() } : {}),
            });
            await revalidate('/nutrition/world/curate');
          })
        }
      >
        Save
      </button>
    </li>
  );
}

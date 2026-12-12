'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PortalState } from '@life-portal/shared-types';
import { addDays, formatDay, type AnalyticsReport, type AttributionRow, type FunnelCounts } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { ErrorNote, Input, Spinner } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';
import { todayLocal } from '../../../lib/local-day';

type Response = AnalyticsReport & { previous: FunnelCounts };

export default function GrowthPage() {
  return (
    <AppShell>
      <Growth />
    </AppShell>
  );
}

const RANGES = [7, 30, 90] as const;
const CHANNEL_LABELS: Record<string, string> = {
  direct: 'Direct or unknown site',
  search: 'Search engines',
  social: 'Social networks',
  messaging: 'Messengers',
  store: 'App stores',
  paid: 'Paid ads',
  other: 'Other sites',
  unknown: 'No arrival (the apps, or before tracking)',
};
const STEPS: { key: keyof FunnelCounts; label: string }[] = [
  { key: 'visits', label: 'Visits to public pages' },
  { key: 'signupViews', label: 'Opened sign-up' },
  { key: 'accounts', label: 'Made an account' },
  { key: 'activated', label: 'Activated (3 of the first 7 days)' },
  { key: 'trials', label: 'Started a free week' },
  { key: 'paid', label: 'Paid' },
];
const axis = { tick: { fill: 'rgb(var(--ink-faint))', fontSize: 11 }, stroke: 'rgb(var(--border))' };
const tooltip = { background: 'rgb(var(--surface-raised))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 };
const share = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '–');
const money = (cents: Record<string, number>) =>
  Object.entries(cents)
    .filter(([, value]) => value)
    .map(([currency, value]) => (value / 100).toLocaleString(undefined, { style: 'currency', currency: currency.toUpperCase(), maximumFractionDigits: 0 }))
    .join(' + ') || '–';

/** Spec 059: a table's rows as a CSV file, downloaded in the browser. Counts only. */
function downloadCsv(name: string, rows: Record<string, string | number | null>[]) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const cell = (value: string | number | null) => {
    const text = value === null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [headers.join(','), ...rows.map((row) => headers.map((header) => cell(row[header] ?? null)).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function CsvButton({ name, rows }: { name: string; rows: Record<string, string | number | null>[] }) {
  return (
    <button type="button" className="btn-ghost px-2.5 py-1 text-xs" onClick={() => downloadCsv(name, rows)} disabled={!rows.length}>
      CSV
    </button>
  );
}

/**
 * Spec 059 (LP-252): growth analytics, developer only. Where visits come from, where sign-up and
 * the free week lose people, which channels and campaigns bring people who pay, who comes back,
 * subscriptions and revenue, and what people use. Counts only, never a person.
 */
function Growth() {
  const portal = useApi<PortalState>('/portal');
  // The calendar day, as Numbers uses: sign-ups and visits are counted by it, not by the food day (LP-395).
  const today = todayLocal(0);
  const [range, setRange] = useState<number | 'custom'>(30);
  const [custom, setCustom] = useState({ from: addDays(today, -29), to: today });
  const period = range === 'custom' ? custom : { from: addDays(today, -(range - 1)), to: today };
  const allowed = portal.data?.cohort === 'developer';
  const data = useApi<Response>(allowed ? `/usage/analytics?from=${period.from}&to=${period.to}&today=${today}` : null);
  if (!portal.data) return <Spinner />;
  if (!allowed) return <ErrorNote message="Growth is for the developer." />;
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Growth" subtitle="Where people come from, where they drop off, and who pays and stays. Counts only." />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        {RANGES.map((days) => (
          <button
            key={days}
            type="button"
            aria-pressed={range === days}
            onClick={() => setRange(days)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${range === days ? 'border-transparent bg-accent-solid text-on-accent' : 'border-border text-ink-muted'}`}
          >
            {days} days
          </button>
        ))}
        <button
          type="button"
          aria-pressed={range === 'custom'}
          onClick={() => setRange('custom')}
          className={`rounded-full border px-3 py-1.5 text-sm font-medium ${range === 'custom' ? 'border-transparent bg-accent-solid text-on-accent' : 'border-border text-ink-muted'}`}
        >
          Dates
        </button>
        {range === 'custom' && (
          <span className="flex flex-wrap items-center gap-2 text-sm">
            <Input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(event) => setCustom({ ...custom, from: event.target.value })} />
            <span>to</span>
            <Input type="date" aria-label="To" value={custom.to} max={today} onChange={(event) => setCustom({ ...custom, to: event.target.value })} />
          </span>
        )}
        <Link href="/settings/numbers" className="ml-auto text-sm text-accent hover:underline">
          Usage →
        </Link>
      </div>
      {data.error ? <ErrorNote message={(data.error as Error).message} /> : !data.data ? <Spinner /> : <Report report={data.data} />}
    </div>
  );
}

function Report({ report }: { report: Response }) {
  return (
    <div className="space-y-5">
      <Funnel funnel={report.funnel} previous={report.previous} />
      <Attribution title="Channels" name="channels" rows={report.channels} label={(key) => CHANNEL_LABELS[key] ?? key} />
      <Attribution
        title="Campaigns"
        name="campaigns"
        rows={report.campaigns}
        label={(key) => key.replace('|', ' · ')}
        empty="No campaign yet. Tag your ad links with utm_source, utm_medium and utm_campaign to see them here."
      />
      <Retention rows={report.retention} />
      <Subscriptions report={report} />
      <Features report={report} />
      <section className="card p-5 text-sm">
        <h2 className="font-semibold">AI cost</h2>
        <p className="mt-1 text-ink-muted">
          Spend per day and per paying member is in{' '}
          <Link href="/settings/ai-economics" className="text-accent hover:underline">
            AI economics
          </Link>
          .
        </p>
      </section>
    </div>
  );
}

function Funnel({ funnel, previous }: { funnel: FunnelCounts; previous: FunnelCounts }) {
  const top = Math.max(1, funnel.visits, funnel.accounts);
  return (
    <section className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">From a visit to a payment</h2>
        <CsvButton name="funnel" rows={STEPS.map((step) => ({ step: step.label, count: funnel[step.key], previous: previous[step.key] }))} />
      </div>
      <p className="mt-0.5 text-xs text-ink-faint">Each step with the share that carried on from the one before, and the period before in grey.</p>
      <ol className="mt-4 space-y-3">
        {STEPS.map((step, index) => {
          const value = funnel[step.key];
          const before = index ? funnel[STEPS[index - 1].key] : undefined;
          const change = value - previous[step.key];
          return (
            <li key={step.key}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span>{step.label}</span>
                <span className="tabular-nums">
                  <strong>{value.toLocaleString()}</strong>
                  {before !== undefined && <span className="ml-2 text-xs text-ink-faint">{share(value, before)}</span>}
                  <span className={`ml-2 text-xs ${change > 0 ? 'text-success' : change < 0 ? 'text-danger' : 'text-ink-faint'}`}>
                    {change > 0 ? '+' : ''}
                    {change.toLocaleString()} vs {previous[step.key].toLocaleString()}
                  </span>
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-surface-raised">
                <div className="h-2 rounded-full bg-accent-solid" style={{ width: `${Math.max(value ? 1 : 0, (value / top) * 100)}%` }} />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Attribution({ title, name, rows, label, empty }: { title: string; name: string; rows: AttributionRow[]; label: (key: string) => string; empty?: string }) {
  return (
    <section className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        <CsvButton
          name={name}
          rows={rows.map((row) => ({ [title.toLowerCase()]: label(row.key), visits: row.visits, accounts: row.accounts, activated: row.activated, trials: row.trials, paid: row.paid, revenue: money(row.revenueCents) }))}
        />
      </div>
      {!rows.length ? (
        <p className="mt-2 text-sm text-ink-faint">{empty ?? 'Nothing yet.'}</p>
      ) : (
        <div className="-mx-5 mt-3 overflow-x-auto px-5">
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-faint">
                <th className="py-1.5 pr-3 font-medium">{title.replace(/s$/, '')}</th>
                <th className="px-2 py-1.5 text-right font-medium">Visits</th>
                <th className="px-2 py-1.5 text-right font-medium">Accounts</th>
                <th className="px-2 py-1.5 text-right font-medium">Activated</th>
                <th className="px-2 py-1.5 text-right font-medium">Free weeks</th>
                <th className="px-2 py-1.5 text-right font-medium">Paid</th>
                <th className="py-1.5 pl-2 text-right font-medium">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-border/70">
                  <td className="py-2 pr-3">{label(row.key)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{row.visits.toLocaleString()}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{row.accounts}</td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {row.activated}
                    <span className="ml-1 text-xs text-ink-faint">{share(row.activated, row.accounts)}</span>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{row.trials}</td>
                  <td className="px-2 py-2 text-right font-semibold tabular-nums">{row.paid}</td>
                  <td className="py-2 pl-2 text-right tabular-nums">{money(row.revenueCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Retention({ rows }: { rows: AnalyticsReport['retention'] }) {
  const cell = (value: number | null) =>
    value === null ? (
      <td className="px-2 py-2 text-center text-ink-faint">·</td>
    ) : (
      <td className="px-2 py-2 text-center tabular-nums" style={{ backgroundColor: `rgb(var(--accent-solid) / ${0.08 + value * 0.5})` }}>
        {Math.round(value * 100)}%
      </td>
    );
  return (
    <section className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Who comes back, by sign-up week</h2>
        <CsvButton name="retention" rows={rows.map((row) => ({ week: row.week, people: row.size, day1: row.d1, day7: row.d7, day14: row.d14, day30: row.d30 }))} />
      </div>
      <p className="mt-0.5 text-xs text-ink-faint">Active on the next day, and in the weeks starting on days 7, 14 and 30. A dot: too early to tell.</p>
      {!rows.length ? (
        <p className="mt-2 text-sm text-ink-faint">No sign-ups in this period.</p>
      ) : (
        <div className="-mx-5 mt-3 overflow-x-auto px-5">
          <table className="w-full min-w-[26rem] text-sm">
            <thead>
              <tr className="text-xs text-ink-faint">
                <th className="py-1.5 pr-3 text-left font-medium">Week of</th>
                <th className="px-2 py-1.5 text-right font-medium">People</th>
                <th className="px-2 py-1.5 font-medium">Day 1</th>
                <th className="px-2 py-1.5 font-medium">Week 2</th>
                <th className="px-2 py-1.5 font-medium">Week 3</th>
                <th className="px-2 py-1.5 font-medium">Day 30+</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.week} className="border-t border-border/70">
                  <td className="py-2 pr-3">{formatDay(row.week)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{row.size}</td>
                  {cell(row.d1)}
                  {cell(row.d7)}
                  {cell(row.d14)}
                  {cell(row.d30)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const EVENT_LINES = [
  { key: 'trial', label: 'Free weeks', color: 'rgb(var(--info-solid))' },
  { key: 'paid', label: 'First payments', color: 'rgb(var(--success-solid))' },
  // Not accent: the dark theme gives accent and info the same blue (LP-297).
  { key: 'renewal', label: 'Renewals', color: 'rgb(var(--ink-muted))' },
  { key: 'cancelled', label: 'Cancelled', color: 'rgb(var(--warning-solid))' },
  { key: 'ended', label: 'Ended', color: 'rgb(var(--danger-solid))' },
  { key: 'refund', label: 'Refunds', color: 'rgb(var(--special-solid))' },
] as const;

function Subscriptions({ report }: { report: Response }) {
  const { subscriptions, revenue } = report;
  const revenueDays = useMemo(() => revenue.days.map((day) => ({ day: day.day, usd: (day.cents['usd'] ?? 0) / 100, eur: (day.cents['eur'] ?? 0) / 100 })), [revenue.days]);
  return (
    <section className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Subscriptions and revenue</h2>
        <CsvButton name="subscriptions" rows={subscriptions.days.map((day) => ({ ...day, revenue: money(revenue.days.find((each) => each.day === day.day)?.cents ?? {}) }))} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Monthly recurring revenue" value={money(revenue.mrrCents)} />
        <Stat label="Paying now" value={revenue.payingNow} />
        <Stat label="In a free week now" value={revenue.trialsNow} />
        <Stat label="Revenue in this period" value={money(revenue.totalCents)} note="list prices, before fees" />
      </dl>
      <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {EVENT_LINES.map((line) => (
          <div key={line.key} className="flex gap-1.5">
            <dt className="text-ink-muted">{line.label}</dt>
            <dd className="font-semibold tabular-nums">{subscriptions.totals[line.key]}</dd>
          </div>
        ))}
        <div className="flex gap-1.5">
          <dt className="text-ink-muted">Payments by store</dt>
          <dd className="font-semibold">{Object.entries(subscriptions.byProvider).map(([provider, count]) => `${provider} ${count}`).join(', ') || '–'}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-ink-muted">Monthly / yearly</dt>
          <dd className="font-semibold tabular-nums">
            {subscriptions.byInterval['month'] ?? 0} / {subscriptions.byInterval['year'] ?? 0}
          </dd>
        </div>
      </dl>
      <div className="mt-4 h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={subscriptions.days} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgb(var(--border))" vertical={false} />
            <XAxis dataKey="day" {...axis} tickFormatter={(value: string) => value.slice(5)} minTickGap={28} />
            <YAxis {...axis} allowDecimals={false} width={32} />
            <Tooltip contentStyle={tooltip} labelFormatter={(label) => (typeof label === 'string' ? formatDay(label) : '')} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {EVENT_LINES.map((line) => (
              <Line key={line.key} type="monotone" dataKey={line.key} name={line.label} stroke={line.color} strokeWidth={2} dot={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <h3 className="mt-5 text-sm font-semibold">Revenue per day</h3>
      <div className="mt-2 h-44">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={revenueDays} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgb(var(--border))" vertical={false} />
            <XAxis dataKey="day" {...axis} tickFormatter={(value: string) => value.slice(5)} minTickGap={28} />
            <YAxis {...axis} width={40} />
            <Tooltip contentStyle={tooltip} labelFormatter={(label) => (typeof label === 'string' ? formatDay(label) : '')} />
            <Line type="monotone" dataKey="usd" name="USD" stroke="rgb(var(--success-solid))" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="eur" name="EUR" stroke="rgb(var(--info-solid))" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

const FEATURE_LINES = [
  { key: 'food', label: 'Meals logged', color: 'rgb(var(--success-solid))' },
  { key: 'training', label: 'Workouts', color: 'rgb(var(--accent-solid))' },
  { key: 'weight', label: 'Weigh-ins', color: 'rgb(var(--info-solid))' },
  { key: 'post', label: 'Posts', color: 'rgb(var(--special-solid))' },
  { key: 'social', label: 'Comments, likes and messages', color: 'rgb(var(--warning-solid))' },
] as const;

function Features({ report }: { report: Response }) {
  const { features } = report;
  const per = (total: number) => (features.activePeople ? (total / features.activePeople).toFixed(1) : '–');
  return (
    <section className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">What people use</h2>
        <CsvButton name="features" rows={features.days} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {FEATURE_LINES.map((line) => (
          <Stat key={line.key} label={line.label} value={features.totals[line.key].toLocaleString()} note={`${per(features.totals[line.key])} per active person`} />
        ))}
      </dl>
      <div className="mt-4 h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={features.days} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgb(var(--border))" vertical={false} />
            <XAxis dataKey="day" {...axis} tickFormatter={(value: string) => value.slice(5)} minTickGap={28} />
            <YAxis {...axis} allowDecimals={false} width={36} />
            <Tooltip contentStyle={tooltip} labelFormatter={(label) => (typeof label === 'string' ? formatDay(label) : '')} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {FEATURE_LINES.map((line) => (
              <Line key={line.key} type="monotone" dataKey={line.key} name={line.label} stroke={line.color} strokeWidth={2} dot={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="rounded-xl bg-surface-raised px-3 py-2.5">
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="mt-0.5 text-lg font-bold tabular-nums">{value}</dd>
      {note && <dd className="text-[11px] text-ink-faint">{note}</dd>}
    </div>
  );
}

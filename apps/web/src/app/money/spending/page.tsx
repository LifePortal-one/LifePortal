'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import type { MoneySpending, MoneySpendingRow, SpendCategory, SpendPayment, SpendProject } from '@life-portal/shared-types';
import { categoryTree, forProject, formatCents, formatDay, isSpending, spentCents, withInside } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { ME } from '../../../components/money/project-picker';
import { CategorySheet, saidBy } from '../../../components/money/category-sheet';
import { Big, Card, Divider, Fill, Line, MONEY_FILL, monthName, Note, useToday, whole } from '../../../components/money/parts';
import { paymentName } from '../../../components/payments-panel';
import { EmptyState, ErrorNote, Select, Spinner } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';

export default function SpendingPage() {
  return (
    <AppShell>
      <PageHeader title="Where it went" />
      <Spending />
    </AppShell>
  );
}

/** LP-615: a month's spending by category, beside a usual month of each. A group opens into its parts (LP-617). */
function Spending() {
  const today = useToday();
  const [month, setMonth] = useState('');
  const [project, setProject] = useState('');
  const [repeats, setRepeats] = useState<'' | 'yes' | 'no'>('');
  const query = `${month ? `&month=${month}` : ''}${project ? `&project=${project}` : ''}${repeats ? `&repeats=${repeats}` : ''}`;
  const { data, error } = useApi<MoneySpending>(today ? `/money/spending?today=${today}${query}` : null, { keepPreviousData: true });
  const categories = useApi<SpendCategory[]>('/spending/categories');
  const projects = useApi<SpendProject[]>('/spending/projects');
  const failed = error ?? categories.error ?? projects.error;
  if (failed) return <ErrorNote message={(failed as Error).message} />;
  if (!data || !categories.data || !projects.data || !today) return <Spinner label="Adding it up…" />;
  if (!data.months.length) return <EmptyState message="No spending yet." action={<Link href="/spending/import" className="btn-primary">Add older messages</Link>} />;
  const show = (cents: number) => whole(cents, data.currency);
  const names = projects.data;
  const tree = categoryTree(names);
  // The group looked at, or the one the chosen name is in.
  const chosen = names.find((each) => each.id === project);
  const group = tree.find(({ category, inside }) => inside.length > 0 && category.id === (chosen?.groupId ?? chosen?.id));
  const found = new Map(data.projects.map((each) => [each.projectId ?? '', each]));
  type Who = { id: string; name: string; cents: number; count: number; usualCents?: number; inside?: number };
  const whoOf = (id: string, name: string): Who[] => { const one = found.get(id); return one ? [{ id, name, cents: one.cents, count: one.count, usualCents: one.usualCents }] : []; };
  const who = (group
    ? [...group.inside.flatMap((each) => whoOf(each.id, each.name)), ...whoOf(group.category.id, `${group.category.name}, all together`)]
    : [...whoOf('', ME), ...tree.flatMap(({ category, inside }) => {
        const mine = [category, ...inside].flatMap((each) => whoOf(each.id, each.name));
        if (!inside.length || !mine.length) return mine;
        const usual = mine.flatMap((each) => each.usualCents ?? []);
        return [{ id: category.id, name: category.name, cents: mine.reduce((sum, each) => sum + each.cents, 0), count: 0, inside: inside.length, ...(usual.length ? { usualCents: usual.reduce((sum, each) => sum + each, 0) } : {}) }];
      })]
  ).sort((a, b) => b.cents - a.cents || (b.usualCents ?? 0) - (a.usualCents ?? 0));
  return (
    <div className="space-y-3">
      <Select aria-label="Month" value={data.month} onChange={(event) => { setMonth(event.target.value); }}>
        {data.months.map((each) => <option key={each} value={each}>{monthName(each)}</option>)}
        <option value="all">All time</option>
      </Select>
      {names.length > 0 && <Chips label="Who or what it was for" value={group?.category.id ?? project} onChange={setProject} options={[['', 'All'], ['none', ME], ...tree.map(({ category }): [string, string] => [category.id, category.name])]} />}
      {group && <Chips label={`Who or what in ${group.category.name}`} value={project} onChange={setProject} options={[[group.category.id, `All ${group.category.name}`], ...group.inside.map((each): [string, string] => [each.id, each.name])]} />}
      <Chips label="Subscriptions or one-time" value={repeats} onChange={(value) => setRepeats(value as typeof repeats)} options={[['', 'All payments'], ['yes', 'Subscriptions'], ['no', 'One-time']]} />
      <Card>
        <Note>{data.month === today.slice(0, 7) ? 'Spent so far' : 'Spent'}</Note>
        <Big>{show(data.totalCents)}</Big>
        {!repeats && data.repeatCents > 0 && <Note>{show(data.repeatCents)} subscriptions, {show(data.totalCents - data.repeatCents)} one-time</Note>}
        {!project && !repeats && data.unexplained.count > 0 && <p className="text-sm"><Link href="/money/payments" className="text-accent">{data.unexplained.count} {data.unexplained.count === 1 ? 'transfer' : 'transfers'} out, {show(data.unexplained.cents)}, not explained and not counted</Link></p>}
      </Card>
      {(!project || project === group?.category.id) && who.some((each) => each.id) && (
        <Card title={group ? group.category.name : 'Who and what it was for'}>
          {who.map((each, place) => (
            <div key={each.id} className="space-y-2">
              {place > 0 && <Divider />}
              <button type="button" className="block min-h-11 w-full" disabled={each.id === group?.category.id} onClick={() => setProject(each.id || 'none')}>
                <Line name={each.name} sub={each.inside ? `Group, ${each.inside} inside` : `${each.count} ${each.count === 1 ? 'payment' : 'payments'}`} amount={show(each.cents)} under={each.usualCents !== undefined && `usually ${show(each.usualCents)}`} />
              </button>
            </div>
          ))}
        </Card>
      )}
      <Card title={names.length > 0 ? 'By category' : undefined}>
        {data.rows.length === 0 && <Note>Nothing here.</Note>}
        <Rows key={`${data.month}${project}${repeats}`} filter={{ project: project && project !== 'none' ? withInside(names, project) : project, repeats, repeatIds: data.repeatIds }} rows={data.rows} month={data.month} today={today} show={show} categories={categories.data} />
      </Card>
      <Link href="/money/subscriptions" className="btn-ghost flex min-h-11 items-center justify-center">All my subscriptions</Link>
      <Link href="/money/products" className="btn-ghost flex min-h-11 items-center justify-center">What I bought</Link>
      <Link href="/money/sorting" className="btn-ghost flex min-h-11 items-center justify-center">Sort my payments</Link>
      <Link href="/money/coach?ask=plan" className="btn-primary flex min-h-11 items-center justify-center">Ask the AI for the best plan</Link>
    </div>
  );
}

function Chips({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map(([id, name]) => <button key={id} type="button" aria-pressed={value === id} className={clsx('min-h-11 rounded-full border px-3.5 text-sm font-semibold', value === id ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink')} onClick={() => onChange(id)}>{name}</button>)}
    </div>
  );
}

interface Filter { project: string | ReadonlySet<string>; repeats: string; repeatIds: readonly string[] }

function Rows({ rows, within, ...rest }: { rows: readonly MoneySpendingRow[]; within?: string; filter: Filter; month: string; today: string; show: (cents: number) => string; categories: readonly SpendCategory[] }) {
  const { month, today, show, categories, filter } = rest;
  const [open, setOpen] = useState<string | null>(null);
  const most = Math.max(1, ...rows.map((row) => row.cents));
  return rows.map((row, place) => {
    const id = row.categoryId ?? '';
    const own = categories.find((each) => each.id === row.categoryId)?.name ?? 'Deleted';
    const name = !row.categoryId ? 'Not sorted' : row.categoryId === within ? `Other in ${own}` : own;
    return (
      <div key={id} className="space-y-2">
        {place > 0 && <Divider />}
        <button type="button" aria-expanded={open === id} className="block min-h-11 w-full space-y-2" disabled={!row.count && !row.inside} onClick={() => setOpen(open === id ? null : id)}>
          <Line name={name} sub={[row.bill && 'Bill', `${row.count} ${row.count === 1 ? 'payment' : 'payments'}`, row.inside && `${row.inside.length} inside`].filter(Boolean).join(' · ')} amount={show(row.cents)} under={row.usualCents !== undefined && `usually ${show(row.usualCents)}`} />
          <Fill ratio={row.cents / most} fill={row.bill ? MONEY_FILL.bill : row.categoryId ? MONEY_FILL.life : 'bg-ink-faint'} label={`${name}, beside the largest`} />
        </button>
        {open === id && (row.inside ? <div className="space-y-2 border-l-2 border-border pl-3"><Rows {...rest} rows={row.inside} within={row.categoryId} /></div> : <Payments filter={filter} month={month} categoryId={row.categoryId} today={today} />)}
      </div>
    );
  });
}

const AT_ONCE = 50;

function Payments({ filter, month, categoryId, today }: { filter: Filter; month: string; categoryId?: string; today: string }) {
  const { data, error } = useApi<SpendPayment[]>(month === 'all' ? '/spending/payments' : `/spending/payments?from=${month}-01&to=${month}-31`);
  const [open, setOpen] = useState<SpendPayment | null>(null);
  const [most, setMost] = useState(AT_ONCE);
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return <Spinner label="Opening…" />;
  const repeating = new Set(filter.repeatIds);
  const rows = data.flatMap((whole) => {
    if (!isSpending(whole) || (filter.repeats && repeating.has(whole.id) !== (filter.repeats === 'yes'))) return [];
    const payment = filter.project ? forProject(whole, filter.project === 'none' ? '' : filter.project) : whole;
    if (!payment) return [];
    const parts = payment.sorted?.parts.filter((each) => each.categoryId === categoryId);
    if (categoryId ? !parts?.length : payment.sorted) return [];
    return [{ payment: whole, cents: parts?.reduce((sum, part) => sum + part.cents, 0) ?? spentCents(whole) }];
  });
  return (
    <div className="space-y-2 border-l-2 border-border pl-3">
      {rows.slice(0, most).map(({ payment, cents }) => (
          <button key={payment.id} type="button" className="block min-h-11 w-full" onClick={() => setOpen(payment)}>
            <Line name={paymentName(payment)} sub={[formatDay(payment.day), saidBy(payment), payment.repaid?.length ? 'your part' : ''].filter(Boolean).join(' · ')} amount={formatCents(cents, payment.currency)} />
          </button>
      ))}
      {rows.length > most && <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setMost(most + AT_ONCE)}>Show more</button>}
      {open && <CategorySheet payment={open} today={today} onClose={() => setOpen(null)} />}
    </div>
  );
}

'use client';

import { useState } from 'react';
import type { Repeats, SpendPayment, SpendProject, Subscription, SubscriptionsView } from '@life-portal/shared-types';
import { formatCents, formatDay, withInside } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { CategorySheet, useFiled } from '../../../components/money/category-sheet';
import { Big, Card, Divider, Line, MONEY_FILL, Note, refreshMoney, useToday, whole } from '../../../components/money/parts';
import { ProjectSelect } from '../../../components/money/project-picker';
import { EmptyState, ErrorNote, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';

export default function SubscriptionsPage() {
  return (
    <AppShell>
      <PageHeader title="Subscriptions" />
      <Subscriptions />
    </AppShell>
  );
}

const EVERY: Record<Repeats, string> = { week: 'week', month: 'month', year: 'year' };

/** LP-618: what comes back by itself, found from the payments, all together or for one person or thing. */
function Subscriptions() {
  const today = useToday();
  const [project, setProject] = useState('');
  const view = useApi<SubscriptionsView>(today ? `/money/subscriptions?today=${today}` : null);
  const projects = useApi<SpendProject[]>('/spending/projects');
  const failed = view.error ?? projects.error;
  if (failed) return <ErrorNote message={(failed as Error).message} />;
  if (!view.data || !projects.data || !today) return <Spinner label="Looking for what repeats…" />;
  const { currency } = view.data;
  const show = (cents: number) => whole(cents, currency);
  const wanted = withInside(projects.data, project);
  const month = (each: Subscription) => each.monthly.filter((part) => !project || wanted.has(part.projectId ?? 'none')).reduce((sum, part) => sum + part.cents, 0);
  const rows = view.data.rows.filter((each) => !project || each.monthly.some((part) => wanted.has(part.projectId ?? 'none')));
  const now = rows.filter((each) => !each.stopped);
  const over = rows.filter((each) => each.stopped);
  const names = (each: Subscription) => each.monthly.flatMap((part) => projects.data?.find((one) => one.id === part.projectId)?.name ?? []).join(', ');
  if (!view.data.rows.length) return <EmptyState message="Nothing that repeats yet. It takes three payments about a month apart to see one. You can also open a payment and say it is a subscription." />;
  const list = (each: Subscription, place: number) => <Row key={`${each.shop}${each.currency}${each.paymentIds[0]}`} first={place === 0} each={each} month={show(month(each))} project={names(each)} today={today} />;
  return (
    <div className="space-y-3">
      {projects.data.length > 0 && <ProjectSelect me label="Who or what they are for" projects={projects.data} value={project} none="For anyone or anything" onChange={setProject} />}
      <Card>
        <Note>About, each month</Note>
        <Big>{show(now.reduce((sum, each) => sum + month(each), 0))}</Big>
        <Note>Found from how regularly payments come, so it can be wrong. Open one to correct it.</Note>
      </Card>
      {now.length > 0 ? <Card>{now.map(list)}</Card> : <Note>None for this one.</Note>}
      {over.length > 0 && <Card title="Stopped">{over.map(list)}</Card>}
    </div>
  );
}

function Row({ each, first, month, project, today }: { each: Subscription; first: boolean; month: string; project: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [payment, setPayment] = useState<SpendPayment | null>(null);
  const payments = useApi<SpendPayment[]>(open ? `/spending/payments?shop=${encodeURIComponent(each.shop)}` : null);
  const filedAs = useFiled();
  const { run, pending, error } = useAction();
  const mine = payments.data?.filter((one) => each.paymentIds.includes(one.id));
  return (
    <div className="space-y-3">
      {!first && <Divider />}
      <button type="button" aria-expanded={open} className="block min-h-11 w-full" onClick={() => setOpen(!open)}>
        <Line fill={each.stopped ? MONEY_FILL.none : MONEY_FILL.bill} name={each.name} sub={[project && `For ${project}`, each.stopped ? `last ${formatDay(each.last)}` : `next about ${formatDay(each.next)}`].filter(Boolean).join(' · ')} amount={`${month} a month`} under={each.every === 'month' ? formatCents(each.cents, each.currency) : `${formatCents(each.cents, each.currency)} a ${EVERY[each.every]}`} />
      </button>
      {open && (
        <div className="space-y-2 border-l-2 border-border pl-3">
          {payments.error && <ErrorNote message={(payments.error as Error).message} />}
          {!mine ? <Spinner label="Opening…" /> : mine.map((one) => <button key={one.id} type="button" className="block min-h-11 w-full" onClick={() => setPayment(one)}><Line name={formatDay(one.day)} sub={filedAs(one) ?? 'Not sorted yet'} amount={formatCents(one.amountCents, one.currency)} /></button>)}
          <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void run(async () => { await api.put('/spending/sorting/repeats', { key: each.shop, repeats: false }); await refreshMoney(); }, { revalidate: false })}>Not a subscription</button>
          {error && <ErrorNote message={error} />}
        </div>
      )}
      {payment && <CategorySheet payment={payment} today={today} onClose={() => setPayment(null)} />}
    </div>
  );
}

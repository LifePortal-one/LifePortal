'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { MoneySpending, SpendCategory, SpendPayment } from '@life-portal/shared-types';
import { formatCents, formatDay, isSpending } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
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

/** LP-615: a month's spending by category, beside a usual month of each. */
function Spending() {
  const today = useToday();
  const [month, setMonth] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { data, error } = useApi<MoneySpending>(today ? `/money/spending?today=${today}${month ? `&month=${month}` : ''}` : null, { keepPreviousData: true });
  const categories = useApi<SpendCategory[]>('/spending/categories');
  const failed = error ?? categories.error;
  if (failed) return <ErrorNote message={(failed as Error).message} />;
  if (!data || !categories.data || !today) return <Spinner label="Adding it up…" />;
  if (!data.months.length) return <EmptyState message="No spending yet." action={<Link href="/spending/import" className="btn-primary">Add older messages</Link>} />;
  const show = (cents: number) => whole(cents, data.currency);
  const most = Math.max(1, ...data.rows.map((row) => row.cents));
  return (
    <div className="space-y-3">
      <Select aria-label="Month" value={data.month} onChange={(event) => { setMonth(event.target.value); setOpen(null); }}>
        {data.months.map((each) => <option key={each} value={each}>{monthName(each)}</option>)}
      </Select>
      <Card>
        <Note>{data.month === today.slice(0, 7) ? 'Spent so far' : 'Spent'}</Note>
        <Big>{show(data.totalCents)}</Big>
        {data.unexplained.count > 0 && <p className="text-sm"><Link href="/money/payments" className="text-accent">{data.unexplained.count} {data.unexplained.count === 1 ? 'transfer' : 'transfers'} out, {show(data.unexplained.cents)}, not explained and not counted</Link></p>}
      </Card>
      <Card>
        {data.rows.map((row, place) => {
          const id = row.categoryId ?? '';
          const name = row.categoryId ? (categories.data?.find((each) => each.id === row.categoryId)?.name ?? 'Deleted') : 'Not sorted';
          return (
            <div key={id} className="space-y-2">
              {place > 0 && <Divider />}
              <button type="button" aria-expanded={open === id} className="block min-h-11 w-full space-y-2" disabled={!row.count} onClick={() => setOpen(open === id ? null : id)}>
                <Line name={name} sub={[row.bill && 'Bill', `${row.count} ${row.count === 1 ? 'payment' : 'payments'}`].filter(Boolean).join(' · ')} amount={show(row.cents)} under={row.usualCents !== undefined && `usually ${show(row.usualCents)}`} />
                <Fill ratio={row.cents / most} fill={row.bill ? MONEY_FILL.bill : row.categoryId ? MONEY_FILL.life : 'bg-ink-faint'} label={`${name}, beside the largest`} />
              </button>
              {open === id && <Payments month={data.month} categoryId={row.categoryId} today={today} />}
            </div>
          );
        })}
      </Card>
      <Link href="/money/sorting" className="btn-ghost flex min-h-11 items-center justify-center">Sort my payments</Link>
      <Link href="/money/coach?ask=plan" className="btn-primary flex min-h-11 items-center justify-center">Ask the AI for the best plan</Link>
    </div>
  );
}

function Payments({ month, categoryId, today }: { month: string; categoryId?: string; today: string }) {
  const { data, error } = useApi<SpendPayment[]>(`/spending/payments?from=${month}-01&to=${month}-31`);
  const [open, setOpen] = useState<SpendPayment | null>(null);
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return <Spinner label="Opening…" />;
  return (
    <div className="space-y-2 border-l-2 border-border pl-3">
      {data.flatMap((payment) => {
        const part = payment.sorted?.parts.find((each) => each.categoryId === categoryId);
        if (!isSpending(payment) || (categoryId ? !part : payment.sorted)) return [];
        return [
          <button key={payment.id} type="button" className="block min-h-11 w-full" onClick={() => setOpen(payment)}>
            <Line name={paymentName(payment)} sub={[formatDay(payment.day), saidBy(payment)].filter(Boolean).join(' · ')} amount={formatCents(part?.cents ?? payment.amountCents - (payment.notReallySpentCents ?? 0), payment.currency)} />
          </button>,
        ];
      })}
      {open && <CategorySheet payment={open} today={today} onClose={() => setOpen(null)} />}
    </div>
  );
}

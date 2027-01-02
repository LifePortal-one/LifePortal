'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import type { MoneyOverview, MoneyQuestion, SpendPayment } from '@life-portal/shared-types';
import { formatCents, formatDay, isSpending, relativeDays, spentCents } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { AnswerSheet } from '../../../components/money/answer-sheet';
import { Card, Divider, Line, MONEY_FILL, MOVE, moveOf, refreshMoney, useToday } from '../../../components/money/parts';
import { FIT, repaidText } from '../../../components/money/repaid';
import { CategorySheet, saidBy, useFiled } from '../../../components/money/category-sheet';
import { BankTextsModal, PairNote, PaymentModal, paymentName, UnparsedModal } from '../../../components/payments-panel';
import { EmptyState, ErrorNote, Spinner } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';

export default function PaymentsPage() {
  return (
    <AppShell>
      <Payments />
    </AppShell>
  );
}

const SHOWS = ['All', 'To answer', 'Spending', 'Transfers'] as const;
type Shown = (typeof SHOWS)[number];
const PAGE = 14;

function Payments() {
  const today = useToday();
  const [days, setDays] = useState(PAGE);
  const [shown, setShown] = useState<Shown>('All');
  const [open, setOpen] = useState<SpendPayment | null>(null);
  const [spent, setSpent] = useState<SpendPayment | null>(null);
  const [extra, setExtra] = useState<'add' | 'unread' | 'texts' | null>(null);
  const list = useApi<SpendPayment[]>(`/spending/payments?days=${days + 1}`, { keepPreviousData: true });
  const filedAs = useFiled();
  const money = useApi<MoneyOverview>(today ? `/money?today=${today}` : null);
  const asked = useApi<MoneyQuestion[]>(today ? `/money/questions?today=${today}` : null);
  const failed = list.error ?? money.error ?? asked.error;
  if (failed) return <ErrorNote message={(failed as Error).message} />;
  if (!list.data || !money.data || !asked.data || !today) return <Spinner label="Reading your payments…" />;

  const waiting = new Map(asked.data.map((question) => [question.payment.id, question]));
  const rows = (shown === 'To answer' ? asked.data.map((question) => question.payment) : list.data).filter((payment) => payment.status === 'recorded' && (shown === 'Spending' ? isSpending(payment) : shown === 'Transfers' ? !!payment.kind : true));
  const groups = new Map<string, SpendPayment[]>();
  for (const payment of rows) groups.set(payment.day, [...(groups.get(payment.day) ?? []), payment]);
  const all = [...groups].sort(([a], [b]) => b.localeCompare(a));
  const visible = shown === 'To answer' ? all : all.slice(0, days);

  const spentOn = (payments: SpendPayment[]) => {
    const sums = new Map<string, number>();
    for (const payment of payments) if (isSpending(payment)) sums.set(payment.currency, (sums.get(payment.currency) ?? 0) + spentCents(payment));
    return [...sums].map(([currency, cents]) => formatCents(cents, currency)).join(' + ');
  };
  const view = (payment: SpendPayment): { fill: string; what: string; tag?: string } => {
    const question = waiting.get(payment.id);
    if (question?.repays) return { fill: MONEY_FILL.life, what: `${FIT[question.repays.fits]} of ${question.repays.name ?? 'what you paid'}?`, tag: 'Answer' };
    if (question) return { fill: question.guess ? MONEY_FILL[MOVE[question.guess.to].kind] : MONEY_FILL.none, what: question.guess?.why ?? 'What was it?', tag: 'Answer' };
    const answered = moveOf(payment);
    if (payment.move && answered) {
      const debt = payment.move.to === 'debt' && money.data?.debts.find((each) => each.id === payment.move?.targetId)?.name;
      return { fill: answered.fill, what: debt || answered.label, tag: answered.short ? 'Overspent' : payment.move.by === 'person' ? 'You said' : payment.move.by === 'plan' ? 'Your plan' : undefined };
    }
    if (payment.notSpending) return { fill: MONEY_FILL.none, what: 'Not spending', tag: 'You said' };
    const filed = filedAs(payment);
    if (filed) return { fill: MONEY_FILL.life, what: filed, tag: payment.askProject ? 'Who for?' : saidBy(payment) };
    if (payment.kind) return { fill: MONEY_FILL.none, what: payment.kind === 'own' ? 'Between my own accounts' : payment.kind === 'exchange' ? 'Exchanged' : payment.kind === 'cash' ? 'Cash' : payment.direction === 'in' ? 'Money in' : 'Transfer' };
    if (payment.direction === 'in') return { fill: MONEY_FILL.none, what: 'Money in' };
    return { fill: MONEY_FILL.life, what: 'Not sorted yet' };
  };
  const tap = (payment: SpendPayment) => (payment.direction === 'in' || payment.move || payment.kind === 'own' || (payment.kind === 'transfer' && !payment.sorted && !payment.notSpending) ? setOpen(payment) : setSpent(payment));

  return (
    <>
      <PageHeader title="Payments" />
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {SHOWS.map((each) => (
            <button key={each} type="button" aria-pressed={shown === each} className={clsx('min-h-11 rounded-full border px-3.5 text-sm font-semibold', shown === each ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink')} onClick={() => setShown(each)}>
              {each}{each === 'To answer' && waiting.size ? ` ${waiting.size}` : ''}
            </button>
          ))}
        </div>
        {visible.length === 0 && <EmptyState message={shown === 'To answer' ? 'Nothing to answer.' : 'No payments yet.'} action={shown === 'All' ? <Link href="/spending/tokens" className="btn-primary">Set up capture</Link> : undefined} />}
        {visible.map(([day, payments]) => (
          <Card key={day} title={day === today ? 'Today' : relativeDays(today, day) === 'yesterday' ? 'Yesterday' : formatDay(day)} aside={spentOn(payments) ? `${spentOn(payments)} spent` : undefined}>
            {payments.map((payment, place) => {
              const { fill, what, tag } = view(payment);
              return (
                <div key={payment.id} className="space-y-3">
                  {place > 0 && <Divider />}
                  <button type="button" className="block w-full" onClick={() => tap(payment)}>
                    <Line
                      fill={fill}
                      name={paymentName(payment)}
                      sub={<>{what}<PairNote payment={payment} />{payment.repaid?.length ? ` · ${repaidText(payment)}` : ''}</>}
                      amount={<span className={payment.direction === 'in' ? 'text-success' : undefined}>{payment.direction === 'in' ? '+' : ''}{formatCents(payment.amountCents, payment.currency)}</span>}
                      under={tag && <span className={clsx('mt-1 inline-block rounded-lg border px-1.5 text-xs font-semibold', tag === 'Answer' || tag === 'Who for?' ? 'border-accent text-accent' : tag === 'Overspent' ? 'border-danger text-danger' : 'border-border text-ink-muted')}>{tag}</span>}
                    />
                  </button>
                </div>
              );
            })}
          </Card>
        ))}
        {shown !== 'To answer' && list.data.length > 0 && new Set(list.data.map((payment) => payment.day)).size > days && <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setDays(days + PAGE)}>Show earlier days</button>}
        {money.data.unread > 0 && <button type="button" className="btn-ghost min-h-11 w-full text-warning" onClick={() => setExtra('unread')}>{money.data.unread} bank {money.data.unread === 1 ? 'message' : 'messages'} the app could not read</button>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-ghost min-h-11" onClick={() => setExtra('add')}>+ Add a payment</button>
          <Link href="/spending/import" className="btn-ghost flex min-h-11 items-center justify-center text-center">Add older messages</Link>
          <button type="button" className="btn-ghost min-h-11" onClick={() => setExtra('texts')}>Other bank texts</button>
          <Link href="/spending/tokens" className="btn-ghost flex min-h-11 items-center justify-center text-center">Payment capture</Link>
        </div>
      </div>
      {open && <AnswerSheet payment={open} overview={money.data} askAccount={waiting.get(open.id)?.askAccount} onClose={() => setOpen(null)} onSpending={() => { setSpent(open); setOpen(null); }} />}
      {extra === 'add' && <PaymentModal onClose={() => setExtra(null)} onChanged={refreshMoney} />}
      {extra === 'unread' && <UnparsedModal onClose={() => setExtra(null)} onChanged={refreshMoney} />}
      {extra === 'texts' && <BankTextsModal onClose={() => setExtra(null)} />}
      {spent && <CategorySheet payment={spent} today={today} onClose={() => setSpent(null)} />}
    </>
  );
}

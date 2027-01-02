'use client';

import { useEffect, useRef, useState } from 'react';
import type { MoneyOverview, MoneyQuestion, MoneyReview, SpendPayment } from '@life-portal/shared-types';
import { addDays, formatCents, formatDay, needsPerson, spentCents, SURE_ENOUGH } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';
import { paymentName } from '../payments-panel';
import { ErrorNote } from '../ui';
import { Card, Divider, Line, MONEY_FILL, Note, refreshMoney } from './parts';
import { Question } from './question';
import { repaidText } from './repaid';
import { CategorySheet, useFiled } from './category-sheet';

/** LP-605: the day's spending with what the AI thinks each was for: approve, change, or ask below. */
export function DayReview({ today }: { today: string }) {
  const view = useApi<MoneyReview>(`/money/review?today=${today}`, { refreshInterval: (latest) => (latest?.sorting ? 1500 : 0) });
  const money = useApi<MoneyOverview>(`/money?today=${today}`);
  const asked = useApi<MoneyQuestion[]>(`/money/questions?today=${today}`);
  const filedAs = useFiled();
  const [open, setOpen] = useState<SpendPayment | null>(null);
  const { run, pending, error } = useAction();
  const started = useRef(false);
  const data = view.data;
  const unsorted = data?.rows.filter((row) => needsPerson(row) && !row.sorted).length ?? 0;
  const go = (path: string, body: object) =>
    run(async () => void (await view.mutate(await api.post<MoneyReview>(`/money/review/${path}?today=${today}`, body), { revalidate: false })), { revalidate: false });
  const allow = (allowed: boolean) => void run(async () => { await api.put(`/spending/sorting/allowed?today=${today}`, { allowed }); await refreshMoney(); }, { revalidate: false });

  // They said yes once; from then on the list is sorted by the time they have read the first line.
  const ready = !!data?.available && data.allowed && unsorted > 0 && !data.sorting;
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    void go('sort', {});
  }, [ready]);

  if (view.error) return <ErrorNote message={(view.error as Error).message} />;
  if (!data) return null;
  const questions = (asked.data ?? []).filter(({ payment }) => payment.day >= addDays(today, -2));
  const waiting = data.rows.filter(needsPerson);
  const sure = waiting.filter((row) => (row.sorted?.confidence ?? 0) >= SURE_ENOUGH);
  if (!data.rows.length && !questions.length) return <Card title="Today"><Note>No spending yet today.</Note></Card>;

  const sums = new Map<string, number>();
  for (const payment of data.rows) if (payment.day >= today) sums.set(payment.currency, (sums.get(payment.currency) ?? 0) + spentCents(payment));
  const approve = (ids: string[]) => void go('approve', { ids }).then((ok) => { if (ok) void refreshMoney(); });

  return (
    <Card title="Today" aside={sums.size ? `${[...sums].map(([currency, cents]) => formatCents(cents, currency)).join(' + ')} spent` : undefined}>
      {data.rows.map((payment, place) => {
        const what = payment.notSpending ? 'Not spending' : filedAs(payment);
        const waits = needsPerson(payment);
        const sure = payment.sorted?.confidence ?? 0;
        return (
          <div key={payment.id} className="space-y-2">
            {place > 0 && <Divider />}
            <Line
              fill={what ? MONEY_FILL.life : MONEY_FILL.none}
              name={paymentName(payment)}
              sub={<>{payment.day < today && `${formatDay(payment.day)} · `}{what ?? (data.sorting ? 'The AI is looking…' : 'Not sorted yet')}{payment.repaid?.length ? ` · ${repaidText(payment)}` : ''}</>}
              amount={formatCents(payment.amountCents, payment.currency)}
              under={!waits ? '✓ You said' : what ? `AI, ${sure >= SURE_ENOUGH ? '' : 'only '}${sure}% sure` : ''}
            />
            {waits && (
              <div className="grid auto-cols-fr grid-flow-col gap-2">
                {what && <button type="button" className="btn-ghost min-h-11" aria-label={`Approve ${paymentName(payment)}: ${what}`} disabled={pending} onClick={() => approve([payment.id])}>Approve</button>}
                <button type="button" className="btn-ghost min-h-11" aria-label={`Change ${paymentName(payment)}`} disabled={pending} onClick={() => setOpen(payment)}>{what ? 'Change' : 'Say what it was'}</button>
              </div>
            )}
          </div>
        );
      })}
      {error && <ErrorNote message={error} />}
      {data.problem && !data.sorting && <ErrorNote message={data.problem} />}
      {data.problem && !data.sorting && unsorted > 0 && <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void go('sort', {})}>Try again</button>}
      {sure.length > 1 && (
        <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => approve(sure.map((row) => row.id))}>
          {sure.length === waiting.length ? `Approve all ${sure.length}` : `Approve the ${sure.length} it is sure of`}
        </button>
      )}
      {data.available && !data.allowed && unsorted > 0 && (
        <>
          <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => allow(true)}>Let the AI sort them</button>
          <Note>Each shop’s name goes to Anthropic, with how often, when and how much you paid there, your categories, the names you gave for who or what payments are for, and what you said before. Never your name, cards, bank texts or transfers. New shops are sorted as payments arrive.</Note>
        </>
      )}
      {questions.length > 0 && money.data && (
        <div className="space-y-3">
          {data.rows.length > 0 && <Divider />}
          <p className="text-[15px] font-semibold">Transfers to explain</p>
          {questions.map((question) => <Question key={question.payment.id} question={question} overview={money.data as MoneyOverview} onSpending={() => setOpen(question.payment)} />)}
        </div>
      )}
      {waiting.length === 0 && questions.length === 0 && <Note>All sorted for today.</Note>}
      {data.allowed && <button type="button" className="min-h-11 text-sm text-ink-muted underline" disabled={pending} onClick={() => allow(false)}>Stop sorting with AI</button>}
      {open && <CategorySheet payment={open} today={today} onClose={() => setOpen(null)} />}
    </Card>
  );
}

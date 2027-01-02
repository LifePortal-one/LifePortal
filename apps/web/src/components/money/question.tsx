'use client';

import { useState } from 'react';
import type { MoneyOverview, MoneyQuestion, SpendMove } from '@life-portal/shared-types';
import { formatCents, formatDay } from '@life-portal/shared-domain';
import { useAction } from '../../lib/hooks';
import { paymentName } from '../payments-panel';
import { ErrorNote } from '../ui';
import { AnswerSheet, sendAnswer } from './answer-sheet';
import { FIT } from './repaid';
import { Line, MOVE } from './parts';

const nameOf = (to: SpendMove, targetId: string | undefined, overview: MoneyOverview) => (to === 'debt' ? (overview.debts.find((debt) => debt.id === targetId)?.name ?? MOVE.debt.label) : MOVE[to].label);

/** One movement to explain: the app's guess as the first button, everything else behind the second. */
export function Question({ question, overview, onSpending }: { question: MoneyQuestion; overview: MoneyOverview; onSpending: () => void }) {
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useAction();
  const { payment, guess, repays } = question;
  const why = guess?.why ?? (repays && `${FIT[repays.fits]} of the ${formatCents(repays.cents, repays.currency)} you paid${repays.name ? ` at ${repays.name}` : ''} on ${formatDay(repays.day)}`);
  const offer = question.askAccount ? undefined : guess ? { label: nameOf(guess.to, guess.targetId, overview), answer: { to: guess.to, ...(guess.targetId ? { targetId: guess.targetId } : {}) } } : repays && { label: 'Paid back to me', answer: { to: 'repaid' as const, forIds: [repays.paymentId] } };
  return (
    <div className="space-y-2">
      <Line name={paymentName(payment)} sub={`${formatDay(payment.day)}${why ? ` · ${why}` : ''}`} amount={`${payment.direction === 'in' ? '+' : ''}${formatCents(payment.amountCents, payment.currency)}`} />
      {error && <ErrorNote message={error} />}
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        {offer && (
          <button type="button" className="btn-primary min-h-11" disabled={pending} onClick={() => void run(() => sendAnswer(payment.id, overview.today, offer.answer), { revalidate: false })}>
            {offer.label}
          </button>
        )}
        <button type="button" className="btn-ghost min-h-11" onClick={() => setOpen(true)}>
          {offer ? 'Something else' : 'Say what it was'}
        </button>
      </div>
      {open && <AnswerSheet payment={payment} overview={overview} askAccount={question.askAccount} onClose={() => setOpen(false)} onSpending={() => { setOpen(false); onSpending(); }} />}
    </div>
  );
}

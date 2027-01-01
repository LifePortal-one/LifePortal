'use client';

import { useState } from 'react';
import type { MoneyOverview, MoneyQuestion, SpendMove } from '@life-portal/shared-types';
import { formatCents, formatDay } from '@life-portal/shared-domain';
import { useAction } from '../../lib/hooks';
import { paymentName } from '../payments-panel';
import { ErrorNote } from '../ui';
import { AnswerSheet, sendAnswer } from './answer-sheet';
import { Line, MOVE } from './parts';

const nameOf = (to: SpendMove, targetId: string | undefined, overview: MoneyOverview) => (to === 'debt' ? (overview.debts.find((debt) => debt.id === targetId)?.name ?? MOVE.debt.label) : MOVE[to].label);

/** One movement to explain: the app's guess as the first button, everything else behind the second. */
export function Question({ question, overview, onSpending }: { question: MoneyQuestion; overview: MoneyOverview; onSpending: () => void }) {
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useAction();
  const { payment, guess } = question;
  return (
    <div className="space-y-2">
      <Line name={paymentName(payment)} sub={`${formatDay(payment.day)}${guess ? ` · ${guess.why}` : ''}`} amount={`${payment.direction === 'in' ? '+' : ''}${formatCents(payment.amountCents, payment.currency)}`} />
      {error && <ErrorNote message={error} />}
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        {guess && !question.askAccount && (
          <button type="button" className="btn-primary min-h-11" disabled={pending} onClick={() => void run(() => sendAnswer(payment.id, overview.today, { to: guess.to, ...(guess.targetId ? { targetId: guess.targetId } : {}) }), { revalidate: false })}>
            {nameOf(guess.to, guess.targetId, overview)}
          </button>
        )}
        <button type="button" className="btn-ghost min-h-11" onClick={() => setOpen(true)}>
          {guess && !question.askAccount ? 'Something else' : 'Say what it was'}
        </button>
      </div>
      {open && <AnswerSheet payment={payment} overview={overview} askAccount={question.askAccount} onClose={() => setOpen(false)} onSpending={() => { setOpen(false); onSpending(); }} />}
    </div>
  );
}

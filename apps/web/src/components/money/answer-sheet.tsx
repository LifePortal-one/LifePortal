'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import type { MoneyOverview, SpendMove, SpendPayment } from '@life-portal/shared-types';
import { formatCents, formatDay } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import { paymentName } from '../payments-panel';
import { ErrorNote, Modal } from '../ui';
import { MONEY_FILL, MOVE, Note, refreshMoney } from './parts';

export interface Answer {
  to?: SpendMove | 'none';
  targetId?: string;
  pot?: string;
  accountId?: string;
}

/** Sends an answer and reads again what it changed. */
export const sendAnswer = async (paymentId: string, today: string, answer: Answer) => {
  await api.put(`/money/answers/${paymentId}?today=${today}`, answer);
  await refreshMoney();
};

function Choice({ fill, children, onClick, disabled }: { fill?: string; children: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="btn-ghost flex min-h-11 w-full items-center justify-start gap-3 text-left text-[15px] text-ink" onClick={onClick} disabled={disabled}>
      <span aria-hidden className={clsx('h-5 w-2 shrink-0 rounded-full', fill ?? MONEY_FILL.none)} />
      {children}
    </button>
  );
}

/** "What was this?" about a movement: one tap, or two when it has to say which pot. */
export function AnswerSheet({ payment, overview, askAccount, onSpending, onClose }: { payment: SpendPayment; overview: MoneyOverview; askAccount?: boolean; onSpending?: () => void; onClose: () => void }) {
  const [pots, setPots] = useState(false);
  const [accountId, setAccountId] = useState<string>();
  const { run, pending, error } = useAction();
  const answer = (given: Answer) =>
    void run(() => sendAnswer(payment.id, overview.today, { ...given, ...(accountId ? { accountId } : {}) }), { revalidate: false }).then((ok) => ok && onClose());
  const incoming = payment.direction === 'in';
  const from = overview.accounts.filter((account) => account.role === 'spending' && (!payment.bank || account.bank === payment.bank));
  const moved = payment.move;

  return (
    <Modal open onClose={onClose} title="What was this?">
      <div>
        <p className="tabular text-2xl font-bold">
          {incoming ? '+' : ''}
          {formatCents(payment.amountCents, payment.currency)}
        </p>
        <Note>
          {paymentName(payment)} · {formatDay(payment.day)}
          {moved && ` · now: ${MOVE[moved.to].label}`}
        </Note>
      </div>
      {error && <ErrorNote message={error} />}
      {askAccount && from.length > 1 && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{incoming ? 'Which card did it reach?' : 'Which card did it leave?'}</legend>
          <div className="flex flex-wrap gap-2">
            {from.map((account) => (
              <button key={account.id} type="button" aria-pressed={accountId === account.id} className={clsx('btn min-h-11 border', accountId === account.id ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border')} onClick={() => setAccountId(account.id)}>
                {account.name}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {pots ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">{incoming ? 'Which pot did it come from?' : 'Which pot is it for?'}</p>
          {!incoming && <Choice fill={MONEY_FILL.save} disabled={pending} onClick={() => answer({ to: 'savings', pot: 'usual' })}>My usual split</Choice>}
          {overview.pots.map((pot) => (
            <Choice key={pot.id} fill={MONEY_FILL.save} disabled={pending} onClick={() => answer({ to: 'savings', pot: pot.id })}>{pot.name}</Choice>
          ))}
          <Choice disabled={pending} onClick={() => answer({ to: 'savings', pot: 'none' })}>No pot</Choice>
        </div>
      ) : (
        <div className="space-y-2">
          {incoming && <Choice fill={MONEY_FILL.life} disabled={pending} onClick={() => answer({ to: 'salary' })}>My salary</Choice>}
          <Choice fill={MONEY_FILL.save} disabled={pending} onClick={() => (overview.pots.length ? setPots(true) : answer({ to: 'savings' }))}>{incoming ? 'From my savings' : 'To my savings'}</Choice>
          <Choice fill={MONEY_FILL.stock} disabled={pending} onClick={() => answer({ to: 'investment' })}>{incoming ? 'From my stocks account' : 'To buy stocks'}</Choice>
          {!incoming && overview.debts.map((debt) => (
            <Choice key={debt.id} fill={MONEY_FILL.debt} disabled={pending} onClick={() => answer({ to: 'debt', targetId: debt.id })}>{`To pay ${debt.name}`}</Choice>
          ))}
          <Choice disabled={pending} onClick={() => answer({ to: 'own' })}>Between my own cards</Choice>
          {incoming ? (
            <Choice disabled={pending} onClick={() => answer({ to: 'income' })}>Something else</Choice>
          ) : (
            onSpending && <Choice fill={MONEY_FILL.life} disabled={pending} onClick={onSpending}>I spent it</Choice>
          )}
          {moved && <Choice disabled={pending} onClick={() => answer({ to: 'none' })}>Take the answer back</Choice>}
        </div>
      )}
      {moved?.to === 'investment' && (
        <p className="text-sm">
          <Link href="/stocks" className="text-accent hover:underline">
            Add the shares you bought
          </Link>
        </p>
      )}
    </Modal>
  );
}

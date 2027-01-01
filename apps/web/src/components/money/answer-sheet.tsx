'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import type { MoneyOverview, SpendMove, SpendPayment } from '@life-portal/shared-types';
import { formatCents, formatDay } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import { paymentName } from '../payments-panel';
import { ErrorNote, Field, Input, Modal } from '../ui';
import { MONEY_FILL, moveOf, Note, refreshMoney } from './parts';

export interface Answer {
  to?: SpendMove | 'none';
  targetId?: string;
  pot?: string;
  back?: boolean;
  short?: boolean;
  label?: string;
  accountId?: string;
}

/** Sends an answer and reads again what it changed. */
export const sendAnswer = async (paymentId: string, today: string, answer: Answer) => {
  await api.put(`/money/answers/${paymentId}?today=${today}`, answer);
  await refreshMoney();
};

function Choice({ fill, sub, children, onClick, disabled }: { fill?: string; sub?: string; children: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="btn-ghost flex min-h-11 w-full items-center justify-start gap-3 text-left text-[15px] text-ink" onClick={onClick} disabled={disabled}>
      <span aria-hidden className={clsx('h-5 w-2 shrink-0 rounded-full', fill ?? MONEY_FILL.none)} />
      {sub ? (
        <span>
          <span className="block">{children}</span>
          <span className="block text-[13px] text-ink-muted">{sub}</span>
        </span>
      ) : children}
    </button>
  );
}

/** "What was this?" about a movement: one tap, or two when it has to say which pot. */
export function AnswerSheet({ payment, overview, askAccount, onSpending, onClose }: { payment: SpendPayment; overview: MoneyOverview; askAccount?: boolean; onSpending?: () => void; onClose: () => void }) {
  /** The answer so far, while it still needs a pot. */
  const [forPot, setForPot] = useState<Answer | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState<string>();
  const { run, pending, error } = useAction();
  const answer = (given: Answer) =>
    void run(() => sendAnswer(payment.id, overview.today, { ...given, ...(accountId ? { accountId } : {}) }), { revalidate: false }).then((ok) => ok && onClose());
  const incoming = payment.direction === 'in';
  const from = overview.accounts.filter((account) => account.role === 'spending' && (!payment.bank || account.bank === payment.bank));
  const moved = payment.move;
  const now = moveOf(payment);
  // A text of a move between own accounts says neither which way it went nor which card it was.
  const own = payment.kind === 'own' && !incoming;
  const savings = (given: Answer) => (overview.pots.length ? setForPot(given) : answer({ ...given, pot: 'none' }));
  const used = overview.categories[incoming ? 'in' : own ? 'own' : 'spent'];
  const categorise = (label: string) => {
    if (own || incoming) return answer({ to: own ? 'own' : 'income', label });
    void run(async () => {
      if (accountId) await api.put(`/money/answers/${payment.id}?today=${overview.today}`, { accountId });
      await api.put(`/spending/payments/${payment.id}/decision?today=${overview.today}`, { kind: 'custom', purpose: label });
      await refreshMoney();
    }, { revalidate: false }).then((ok) => ok && onClose());
  };
  const back = forPot && (incoming || forPot.back);

  return (
    <Modal open onClose={onClose} title="What was this?">
      <div>
        <p className="tabular text-2xl font-bold">
          {incoming ? '+' : ''}
          {formatCents(payment.amountCents, payment.currency)}
        </p>
        <Note>
          {paymentName(payment)} · {formatDay(payment.day)}
          {now && ` · now: ${now.label}`}
        </Note>
      </div>
      {error && <ErrorNote message={error} />}
      {(askAccount || own) && from.length > 1 && !naming && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{own ? 'Which card was it?' : incoming ? 'Which card did it reach?' : 'Which card did it leave?'}</legend>
          <div className="flex flex-wrap gap-2">
            {from.map((account) => (
              <button key={account.id} type="button" aria-pressed={accountId === account.id} className={clsx('btn min-h-11 border', accountId === account.id ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border')} onClick={() => setAccountId(account.id)}>
                {account.name}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {naming ? (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (name.trim()) categorise(name.trim()); }}>
          <Field label="Your category" hint={own ? 'A move between your accounts, so it is not spending.' : incoming ? 'Money in that is not salary.' : 'It counts as spending.'}>
            <Input autoFocus required maxLength={60} placeholder={own ? 'Exchange for the trip' : incoming ? 'Sold something' : 'Gifts'} value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost min-h-11" onClick={() => setNaming(false)}>Back</button>
            <button type="submit" className="btn-primary min-h-11" disabled={pending || !name.trim()}>Save</button>
          </div>
        </form>
      ) : forPot ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">{back ? 'Which pot did it come from?' : 'Which pot is it for?'}</p>
          {!back && <Choice fill={MONEY_FILL.save} disabled={pending} onClick={() => answer({ ...forPot, pot: 'usual' })}>My usual split</Choice>}
          {overview.pots.map((pot) => (
            <Choice key={pot.id} fill={MONEY_FILL.save} disabled={pending} onClick={() => answer({ ...forPot, pot: pot.id })}>{pot.name}</Choice>
          ))}
          <Choice disabled={pending} onClick={() => answer({ ...forPot, pot: 'none' })}>No pot</Choice>
        </div>
      ) : (
        <div className="space-y-2">
          {incoming && <Choice fill={MONEY_FILL.life} disabled={pending} onClick={() => answer({ to: 'salary' })}>My salary</Choice>}
          {(incoming || own) && (
            <>
              <Choice fill="bg-danger-solid" sub="Counts as overspending until payday" disabled={pending} onClick={() => savings({ to: 'savings', short: true, ...(own ? { back: true } : {}) })}>From savings: money ran out</Choice>
              <Choice fill={MONEY_FILL.save} sub="For what you were saving for" disabled={pending} onClick={() => savings({ to: 'savings', ...(own ? { back: true } : {}) })}>From savings: as planned</Choice>
            </>
          )}
          {!incoming && <Choice fill={MONEY_FILL.save} disabled={pending} onClick={() => savings({ to: 'savings' })}>To my savings</Choice>}
          {!incoming && <Choice fill={MONEY_FILL.stock} disabled={pending} onClick={() => answer({ to: 'investment' })}>To buy stocks</Choice>}
          {(incoming || own) && <Choice fill={MONEY_FILL.stock} disabled={pending} onClick={() => answer({ to: 'investment', ...(own ? { back: true } : {}) })}>From my stocks account</Choice>}
          {!incoming && overview.debts.map((debt) => (
            <Choice key={debt.id} fill={MONEY_FILL.debt} disabled={pending} onClick={() => answer({ to: 'debt', targetId: debt.id })}>{`To pay ${debt.name}`}</Choice>
          ))}
          <Choice disabled={pending} onClick={() => answer({ to: 'own' })}>Between my own cards</Choice>
          {!incoming && onSpending && <Choice fill={MONEY_FILL.life} disabled={pending} onClick={onSpending}>I spent it</Choice>}
          {used.map((label) => (
            <Choice key={label} fill={own || incoming ? undefined : MONEY_FILL.life} disabled={pending} onClick={() => categorise(label)}>{label}</Choice>
          ))}
          {incoming && <Choice disabled={pending} onClick={() => answer({ to: 'income' })}>Something else</Choice>}
          <button type="button" className="btn-ghost flex min-h-11 w-full items-center justify-start gap-3 text-left text-[15px] text-accent" disabled={pending} onClick={() => setNaming(true)}>
            <span aria-hidden className="w-2 text-center">+</span>
            New category
          </button>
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

'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import type { LoanDetail, MoneyOverview, SpendMove, SpendPayment } from '@life-portal/shared-types';
import { diffDays, formatCents, formatDay } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';
import { paymentName } from '../payments-panel';
import { ErrorNote, Field, Input, Modal, Spinner } from '../ui';
import { RepaidPicker } from './repaid';
import { BankMessage, MONEY_FILL, moveOf, Note, refreshMoney } from './parts';

export interface Answer {
  to?: SpendMove | 'none';
  targetId?: string;
  pot?: string;
  back?: boolean;
  short?: boolean;
  label?: string;
  accountId?: string;
  counted?: boolean;
  forIds?: string[];
}

/** Sends an answer and reads again what it changed. */
export const sendAnswer = async (paymentId: string, today: string, answer: Answer) => {
  await api.put(`/money/answers/${paymentId}?today=${today}`, answer);
  await refreshMoney();
};

/** From here on a debt may have been written down, or paid off, with the payment already in it. */
const OLD_DAYS = 7;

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

/** What the debt has written down around that day, from anything but this payment. */
const near = (debt: LoanDetail, payment: SpendPayment) => debt.payments.filter((each) => each.sourceRefId !== payment.id && Math.abs(diffDays(each.date, payment.day)) <= OLD_DAYS);

/** "What was this?" about a movement: one tap, or two when it has to say which pot. */
export function AnswerSheet({ payment, overview, askAccount, onSpending, onClose }: { payment: SpendPayment; overview: MoneyOverview; askAccount?: boolean; onSpending: () => void; onClose: () => void }) {
  /** The answer so far, while it still needs a pot. */
  const [forPot, setForPot] = useState<Answer | null>(null);
  /** An older payment to a debt: is it in the debt's figure already? */
  const [debtId, setDebtId] = useState<string>();
  const [repaying, setRepaying] = useState(payment.move?.to === 'repaid');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState<string>();
  const { run, pending, error } = useAction();
  const answer = (given: Answer) =>
    void run(() => sendAnswer(payment.id, overview.today, { ...given, ...(accountId ? { accountId } : {}) }), { revalidate: false }).then((ok) => ok && onClose());
  const incoming = payment.direction === 'in';
  const old = !incoming && diffDays(payment.day, overview.today) > OLD_DAYS;
  // With the ones paid off long ago, which an old payment may have gone to.
  const loans = useApi<{ loans: LoanDetail[] }>(old ? `/loans?today=${overview.today}` : null);
  const debts = loans.data ? loans.data.loans.filter(({ loan }) => loan.status !== 'archived').map(({ loan }) => ({ id: loan.id, name: loan.label || loan.lender })) : overview.debts;
  const debt = loans.data?.loans.find(({ loan }) => loan.id === debtId);
  const from = overview.accounts.filter((account) => account.role === 'spending' && (!payment.bank || account.bank === payment.bank));
  const moved = payment.move;
  const now = moveOf(payment);
  // A text of a move between own accounts says neither which way it went nor which card it was.
  const own = payment.kind === 'own' && !incoming;
  const savings = (given: Answer) => (overview.pots.length ? setForPot(given) : answer({ ...given, pot: 'none' }));
  const used = incoming ? overview.categories.in : own ? overview.categories.own : [];
  const categorise = (label: string) => answer({ to: own ? 'own' : 'income', label });
  /** Which card it left is kept first; what it was for is asked next. */
  const spent = () =>
    void (accountId ? run(() => sendAnswer(payment.id, overview.today, { accountId }), { revalidate: false }) : Promise.resolve(true)).then((ok) => ok && onSpending());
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
      <BankMessage payment={payment} />
      {(error || loans.error) && <ErrorNote message={error ?? (loans.error as Error).message} />}
      {(askAccount || own) && from.length > 1 && !naming && !repaying && (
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
      {repaying ? (
        <RepaidPicker payment={payment} pending={pending} onBack={() => setRepaying(false)} onPick={(forIds) => answer({ to: 'repaid', forIds })} />
      ) : naming ? (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (name.trim()) categorise(name.trim()); }}>
          <Field label="Your category" hint={own ? 'A move between your accounts, so it is not spending.' : 'Money in that is not salary.'}>
            <Input autoFocus required maxLength={60} placeholder={own ? 'Exchange for the trip' : 'Sold something'} value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost min-h-11" onClick={() => setNaming(false)}>Back</button>
            <button type="submit" className="btn-primary min-h-11" disabled={pending || !name.trim()}>Save</button>
          </div>
        </form>
      ) : debtId ? (
        !debt ? (!loans.error && <Spinner label="Opening the debt…" />) : (
          <div className="space-y-2">
            <p className="text-sm font-medium">Is this payment already counted in “{debt.loan.label || debt.loan.lender}”?</p>
            <Note>Loans says you still owe {formatCents(debt.remainingCents, debt.loan.currency)}, of {formatCents(debt.loan.principalCents, debt.loan.currency)} at the start.</Note>
            {near(debt, payment).map((each) => <Note key={each.id}>Written down there: {formatCents(each.amountCents, each.currency)} on {formatDay(each.date)}</Note>)}
            <Choice fill={MONEY_FILL.debt} disabled={pending} sub="What you owe stays as it is" onClick={() => answer({ to: 'debt', targetId: debtId, counted: true })}>Yes, it is in there</Choice>
            <Choice fill={MONEY_FILL.debt} disabled={pending} sub="It is taken off what you owe" onClick={() => answer({ to: 'debt', targetId: debtId })}>No, take it off now</Choice>
            <Choice disabled={pending} onClick={() => setDebtId(undefined)}>Back</Choice>
          </div>
        )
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
          {incoming && <Choice fill={MONEY_FILL.life} sub="Someone’s share of a gift or a dinner you paid" disabled={pending} onClick={() => setRepaying(true)}>Paid back to me</Choice>}
          {(incoming || own) && (
            <>
              <Choice fill="bg-danger-solid" sub="Counts as overspending until payday" disabled={pending} onClick={() => savings({ to: 'savings', short: true, ...(own ? { back: true } : {}) })}>From savings: money ran out</Choice>
              <Choice fill={MONEY_FILL.save} sub="For what you were saving for" disabled={pending} onClick={() => savings({ to: 'savings', ...(own ? { back: true } : {}) })}>From savings: as planned</Choice>
            </>
          )}
          {!incoming && <Choice fill={MONEY_FILL.save} disabled={pending} onClick={() => savings({ to: 'savings' })}>To my savings</Choice>}
          {!incoming && <Choice fill={MONEY_FILL.stock} disabled={pending} onClick={() => answer({ to: 'investment' })}>To buy stocks</Choice>}
          {(incoming || own) && <Choice fill={MONEY_FILL.stock} disabled={pending} onClick={() => answer({ to: 'investment', ...(own ? { back: true } : {}) })}>From my stocks account</Choice>}
          {!incoming && debts.map((each) => (
            <Choice key={each.id} fill={MONEY_FILL.debt} disabled={pending} onClick={() => (old ? setDebtId(each.id) : answer({ to: 'debt', targetId: each.id }))}>{`To pay ${each.name}`}</Choice>
          ))}
          <Choice disabled={pending} onClick={() => answer({ to: 'own' })}>Between my own cards</Choice>
          {!incoming && <Choice fill={MONEY_FILL.life} disabled={pending} sub="Then pick what on" onClick={spent}>I spent it</Choice>}
          {used.map((label) => (
            <Choice key={label} disabled={pending} onClick={() => categorise(label)}>{label}</Choice>
          ))}
          {incoming && <Choice disabled={pending} onClick={() => answer({ to: 'income' })}>Something else</Choice>}
{(own || incoming) && <button type="button" className="btn-ghost flex min-h-11 w-full items-center justify-start gap-3 text-left text-[15px] text-accent" disabled={pending} onClick={() => setNaming(true)}>
            <span aria-hidden className="w-2 text-center">+</span>
            New category
          </button>}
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

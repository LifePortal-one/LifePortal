'use client';

import clsx from 'clsx';
import { useEffect, useState, type ReactNode } from 'react';
import type { AccountBalance, AccountRole, AccountView, Currency, SpendBank, SpendMove, SpendPayment } from '@life-portal/shared-types';
import { cameIn, formatCents, localDay } from '@life-portal/shared-domain';
import { revalidate } from '../../lib/hooks';

/** Spec 065: one colour for each kind of money, the same on every Money screen. */
export const MONEY_FILL = { bill: 'bg-money-bill', life: 'bg-money-life', debt: 'bg-money-debt', save: 'bg-money-save', stock: 'bg-money-stock', none: 'bg-border' } as const;
export type MoneyKind = keyof typeof MONEY_FILL;
const POT_FILL = ['bg-money-save-soft', 'bg-money-save', 'bg-money-save-deep'];
export const potFill = (place: number) => POT_FILL[Math.max(0, place) % POT_FILL.length];

export const ROLE: Record<AccountRole, { fill: string; border: string; label: string; use: string }> = {
  spending: { fill: MONEY_FILL.life, border: 'border-money-life', label: 'Daily life', use: 'For daily life and bills' },
  savings: { fill: MONEY_FILL.save, border: 'border-money-save', label: 'Savings', use: 'Not for spending' },
  investment: { fill: MONEY_FILL.stock, border: 'border-money-stock', label: 'Stocks', use: 'Not for spending' },
};
export const MOVE: Record<SpendMove, { kind: MoneyKind; label: string }> = {
  savings: { kind: 'save', label: 'Savings' },
  investment: { kind: 'stock', label: 'Stocks' },
  debt: { kind: 'debt', label: 'Debt payment' },
  own: { kind: 'none', label: 'Between my own accounts' },
  salary: { kind: 'life', label: 'Salary' },
  income: { kind: 'none', label: 'Money in, not salary' },
  repaid: { kind: 'life', label: 'Paid back to me' },
};
/** What an answer is called, and its colour: the person's own word first. */
export function moveOf(payment: SpendPayment): { fill: string; label: string; short?: true } | null {
  const { move } = payment;
  if (!move) return null;
  const fill = MONEY_FILL[MOVE[move.to].kind];
  if (move.short) return { fill: 'bg-danger-solid', label: 'From savings, money ran out', short: true };
  if (cameIn(payment) && move.to === 'savings') return { fill, label: 'From savings' };
  if (cameIn(payment) && move.to === 'investment') return { fill, label: 'From stocks' };
  return { fill, label: move.label ?? MOVE[move.to].label };
}

/** What these accounts really hold, currency by currency, nothing converted (LP-604). */
export function heldIn(accounts: readonly AccountView[]): { currency: Currency; cents: number }[] {
  const sums = new Map<Currency, number>();
  for (const { currency, cents } of accounts.flatMap((account) => account.balances)) sums.set(currency, (sums.get(currency) ?? 0) + cents);
  return [...sums].map(([currency, cents]) => ({ currency, cents })).filter(({ cents }) => cents !== 0);
}
/** Worth saying only when the total beside it was converted. */
export const heldText = (held: readonly { currency: Currency; cents: number }[], shown: Currency) =>
  held.some(({ currency }) => currency !== shown) ? held.map(({ currency, cents }) => formatCents(cents, currency)).join(' · ') : undefined;

export const BANK_NAME: Record<SpendBank, string> = { tbc: 'TBC', bog: 'Bank of Georgia' };

/** The spender's day, known only in the browser. */
export function useToday(): string | null {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localDay(new Date())), []);
  return today;
}

/** A derived figure, without the tetri nobody plans by. */
export const whole = (cents: number, currency: string) => formatCents(Math.round(cents / 100) * 100, currency);
export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const balanceText = (balance: AccountBalance) => `${balance.about ? 'about ' : ''}${balance.about ? whole(balance.cents, balance.currency) : formatCents(balance.cents, balance.currency)}`;

/** An answer changes both modules' figures. */
export const refreshMoney = () => Promise.all([revalidate('/spending'), revalidate('/money')]);

export function BankLogo({ bank }: { bank: SpendBank }) {
  return <img src={`/banks/${bank}.png`} alt={BANK_NAME[bank]} width={36} height={36} className="h-9 w-9 shrink-0 rounded-[10px]" />;
}

export function Card({ title, aside, children, className }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx('card space-y-3 p-4', className)}>
      {title && (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {aside && <span className="tabular shrink-0 text-sm text-ink-muted">{aside}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A name with its colour, what it means under it, and its amount. */
export function Line({ fill, name, sub, amount, under }: { fill?: string; name: ReactNode; sub?: ReactNode; amount?: ReactNode; under?: ReactNode }) {
  return (
    <div className="flex w-full items-center gap-3 text-left">
      {fill && <span aria-hidden className={clsx('h-9 w-2.5 shrink-0 rounded-full', fill)} />}
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] font-medium text-ink">{name}</p>
        {sub && <p className="text-[13px] text-ink-muted">{sub}</p>}
      </div>
      {(amount || under) && (
        <div className="tabular shrink-0 text-right">
          <p className="text-[15px] font-semibold text-ink">{amount}</p>
          {under && <p className="text-[13px] text-ink-muted">{under}</p>}
        </div>
      )}
    </div>
  );
}

/** Parts of one sum, side by side. The lines under it say the same in words. */
export function Stack({ parts }: { parts: { cents: number; fill: string }[] }) {
  const shown = parts.filter((part) => part.cents > 0);
  if (!shown.length) return null;
  return (
    <div aria-hidden className="flex h-3.5 gap-0.5">
      {shown.map((part, place) => (
        <span key={place} className={clsx('min-w-1 rounded-[3px]', part.fill)} style={{ flex: `${part.cents} 1 0` }} />
      ))}
    </div>
  );
}

export function Fill({ ratio, fill, label }: { ratio: number; fill: string; label: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  return (
    <div className="h-2 overflow-hidden rounded-full bg-border" role="progressbar" aria-label={label} aria-valuenow={pct}>
      <div className={clsx('h-full rounded-full', fill)} style={{ width: `${pct}%` }} />
    </div>
  );
}

export const Divider = () => <div aria-hidden className="h-px bg-border" />;
export const Big = ({ children }: { children: ReactNode }) => <p className="tabular text-4xl font-bold leading-tight text-ink">{children}</p>;
/** LP-621: the bank's own words, for the person to recognise a payment by. Nothing when it was typed in. */
export function BankMessage({ payment }: { payment?: Pick<SpendPayment, 'raw' | 'twin'> }) {
  const raw = payment?.raw ?? payment?.twin?.raw;
  if (!raw) return null;
  return (
    <figure className="rounded-xl border border-border bg-surface px-3 py-2">
      <figcaption className="text-[13px] text-ink-muted">What the bank wrote</figcaption>
      <p className="whitespace-pre-wrap break-words text-sm">{raw.trim()}</p>
    </figure>
  );
}

export const Note = ({ children }: { children: ReactNode }) => <p className="text-[13px] text-ink-muted">{children}</p>;

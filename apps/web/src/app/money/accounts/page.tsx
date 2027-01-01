'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import type { AccountView, MoneyOverview, SpendBank } from '@life-portal/shared-types';
import { formatDay, localDay, relativeDays } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { AccountForm, NewCards } from '../../../components/money/account-form';
import { balanceText, BANK_NAME, BankLogo, Card, Divider, MONEY_FILL, ROLE, useToday, whole } from '../../../components/money/parts';
import { EmptyState, ErrorNote, Spinner } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';

export default function AccountsPage() {
  return (
    <AppShell>
      <Accounts />
    </AppShell>
  );
}

/** Where the figure comes from, so a wrong one can be traced. */
function source(account: AccountView, today: string): string {
  const cards = account.cards.length ? `Ends ${account.cards.join(', ')}` : '';
  const last = account.balances.find((balance) => balance.asOf);
  const when = last?.asOf && relativeDays(today, localDay(new Date(last.asOf)));
  const from = !last ? (account.role === 'spending' ? 'nobody has said what it holds' : 'what you moved there') : account.balances.some((balance) => balance.about) ? `worked out from ${last.from === 'text' ? 'a text' : 'what you entered'}, ${when}` : last.from === 'text' ? `balance from the text, ${when}` : `entered ${when}`;
  return [cards, from].filter(Boolean).join(' · ');
}

function Accounts() {
  const today = useToday();
  const { data, error } = useApi<MoneyOverview>(today ? `/money?today=${today}` : null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AccountView | null>(null);
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return <Spinner label="Adding up your accounts…" />;
  const show = (cents: number) => whole(cents, data.currency);
  const groups: (SpendBank | undefined)[] = ['tbc', 'bog', undefined];
  const places = [['To spend', data.spendCents, MONEY_FILL.life], ['Savings', data.savedCents, MONEY_FILL.save], ['Stocks', data.investedCents, MONEY_FILL.stock], ['Debts', data.owedCents, MONEY_FILL.debt]] as const;
  return (
    <>
      <PageHeader title="Your cards and accounts" />
      <div className="space-y-3">
        <Card>
          <div className="grid grid-cols-2 gap-3">
            {places.map(([label, cents, fill]) => (
              <div key={label} className="flex min-w-0 items-center gap-2">
                <span aria-hidden className={clsx('h-2.5 w-2.5 shrink-0 rounded-full', fill)} />
                <div>
                  <p className="text-[13px] text-ink-muted">{label}</p>
                  <p className="tabular text-[15px] font-semibold">{show(cents)}</p>
                </div>
              </div>
            ))}
          </div>
        </Card>
        <NewCards cards={data.unknownCards} accounts={data.accounts} />
        {data.accounts.length === 0 && <EmptyState message="No accounts yet." />}
        {groups.map((bank) => {
          const here = data.accounts.filter((account) => account.bank === bank);
          if (!here.length) return null;
          return (
            <Card key={bank ?? 'home'} title={bank ? undefined : 'Cash and others'}>
              {bank && (
                <div className="flex items-center gap-2.5">
                  <BankLogo bank={bank} />
                  <h2 className="text-[17px] font-semibold">{BANK_NAME[bank]}</h2>
                </div>
              )}
              {here.map((account, place) => (
                <div key={account.id} className="space-y-3">
                  {place > 0 && <Divider />}
                  <button type="button" className="flex w-full gap-3 text-left" onClick={() => setEditing(account)}>
                    <span aria-hidden className={clsx('w-2.5 shrink-0 rounded-full', ROLE[account.role].fill)} />
                    <span className="block min-w-0 flex-1 space-y-2">
                      <span className="block">
                        <span className="block text-[15px] font-semibold">{account.name}</span>
                        <span className="block text-[13px] text-ink-muted">{ROLE[account.role].use}</span>
                        <span className="block text-[13px] text-ink-muted">{source(account, data.today)}</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        {account.balances.map((balance) => <span key={balance.currency} className="tabular rounded-[10px] bg-surface px-3 py-2 text-[15px] font-semibold">{balanceText(balance)}</span>)}
                        {account.balances.length === 0 && <span className="rounded-[10px] bg-surface px-3 py-2 text-[15px] font-semibold text-accent">Say what it holds</span>}
                      </span>
                      {account.balances.some((balance) => balance.cents < 0) && <span className="block text-[13px] text-ink-muted">Below zero until the bank’s text about the conversion comes. If none comes, tap and type what it holds.</span>}
                    </span>
                  </button>
                </div>
              ))}
            </Card>
          );
        })}
        <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setAdding(true)}>Add an account</button>
        {data.rateDate && data.accounts.some((account) => account.balances.length > 1) && <p className="text-center text-xs text-ink-faint">Totals in {data.currency} at the National Bank’s rate of {formatDay(data.rateDate)}.</p>}
        <p className="text-center text-sm"><Link href="/spending/tokens" className="text-accent">Payment capture</Link></p>
      </div>
      {adding && <AccountForm onClose={() => setAdding(false)} />}
      {editing && <AccountForm account={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

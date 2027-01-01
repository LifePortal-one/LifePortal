'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { MoneyOverview } from '@life-portal/shared-types';
import { formatCents } from '@life-portal/shared-domain';
import { AppShell } from '../../components/app-shell';
import { AccountForm, NewCard } from '../../components/money/account-form';
import { BankLogo, Big, Card, Divider, Line, MONEY_FILL, monthName, Note, Stack, useToday, whole } from '../../components/money/parts';
import { Question } from '../../components/money/question';
import { SpentSheet } from '../../components/money/spent-sheet';
import type { SheetPayment } from '../../components/payment-sheet';
import { ErrorNote, Spinner } from '../../components/ui';
import { useApi } from '../../lib/hooks';

/** Spec 065: what there is to spend, save, invest and owe, on one screen. */
export default function MoneyPage() {
  return (
    <AppShell>
      <Money />
    </AppShell>
  );
}

function Money() {
  const today = useToday();
  const { data, error } = useApi<MoneyOverview>(today ? `/money?today=${today}` : null);
  const [adding, setAdding] = useState(false);
  const [spent, setSpent] = useState<SheetPayment | null>(null);
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return <Spinner label="Adding up your money…" />;
  const show = (cents: number) => whole(cents, data.currency);
  const spending = data.accounts.filter((account) => account.role === 'spending');
  const banks = [...new Set(data.accounts.flatMap((account) => account.bank ?? []))];
  const next = (cents: number) => (cents > 0 ? `${show(cents)} more each payday` : 'Nothing planned yet');

  return (
    <div className="space-y-3">
      {spending.length > 0 ? (
        <Card>
          <div>
            <Note>{data.about ? 'You can spend about' : 'You can spend'}</Note>
            <Big>{show(data.spendCents)}</Big>
          </div>
          <Stack parts={[{ cents: data.billsLeftCents, fill: MONEY_FILL.bill }, { cents: data.toPutAwayCents, fill: MONEY_FILL.save }, { cents: data.freeCents, fill: MONEY_FILL.life }]} />
          {data.billsLeftCents > 0 && <Line fill={MONEY_FILL.bill} name="Bills" sub={data.nextSalary ? 'Still to pay before your salary' : 'Still to pay this month'} amount={show(data.billsLeftCents)} />}
          {data.toPutAwayCents > 0 && (
            <Link href="/money/payday" className="block">
              <Line fill={MONEY_FILL.save} name="To put away" sub="What your payday plan still moves" amount={show(data.toPutAwayCents)} />
            </Link>
          )}
          <Line fill={MONEY_FILL.life} name="Daily life" sub={data.freeCents >= 0 ? `${show(data.perDayCents)} a day for ${data.daysLeft} ${data.daysLeft === 1 ? 'day' : 'days'}` : 'Your bills need more than you have'} amount={show(data.freeCents)} />
          <Divider />
          {data.spendByCurrency.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {data.spendByCurrency.map(({ currency, cents }) => (
                <span key={currency} className="tabular flex-1 whitespace-nowrap rounded-xl bg-surface px-3 py-2.5 text-[15px] font-semibold">{formatCents(cents, currency)}</span>
              ))}
            </div>
          )}
          <Link href="/money/accounts" className="flex min-h-11 items-center gap-2">
            {banks.map((bank) => <BankLogo key={bank} bank={bank} />)}
            <span className="ml-1 text-[15px] font-semibold text-accent">See your cards</span>
          </Link>
          {data.unconverted.length > 0 && <Note>There is no exchange rate for {data.unconverted.join(' and ')} today, so it is not converted.</Note>}
        </Card>
      ) : (
        <Card title="Start with your cards">
          <Note>{data.unknownCards.length ? 'These cards were named in your bank’s texts. Say what each is for, and the texts keep the balance from then on.' : 'Add the card you pay with and what is on it now. Your bank’s texts keep it up to date from then on.'}</Note>
          <button type="button" className="btn-primary min-h-11 w-full" onClick={() => setAdding(true)}>Add an account</button>
        </Card>
      )}
      {data.unknownCards.slice(0, spending.length ? 1 : 4).map((card) => <NewCard key={`${card.bank}${card.last4}`} card={card} accounts={data.accounts} />)}

      <Link href="/money/savings" className="block"><Card><Line fill={MONEY_FILL.save} name="Savings" sub={next(data.savedPerPaydayCents)} amount={show(data.savedCents)} /></Card></Link>
      {data.owedCents > 0 && <Link href="/loans" className="block"><Card><Line fill={MONEY_FILL.debt} name="Debts" sub={data.debtFree ? `Gone in ${monthName(data.debtFree)}` : 'At this pace they never end'} amount={show(data.owedCents)} /></Card></Link>}
      <Link href="/stocks" className="block"><Card><Line fill={MONEY_FILL.stock} name="Stocks" sub={next(data.investedPerPaydayCents)} amount={show(data.investedCents)} /></Card></Link>

      {data.questions.length > 0 && <Card title="What was this?" aside={data.waiting > data.questions.length ? `${data.waiting} in all` : undefined}>
        {data.questions.map((question, place) => (
          <div key={question.payment.id} className="space-y-3">
            <Question question={question} overview={data} onSpending={() => setSpent(question.payment)} />
            {place < data.questions.length - 1 && <Divider />}
          </div>
        ))}
      </Card>}

      <Link href="/money/payments" className="btn-ghost flex min-h-11 items-center justify-center">All payments</Link>
      <div className="grid grid-cols-2 gap-2">
        <Link href="/money/payday" className="btn-ghost flex min-h-11 items-center justify-center">Payday plan</Link>
        <Link href="/cashflow" className="btn-ghost flex min-h-11 items-center justify-center">Bills and budget</Link>
      </div>
      <Link href="/money/future" className="block"><Card><Line name="In a year" sub="All you own minus your debts, if you live as now" amount={show(data.worthInYearCents)} under={`now ${show(data.worthCents)}`} /></Card></Link>

      <Link href="/money/coach" className="btn-primary flex min-h-11 items-center justify-center">Ask about my money</Link>

      {adding && <AccountForm onClose={() => setAdding(false)} />}
      {spent && <SpentSheet payment={spent} today={data.today} onClose={() => setSpent(null)} />}
    </div>
  );
}

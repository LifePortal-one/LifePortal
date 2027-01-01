'use client';

import { useState } from 'react';
import { ACCOUNT_ROLES, SPEND_BANKS, type AccountRole, type AccountView, type Currency, type MoneyAccount, type SpendBank, type UnknownCard } from '@life-portal/shared-types';
import { api } from '../../lib/api';
import { revalidate, useAction } from '../../lib/hooks';
import { ErrorNote, Field, Input, Modal, MoneyInput, Select } from '../ui';
import { BANK_NAME, Card, Note, ROLE } from './parts';

/** A phone's number pad has no comma, so the cards are told apart by every fourth digit. */
const inFours = (typed: string) => (typed.replace(/\D/g, '').match(/\d{1,4}/g) ?? []).join(', ');

const ALL: Currency[] = ['GEL', 'USD', 'EUR'];

/** Add an account, or change one. What it holds is asked once; after that the bank's texts keep it. */
export function AccountForm({ account, onClose }: { account?: AccountView; onClose: () => void }) {
  const [name, setName] = useState(account?.name ?? '');
  const [bank, setBank] = useState<SpendBank | ''>(account ? (account.bank ?? '') : 'tbc');
  const [role, setRole] = useState<AccountRole>(account?.role ?? 'spending');
  const [cards, setCards] = useState(account?.cards.join(', ') ?? '');
  const [rate, setRate] = useState(account?.yearlyRate ? String(Math.round(account.yearlyRate * 10_000) / 100) : '');
  const [held, setHeld] = useState<Partial<Record<Currency, number>>>({});
  const { run, pending, error } = useAction();
  const save = () =>
    run(async () => {
      const common = { name: name.trim(), role, cards: cards.split(/[\s,]+/).filter(Boolean), ...(role === 'savings' ? { yearlyRate: (Number(rate) || 0) / 100 } : {}) };
      const figures = ALL.flatMap((currency) => (held[currency] === undefined ? [] : [{ currency, amountCents: held[currency] as number }]));
      if (!account) return api.post('/money/accounts', { ...common, ...(bank ? { bank } : {}), figures });
      await api.patch(`/money/accounts/${account.id}`, common);
      for (const figure of figures) await api.put(`/money/accounts/${account.id}/figure`, figure);
    }).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} title={account ? account.name : 'Add an account'} onSubmit={() => void save()} pending={pending} error={error}>
      <Field label="Name">
        <Input required maxLength={60} placeholder="Main card" value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      {!account && (
        <Field label="Where">
          <Select value={bank} onChange={(event) => setBank(event.target.value as SpendBank | '')}>
            {SPEND_BANKS.map((each) => <option key={each} value={each}>{BANK_NAME[each]}</option>)}
            <option value="">Cash, or another bank</option>
          </Select>
        </Field>
      )}
      <Field label="What it is for">
        <Select value={role} onChange={(event) => setRole(event.target.value as AccountRole)}>
          {ACCOUNT_ROLES.map((each) => <option key={each} value={each}>{ROLE[each].label}</option>)}
        </Select>
      </Field>
      <Field label="Cards on it" hint="The last four digits. Several: just keep typing.">
        <Input inputMode="numeric" placeholder="1111" value={cards} onChange={(event) => setCards(inFours(event.target.value))} />
      </Field>
      {role === 'savings' && (
        <Field label="What it pays a year, %">
          <Input inputMode="decimal" placeholder="0" value={rate} onChange={(event) => setRate(event.target.value)} />
        </Field>
      )}
      <Field label={account ? 'Correct what it holds now' : 'What it holds now'} hint="Fill in only the currencies it has.">
        <div className="space-y-2">
          {ALL.map((currency) => (
            <MoneyInput key={currency} currency={currency} valueCents={held[currency]} placeholder={currency} onChangeCents={(cents) => setHeld((old) => ({ ...old, [currency]: cents }))} />
          ))}
        </div>
      </Field>
      {account && (
        <button type="button" className="text-sm text-danger" disabled={pending} onClick={() => void run(() => api.delete(`/money/accounts/${account.id}`)).then((ok) => ok && onClose())}>
          Remove this account
        </button>
      )}
    </Modal>
  );
}

/** Cards the bank's texts named that the app does not know, one box a bank: two can be on one account (LP-601). */
export function NewCards({ cards, accounts, most }: { cards: UnknownCard[]; accounts: AccountView[]; most?: number }) {
  const banks = [...new Set(cards.map((card) => card.bank))].slice(0, most);
  return (
    <>
      {banks.map((bank) => {
        const here = cards.filter((card) => card.bank === bank);
        // Starts afresh once some of them have an account.
        return <NewCardsOf key={`${bank}${here.map((card) => card.last4)}`} bank={bank} cards={here} accounts={accounts.filter((account) => account.bank === bank)} />;
      })}
    </>
  );
}

function NewCardsOf({ bank, cards, accounts }: { bank?: SpendBank; cards: UnknownCard[]; accounts: AccountView[] }) {
  const first = cards[0];
  const [picked, setPicked] = useState(() => cards.filter((card) => card === first || first.sameAs?.includes(card.last4)).map((card) => card.last4));
  const { run, pending, error } = useAction();
  const where = bank ? BANK_NAME[bank] : 'Card';
  const several = cards.length > 1;
  const told = several && cards.some((card) => card !== first && first.sameAs?.includes(card.last4));
  const create = (role: AccountRole) => void run(() => api.post<MoneyAccount>('/money/accounts', { name: role === 'spending' ? `${where} card` : role === 'savings' ? 'Savings account' : 'Investment account', role, cards: picked, ...(bank ? { bank } : {}) }));
  const join = (account: AccountView) => void run(async () => { await api.patch(`/money/accounts/${account.id}`, { cards: [...account.cards, ...picked] }); await revalidate('/money'); });
  const likely = accounts.find((account) => cards.some((card) => picked.includes(card.last4) && card.sameAs?.some((each) => account.cards.includes(each))));
  const off = pending || !picked.length;
  return (
    <Card title={several ? `New cards: ${where}` : `New card: ${where}, ends ${first.last4}`}>
      {several && (
        <>
          <Note>{told ? 'The balances in the texts show that the chosen cards are on one account. Change it if that is wrong.' : 'Choose every card that is on the same account.'}</Note>
          <div className="flex flex-wrap gap-2">
            {cards.map(({ last4 }) => {
              const on = picked.includes(last4);
              return (
                <label key={last4} className="flex min-h-11 items-center gap-2 rounded-xl bg-surface px-3">
                  <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent" checked={on} disabled={pending} onChange={() => setPicked(on ? picked.filter((each) => each !== last4) : [...picked, last4])} />
                  <span className="tabular text-[15px]">Ends {last4}</span>
                </label>
              );
            })}
          </div>
        </>
      )}
      <Note>{picked.length > 1 ? 'What is this account for?' : 'What is it for?'}</Note>
      {error && <ErrorNote message={error} />}
      <div className="grid grid-cols-3 gap-2">
        {ACCOUNT_ROLES.map((role) => (
          <button key={role} type="button" className={`btn min-h-11 border px-2 text-ink ${ROLE[role].border}`} disabled={off} onClick={() => create(role)}>{ROLE[role].label}</button>
        ))}
      </div>
      {accounts.length > 0 && (
        <>
          <Note>{likely ? `Or is it on an account already here? The balances in the texts say it is on ${likely.name}.` : 'Or is it on an account already here?'}</Note>
          <div className="flex flex-wrap gap-2">
            {accounts.map((account) => (
              <button key={account.id} type="button" className={`${account === likely ? 'btn-primary' : 'btn-ghost'} min-h-11`} disabled={off} onClick={() => join(account)}>{account.name}</button>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

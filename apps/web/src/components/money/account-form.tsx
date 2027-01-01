'use client';

import { useState } from 'react';
import { ACCOUNT_ROLES, SPEND_BANKS, type AccountRole, type AccountView, type Currency, type MoneyAccount, type SpendBank, type UnknownCard } from '@life-portal/shared-types';
import { api } from '../../lib/api';
import { revalidate, useAction } from '../../lib/hooks';
import { ErrorNote, Field, Input, Modal, MoneyInput, Select } from '../ui';
import { BANK_NAME, Card, Note, ROLE } from './parts';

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
      <Field label="Cards on it" hint="The last four digits. Several: separate them with a comma.">
        <Input inputMode="numeric" placeholder="1111" value={cards} onChange={(event) => setCards(event.target.value)} />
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

/** A bank text named a card the app does not know: one tap says what it is for. */
export function NewCard({ card, accounts }: { card: UnknownCard; accounts: AccountView[] }) {
  const { run, pending, error } = useAction();
  const where = card.bank ? BANK_NAME[card.bank] : 'Card';
  const create = (role: AccountRole) => void run(() => api.post<MoneyAccount>('/money/accounts', { name: role === 'spending' ? `${where} card` : role === 'savings' ? 'Savings account' : 'Investment account', role, cards: [card.last4], ...(card.bank ? { bank: card.bank } : {}) }));
  const join = accounts.filter((account) => account.bank === card.bank);
  return (
    <Card title={`New card: ${where}, ends ${card.last4}`}>
      <Note>What is it for?</Note>
      {error && <ErrorNote message={error} />}
      <div className="grid grid-cols-3 gap-2">
        {ACCOUNT_ROLES.map((role) => (
          <button key={role} type="button" className={`btn min-h-11 border px-2 text-ink ${ROLE[role].border}`} disabled={pending} onClick={() => create(role)}>{ROLE[role].label}</button>
        ))}
      </div>
      {join.length > 0 && (
        <Select aria-label="It belongs to an account already here" value="" disabled={pending} onChange={(event) => {
          const account = join.find((each) => each.id === event.target.value);
          if (account) void run(async () => { await api.patch(`/money/accounts/${account.id}`, { cards: [...account.cards, card.last4] }); await revalidate('/money'); });
        }}>
          <option value="">Same account as…</option>
          {join.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </Select>
      )}
    </Card>
  );
}

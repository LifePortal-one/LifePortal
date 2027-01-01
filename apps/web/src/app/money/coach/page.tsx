'use client';

import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import type { MoneyCard, MoneyCoachView, MoneyMessage, SpendSortModel } from '@life-portal/shared-types';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { ChatMarkdown } from '../../../components/chat-markdown';
import { DayReview } from '../../../components/money/day-review';
import { Card, Note, refreshMoney, useToday } from '../../../components/money/parts';
import { ErrorNote, Input, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';

const BEST_PLAN = 'Make me the best monthly plan from my real spending.';
const STARTERS = [BEST_PLAN, 'How do I get ahead faster?', 'Where does my money go that it should not?', 'Should I pay debts or save first?'];

/** LP-605: who answers. Small changes go to the quick one; the best one is for looking at the whole picture. */
const MODELS: { id: SpendSortModel; name: string; good: string }[] = [
  { id: 'claude-haiku-5-5', name: 'Haiku', good: 'Quick: sorting and small changes' },
  { id: 'claude-sonnet-5-6', name: 'Sonnet', good: 'In between' },
  { id: 'claude-opus-5-6', name: 'Opus', good: 'Best: advice and looking at your spending' },
];
const BEST: SpendSortModel = 'claude-opus-5-6';
const KEPT = 'lp.money.model';

/** Spec 065: straight advice from the person's own figures. Nothing changes until they tap. */
export default function MoneyCoachPage() {
  return (
    <AppShell>
      <PageHeader title="Money coach" />
      <Coach />
    </AppShell>
  );
}

function Coach() {
  const today = useToday();
  const view = useApi<MoneyCoachView>('/money/coach', { refreshInterval: (latest) => (latest?.thinking ? 2000 : 0) });
  const [text, setText] = useState('');
  const [model, setModel] = useState<SpendSortModel>('claude-haiku-5-5');
  const first = useRef(true);
  const { run, pending, error } = useAction();
  const end = useRef<HTMLDivElement>(null);
  const data = view.data;
  const count = data?.messages.length ?? 0;
  useEffect(() => {
    const kept = window.localStorage.getItem(KEPT);
    const known = MODELS.find((each) => each.id === kept);
    if (known) setModel(known.id);
  }, []);
  const loaded = !!data;
  useEffect(() => {
    if (!loaded) return;
    // The evening reminder opens on the day's payments, at the top; otherwise the newest message.
    const toReview = first.current && new URLSearchParams(window.location.search).has('review');
    first.current = false;
    if (count && !toReview) end.current?.scrollIntoView({ block: 'end' });
  }, [count, data?.thinking, loaded]);
  const change = (send: () => Promise<MoneyCoachView>) => run(async () => void (await view.mutate(await send(), { revalidate: false })), { revalidate: false });
  const ask = async (question: string, by = model) => {
    if (!question.trim()) return;
    if (await change(() => api.post<MoneyCoachView>(`/money/coach?today=${today}`, { text: question.trim(), model: by }))) setText('');
  };
  // "Ask the AI for the best plan" on the payday page opens here and asks it, once.
  const ready = !!data?.available && data.consented && !data.thinking && !!today;
  const planned = useRef(false);
  useEffect(() => {
    if (!ready || planned.current || new URLSearchParams(window.location.search).get('ask') !== 'plan') return;
    planned.current = true;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void ask(BEST_PLAN, BEST);
  }, [ready]);
  const choose = (next: SpendSortModel) => {
    setModel(next);
    window.localStorage.setItem(KEPT, next);
  };

  if (view.error) return <ErrorNote message={(view.error as Error).message} />;
  if (!data || !today) return <Spinner label="Opening…" />;
  if (!data.available) return <Card><Note>The server has no Anthropic key, so the coach cannot answer.</Note></Card>;
  if (!data.consented)
    return (
      <div className="space-y-3">
      <DayReview today={today} />
      <Card title="Let the coach see your money">
        <p className="text-[15px]">Each question goes to Anthropic with your balances, salary, bills, debts, savings pots, plan, and what you spent and in which shops.</p>
        <Note>Never your name, card numbers, bank texts, or who a transfer was with. Anthropic does not train on it. You can turn this off here at any time.</Note>
        {error && <ErrorNote message={error} />}
        <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => void change(() => api.put<MoneyCoachView>('/money/coach/consent', { given: true }))}>Allow</button>
      </Card>
      </div>
    );

  return (
    <div className="space-y-3">
      <DayReview today={today} />
      {count === 0 && !data.thinking && (
        <Card title="Ask anything about your money">
          {STARTERS.map((question) => (
            <button key={question} type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void ask(question, BEST)}>{question}</button>
          ))}
          <Note>Opus answers these.</Note>
        </Card>
      )}
      <div className="flex flex-col gap-3" aria-live="polite">
        {data.messages.map((message) => (
          <Message key={message.id} message={message} pending={pending} onApply={(card) => void change(async () => {
            const next = await api.post<MoneyCoachView>(`/money/coach/${message.id}/cards/${card.id}?today=${today}`, {});
            void refreshMoney();
            return next;
          })} />
        ))}
        {data.thinking && <p className="text-sm text-ink-muted" role="status">Looking at your money…</p>}
      </div>
      {error && <ErrorNote message={error} />}
      <div role="group" aria-label="Who answers" className="space-y-1">
        <div className="flex gap-2">
          {MODELS.map((each) => (
            <button key={each.id} type="button" aria-pressed={model === each.id} className={clsx('min-h-11 flex-1 rounded-full border px-3 text-sm font-semibold', model === each.id ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink')} onClick={() => choose(each.id)}>{each.name}</button>
          ))}
        </div>
        <p className="text-center text-[13px] text-ink-muted">{MODELS.find((each) => each.id === model)?.good}</p>
      </div>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void ask(text); }}>
        <Input aria-label="Ask about your money" placeholder="Ask, or say what to change" value={text} maxLength={2000} onChange={(event) => setText(event.target.value)} className="flex-1" />
        <button type="submit" className="btn-primary min-h-11 shrink-0" disabled={pending || data.thinking || !text.trim()}>Send</button>
      </form>
      <div className="flex justify-center gap-5">
        {count > 0 && <button type="button" className="min-h-11 text-sm text-ink-muted underline" disabled={pending || data.thinking} onClick={() => void change(() => api.delete<MoneyCoachView>('/money/coach'))}>Delete this chat</button>}
        <button type="button" className="min-h-11 text-sm text-ink-muted underline" disabled={pending} onClick={() => void change(() => api.put<MoneyCoachView>('/money/coach/consent', { given: false }))}>Stop sharing my money</button>
      </div>
      <div ref={end} className="scroll-mb-28" />
    </div>
  );
}

function Message({ message, pending, onApply }: { message: MoneyMessage; pending: boolean; onApply: (card: MoneyCard) => void }) {
  const mine = message.role === 'user';
  return (
    <>
      <div className={clsx('max-w-[88%] break-words rounded-2xl px-4 py-2.5 text-[15px]', mine ? 'self-end bg-accent-solid text-on-accent' : 'card self-start')}>
        {mine ? <p className="whitespace-pre-wrap">{message.text}</p> : <ChatMarkdown text={message.text} />}
      </div>
      {message.cards?.map((card) => (
        <Card key={card.id} title={card.title}>
          {card.rows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3 text-[15px]">
              <span>{row.label}</span>
              <span className="tabular text-right">
                <span className="font-semibold">{row.value}</span>
                {row.was && <span className="block text-[13px] text-ink-muted">was {row.was}</span>}
              </span>
            </div>
          ))}
          {card.doneAt ? <Note>Done</Note> : <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => onApply(card)}>Do it</button>}
        </Card>
      ))}
    </>
  );
}

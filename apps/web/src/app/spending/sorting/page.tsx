'use client';

import Link from 'next/link';
import { useState } from 'react';
import { MEAL_GUESS_MODELS, SPEND_SORT_MODELS, type SpendSortModel, type SpendSortReport, type SpendSortVerdict, type SpendSortView, type WidgetTone } from '@life-portal/shared-types';
import { aiCallCostMicros, formatCents, formatDay, SORT_TOGETHER } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { Chip, EmptyState, ErrorNote, Field, Panel, Select, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';

const VERDICT: Record<SpendSortVerdict, { label: string; tone: WidgetTone }> = {
  right: { label: 'Right', tone: 'good' },
  close: { label: 'Close', tone: 'warn' },
  wrong: { label: 'Wrong', tone: 'bad' },
  none: { label: 'No answer', tone: 'neutral' },
};

const modelOf = (id: SpendSortModel) => MEAL_GUESS_MODELS.find((model) => model.id === id);
const nameOf = (id: SpendSortModel) => modelOf(id)?.label ?? id;
const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;
/** A guess before the test: about this much is read and written for one group of payments. */
const ASKED = { inputTokens: 12_000, outputTokens: 3000 };

export default function SortingTestPage() {
  return (
    <AppShell>
      <SortingTest />
    </AppShell>
  );
}

/** LP-577: how well the AI sorts payments the person has already sorted. Changes nothing in Money. */
function SortingTest() {
  const view = useApi<SpendSortView>('/spending/sort-tests', { refreshInterval: (latest) => (latest?.tests.some((test) => test.status === 'running') ? 3000 : 0) });
  const [model, setModel] = useState<SpendSortModel>(SPEND_SORT_MODELS[0]);
  const { run, pending, error } = useAction();

  if (view.isLoading) return <Spinner label="Reading your payments…" />;
  if (view.error) return <ErrorNote message={(view.error as Error).message} />;
  if (!view.data) return null;
  const { payments, available, tests } = view.data;
  const running = tests.find((test) => test.status === 'running');
  const chosen = modelOf(model);
  const ask = (path: string, body?: unknown) =>
    void run(async () => {
      await view.mutate(await api.post<SpendSortView>(path, body ?? {}), { revalidate: false });
    });

  return (
    <>
      <PageHeader
        title="Test the AI"
        actions={
          <Link href="/cashflow" className="btn-ghost">
            Back to money
          </Link>
        }
      />
      <div className="space-y-5">
        <Panel title="Sort payments you already sorted" description={`The AI is asked about ${SORT_TOGETHER} at a time. It sees your answers from before them, never the ones it is tested on. Nothing in Money changes.`}>
          {!available ? (
            <EmptyState message="The server has no Anthropic key, so the test cannot run." />
          ) : payments === 0 ? (
            <EmptyState message="Confirm more than 10 payments first. The AI learns from them." />
          ) : (
            <div className="space-y-3">
              <Field label="Model">
                <Select value={model} disabled={!!running} onChange={(event) => setModel(event.target.value as SpendSortModel)}>
                  {SPEND_SORT_MODELS.map((id) => (
                    <option key={id} value={id}>
                      {nameOf(id)}
                    </option>
                  ))}
                </Select>
              </Field>
              <p className="text-xs text-ink-muted">
                Sends to Anthropic, for your sorted payments: the day, time, shop, amount and what you said each was for, with your
                budget lines. Never your name, card number or bank texts.
              </p>
              {error && <ErrorNote message={error} />}
              {running ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-ink" role="status">
                    {running.done} of {running.total} with {nameOf(running.model)}…
                  </p>
                  <button type="button" className="btn-ghost" disabled={pending} onClick={() => ask(`/spending/sort-tests/${running.id}/stop`)}>
                    Stop
                  </button>
                </div>
              ) : (
                <button type="button" className="btn-primary" disabled={pending} onClick={() => ask('/spending/sort-tests', { model })}>
                  {pending ? 'Starting…' : `Send ${payments} payments (about ${dollars(chosen ? Math.max(10_000, aiCallCostMicros(chosen, ASKED) * Math.ceil(payments / SORT_TOGETHER)) : 0)})`}
                </button>
              )}
            </div>
          )}
        </Panel>

        {tests.map((test) => (
          <Result key={test.id} test={test} />
        ))}
      </div>
    </>
  );
}

function Result({ test }: { test: SpendSortReport }) {
  const [all, setAll] = useState(false);
  const scored = test.cases.length;
  const misses = test.cases.filter((each) => each.verdict !== 'right');
  const shown = all ? test.cases : misses;
  const status = test.status === 'running' ? 'running' : test.status === 'stopped' ? 'stopped early' : undefined;

  return (
    <Panel
      title={nameOf(test.model)}
      description={`${formatDay(test.startedAt.slice(0, 10))} · ${test.done} of ${test.total} payments · ${dollars(test.costMicros)}${status ? ` · ${status}` : ''}`}
    >
      {test.problem && <ErrorNote message={`${test.problem} Start the same model again to carry on.`} />}
      {scored > 0 && (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-faint">
                <th className="pb-2 font-normal">AI is at least</th>
                <th className="pb-2 text-right font-normal">Payments</th>
                <th className="pb-2 text-right font-normal">Right</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {test.levels.map((level) => (
                <tr key={level.atLeast}>
                  <td className="py-2 text-ink">{level.atLeast ? `${level.atLeast}% sure` : 'All of them'}</td>
                  <td className="tabular py-2 text-right text-ink-muted">
                    {level.payments} of {scored}
                  </td>
                  <td className="tabular py-2 text-right font-medium text-ink">{level.payments ? `${Math.round((level.right / level.payments) * 100)}%` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-ink-muted">
            Without AI, repeating your last answer for the same shop gets {test.sameShop.right} of {scored} right
            {test.sameShop.answered < scored ? ` (${scored - test.sameShop.answered} were at a new shop)` : ''}.
          </p>
          <div className="mt-4 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink">{all ? 'Every payment' : `${misses.length} not right`}</h3>
            <button type="button" className="btn-ghost text-xs" onClick={() => setAll(!all)}>
              {all ? 'Only the misses' : 'Show all'}
            </button>
          </div>
          <ul className="divide-y divide-border">
            {shown.map((each) => (
              <li key={each.paymentId} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm">
                      {each.merchant ?? 'No shop named'} · <span className="tabular">{formatCents(each.amountCents, each.currency)}</span>
                    </p>
                    <p className="text-xs text-ink-faint">
                      {formatDay(each.day)}
                      {each.confidence !== undefined && ` · ${each.confidence}% sure`}
                    </p>
                  </div>
                  <Chip tone={VERDICT[each.verdict].tone}>{VERDICT[each.verdict].label}</Chip>
                </div>
                <p className="mt-1 break-words text-xs text-ink-muted">AI: {each.said}</p>
                {each.said !== each.was && <p className="break-words text-xs text-ink-muted">You: {each.was}</p>}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-faint">Right means the same lines and days, with amounts within a tenth of the payment. Close means the same lines, split another way or on other days.</p>
        </>
      )}
    </Panel>
  );
}

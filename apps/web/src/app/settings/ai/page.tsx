'use client';

import clsx from 'clsx';
import { useEffect, useState } from 'react';
import {
  AI_EFFORTS,
  AI_TIERS,
  AI_TIER_LABELS,
  MEAL_GUESS_MODELS,
  type AiEffort,
  type AiSettings,
  type AiSettingsView,
  type AiTier,
  type AiTierSettings,
  type PortalState,
  PHOTOS_PER_HOUR_DEFAULT,
  PLUS_PRICE_DEFAULT,
} from '@life-portal/shared-types';
import { AppShell } from '../../../components/app-shell';
import { PageHeader } from '../../../components/page-header';
import { ErrorNote, Field, Input, Select, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';

export default function AiSettingsPage() {
  return (
    <AppShell>
      <Settings />
    </AppShell>
  );
}

const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

/** The part of the view the page edits. */
const editable = (view: AiSettings): AiSettings => ({
  tiers: view.tiers,
  providers: view.providers,
  trialDays: view.trialDays,
  photosPerHour: view.photosPerHour,
  plusPriceCents: view.plusPriceCents,
  plusYearPriceCents: view.plusYearPriceCents,
  creditMicros: view.creditMicros,
  topUpPacks: view.topUpPacks,
});

/**
 * Spec 053 (LP-63): the developer's AI settings, per tier and global. Changes apply within half a
 * minute, without a deploy, and each save is written to the history below.
 */
function Settings() {
  const portal = useApi<PortalState>('/portal');
  const developer = portal.data?.cohort === 'developer';
  const view = useApi<AiSettingsView>(developer ? '/ai/admin/settings' : null);
  const [draft, setDraft] = useState<AiSettings | null>(null);
  const [tier, setTier] = useState<AiTier>('plus');
  const action = useAction();
  useEffect(() => {
    if (view.data && !draft) setDraft(editable(view.data));
  }, [view.data, draft]);
  if (!portal.data) return <Spinner />;
  if (!developer) return <ErrorNote message="AI settings are for the developer." />;
  if (!view.data || !draft) return <Spinner />;
  const data = view.data;
  const current = draft.tiers[tier];
  const setTierValue = <K extends keyof AiTierSettings>(key: K, value: AiTierSettings[K]) =>
    setDraft({ ...draft, tiers: { ...draft.tiers, [tier]: { ...current, [key]: value } } });
  const changed = JSON.stringify(draft) !== JSON.stringify(editable(data));

  const model = (key: 'photoModel' | 'photoFallbackModel' | 'chatModel' | 'chatFallbackModel', label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Select value={current[key]} onChange={(event) => setTierValue(key, event.target.value)}>
        {MEAL_GUESS_MODELS.map((each) => (
          <option key={each.id} value={each.id} disabled={!data.keys[each.provider]}>
            {each.label} · ${each.inputPerMillion} / ${each.outputPerMillion}
            {data.keys[each.provider] ? '' : ' (no key)'}
          </option>
        ))}
      </Select>
    </Field>
  );
  const effort = (key: 'photoEffort' | 'chatEffort', label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Select value={current[key]} onChange={(event) => setTierValue(key, event.target.value as AiEffort)}>
        {AI_EFFORTS.map((each) => (
          <option key={each} value={each}>
            {each}
          </option>
        ))}
      </Select>
    </Field>
  );
  // LP-336: a photo allowance may be empty, which is no limit (`null`).
  const allowance = (key: 'photosPerMonth' | 'photosPerDay', label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <Input
        inputMode="numeric"
        placeholder="No limit"
        value={current[key] === null ? '' : String(current[key])}
        onChange={(event) => setTierValue(key, event.target.value.trim() === '' ? null : Math.max(0, Math.round(Number(event.target.value) || 0)))}
      />
    </Field>
  );
  const number = (key: keyof AiTierSettings, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input inputMode="numeric" value={String(current[key])} onChange={(event) => setTierValue(key, Math.max(0, Math.round(Number(event.target.value) || 0)) as never)} />
    </Field>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="AI settings" />
      <div className="flex gap-1.5" role="tablist" aria-label="Tier">
        {AI_TIERS.map((each) => (
          <button
            key={each}
            type="button"
            role="tab"
            aria-selected={tier === each}
            onClick={() => setTier(each)}
            className={clsx('rounded-full border px-3 py-1.5 text-sm font-medium', tier === each ? 'border-accent-solid bg-accent-solid/15 text-accent' : 'border-border text-ink-muted')}
          >
            {AI_TIER_LABELS[each]}
          </button>
        ))}
      </div>

      <section className="card space-y-3 p-5" aria-label={`${AI_TIER_LABELS[tier]} settings`}>
        <h2 className="font-semibold">{AI_TIER_LABELS[tier]}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {model('photoModel', 'Photo model', 'The meal guess and label reading.')}
          {model('photoFallbackModel', 'Photo fallback', 'Once the month’s budget is spent, or the first provider is off.')}
          {model('chatModel', 'Head coach model', 'Answers what the assistant passes on, and @head, while the person has credits.')}
          {model('chatFallbackModel', 'Assistant coach model', 'Answers first on Plus, and alone once credits are gone (from its reserve).')}
          {allowance('photosPerMonth', 'Photos a month', 'Empty: no limit (the hourly guard and the budget still apply).')}
          {allowance('photosPerDay', 'Photos a day', 'Empty: no limit. 0: none.')}
          {number('photosHiddenPerDay', 'Photos a day (hidden stop)', 'Then photos wait until tomorrow with “Too many photos in a short time”. Never shown. Accounts that reach it are listed on AI economics.')}
          {number('followUpsPerDay', 'Free follow-ups a day', 'After answering questions; never counted as photos.')}
          {number('chatMessagesPerDay', 'Chat messages a day')}
          {number('creditsPerMonth', 'Coach credits a month', `Reset on the 1st. Worth ${dollars(current.creditsPerMonth * draft.creditMicros)} of AI at the credit value below. 0: no head coach.`)}
          {number('assistantReserveCredits', 'Assistant reserve (credits)', `The assistant's own month once credits are gone: ${dollars(current.assistantReserveCredits * draft.creditMicros)}. People see a percentage.`)}
          {number('maxReplyTokens', 'Longest chat reply (tokens)')}
          {effort('photoEffort', 'Photo thinking', 'More reads small things better, costs more and takes longer.')}
          {effort('chatEffort', 'Chat thinking')}
          {number('webSearchesPerMessage', 'Coach web searches per message', '0 turns web search off. About a cent each, counted in the budget.')}
          {number('lookupsPerAnswer', 'Lookups per answer', 'Diary and database look-ups the coach may make for one answer (1–30). Cards are not counted.')}
          <Field label="Monthly photo budget ($)" hint={`Past it, the photo fallback. The chat runs on credits. Now ${dollars(current.budgetMicros)}.`}>
            <Input inputMode="decimal" value={String(current.budgetMicros / 1_000_000)} onChange={(event) => setTierValue('budgetMicros', Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000)))} />
          </Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="label">Features</legend>
          {(
            [
              ['mealGuess', 'Meal guess from a photo'],
              ['questions', 'Questions in the review'],
              ['chat', 'AI chat'],
              ['labels', 'Reading nutrition labels'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-accent-solid"
                checked={current.features[key]}
                onChange={(event) => setTierValue('features', { ...current.features, [key]: event.target.checked })}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Everyone</h2>
        {(['anthropic', 'openai'] as const).map((provider) => (
          <div key={provider} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr]">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-accent-solid"
                checked={draft.providers[provider].enabled}
                onChange={(event) => setDraft({ ...draft, providers: { ...draft.providers, [provider]: { ...draft.providers[provider], enabled: event.target.checked } } })}
              />
              {provider === 'anthropic' ? 'Anthropic' : 'OpenAI'} on · this month {dollars(data.providerSpend[provider])}
              {data.keys[provider] ? '' : ' · no key'}
            </label>
            <Field label="Monthly cap ($)" hint="Reached: the fallback model, or the AI rests.">
              <Input
                inputMode="decimal"
                value={String(draft.providers[provider].monthlyCapMicros / 1_000_000)}
                onChange={(event) => setDraft({ ...draft, providers: { ...draft.providers, [provider]: { ...draft.providers[provider], monthlyCapMicros: Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000)) } } })}
              />
            </Field>
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Photos an hour (hidden guard)" hint={`Every tier, any rolling hour. Never shown to people; they see “Too many photos in a short time”. Default ${PHOTOS_PER_HOUR_DEFAULT}.`}>
            <Input inputMode="numeric" value={String(draft.photosPerHour)} onChange={(event) => setDraft({ ...draft, photosPerHour: Math.max(1, Math.round(Number(event.target.value) || 1)) })} />
          </Field>
          <Field label="Trial days">
            <Input inputMode="numeric" value={String(draft.trialDays)} onChange={(event) => setDraft({ ...draft, trialDays: Math.max(1, Math.round(Number(event.target.value) || 1)) })} />
          </Field>
          <Field label="Plus monthly price (USD cents)" hint="Shown to buyers; keep equal to the price in Paddle.">
            <Input inputMode="numeric" value={String(draft.plusPriceCents.usd)} onChange={(event) => setDraft({ ...draft, plusPriceCents: { ...draft.plusPriceCents, usd: Math.max(0, Math.round(Number(event.target.value) || 0)) } })} />
          </Field>
          <Field label="Plus monthly price (EUR cents)">
            <Input inputMode="numeric" value={String(draft.plusPriceCents.eur)} onChange={(event) => setDraft({ ...draft, plusPriceCents: { ...draft.plusPriceCents, eur: Math.max(0, Math.round(Number(event.target.value) || 0)) } })} />
          </Field>
          {(['usd', 'eur'] as const).map((currency) => (
            <Field key={currency} label={`Plus yearly price (${currency.toUpperCase()} cents)`}>
              <Input
                inputMode="numeric"
                value={String(draft.plusYearPriceCents?.[currency] ?? PLUS_PRICE_DEFAULT.year[currency])}
                onChange={(event) =>
                  setDraft({ ...draft, plusYearPriceCents: { ...(draft.plusYearPriceCents ?? PLUS_PRICE_DEFAULT.year), [currency]: Math.max(0, Math.round(Number(event.target.value) || 0)) } })
                }
              />
            </Field>
          ))}
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Coach credits</h2>
        <Field label="Credit value (millionths of a dollar)" hint={`What one credit is worth in real AI cost: now ${dollars(draft.creditMicros)} (never shown to people). Changing it re-values credits already used this month.`}>
          <Input inputMode="numeric" value={String(draft.creditMicros)} onChange={(event) => setDraft({ ...draft, creditMicros: Math.max(100, Math.round(Number(event.target.value) || 0)) })} />
        </Field>
        <p className="text-xs text-ink-muted">
          Top-ups, for people on Plus. Each lasts 12 months and must give fewer credits per dollar or euro than Plus does. The web charges these prices through Paddle; the iPhone app sells the App
          Store product (a consumable, set up in App Store Connect and RevenueCat) at the App Store’s price.
        </p>
        {draft.topUpPacks.map((pack, index) => {
          const setPack = (next: Partial<typeof pack>) => setDraft({ ...draft, topUpPacks: draft.topUpPacks.map((each, at) => (at === index ? { ...each, ...next } : each)) });
          return (
            <div key={index} className="grid items-end gap-2 rounded-2xl border border-border p-3 sm:grid-cols-[1fr_1fr_1fr_1fr_1.4fr_auto]">
              <Field label="Id">
                <Input value={pack.id} onChange={(event) => setPack({ id: event.target.value.toLowerCase() })} />
              </Field>
              <Field label="Credits">
                <Input inputMode="numeric" value={String(pack.credits)} onChange={(event) => setPack({ credits: Math.max(1, Math.round(Number(event.target.value) || 1)) })} />
              </Field>
              {(['usd', 'eur'] as const).map((currency) => (
                <Field key={currency} label={`${currency.toUpperCase()} cents`}>
                  <Input inputMode="numeric" value={String(pack.priceCents[currency])} onChange={(event) => setPack({ priceCents: { ...pack.priceCents, [currency]: Math.max(0, Math.round(Number(event.target.value) || 0)) } })} />
                </Field>
              ))}
              <Field label="App Store product">
                <Input value={pack.appleProductId ?? ''} onChange={(event) => setPack({ appleProductId: event.target.value || undefined })} />
              </Field>
              <button type="button" className="btn-ghost text-danger" onClick={() => setDraft({ ...draft, topUpPacks: draft.topUpPacks.filter((_, at) => at !== index) })}>
                Remove
              </button>
            </div>
          );
        })}
        {draft.topUpPacks.length < 6 && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setDraft({ ...draft, topUpPacks: [...draft.topUpPacks, { id: `credits-${draft.topUpPacks.length + 1}`, credits: 100, priceCents: { usd: 499, eur: 499 } }] })}
          >
            Add a pack
          </button>
        )}
      </section>

      {action.error && <ErrorNote message={action.error} />}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={!changed || action.pending}
          onClick={() =>
            void action.run(async () => {
              const saved = await api.put<AiSettingsView>('/ai/admin/settings', draft);
              await view.mutate(saved, false);
              setDraft(editable(saved));
            })
          }
        >
          {action.pending ? 'Saving…' : 'Save'}
        </button>
        {changed && (
          <button type="button" className="btn-ghost" onClick={() => setDraft(editable(data))}>
            Undo changes
          </button>
        )}
      </div>

      <section className="card space-y-2 p-5">
        <h2 className="font-semibold">History</h2>
        {data.history.length === 0 && <p className="text-sm text-ink-muted">Not changed yet: these are the starting settings.</p>}
        <ul className="space-y-1.5 text-xs">
          {data.history.map((entry, index) => (
            <li key={index}>
              <span className="text-ink-faint">{new Date(entry.at).toLocaleString()} · {entry.by}</span>
              <span className="block break-words text-ink-muted">{entry.summary}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

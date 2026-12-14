'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { MessageCircle, Minus, Plus, Sparkles } from 'lucide-react';
import { AI_CHAT_PATH } from './ai-chat';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MealGuess, MealGuessItem, MealGuessQuestion, MealSlot } from '@life-portal/shared-types';
import { MEAL_SLOTS } from '@life-portal/shared-types';
import { amountToServings, mgToG, servingsToAmount } from '@life-portal/shared-domain';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import { dayLabel } from '../lib/local-day';
import { foodWrites, type FoodToLog } from '../lib/nutrition-offline';
import { mealPhotoBase64 } from '../lib/media';
import { FoodThumb } from './food-thumb';
import { Input, Modal, Select } from './ui';

/** What a matched item contributes per 100 of its unit. */
function factsOf(item: MealGuessItem) {
  if (item.match.kind === 'own') {
    const food = item.match.food;
    return { energyKcal: food.energyKcalPer100, proteinMg: food.proteinMgPer100, carbMg: food.carbMgPer100, fatMg: food.fatMgPer100 };
  }
  if (item.match.kind === 'world') {
    const result = item.match.result;
    return { energyKcal: result.energyKcalPer100 ?? 0, proteinMg: result.proteinMgPer100 ?? 0, carbMg: result.carbMgPer100 ?? 0, fatMg: result.fatMgPer100 ?? 0 };
  }
  return item.per100;
}

const SLOT_LABEL: Record<MealSlot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', uncategorized: 'Other' };
/** On every meal logged from a photo; LP-60's "Add what's left" finds them by it. */
export const MEAL_PHOTO_NOTE = 'Estimated by AI from a photo';
const ENTRY_NOTE = MEAL_PHOTO_NOTE;

/**
 * Spec 052: what the AI saw, checked before anything is logged. Each item shows what it was
 * matched to (your food, the world database, or the AI's own estimate, labelled), with an amount
 * the person can correct and a tick to leave it out. One button logs the ticked ones.
 */
export function MealGuessReview({
  guess,
  photo,
  onGuess,
  photoUrl,
  day,
  today,
  slot: initialSlot,
  onClose,
  onLogged,
}: {
  guess: MealGuess;
  /** The photo as sent (base64), for a follow-up after answering questions. */
  photo?: string;
  /** A follow-up answered: the corrected guess replaces this one. */
  onGuess?: (guess: MealGuess) => void;
  photoUrl?: string;
  day: string;
  /** LP-447: a photo left unchecked overnight is logged on its own day, so a day that is not today is named. */
  today: string | null;
  slot: MealSlot;
  onClose: () => void;
  onLogged: (count: number) => void;
}) {
  const [slot, setSlot] = useState<MealSlot>(initialSlot);
  // LP-77: `estimate` swaps a matched food for the AI's own numbers (and back), one tap per item.
  const [rows, setRows] = useState(() => guess.items.map((item) => ({ item, keep: true, amount: String(item.amount), estimate: false })));
  useEffect(() => setRows(guess.items.map((item) => ({ item, keep: true, amount: String(item.amount), estimate: false }))), [guess]);
  const shown = (row: { item: MealGuessItem; estimate: boolean }): MealGuessItem => (row.estimate ? { ...row.item, match: { kind: 'estimate' } } : row.item);
  const action = useAction();

  const total = useMemo(
    () =>
      rows.reduce((sum, row) => {
        const amount = Number(row.amount);
        return row.keep && Number.isFinite(amount) ? sum + Math.round((factsOf(shown(row)).energyKcal * amount) / 100) : sum;
      }, 0),
    [rows],
  );
  const kept = rows.filter((row) => row.keep && Number(row.amount) > 0);

  /** What an item is logged as: your food, one added from the world database, or a new one from the estimate. */
  function toLog(item: MealGuessItem, amount: number): FoodToLog {
    const said = { amount, note: ENTRY_NOTE };
    if (item.match.kind === 'own') return { ...said, own: item.match.food };
    if (item.match.kind === 'world' && item.match.result.worldId) return { ...said, world: { ...item.match.result, worldId: item.match.result.worldId } };
    return {
      ...said,
      // LP-101: numbers read from the pack's label make a food that says so, with its brand.
      made: {
        name: item.name.slice(0, 100),
        ...(item.fromLabel && item.brand ? { brand: item.brand } : {}),
        unit: item.unit,
        servingSize: Math.max(1, Math.round(item.amount)),
        energyKcal: item.per100.energyKcal,
        proteinMg: item.per100.proteinMg,
        carbMg: item.per100.carbMg,
        fatMg: item.per100.fatMg,
        notes: (item.fromLabel
          ? 'Read by AI from the label in a meal photo. Check it against the pack.'
          : `${ENTRY_NOTE}: these numbers are the AI's estimate, not from a label.${item.why ? ` ${item.why}` : ''}`
        ).slice(0, 500),
      },
    };
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Your meal, as the AI saw it"
      submitLabel={kept.length > 1 ? `Log ${kept.length} foods` : 'Log it'}
      pending={action.pending}
      error={action.error}
      onSubmit={() =>
        void action.run(async () => {
          // LP-426: the whole plate in one write, kept on the device first, so it can neither be half
          // saved nor saved twice. LP-80: it names the scan, which records what was logged of it.
          await foodWrites.logFoods(
            kept.map((row) => toLog(shown(row), Math.max(1, Math.round(Number(row.amount))))),
            {
              day,
              slot,
              label: kept.length === 1 ? kept[0].item.name : `${kept.length} foods from a photo`,
              ...(guess.scanId ? { scan: { id: guess.scanId, items: rows.flatMap((row, index) => (kept.includes(row) ? [index] : [])) } } : {}),
            },
          );
          // Spec 053 (LP-65): how much was corrected, by model only; never the foods. Not awaited.
          void api
            .post(`/ai/feedback?today=${day}`, {
              model: guess.model,
              itemsShown: rows.length,
              itemsRemoved: rows.filter((row) => !row.keep || !(Number(row.amount) > 0)).length,
              amountsChanged: kept.filter((row) => Math.round(Number(row.amount)) !== Math.round(row.item.amount)).length,
            })
            .catch(() => undefined);
          onLogged(kept.length);
        }, { revalidate: false })
      }
    >
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, never uploaded. */}
        {photoUrl && <img src={photoUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />}
        <p className="flex-1 text-xs text-ink-muted">
          <Sparkles size={12} className="mr-1 inline text-accent" aria-hidden />
          {guess.basis}
        </p>
      </div>
      {guess.looksEaten && (
        <p className="rounded-xl bg-warning-solid/10 px-3 py-2 text-sm text-warning">
          This plate looks mostly eaten, so these amounts are what is left. Correct them to what you ate, or take the photo before eating next time.
        </p>
      )}
      {guess.note && <p className="text-sm text-warning">{guess.note}</p>}
      {/* LP-61: for what a list cannot say ("my grandmother's recipe"), the chat, with what the AI saw. The photo stays here. */}
      <Link
        href={guess.scanId ? `${AI_CHAT_PATH}?scan=${guess.scanId}` : `${AI_CHAT_PATH}?draft=${encodeURIComponent(`About my meal photo (the AI saw ${rows.filter((row) => row.keep).map((row) => `${row.item.name} ${row.amount} ${row.item.unit}`).join(', ') || 'nothing it could name'}): `)}`}
        className="inline-flex items-center gap-1 text-sm font-medium text-accent"
      >
        <MessageCircle size={14} aria-hidden /> Ask in chat instead
      </Link>
      {guess.questions?.length && !guess.followUp && photo && onGuess ? (
        <Questions
          questions={guess.questions}
          onSend={async (answers, extraPhoto) =>
            onGuess(
              await api.post<MealGuess>('/nutrition/meal-guess/answer', {
                photo,
                ...(extraPhoto ? { extraPhoto } : {}),
                ...(guess.scanId ? { scanId: guess.scanId } : {}),
                consent: true,
                earlier: rows.map((row) => ({ name: row.item.name, amount: Number(row.amount) || row.item.amount, unit: row.item.unit })),
                answers,
              }),
            )
          }
        />
      ) : null}
      {guess.followUp && <p className="text-xs text-ink-muted">Updated with your answers.</p>}
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">No food found in this photo. Try another angle, or search.</p>
      ) : (
        <ul className="space-y-2" aria-label="Foods found">
          {rows.map((row, index) => {
            const item = shown(row);
            const facts = factsOf(item);
            const amount = Number(row.amount) || 0;
            const label =
              item.match.kind === 'own'
                ? 'Your food'
                : item.match.kind === 'world'
                  ? item.match.result.name
                  : row.item.fromLabel
                    ? `From the label${row.item.brand ? ` · ${row.item.brand}` : ''}`
                    : 'AI estimate';
            const matched = row.item.match.kind !== 'estimate';
            return (
              <li key={index} className={clsx('space-y-2 rounded-xl border border-border p-2', !row.keep && 'opacity-50')}>
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-accent-solid"
                    checked={row.keep}
                    data-haptic
                    aria-label={`Log ${row.item.name}`}
                    onChange={(event) => setRows((list) => list.map((other, at) => (at === index ? { ...other, keep: event.target.checked } : other)))}
                  />
                  <FoodThumb name={row.item.name} macros={{ proteinMg: facts.proteinMg, carbMg: facts.carbMg, fatMg: facts.fatMg }} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{row.item.name}</span>
                    <span className={clsx('block truncate text-xs', item.match.kind === 'estimate' && !row.item.fromLabel ? 'text-warning' : 'text-ink-faint')}>
                      {label}
                      {row.item.confidence < (guess.unsureBelow ?? 0.5) ? ' · not sure' : ''}
                    </span>
                    {item.match.kind === 'estimate' && row.item.why && <span className="block text-[11px] leading-snug text-ink-muted">{row.item.why}</span>}
                    {matched && (
                      <button
                        type="button"
                        className="text-left text-[11px] font-medium text-accent"
                        onClick={() => setRows((list) => list.map((other, at) => (at === index ? { ...other, estimate: !other.estimate } : other)))}
                      >
                        {row.estimate ? `Use ${row.item.match.kind === 'own' ? 'your food' : 'the database'} instead` : 'Not this food? Use the AI estimate'}
                      </button>
                    )}
                    <span className="tabular block text-xs text-ink-faint">
                      {Math.round((facts.energyKcal * amount) / 100).toLocaleString()} kcal · P {mgToG(Math.round((facts.proteinMg * amount) / 100))} g
                    </span>
                  </span>
                </div>
                <Quantity
                  name={row.item.name}
                  unit={row.item.unit}
                  amount={row.amount}
                  serving={servingOf(item)}
                  onAmount={(text) => setRows((list) => list.map((other, at) => (at === index ? { ...other, amount: text } : other)))}
                />
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex items-center justify-between gap-3">
        <Select value={slot} onChange={(event) => setSlot(event.target.value as MealSlot)} aria-label="Meal">
          {MEAL_SLOTS.map((option) => (
            <option key={option} value={option}>
              {SLOT_LABEL[option]}
            </option>
          ))}
        </Select>
        {today && day !== today && <p className="shrink-0 text-sm font-medium text-warning">{dayLabel(day, today)}</p>}
        <p className="tabular shrink-0 text-sm font-semibold">≈ {total.toLocaleString()} kcal</p>
      </div>
    </Modal>
  );
}

/**
 * LP-59: the model's questions (at most 2). Tap a choice or type an answer, add a photo if it
 * asked for one, then Update: one free follow-up corrects the list. Skipping is always fine: the
 * list below is already the best guess.
 */
function Questions({
  questions,
  onSend,
}: {
  questions: MealGuessQuestion[];
  onSend: (answers: { question: string; answer: string }[], extraPhoto?: string) => Promise<void>;
}) {
  const [answers, setAnswers] = useState<string[]>(() => questions.map(() => ''));
  const [extra, setExtra] = useState<{ base64: string; url: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const action = useAction();
  const answered = answers.map((answer, index) => ({ question: questions[index].text, answer: answer.trim() })).filter((pair) => pair.answer);
  return (
    <section className="space-y-3 rounded-xl border border-accent-solid/30 bg-accent-solid/5 p-3" aria-label="Questions from the AI">
      {questions.map((question, index) => (
        <div key={index} className="space-y-1.5">
          <p className="text-sm font-medium">{question.text}</p>
          {question.choices.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {question.choices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={answers[index] === choice}
                  onClick={() => setAnswers((list) => list.map((value, at) => (at === index ? (value === choice ? '' : choice) : value)))}
                  className={clsx(
                    'rounded-full border px-3 py-1 text-xs font-medium',
                    answers[index] === choice ? 'border-accent-solid bg-accent-solid/15 text-accent' : 'border-border text-ink-muted',
                  )}
                >
                  {choice}
                </button>
              ))}
            </div>
          )}
          <Input
            value={question.choices.includes(answers[index]) ? '' : answers[index]}
            onChange={(event) => setAnswers((list) => list.map((value, at) => (at === index ? event.target.value : value)))}
            placeholder={question.choices.length ? 'Or type it' : 'Your answer'}
            aria-label={`Answer: ${question.text}`}
            maxLength={200}
          />
          {question.wantsPhoto && (
            <div className="flex items-center gap-2">
              <button type="button" className="btn-ghost text-xs" onClick={() => file.current?.click()}>
                {extra ? 'Another photo' : 'Add a photo'}
              </button>
              {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL. */}
              {extra && <img src={extra.url} alt="" className="h-10 w-10 rounded-lg object-cover" />}
            </div>
          )}
        </div>
      ))}
      <input
        ref={file}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = '';
          if (picked) void mealPhotoBase64(picked).then((base64) => setExtra({ base64, url: URL.createObjectURL(picked) }));
        }}
      />
      {action.error && <p className="text-xs text-danger">{action.error}</p>}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn-primary text-sm"
          disabled={action.pending || (answered.length === 0 && !extra)}
          onClick={() => void action.run(() => onSend(answered, extra?.base64))}
        >
          {action.pending ? 'Updating…' : 'Update'}
        </button>
        <span className="text-xs text-ink-faint">Optional. Answers never count toward your photos.</span>
      </div>
    </section>
  );
}

/** A matched food's serving, when it has one: your food always, a database food when it says. */
function servingOf(item: MealGuessItem): { size: number; label?: string } | undefined {
  if (item.match.kind === 'own') return { size: item.match.food.servingSize, ...(item.match.food.servingLabel ? { label: item.match.food.servingLabel } : {}) };
  if (item.match.kind === 'world' && item.match.result.servingSize) return { size: item.match.result.servingSize };
  return undefined;
}

/**
 * How much was eaten (owner, 2026-12-01): servings and grams side by side, like logging a food,
 * when the food has a serving ("9 × 80 g"); type either, the other follows, and the steppers move
 * by half a serving. An estimate has no serving, so only grams.
 */
function Quantity({
  name,
  unit,
  amount,
  serving,
  onAmount,
}: {
  name: string;
  unit: string;
  amount: string;
  serving?: { size: number; label?: string };
  onAmount: (text: string) => void;
}) {
  const grams = Number(amount);
  const servingsFromAmount = serving && amount !== '' && Number.isFinite(grams) && grams > 0 ? String(amountToServings(grams, serving.size)) : '';
  // What is being typed into the servings box, kept while it is typed ("1." is not a number yet).
  const [typing, setTyping] = useState<string | null>(null);
  const servings = typing ?? servingsFromAmount;
  const fromServings = (text: string) => {
    setTyping(text);
    const value = Number(text.replace(',', '.'));
    if (serving && text !== '' && Number.isFinite(value) && value > 0) onAmount(String(servingsToAmount(value, serving.size)));
  };
  const step = (direction: 1 | -1) => {
    if (!serving) return;
    const current = Number(servingsFromAmount) || 0;
    const next = Math.max(0.5, Math.round((current + direction * 0.5) * 2) / 2);
    setTyping(null);
    onAmount(String(servingsToAmount(next, serving.size)));
  };
  const gramsBox = (
    <div className="relative">
      <Input
        inputMode="numeric"
        value={amount}
        aria-label={`Amount of ${name}`}
        onChange={(event) => {
          setTyping(null);
          onAmount(event.target.value);
        }}
        className="pr-9 tabular"
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-faint">{unit}</span>
    </div>
  );
  if (!serving) return <div className="ml-auto w-32">{gramsBox}</div>;
  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex items-stretch overflow-hidden rounded-lg border border-border bg-surface focus-within:border-accent">
          <button type="button" aria-label={`Half a serving less of ${name}`} onClick={() => step(-1)} className="flex w-9 shrink-0 items-center justify-center text-ink-muted active:scale-90">
            <Minus size={15} />
          </button>
          <Input
            inputMode="decimal"
            value={servings}
            aria-label={`Servings of ${name}`}
            onChange={(event) => fromServings(event.target.value)}
            onBlur={() => setTyping(null)}
            className="min-w-0 rounded-none border-0 text-center tabular focus:border-0"
          />
          <button type="button" aria-label={`Half a serving more of ${name}`} onClick={() => step(1)} className="flex w-9 shrink-0 items-center justify-center text-ink-muted active:scale-90">
            <Plus size={15} />
          </button>
        </div>
        {gramsBox}
      </div>
      <p className="mt-1 text-[11px] text-ink-faint">
        1 serving = {serving.size} {unit}
        {serving.label ? ` (${serving.label})` : ''}
      </p>
    </div>
  );
}

'use client';
import clsx from 'clsx';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Check, Scale } from 'lucide-react';
import type {
  AiChatMessage,
  AiEntryEditCard,
  AiExerciseCard,
  AiFoodEditCard,
  AiFoodFields,
  AiProfileCard,
  AiProgrammeCard,
  AiProgressAccessCard,
  AiRecipeCard,
  AiTargetsCard,
  AiWeighInCard,
  PlanRuleInput,
} from '@life-portal/shared-types';
import { FoodThumb } from './food-thumb';
import { describePlanRule, mgToG } from '@life-portal/shared-domain';
import { api, NetworkError } from '../lib/api';
import { revalidate } from '../lib/hooks';
import { todayLocal } from '../lib/local-day';
import { PROVIDER_NAME } from '../lib/meal-guess';

/**
 * LP-122, LP-200: the coach's other cards: a programme, a recipe, a weigh-in, new targets and an
 * exercise of their own. Each saves only on the person's tap, like every card.
 */
export type MoreCard = AiProgrammeCard | AiRecipeCard | AiWeighInCard | AiTargetsCard | AiExerciseCard | AiFoodEditCard | AiEntryEditCard | AiProfileCard | AiProgressAccessCard;

const SLOT_LABEL: Record<string, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', uncategorized: 'Other' };
const kg = (grams: number) => `${(Math.round(grams / 100) / 10).toLocaleString('en-GB')} kg`;
const words = (value: string) => value.replace(/_/g, ' ');
const dayText = (day: string) =>
  day === todayLocal() ? 'today' : new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
function errorText(caught: unknown, fallback: string) {
  if (caught instanceof NetworkError) return 'This needs a connection.';
  return caught instanceof Error ? caught.message : fallback;
}

/** "60 kg × 8", "3 × 8–12", "45 s": one exercise's sets as the plan editor would show them. */
export function targetsText(targets: { reps?: number; repsMax?: number; durationSeconds?: number; weightGrams?: number }[]): string {
  const first = targets[0];
  if (!first) return '';
  const what = first.durationSeconds != null ? `${first.durationSeconds} s` : `${first.reps ?? ''}${first.repsMax ? `–${first.repsMax}` : ''}`;
  const weight = first.weightGrams ? ` @ ${Math.round(first.weightGrams / 100) / 10} kg` : '';
  return `${targets.length} × ${what}${weight}`;
}

/** Rules on a meal plan, one sentence each, as the plan editor words them. */
export function PlanRuleList({ rules }: { rules: PlanRuleInput[] }) {
  return (
    <ul className="mt-0.5 space-y-0.5 text-xs text-ink-muted">
      {rules.map((rule, index) => (
        <li key={index} className="flex gap-1.5">
          <Scale size={12} className="mt-0.5 shrink-0 text-accent" aria-hidden />
          <span className="min-w-0">{describePlanRule(rule)}</span>
        </li>
      ))}
    </ul>
  );
}

const LABEL: Record<MoreCard['kind'], string> = {
  programme: 'Programme',
  recipe: 'Recipe',
  weighIn: 'Weigh-in',
  targets: 'Your targets',
  exercise: 'New exercise',
  foodEdit: 'Your food',
  entryEdit: 'Logged meal',
  profile: 'Your profile',
  progressAccess: 'Your progress photos',
};
const SAVE: Record<MoreCard['kind'], [string, string]> = {
  programme: ['Save only', 'Saved to your programmes'],
  recipe: ['Save recipe', 'Saved to your recipes'],
  weighIn: ['Save weight', 'Weight saved'],
  targets: ['Use these targets', 'Your targets are changed'],
  exercise: ['Add exercise', 'Added to your exercises'],
  foodEdit: ['Save changes', 'Food changed'],
  entryEdit: ['Save', 'Meal corrected'],
  profile: ['Save profile', 'Profile changed'],
  progressAccess: ['Allow', 'Allowed'],
};
/** The wording when the card deletes instead. */
const REMOVE: [string, string] = ['Delete', 'Deleted'];
/** What a saved card touched, refreshed after Save. */
const TOUCHES: Record<MoreCard['kind'], string[]> = {
  programme: ['/programmes', '/training/plans', '/nutrition/meal-plans'],
  recipe: ['/nutrition/meals', '/nutrition'],
  weighIn: ['/nutrition/weigh-ins', '/nutrition'],
  targets: ['/nutrition/profile', '/nutrition'],
  exercise: ['/training/exercises'],
  foodEdit: ['/nutrition/foods', '/nutrition'],
  entryEdit: ['/nutrition'],
  profile: ['/nutrition/profile', '/nutrition'],
  progressAccess: ['/ai/chat'],
};

export function CoachMoreCard({ message, card, onChange, onAllowed }: { message: AiChatMessage; card: MoreCard; onChange: (next: AiChatMessage) => void; onAllowed: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const post = (what: 'log' | 'dismiss' | 'undo') =>
    api.post<AiChatMessage>(`/ai/chat/messages/${message.id}/cards/${card.id}/${what}`).then((next) => {
      onChange(next);
      if (what !== 'dismiss') for (const key of TOUCHES[card.kind]) void revalidate(key);
      return next;
    });
  const act = (what: 'log' | 'dismiss' | 'undo') => {
    setPending(true);
    setError(null);
    post(what)
      // LP-521: allowed, so the coach carries on with what it was asked.
      .then(() => (card.kind === 'progressAccess' && what === 'log' ? onAllowed() : undefined))
      .catch((caught: unknown) => setError(errorText(caught, 'That could not be saved.')))
      .finally(() => setPending(false));
  };
  /** A programme: save, then follow its meal plan from today, like "Start this programme". */
  const start = () => {
    setPending(true);
    setError(null);
    void (async () => {
      try {
        const next = card.status === 'logged' ? message : await post('log');
        const saved = next.cards?.find((each) => each.id === card.id) as AiProgrammeCard | undefined;
        const mealPlanId = saved?.mealPlanId ?? saved?.mealPlanRef?.id;
        if (mealPlanId) {
          await api.put(`/nutrition/meal-plans/${mealPlanId}/follow`, { today: todayLocal() });
          await Promise.all([revalidate('/nutrition/meal-plans'), revalidate('/nutrition')]);
        }
        setStarted(true);
      } catch (caught) {
        setError(errorText(caught, 'That programme could not be started.'));
      } finally {
        setPending(false);
      }
    })();
  };
  const programmeFollowable = card.kind === 'programme' && Boolean(card.mealPlan || card.mealPlanRef);
  const removes = (card.kind === 'foodEdit' || card.kind === 'entryEdit') && card.remove === true;
  const direct = (card.kind === 'weighIn' || card.kind === 'entryEdit' || card.kind === 'foodEdit') && card.direct === true;
  const undone = (card.kind === 'weighIn' || card.kind === 'entryEdit' || card.kind === 'foodEdit') && card.undone === true;
  const [saveLabel, savedLabel] = removes ? REMOVE : SAVE[card.kind];
  return (
    <div className={clsx('mt-2 w-full max-w-sm rounded-2xl border border-border bg-surface p-3 text-sm text-ink', card.status === 'dismissed' && 'opacity-60')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{LABEL[card.kind]}</p>
      <Body card={card} />
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {card.status === 'proposed' ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {programmeFollowable && (
            <button type="button" className="btn-primary" disabled={pending} onClick={start}>
              {pending ? 'Saving…' : 'Save and start'}
            </button>
          )}
          <button type="button" className={programmeFollowable ? 'btn-ghost' : 'btn-primary'} disabled={pending} onClick={() => act('log')}>
            {pending && !programmeFollowable ? 'Saving…' : saveLabel}
          </button>
          <button type="button" className="btn-ghost" disabled={pending} onClick={() => act('dismiss')}>
            Not now
          </button>
        </div>
      ) : card.status === 'logged' ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="flex items-center gap-1 text-xs font-medium text-ink-muted">
            <Check size={14} className="text-success" aria-hidden />
            {started ? 'Saved, and its meal plan followed from today' : savedLabel}
          </p>
          {programmeFollowable && !started && (
            <button type="button" className="btn-ghost" disabled={pending} onClick={start}>
              Start it
            </button>
          )}
          {direct && (
            <button type="button" className="btn-ghost ml-auto" disabled={pending} onClick={() => act('undo')}>
              {pending ? 'Undoing…' : 'Undo'}
            </button>
          )}
          {!direct && (card.kind === 'programme' || card.kind === 'recipe' || card.kind === 'targets' || card.kind === 'weighIn' || card.kind === 'foodEdit' || card.kind === 'entryEdit' || card.kind === 'profile') && (
            <Link href="/nutrition" className="btn-ghost">
              Open Food
            </Link>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs font-medium text-ink-muted">{undone ? 'Undone' : removes ? 'Not deleted' : card.kind === 'progressAccess' ? 'Not allowed' : 'Not saved'}</p>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-2 border-t border-border pt-1.5">
      <p className="text-xs font-semibold">{title}</p>
      {children}
    </div>
  );
}

function Row({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <li className="flex justify-between gap-3 text-xs">
      <span className="min-w-0 truncate">{left}</span>
      {right !== undefined && <span className="tabular max-w-[75%] shrink-0 break-words text-right text-ink-muted">{right}</span>}
    </li>
  );
}

function Body({ card }: { card: MoreCard }) {
  switch (card.kind) {
    case 'programme':
      return (
        <>
          <p className="mt-1 font-semibold">{card.name}</p>
          {card.description && <p className="mt-0.5 text-xs text-ink-muted">{card.description}</p>}
          {card.trainingPlan ? (
            <Section title={`Training: ${card.trainingPlan.name}`}>
              <ul className="mt-0.5 space-y-0.5">
                {card.trainingPlan.workouts.map((workout, index) => (
                  <Row key={index} left={workout.name} right={`${workout.exercises.length} exercises`} />
                ))}
              </ul>
            </Section>
          ) : card.trainingPlanRef ? (
            <Section title="Training">
              <p className="text-xs text-ink-muted">Your plan “{card.trainingPlanRef.name}”</p>
            </Section>
          ) : null}
          {card.mealPlan ? (
            <Section title={`Meals: ${card.mealPlan.name}`}>
              {card.mealPlan.rules?.length ? <PlanRuleList rules={card.mealPlan.rules} /> : null}
              <ul className="mt-0.5 space-y-0.5">
                {card.mealPlan.days.map((day, index) => (
                  <Row
                    key={index}
                    left={day.name}
                    right={`${day.entries.reduce((sum, entry) => sum + entry.energyKcal, 0).toLocaleString()} kcal · P ${mgToG(day.entries.reduce((sum, entry) => sum + entry.proteinMg, 0), 0)} g`}
                  />
                ))}
              </ul>
            </Section>
          ) : card.mealPlanRef ? (
            <Section title="Meals">
              <p className="text-xs text-ink-muted">Your plan “{card.mealPlanRef.name}”</p>
            </Section>
          ) : null}
        </>
      );
    case 'progressAccess':
      return (
        <>
          <p className="mt-1">
            Let the coach look at your progress photos when you ask about them? The ones it needs (up to four at a time) go to <strong>{PROVIDER_NAME[card.provider]}</strong>, without your name, account or anything else. They do not keep them for us and do not train on them.
          </p>
          <p className="mt-1 text-xs text-ink-faint">Each look counts as one of your photos. Turn it off any time under “What the AI remembers”.</p>
        </>
      );
    case 'recipe': {
      const kcal = card.items.reduce((sum, item) => sum + item.energyKcal, 0);
      const protein = card.items.reduce((sum, item) => sum + item.proteinMg, 0);
      return (
        <>
          <p className="mt-1 font-semibold">{card.name}</p>
          <p className="tabular mt-0.5 text-xs text-ink-muted">
            {card.servings ? `${card.servings} servings · ${Math.round(kcal / card.servings).toLocaleString()} kcal · P ${mgToG(protein / card.servings, 0)} g each` : `${kcal.toLocaleString()} kcal · P ${mgToG(protein, 0)} g`}
            {card.slot && ` · ${SLOT_LABEL[card.slot] ?? card.slot}`}
          </p>
          {card.items.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 border-t border-border pt-1.5">
              {card.items.map((item, index) => (
                <Row key={index} left={item.name} right={`${item.amount} ${item.unit}`} />
              ))}
            </ul>
          )}
          {card.ingredients?.length ? (
            <Section title="Also">
              <ul className="list-disc pl-4 text-xs text-ink-muted">
                {card.ingredients.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </Section>
          ) : null}
          {card.steps?.length ? (
            <Section title="Method">
              <ol className="list-decimal space-y-0.5 pl-4 text-xs text-ink-muted">
                {card.steps.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ol>
            </Section>
          ) : null}
        </>
      );
    }
    case 'weighIn':
      return (
        <>
          <p className="tabular mt-1 text-lg font-semibold">{kg(card.weightGrams)}</p>
          <p className="text-xs text-ink-muted">
            {dayText(card.day)}
            {card.replacesGrams !== undefined && ` · replaces ${kg(card.replacesGrams)}`}
          </p>
        </>
      );
    case 'targets': {
      const rows: [string, number | undefined, number | undefined, string][] = [
        ['Calories', card.now.energyKcal, card.energyKcal, ' kcal'],
        ['Protein', card.now.proteinG, card.proteinG, ' g'],
        ['Fat', card.now.fatG, card.fatG, ' g'],
        ['Carbs', card.now.carbG, card.carbG, ' g'],
      ];
      return (
        <ul className="mt-1.5 space-y-1">
          {rows
            .filter(([, , next]) => next !== undefined)
            .map(([label, now, next, unit]) => (
              <Row key={label} left={label} right={<>{now !== undefined && <span className="text-ink-faint line-through">{now.toLocaleString('en-GB')}</span>} <span className="font-semibold text-ink">{next!.toLocaleString('en-GB')}{unit}</span></>} />
            ))}
          {card.targetWeightGrams !== undefined && (
            <Row
              left="Target weight"
              right={<>{card.now.targetWeightGrams !== undefined && <span className="text-ink-faint line-through">{kg(card.now.targetWeightGrams)}</span>} <span className="font-semibold text-ink">{kg(card.targetWeightGrams)}</span></>}
            />
          )}
          <li className="pt-0.5 text-[11px] text-ink-faint">Your own figures replace what the app works out; you can go back in Food → You.</li>
        </ul>
      );
    }
    case 'foodEdit':
      return <FoodEditBody card={card} />;
    case 'entryEdit':
      return <EntryEditBody card={card} />;
    case 'profile':
      return <ProfileBody card={card} />;
    case 'exercise':
      return (
        <>
          <p className="mt-1 font-semibold">{card.exercise.name}</p>
          <p className="mt-0.5 text-xs text-ink-muted">
            {card.exercise.primaryMuscles.map(words).join(', ')}
            {card.exercise.secondaryMuscles?.length ? <span className="text-ink-faint"> · also {card.exercise.secondaryMuscles.map(words).join(', ')}</span> : null}
          </p>
          <p className="text-xs text-ink-muted">
            {words(card.exercise.equipmentType)} · {words(card.exercise.measure).replace('reps', '× reps')}
          </p>
          {card.exercise.instructions?.length ? (
            <ul className="mt-1.5 list-disc border-t border-border pl-4 pt-1.5 text-xs text-ink-muted">
              {card.exercise.instructions.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          ) : null}
        </>
      );
  }
}

/**
 * Before → after, the old value struck through, as the targets card shows it. `text`: words (a
 * name, a brand), stacked under the label and wrapping, since one line of both widened the chat
 * past the screen (LP-474).
 */
function Change({ label, before, after, text }: { label: string; before?: string; after: string; text?: boolean }) {
  if (text)
    return (
      <li className="text-xs">
        <span className="block text-ink">{label}</span>
        {before !== undefined && <span className="block break-words text-ink-faint line-through">{before}</span>}
        <span className="block break-words font-semibold text-ink">{after}</span>
      </li>
    );
  return (
    <Row
      left={label}
      right={
        <>
          {before !== undefined && <span className="text-ink-faint line-through">{before}</span>} <span className="font-semibold text-ink">{after}</span>
        </>
      }
    />
  );
}

const FOOD_FIELDS: [keyof AiFoodFields, string][] = [
  ['name', 'Name'],
  ['brand', 'Brand'],
  ['servingSize', 'Serving'],
  ['energyKcal', 'Calories'],
  ['proteinMg', 'Protein'],
  ['carbMg', 'Carbs'],
  ['fatMg', 'Fat'],
  ['fibreMg', 'Fibre'],
  ['sugarMg', 'Sugar'],
  ['satFatMg', 'Saturated fat'],
  ['sodiumMg', 'Salt'],
];
function foodValue(key: keyof AiFoodFields, value: string | number | undefined, unit: string): string | undefined {
  if (value === undefined) return undefined;
  if (key === 'name' || key === 'brand') return String(value) || '—';
  if (key === 'servingSize') return `${value} ${unit}`;
  if (key === 'energyKcal') return `${value.toLocaleString()} kcal`;
  // Salt is shown, sodium is stored: salt = sodium × 2.5.
  if (key === 'sodiumMg') return `${mgToG((value as number) * 2.5, 2)} g`;
  return `${mgToG(value as number, 1)} g`;
}

/**
 * Past tense once the change was made (directly or by Save), and while it waits, what Save will do
 * (LP-552). Undone or not saved, it says the meals were left as they were (LP-553).
 */
function relogText(card: AiFoodEditCard): string {
  const relog = card.relog!;
  const one = relog.entryIds.length === 1;
  const meals = one ? 'meal' : `${relog.entryIds.length} meals`;
  const day = dayText(relog.day);
  if (card.status === 'logged' && !card.undone) return `Your ${meals} of it ${day} ${one ? 'was' : 'were'} logged again with the new numbers.`;
  if (card.status === 'proposed') return `Logs your ${meals} of it ${day} again with the new numbers.`;
  return `Your ${meals} of it ${day} ${one ? 'keeps its' : 'keep their'} old numbers.`;
}

function FoodEditBody({ card }: { card: AiFoodEditCard }) {
  if (card.remove) {
    return (
      <>
        <p className="mt-1 font-semibold">Delete “{card.name}”</p>
        <p className="mt-0.5 text-xs text-ink-muted">Meals you logged keep it. If you ever logged it, it is archived instead of deleted.</p>
      </>
    );
  }
  const rows = FOOD_FIELDS.filter(([key]) => card.changes[key] !== undefined);
  const numbers = rows.some(([key]) => key !== 'name' && key !== 'brand' && key !== 'servingSize');
  return (
    <>
      <p className="mt-1 font-semibold">{card.name}</p>
      <ul className="mt-1.5 space-y-1">
        {rows.map(([key, label]) => (
          <Change key={key} label={numbers && key !== 'name' && key !== 'brand' && key !== 'servingSize' ? `${label} / 100 ${card.unit}` : label} before={foodValue(key, card.before[key], card.unit) ?? 'not set'} after={foodValue(key, card.changes[key], card.unit)!} text={key === 'name' || key === 'brand'} />
        ))}
        {card.relog?.amount && <Change label="Amount eaten" before={`${card.relog.amountBefore} ${card.unit}`} after={`${card.relog.amount} ${card.unit}`} />}
        {(card.relog || numbers) && (
          <li className="pt-0.5 text-[11px] text-ink-faint">
            {card.relog ? relogText(card) : 'Meals you already logged keep the numbers they were logged with.'}
          </li>
        )}
      </ul>
    </>
  );
}

function EntryEditBody({ card }: { card: AiEntryEditCard }) {
  const slot = (value: string) => SLOT_LABEL[value] ?? value;
  return (
    <>
      <div className="mt-1 flex items-center gap-2.5">
        {card.foodId && <FoodThumb name={card.name} imageUrl={card.look?.imageUrl} brand={card.look?.brand} macros={card.look?.macros ?? { proteinMg: 0, carbMg: 0, fatMg: 0 }} size={36} />}
        <p className="min-w-0 font-semibold">{card.remove ? `Delete ${card.name}` : card.name}</p>
      </div>
      <p className="tabular mt-0.5 text-xs text-ink-muted">
        {card.amount} {card.unit} · {card.energyKcal.toLocaleString()} kcal · {slot(card.slot)}, {dayText(card.day)}
      </p>
      {!card.remove && (
        <ul className="mt-1.5 space-y-1">
          {card.changes.amount !== undefined && <Change label="Amount" before={`${card.amount} ${card.unit}`} after={`${card.changes.amount} ${card.unit}`} />}
          {card.changes.slot !== undefined && <Change label="Meal" before={slot(card.slot)} after={slot(card.changes.slot)} />}
          {card.changes.day !== undefined && <Change label="Day" before={dayText(card.day)} after={dayText(card.changes.day)} />}
        </ul>
      )}
    </>
  );
}

const PROFILE_FIELDS: [keyof AiProfileCard['changes'], string][] = [
  ['sex', 'Sex'],
  ['heightCm', 'Height'],
  ['birthDate', 'Born'],
  ['activityLevel', 'Activity'],
  ['goal', 'Goal'],
];
function profileValue(key: keyof AiProfileCard['changes'], value: string | number | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (key === 'heightCm') return `${value} cm`;
  if (key === 'birthDate') return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return words(String(value));
}

function ProfileBody({ card }: { card: AiProfileCard }) {
  return (
    <ul className="mt-1.5 space-y-1">
      {PROFILE_FIELDS.filter(([key]) => card.changes[key] !== undefined).map(([key, label]) => (
        <Change key={key} label={label} before={profileValue(key, card.before[key]) ?? 'not set'} after={profileValue(key, card.changes[key])!} />
      ))}
      <li className="pt-0.5 text-[11px] text-ink-faint">Your targets are worked out again from your profile.</li>
    </ul>
  );
}

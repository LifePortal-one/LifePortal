'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { Pencil, Plus, Share2, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { actingPageId } from '../lib/identity';
import { ShareItemSheet, type ShareSelection } from './share-item';
import { RECIPE_LIMITS, type Food, type FoodWithUsage, type SavedMeal } from '@life-portal/shared-types';
import { api } from '../lib/api';
import { useBrands } from '../lib/brands';
import { entryTotals } from '@life-portal/shared-domain';
import { revalidate, useAction, useApi } from '../lib/hooks';
import { newPostHref } from '../lib/new-post';
import { BrandsManager } from './brands-manager';
import { FoodCard } from './food-card';
import { FoodCombobox } from './food-combobox';
import { FoodForm } from './food-form';
import { MealPlans } from './meal-plans';
import { Programmes } from './programmes';
import { PageHeader } from './page-header';
import { ExerciseLibrary } from './training/exercise-library';
import { Plans } from './training/plans';
import { ErrorNote, Field, Input, Modal, Spinner, Textarea } from './ui';

const FOODS_KEY = '/nutrition/foods';
const MEALS_KEY = '/nutrition/meals';

const SECTIONS = [
  { id: 'foods', label: 'Foods' },
  { id: 'recipes', label: 'Recipes' },
  { id: 'mealPlans', label: 'Meal plans' },
  { id: 'plans', label: 'Training plans' },
  { id: 'programmes', label: 'Programmes' },
  { id: 'exercises', label: 'Exercises' },
] as const;
type Section = (typeof SECTIONS)[number]['id'];

/**
 * A page's library (spec 041): the foods, recipes, exercises and training plans it publishes
 * from. Nothing here is a diary or a workout; a page keeps content, and "Post" on any item
 * opens the composer with it attached.
 *
 * The same screen is a person's "My library" (owner, 2026-12-07; Menu): everything they made, in
 * one place, the way a page has it. For a person, Share opens the share sheet (send to a friend,
 * a link, or Post), plans and meal plans can be started, and nothing else changes: the same rows,
 * the same services.
 */
export function PageLibrary() {
  const [section, setSection] = useState<Section>('foods');
  const person = !actingPageId();
  const router = useRouter();
  const [sharing, setSharing] = useState<{ selection: ShareSelection; title: string } | null>(null);
  const share = person ? (selection: ShareSelection, title: string) => setSharing({ selection, title }) : undefined;
  return (
    <div className="mx-auto max-w-3xl">
      {person ? (
        <PageHeader title="My library" subtitle="Everything you made, in one place: share any of it with a friend, by link, or on your wall." />
      ) : (
        <PageHeader title="Library" subtitle="What this page publishes from. Post any of it for people to save." />
      )}
      <div className="no-scrollbar -mx-gutter mb-4 flex gap-1 overflow-x-auto px-gutter" role="tablist" aria-label="Library">
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={section === item.id}
            onClick={() => setSection(item.id)}
            className={clsx(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium',
              section === item.id ? 'border-transparent bg-accent-solid text-on-accent' : 'border-border text-ink-muted',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {section === 'foods' && <Foods share={share} />}
      {section === 'recipes' && <Recipes share={share} />}
      {section === 'mealPlans' && <MealPlans canLog={person} />}
      {section === 'programmes' && <Programmes canUse={person} />}
      {section === 'plans' && <Plans onStarted={() => (person ? router.push('/training') : undefined)} />}
      {section === 'exercises' && <ExerciseLibrary />}
      {sharing && <ShareItemSheet selection={sharing.selection} title={sharing.title} onClose={() => setSharing(null)} />}
    </div>
  );
}

const changed = () => Promise.all([revalidate(FOODS_KEY), revalidate(MEALS_KEY)]);

type Share = ((selection: ShareSelection, title: string) => void) | undefined;

function Foods({ share }: { share: Share }) {
  const foods = useApi<FoodWithUsage[]>(FOODS_KEY);
  const brands = useBrands();
  const action = useAction();
  const [editing, setEditing] = useState<Food | 'new' | null>(null);
  const [managingBrands, setManagingBrands] = useState(false);
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const live = (foods.data ?? []).filter((food) => !food.archived);
    return needle ? live.filter((food) => `${food.name} ${food.brand ?? ''}`.toLowerCase().includes(needle)) : live;
  }, [foods.data, query]);
  const brandOf = (food: FoodWithUsage) => brands.find(food.brand);
  const act = (fn: () => Promise<unknown>) =>
    action.run(
      async () => {
        await fn();
        await changed();
      },
      { revalidate: false },
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search foods"
          placeholder="Search foods"
          className="flex-1"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="button" className="btn-ghost" onClick={() => setManagingBrands(true)}>
          Brands
        </button>
        <button type="button" className="btn-primary" onClick={() => setEditing('new')}>
          <Plus size={16} /> New food
        </button>
      </div>
      {action.error && <ErrorNote message={action.error} />}
      {foods.error ? (
        <ErrorNote message={(foods.error as Error).message} />
      ) : !foods.data ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <p className="card p-6 text-sm text-ink-muted">
          {query ? 'No food matches.' : share ? 'No foods yet. Foods you create show here.' : 'No foods yet. Add the foods this page wants people to find and save.'}
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {shown.map((food) => (
            <FoodCard
              key={food.id}
              food={food}
              brand={brandOf(food)}
              busy={action.pending}
              onEdit={() => setEditing(food)}
              onFavourite={() => void act(() => api.patch(`/nutrition/foods/${food.id}`, { favourite: !food.favourite }))}
              onDelete={() => {
                if (window.confirm(`Delete ${food.name}?`)) void act(() => api.delete(`/nutrition/foods/${food.id}`));
              }}
              onShare={() => (share ? share({ source: { kind: 'food', foodId: food.id } }, food.name) : window.location.assign(newPostHref({ kind: 'food', foodId: food.id })))}
            />
          ))}
        </ul>
      )}
      <FoodForm
        open={editing !== null}
        onClose={() => setEditing(null)}
        food={editing && editing !== 'new' ? editing : undefined}
        lookupAvailable
        onSaved={() => void changed()}
      />
      <BrandsManager open={managingBrands} onClose={() => setManagingBrands(false)} />
    </div>
  );
}

function Recipes({ share }: { share: Share }) {
  const meals = useApi<SavedMeal[]>(MEALS_KEY);
  const foods = useApi<FoodWithUsage[]>(FOODS_KEY);
  const action = useAction();
  const [editing, setEditing] = useState<SavedMeal | 'new' | null>(null);
  const live = useMemo(() => (foods.data ?? []).filter((food) => !food.archived), [foods.data]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">A recipe is its method, with foods for the numbers or ingredients in words.</p>
        <button type="button" className="btn-primary shrink-0" onClick={() => setEditing('new')}>
          <Plus size={16} /> New recipe
        </button>
      </div>
      {action.error && <ErrorNote message={action.error} />}
      {meals.error ? (
        <ErrorNote message={(meals.error as Error).message} />
      ) : !meals.data ? (
        <Spinner />
      ) : meals.data.length === 0 ? (
        <p className="card p-6 text-sm text-ink-muted">
          No recipes yet.
        </p>
      ) : (
        <ul className="card divide-y divide-border">
          {meals.data.map((meal) => (
            <li key={meal.id} className="flex items-center gap-2 px-4 py-3">
              <div className="flex-1">
                <p className="font-medium">{meal.name}</p>
                <p className="text-xs text-ink-faint">
                  {meal.components.length
                    ? `${meal.components.length} ${meal.components.length === 1 ? 'food' : 'foods'} · ${meal.totals.energyKcal.toLocaleString()} kcal${meal.loggable ? '' : ' · a food is missing'}`
                    : 'No nutrition numbers'}
                  {meal.steps?.length ? ` · ${meal.steps.length} ${meal.steps.length === 1 ? 'step' : 'steps'}` : ''}
                </p>
              </div>
              {share ? (
                <button type="button" className="btn-ghost" aria-label={`Share ${meal.name}`} onClick={() => share({ source: { kind: 'combination', savedMealId: meal.id } }, meal.name)}>
                  <Share2 size={16} /> Share
                </button>
              ) : (
                <Link
                  href={newPostHref({ kind: 'combination', savedMealId: meal.id })}
                  className="btn-ghost"
                  aria-label={`Post ${meal.name}`}
                >
                  <Share2 size={16} /> Post
                </Link>
              )}
              <button type="button" className="btn-ghost" aria-label={`Edit ${meal.name}`} onClick={() => setEditing(meal)}>
                <Pencil size={16} />
              </button>
              <button
                type="button"
                className="btn-ghost"
                aria-label={`Delete ${meal.name}`}
                disabled={action.pending}
                onClick={() => {
                  if (window.confirm(`Delete ${meal.name}?`))
                    void action.run(
                      async () => {
                        await api.delete(`/nutrition/meals/${meal.id}`);
                        await changed();
                      },
                      { revalidate: false },
                    );
                }}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing !== null && (
        <RecipeEditor meal={editing === 'new' ? undefined : editing} foods={live} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

interface Row {
  key: string;
  food?: FoodWithUsage;
  amount: string;
}

const MAX_ROWS = 20;
let rowSeq = 0;
const newRow = (food?: FoodWithUsage, amount = ''): Row => ({ key: `row-${rowSeq++}`, food, amount });

/** Name a recipe and list its foods with amounts, in each food's own unit. */
export function RecipeEditor({
  meal,
  foods,
  onClose,
  onSaved,
}: {
  meal?: SavedMeal;
  foods: FoodWithUsage[];
  onClose: () => void;
  onSaved?: (meal: SavedMeal) => void;
}) {
  const action = useAction();
  const [name, setName] = useState(meal?.name ?? '');
  // Foods are optional: a recipe may start with none, and a food can be made from here.
  const [rows, setRows] = useState<Row[]>(() =>
    meal ? meal.components.map((component) => newRow(foods.find((food) => food.id === component.foodId), String(component.amount))) : [],
  );
  const [ingredients, setIngredients] = useState((meal?.ingredients ?? []).join('\n'));
  const [steps, setSteps] = useState((meal?.steps ?? []).join('\n'));
  // Spec 044: how many servings the whole recipe makes.
  const [servings, setServings] = useState(String(meal?.servings ?? 1));
  /** The row a new food is being made for, and what was typed for its name. */
  const [making, setMaking] = useState<{ key: string; name: string } | null>(null);
  const set = (key: string, patch: Partial<Row>) => setRows((all) => all.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const lines = (text: string, max: number, length: number) =>
    text
      .split('\n')
      .map((line) => line.trim().slice(0, length))
      .filter(Boolean)
      .slice(0, max);
  const components = rows
    .filter((row) => row.food && Number(row.amount) >= 1)
    .map((row) => ({ foodId: (row.food as FoodWithUsage).id, amount: Math.round(Number(row.amount)) }));
  const totalKcal = rows.reduce((sum, row) => sum + (row.food && Number(row.amount) >= 1 ? entryTotals(Number(row.amount), row.food).energyKcal : 0), 0);
  const written = { ingredients: lines(ingredients, RECIPE_LIMITS.ingredients, RECIPE_LIMITS.ingredientLength), steps: lines(steps, RECIPE_LIMITS.steps, RECIPE_LIMITS.stepLength) };
  const halfFilled = rows.some((row) => (row.food ? !(Number(row.amount) >= 1) : !!row.amount));
  const ready = name.trim().length > 0 && !halfFilled && (components.length > 0 || written.ingredients.length > 0 || written.steps.length > 0);

  const save = () =>
    action
      .run(
        async () => {
          const makes = Math.min(RECIPE_LIMITS.servingsMax, Math.max(1, Math.round(Number(servings) || 1)));
          const body = { name: name.trim(), components, ingredients: written.ingredients, steps: written.steps, servings: makes };
          const result = await (meal ? api.patch<SavedMeal>(`/nutrition/meals/${meal.id}`, body) : api.post<SavedMeal>(MEALS_KEY, body));
          await changed();
          onSaved?.(result);
        },
        { revalidate: false },
      )
      .then((ok) => ok && !onSaved && onClose());

  return (
    <Modal open onClose={onClose} title={meal ? 'Edit recipe' : 'New recipe'}>
      <div className="space-y-4">
        <Field label="Name">
          <Input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        </Field>
        <div className="space-y-2">
          <p className="text-sm font-medium">Foods with numbers</p>
          <p className="text-xs text-ink-muted">
            Foods give the recipe its calories and macros, and let people save it into their own foods. Optional: a recipe can
            be only words.
          </p>
          <ul className="space-y-3">
            {rows.map((row) => (
              <li key={row.key} className="space-y-2 rounded-lg border border-border/70 p-2">
                {/* The picker takes the whole row: beside the amount it had no room for its list. */}
                <FoodCombobox
                  foods={foods}
                  selected={row.food}
                  onSelect={(food) => set(row.key, { food, amount: row.amount || String(food.servingSize) })}
                  onCreate={(typed) => setMaking({ key: row.key, name: typed })}
                />
                <div className="flex items-center gap-2">
                  <Input
                    inputMode="numeric"
                    aria-label={`Amount${row.food ? ` of ${row.food.name}` : ''}`}
                    className="w-28"
                    placeholder="Amount"
                    value={row.amount}
                    onChange={(event) => set(row.key, { amount: event.target.value.replace(/\D/g, '') })}
                  />
                  <span className="text-sm text-ink-faint">{row.food?.unit ?? 'g'}</span>
                  <button
                    type="button"
                    className="btn-ghost ml-auto shrink-0"
                    aria-label="Remove this food"
                    onClick={() => setRows((all) => all.filter((item) => item.key !== row.key))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {rows.length < MAX_ROWS && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-ghost" onClick={() => setRows((all) => [...all, newRow()])}>
                <Plus size={16} /> Add a food
              </button>
              {/* A food that does not exist yet: made here, saved to the foods, and added to the recipe. */}
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  const row = newRow();
                  setRows((all) => [...all, row]);
                  setMaking({ key: row.key, name: '' });
                }}
              >
                <Plus size={16} /> New food
              </button>
            </div>
          )}
        </div>
        <Field label="Makes" hint="How many servings the whole recipe makes. Logging one serving logs that share of every food.">
          <div className="flex items-center gap-2">
            <Input inputMode="numeric" className="w-20" value={servings} onChange={(event) => setServings(event.target.value.replace(/\D/g, '').slice(0, 2))} />
            <span className="text-sm text-ink-muted">{Number(servings) === 1 ? 'serving' : 'servings'}</span>
            {components.length > 0 && Number(servings) > 1 && (
              <span className="ml-auto text-xs text-ink-faint">
                about {Math.round(totalKcal / Number(servings)).toLocaleString()} kcal a serving
              </span>
            )}
          </div>
        </Field>
        <Field label="Other ingredients" hint="One per line, as you would write them: “2 cloves of garlic”. No numbers needed.">
          <Textarea rows={4} value={ingredients} onChange={(event) => setIngredients(event.target.value)} />
        </Field>
        <Field label="Method" hint="One step per line.">
          <Textarea rows={5} value={steps} onChange={(event) => setSteps(event.target.value)} />
        </Field>
        {components.length === 0 && (written.ingredients.length > 0 || written.steps.length > 0) && (
          <p className="text-xs text-warning">This recipe has no nutrition numbers. It can be shared; people cannot save its foods or log it.</p>
        )}
        {action.error && <ErrorNote message={action.error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-primary" disabled={!ready || action.pending} onClick={() => void save()}>
            Save
          </button>
        </div>
      </div>
      {/* A food made from inside the recipe lands in the row that asked for it. */}
      <FoodForm
        open={making !== null}
        onClose={() => setMaking(null)}
        initialName={making?.name}
        lookupAvailable
        onSaved={(food) => {
          if (food && making) set(making.key, { food: food as FoodWithUsage, amount: String(food.servingSize) });
          void changed();
        }}
      />
    </Modal>
  );
}

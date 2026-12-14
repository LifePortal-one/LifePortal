'use client';

import clsx from 'clsx';
import { BadgeCheck, ChevronDown, Globe2, Plus, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { FoodLookupResponse, FoodLookupResult, FoodWithUsage } from '@life-portal/shared-types';
import { api, NetworkError } from '../lib/api';
import { afterFoodAdded } from '../lib/nutrition-after-write';
import { mgToG } from '@life-portal/shared-domain';
import { MACRO_TEXT } from '../lib/macro-colors';
import { brandKey, foodWords, matchesAll, queryTerms } from '@life-portal/shared-domain';
import { useBrands } from '../lib/brands';
import { BrandFilter } from './brand-filter';
import { BrandMark } from './brand-mark';
import { MacroSplit } from './macro-split';
import { FoodThumb } from './food-thumb';

/**
 * The log modal's food field: a search box whose list opens when it is pressed, like a select,
 * and folds into a card once a food is chosen. The order is the API's (favourites, then most
 * recently eaten), so with an empty query the usual foods are at the top.
 *
 * The list is inline rather than floating, so the modal's scroll never clips it.
 */
export function FoodCombobox({
  foods,
  selected,
  onSelect,
  onCreate,
}: {
  foods: FoodWithUsage[];
  selected?: FoodWithUsage;
  onSelect: (food: FoodWithUsage) => void;
  /** Receives what was typed, so the new food can start with that name. */
  onCreate?: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // One of the person's most used brands, or every brand.
  const [brand, setBrand] = useState<string | null>(null);
  const brands = useBrands();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const matches = useMemo(() => {
    // LP-261: every word, in any order, synonyms too, the same as the catalogue's search.
    const terms = queryTerms(query);
    return foods.filter(
      (food) => (!brand || brandKey(food.brand) === brand) && (terms.length === 0 || matchesAll(terms, foodWords(food.name, food.brand))),
    );
  }, [foods, query, brand]);

  useEffect(() => setActive(0), [query, brand]);

  // Spec 050: past three letters, the world catalogue (and Open Food Facts behind it) answers
  // under the person's own foods. Products they already added are shown as their own food.
  const world = useWorldSearch(open && !brand ? query : '');
  const ownRefs = useMemo(() => new Set(foods.map((food) => food.sourceRef).filter(Boolean)), [foods]);
  const worldResults = (world.results ?? []).filter((result) => result.worldId && !ownRefs.has(result.code));
  // LP-261: only checked figures (basic foods), like a "verified" switch.
  const [checkedOnly, setCheckedOnly] = useState(false);
  const shownWorld = checkedOnly ? worldResults.filter((result) => result.verified) : worldResults;
  const [adding, setAdding] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const addWorld = async (result: FoodLookupResult) => {
    if (adding || !result.worldId) return;
    setAdding(result.worldId);
    setAddError(null);
    try {
      const food = await api.post<FoodWithUsage>(`/nutrition/foods/world/${result.worldId}`);
      void afterFoodAdded(food);
      choose(food);
    } catch (caught) {
      setAddError(caught instanceof NetworkError ? 'Adding a food from the world database needs a connection.' : caught instanceof Error ? caught.message : 'It could not be added.');
    } finally {
      setAdding(null);
    }
  };

  // A press anywhere outside closes the list. Pointer events rather than blur, because iOS does
  // not focus a tapped button, so a blur would close the list before the tap could choose.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (food: FoodWithUsage) => {
    onSelect(food);
    setOpen(false);
    setQuery('');
    input.current?.blur();
  };

  const reopen = () => {
    setOpen(true);
    // The input only exists once the card has folded away.
    requestAnimationFrame(() => input.current?.focus());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(matches.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      // Enter picks the highlighted food. It never submits the modal's form — with nothing
      // chosen yet, that would send a meal without a food.
      event.preventDefault();
      if (open && matches[active]) choose(matches[active]);
    } else if (event.key === 'Escape' && (open || query)) {
      // Close the list, not the modal (whose Escape listener is on window).
      event.stopPropagation();
      setOpen(false);
      setQuery('');
    }
  };

  if (selected && !open) {
    return (
      <button
        type="button"
        onClick={reopen}
        className="flex w-full items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2.5 text-left transition hover:border-accent"
        aria-label={`Food: ${selected.name}. Change`}
      >
        <FoodThumb
          name={selected.name}
          imageUrl={selected.image?.url}
          brand={selected.brand}
          macros={selected.perServing}
          size={44}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{selected.name}</span>
          <span className="block truncate text-xs text-ink-faint">
            {[selected.brand, servingText(selected)].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className={clsx('tabular block text-sm font-semibold', MACRO_TEXT.kcal)}>
            {selected.perServing.energyKcal.toLocaleString()}
            <span className="ml-0.5 text-[10px] font-normal text-ink-faint">kcal</span>
          </span>
          <MacroLine food={selected} />
          <MacroSplit macros={selected.perServing} thin className="mt-1" />
        </span>
        <ChevronDown size={16} className="shrink-0 text-ink-faint" aria-hidden />
      </button>
    );
  }

  return (
    <div ref={root} className="relative">
      <div className="relative">
        <Search
          size={16}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"
          aria-hidden
        />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls="food-combobox-list"
          aria-label="Search foods"
          placeholder={selected ? `Change ${selected.name}…` : 'What did you eat?'}
          value={query}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          autoComplete="off"
          className="field pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
        />
        {(query || (selected && open)) && (
          <button
            type="button"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-faint hover:text-ink"
            aria-label={query ? 'Clear search' : 'Keep the chosen food'}
            onClick={() => {
              if (query) {
                setQuery('');
                input.current?.focus();
              } else setOpen(false);
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>

      {open && <BrandFilter foods={foods} value={brand} onChange={setBrand} className="mt-1.5" />}

      {open && (
        <ul
          id="food-combobox-list"
          ref={list}
          role="listbox"
          className="mt-1.5 max-h-72 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1 shadow-lg"
        >
          {matches.length === 0 && worldResults.length === 0 && !world.searching && (
            <li className="px-3 py-4 text-center text-sm text-ink-faint">
              {foods.length === 0
                ? 'No foods yet. Add one and it will be here for good.'
                : `Nothing matching “${query.trim()}”.`}
            </li>
          )}
          {matches.map((food, index) => (
            <li key={food.id} role="option" aria-selected={food.id === selected?.id}>
              <button
                type="button"
                data-index={index}
                onClick={() => choose(food)}
                onPointerEnter={() => setActive(index)}
                className={clsx(
                  'flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition',
                  index === active ? 'bg-surface-raised' : '',
                  food.id === selected?.id && 'ring-1 ring-inset ring-accent/50',
                )}
              >
                <FoodThumb
                  name={food.name}
                  imageUrl={food.image?.url}
                  brand={food.brand}
                  macros={food.perServing}
                  size={36}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">
                    {food.favourite && <span className="mr-1 text-warning">★</span>}
                    {food.name}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-ink-faint">
                    {/* Beside the name only when the picture is the food's own: otherwise the tile already is the logo. */}
                    {food.brand && (food.image?.url || !brands.find(food.brand)?.logoUrl) && <BrandMark name={food.brand} brand={brands.find(food.brand)} size={14} className="rounded" />}
                    <span className="truncate">{[food.brand, servingText(food)].filter(Boolean).join(' · ')}</span>
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="tabular block text-sm font-medium text-ink">
                    {food.perServing.energyKcal.toLocaleString()}
                    <span className="ml-0.5 text-[10px] font-normal text-ink-faint">kcal</span>
                  </span>
                  <MacroLine food={food} />
                  <MacroSplit macros={food.perServing} thin className="mt-1" />
                </span>
              </button>
            </li>
          ))}
          {(worldResults.length > 0 || world.searching || world.note || addError) && (
            <li className={clsx(matches.length > 0 && 'border-t border-border pt-1')} data-testid="world-foods">
              <p className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                <Globe2 size={12} aria-hidden /> <span className="flex-1">More foods{world.searching && <span className="font-normal normal-case tracking-normal"> · searching…</span>}</span>
                {worldResults.some((result) => result.verified) && worldResults.some((result) => !result.verified) && (
                  <button
                    type="button"
                    aria-pressed={checkedOnly}
                    onClick={() => setCheckedOnly((on) => !on)}
                    className={clsx('flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium normal-case tracking-normal', checkedOnly ? 'border-transparent bg-info-solid/15 text-info' : 'border-border')}
                  >
                    <BadgeCheck size={12} aria-hidden /> Checked only
                  </button>
                )}
              </p>
              {(addError || (worldResults.length === 0 && world.note)) && (
                <p className="px-2 pb-1.5 text-xs text-warning">{addError ?? world.note}</p>
              )}
              <ul>
                {shownWorld.map((result, index) => (
                  <li key={result.worldId} className={clsx(index > 0 && result.verified !== shownWorld[index - 1].verified && 'mt-1 border-t border-border/60 pt-1')}>
                    <button
                      type="button"
                      disabled={!!adding}
                      onClick={() => void addWorld(result)}
                      aria-label={`Add ${result.name}${result.brand ? `, ${result.brand}` : ''}, ${lookupKcalText(result)}`}
                      className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition hover:bg-surface-raised disabled:opacity-60"
                    >
                      <FoodThumb
                        name={result.name}
                        imageUrl={result.imageUrl}
                        brand={result.brand}
                        macros={{ proteinMg: result.proteinMgPer100 ?? 0, carbMg: result.carbMgPer100 ?? 0, fatMg: result.fatMgPer100 ?? 0 }}
                        size={36}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 text-sm text-ink">
                          <span className="truncate">{result.name}</span>
                          {result.verified && <BadgeCheck size={13} className="shrink-0 text-info" aria-hidden />}
                        </span>
                        <span className="block truncate text-xs text-ink-faint">{[result.brand, lookupKcalText(result)].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-solid/15 text-accent" aria-hidden>
                        {adding === result.worldId ? '…' : <Plus size={16} />}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {worldResults.length > 0 && (
                <p className="px-2 pb-1 text-[10px] leading-snug text-ink-faint">✓ checked figures (USDA FoodData Central) · the rest from Open Food Facts (ODbL, check the packet)</p>
              )}
            </li>
          )}
          {onCreate && (
            <li className="border-t border-border pt-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onCreate(query.trim());
                }}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm text-accent hover:bg-surface-raised"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-dashed border-accent/50">
                  <Plus size={16} />
                </span>
                {query.trim() ? `Add “${query.trim()}” as a new food` : 'Add a new food'}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

const WORLD_MIN_QUERY = 3;
const WORLD_DEBOUNCE_MS = 400;

/** The world catalogue for what is typed, debounced; online only, nothing about it is kept. */
function useWorldSearch(query: string): { results?: FoodLookupResult[]; searching: boolean; note?: string } {
  const [state, setState] = useState<{ results?: FoodLookupResult[]; searching: boolean; note?: string }>({ searching: false });
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < WORLD_MIN_QUERY) {
      setState({ searching: false });
      return;
    }
    let cancelled = false;
    setState((previous) => ({ ...previous, searching: true }));
    const timer = setTimeout(() => {
      api
        .get<FoodLookupResponse>(`/nutrition/foods/lookup?q=${encodeURIComponent(trimmed)}`)
        .then((response) => {
          if (!cancelled) setState({ results: response.results, searching: false, note: response.reason });
        })
        .catch((caught: unknown) => {
          if (!cancelled)
            setState({
              searching: false,
              note: caught instanceof NetworkError ? 'Searching the world database needs a connection. Your own foods work offline.' : 'The world database could not be reached.',
            });
        });
    }, WORLD_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);
  return state;
}

/**
 * LP-261: a catalogue result's calories as people read them: per its serving when it has one
 * ("120 kcal per 30 g"), otherwise per 100.
 */
export function lookupKcalText(result: FoodLookupResult): string {
  if (result.energyKcalPer100 == null) return 'no calorie figure';
  const serving = result.servingSize;
  if (serving && serving !== 100) return `${Math.round((result.energyKcalPer100 * serving) / 100).toLocaleString()} kcal per ${serving} ${result.unit}`;
  return `${result.energyKcalPer100.toLocaleString()} kcal per 100 ${result.unit}`;
}

function servingText(food: FoodWithUsage) {
  return food.servingLabel
    ? `${food.servingLabel} (${food.servingSize} ${food.unit})`
    : `${food.servingSize} ${food.unit}`;
}

/** Per serving, each letter in its macro's colour. */
function MacroLine({ food }: { food: FoodWithUsage }) {
  const { proteinMg, carbMg, fatMg } = food.perServing;
  return (
    <span className="tabular block text-[10px] text-ink-faint">
      <span className={MACRO_TEXT.protein}>P</span> {mgToG(proteinMg)}{' '}
      <span className={MACRO_TEXT.carbs}>C</span> {mgToG(carbMg)}{' '}
      <span className={MACRO_TEXT.fat}>F</span> {mgToG(fatMg)}
    </span>
  );
}

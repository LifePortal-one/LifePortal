'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Food,
  LabelReading,
  MealGuessStatus,
  FoodEntryMode,
  FoodLookupResponse,
  FoodLookupResult,
  FoodUnit,
  FoodVisibility,
} from '@life-portal/shared-types';
import { factsFromInput, factsToInput, macroEnergyMismatch, mgToG } from '@life-portal/shared-domain';
import { api, NetworkError } from '../lib/api';
import { useAction, useApi } from '../lib/hooks';
import { LABEL_PHOTO_EDGE, mealPhotoBase64 } from '../lib/media';
import { PROVIDER_NAME, giveMealGuessConsent, hasMealGuessConsent } from '../lib/meal-guess';
import { todayLocal } from '../lib/local-day';
import { BadgeCheck, Plus } from 'lucide-react';
import { Field, Input, Modal, Select, Spinner } from './ui';
import { FoodThumb } from './food-thumb';
import { lookupKcalText } from './food-combobox';
import { BrandCombobox } from './brand-combobox';
import { FoodPhotoField, foodPhotoPayload, type FoodPhotoChange } from './food-photo-field';

/** Long enough that typing "chicken" is one search, not seven. The API allows ten a minute. */
const SEARCH_DEBOUNCE_MS = 400;
const MIN_QUERY = 3;

type Tab = 'manual' | 'lookup';

interface NumberFields {
  energyKcal: string;
  proteinG: string;
  fatG: string;
  carbG: string;
  fibreG: string;
  sugarG: string;
  satFatG: string;
  sodiumMg: string;
}

const EMPTY: NumberFields = {
  energyKcal: '',
  proteinG: '',
  fatG: '',
  carbG: '',
  fibreG: '',
  sugarG: '',
  satFatG: '',
  sodiumMg: '',
};

/**
 * Add or edit a food.
 *
 * The numbers are typed in grams, the way a packet states them, and stored as milligrams — the
 * conversion happens here and in `factsFromInput`, never by hand. `entryMode` records whether the
 * owner typed per-serving or per-100 figures, so reopening the form shows what they wrote rather
 * than a normalised version of it.
 */
export function FoodForm({
  open,
  onClose,
  food,
  lookupAvailable,
  lookupReason,
  initialName,
  initialBarcode,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  food?: Food;
  lookupAvailable: boolean;
  lookupReason?: string;
  /** Pre-fills a new food's name, e.g. with what was typed into a search. */
  initialName?: string;
  /** Spec 051: a scanned code nobody has yet; saved on the new food so the next scan finds it. */
  initialBarcode?: string;
  /** Receives the food when one was created or edited by hand (not from a lookup import). */
  onSaved?: (food?: Food) => void;
}) {
  const editing = food != null;
  const { run, pending, error, clearError } = useAction();

  const [tab, setTab] = useState<Tab>('manual');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState<FoodUnit>('g');
  const [servingSize, setServingSize] = useState('100');
  const [servingLabel, setServingLabel] = useState('');
  const [entryMode, setEntryMode] = useState<FoodEntryMode>('per_serving');
  const [favourite, setFavourite] = useState(false);
  const [visibility, setVisibility] = useState<FoodVisibility>('private');
  const [numbers, setNumbers] = useState<NumberFields>(EMPTY);
  const [photo, setPhoto] = useState<FoodPhotoChange>({ kind: 'keep' });

  useEffect(() => {
    if (!open) return;
    clearError();
    setTab('manual');
    setPhoto({ kind: 'keep' });
    if (food) {
      const typed = factsToInput(food, food.entryMode, food.servingSize);
      setName(food.name);
      setBrand(food.brand ?? '');
      setUnit(food.unit);
      setServingSize(String(food.servingSize));
      setServingLabel(food.servingLabel ?? '');
      setEntryMode(food.entryMode);
      setFavourite(food.favourite);
      setVisibility(food.visibility);
      setNumbers({
        energyKcal: String(typed.energyKcal),
        proteinG: String(mgToG(typed.proteinMg, 1)),
        fatG: String(mgToG(typed.fatMg, 1)),
        carbG: String(mgToG(typed.carbMg, 1)),
        fibreG: typed.fibreMg != null ? String(mgToG(typed.fibreMg, 1)) : '',
        sugarG: typed.sugarMg != null ? String(mgToG(typed.sugarMg, 1)) : '',
        satFatG: typed.satFatMg != null ? String(mgToG(typed.satFatMg, 1)) : '',
        sodiumMg: typed.sodiumMg != null ? String(typed.sodiumMg) : '',
      });
    } else {
      setName(initialName ?? '');
      setBrand('');
      setUnit('g');
      setServingSize('100');
      setServingLabel('');
      setEntryMode('per_serving');
      setFavourite(false);
      setVisibility('private');
      setNumbers(EMPTY);
    }
  }, [open, food, initialName, clearError]);

  const num = (value: string): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  };
  const optional = (value: string): number | undefined =>
    value.trim() === '' ? undefined : Math.round(num(value) * 1000);

  const payload = {
    name: name.trim(),
    brand: brand.trim() || undefined,
    unit,
    servingSize: Math.max(1, Math.round(num(servingSize))),
    servingLabel: servingLabel.trim() || undefined,
    entryMode,
    energyKcal: Math.round(num(numbers.energyKcal)),
    proteinMg: Math.round(num(numbers.proteinG) * 1000),
    fatMg: Math.round(num(numbers.fatG) * 1000),
    carbMg: Math.round(num(numbers.carbG) * 1000),
    fibreMg: optional(numbers.fibreG),
    sugarMg: optional(numbers.sugarG),
    satFatMg: optional(numbers.satFatG),
    sodiumMg: numbers.sodiumMg.trim() === '' ? undefined : Math.round(num(numbers.sodiumMg)),
    favourite,
    visibility,
    ...(!editing && initialBarcode ? { barcode: initialBarcode } : {}),
  };

  /**
   * Do the macros account for the stated energy? Shown before saving, because the most likely
   * mistake here is per-serving numbers typed into the per-100 boxes, and the maths can see it.
   */
  const mismatch = useMemo(() => {
    if (payload.energyKcal <= 0) return undefined;
    return macroEnergyMismatch(factsFromInput(payload, entryMode, payload.servingSize));
  }, [payload, entryMode]);

  const saved = useRef<Food | undefined>(undefined);
  const submit = () =>
    void run(async () => {
      const body = { ...payload, ...foodPhotoPayload(photo) };
      saved.current = editing ? await api.patch<Food>(`/nutrition/foods/${food.id}`, body) : await api.post<Food>('/nutrition/foods', body);
    }).then((ok) => {
      if (ok) {
        onSaved?.(saved.current);
        onClose();
      }
    });

  const perLabel = entryMode === 'per_100' ? `per 100 ${unit}` : 'per serving';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${food.name}` : 'Add a food'}
      onSubmit={submit}
      submitLabel={editing ? 'Save food' : 'Add food'}
      pending={pending || photo.kind === 'uploading'}
      error={error}
      wide
    >
      {!editing && (
        <div className="flex gap-1 rounded-lg border border-border p-1 text-sm">
          {(['manual', 'lookup'] as Tab[]).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setTab(option)}
              className={
                tab === option
                  ? 'flex-1 rounded-md bg-surface-raised px-3 py-1.5 text-ink'
                  : 'flex-1 rounded-md px-3 py-1.5 text-ink-muted hover:text-ink'
              }
            >
              {option === 'manual' ? 'From the packet' : 'Search foods'}
            </button>
          ))}
        </div>
      )}

      {tab === 'lookup' && !editing ? (
        <LookupTab
          available={lookupAvailable}
          reason={lookupReason}
          onImported={() => {
            onSaved?.();
            onClose();
          }}
          onUseManually={(result) => {
            setTab('manual');
            setName(result.name);
            setBrand(result.brand ?? '');
            setUnit(result.unit);
            setServingSize(String(result.servingSize ?? 100));
            setEntryMode('per_100');
            setNumbers({
              energyKcal: result.energyKcalPer100 != null ? String(result.energyKcalPer100) : '',
              proteinG: result.proteinMgPer100 != null ? String(mgToG(result.proteinMgPer100, 1)) : '',
              fatG: result.fatMgPer100 != null ? String(mgToG(result.fatMgPer100, 1)) : '',
              carbG: result.carbMgPer100 != null ? String(mgToG(result.carbMgPer100, 1)) : '',
              fibreG: result.fibreMgPer100 != null ? String(mgToG(result.fibreMgPer100, 1)) : '',
              sugarG: result.sugarMgPer100 != null ? String(mgToG(result.sugarMgPer100, 1)) : '',
              satFatG: result.satFatMgPer100 != null ? String(mgToG(result.satFatMgPer100, 1)) : '',
              sodiumMg: result.sodiumMgPer100 != null ? String(result.sodiumMgPer100) : '',
            });
          }}
        />
      ) : (
        <>
          {!editing && (
            <LabelReader
              onRead={(reading) => {
                if (reading.name && !name.trim()) setName(reading.name);
                if (reading.brand && !brand.trim()) setBrand(reading.brand);
                setUnit(reading.unit);
                if (reading.servingSize) setServingSize(String(reading.servingSize));
                setEntryMode('per_100');
                const grams = (mg?: number) => (mg != null ? String(mgToG(mg, 1)) : '');
                setNumbers({
                  energyKcal: reading.energyKcalPer100 != null ? String(reading.energyKcalPer100) : '',
                  proteinG: grams(reading.proteinMgPer100),
                  fatG: grams(reading.fatMgPer100),
                  carbG: grams(reading.carbMgPer100),
                  fibreG: grams(reading.fibreMgPer100),
                  sugarG: grams(reading.sugarMgPer100),
                  satFatG: grams(reading.satFatMgPer100),
                  sodiumMg: reading.sodiumMgPer100 != null ? String(reading.sodiumMgPer100) : '',
                });
              }}
            />
          )}
          {open && <FoodPhotoField key={food?.id ?? 'new'} image={food?.image} onChange={setPhoto} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input value={name} onChange={(event) => setName(event.target.value)} required />
            </Field>
            <Field label="Brand" hint="optional">
              <BrandCombobox value={brand} onChange={setBrand} />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Measured in">
              <Select value={unit} onChange={(event) => setUnit(event.target.value as FoodUnit)}>
                <option value="g">grams</option>
                <option value="ml">millilitres</option>
              </Select>
            </Field>
            <Field label={`Serving size (${unit})`}>
              <Input
                inputMode="numeric"
                value={servingSize}
                onChange={(event) => setServingSize(event.target.value)}
                required
              />
            </Field>
            <Field label="Serving name" hint='e.g. "1 slice"'>
              <Input value={servingLabel} onChange={(event) => setServingLabel(event.target.value)} />
            </Field>
          </div>

          <Field
            label="The numbers below are"
            hint="whichever the packet states — both are stored the same way"
          >
            <Select
              value={entryMode}
              onChange={(event) => setEntryMode(event.target.value as FoodEntryMode)}
            >
              <option value="per_serving">per serving</option>
              <option value="per_100">per 100 {unit}</option>
            </Select>
          </Field>

          <div className="grid gap-3 sm:grid-cols-4">
            <Field label={`Calories ${perLabel}`}>
              <Input
                inputMode="numeric"
                value={numbers.energyKcal}
                onChange={(event) => setNumbers({ ...numbers, energyKcal: event.target.value })}
                required
              />
            </Field>
            <Field label="Protein (g)">
              <Input
                inputMode="decimal"
                value={numbers.proteinG}
                onChange={(event) => setNumbers({ ...numbers, proteinG: event.target.value })}
              />
            </Field>
            <Field label="Carbs (g)">
              <Input
                inputMode="decimal"
                value={numbers.carbG}
                onChange={(event) => setNumbers({ ...numbers, carbG: event.target.value })}
              />
            </Field>
            <Field label="Fat (g)">
              <Input
                inputMode="decimal"
                value={numbers.fatG}
                onChange={(event) => setNumbers({ ...numbers, fatG: event.target.value })}
              />
            </Field>
          </div>

          <details className="rounded-lg border border-border px-3 py-2">
            <summary className="cursor-pointer text-xs uppercase tracking-wide text-ink-faint">
              Fibre, sugar, saturated fat, sodium — optional
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <Field label="Fibre (g)">
                <Input
                  inputMode="decimal"
                  value={numbers.fibreG}
                  onChange={(event) => setNumbers({ ...numbers, fibreG: event.target.value })}
                />
              </Field>
              <Field label="Sugar (g)">
                <Input
                  inputMode="decimal"
                  value={numbers.sugarG}
                  onChange={(event) => setNumbers({ ...numbers, sugarG: event.target.value })}
                />
              </Field>
              <Field label="Saturated fat (g)">
                <Input
                  inputMode="decimal"
                  value={numbers.satFatG}
                  onChange={(event) => setNumbers({ ...numbers, satFatG: event.target.value })}
                />
              </Field>
              <Field label="Sodium (mg)">
                <Input
                  inputMode="numeric"
                  value={numbers.sodiumMg}
                  onChange={(event) => setNumbers({ ...numbers, sodiumMg: event.target.value })}
                />
              </Field>
            </div>
          </details>

          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <input
              type="checkbox"
              checked={favourite}
              onChange={(event) => setFavourite(event.target.checked)}
              className="h-4 w-4 rounded border-border bg-surface"
            />
            Keep this one near the top of the list
          </label>

          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <input
              type="checkbox"
              checked={visibility === 'public'}
              onChange={(event) => setVisibility(event.target.checked ? 'public' : 'private')}
              className="h-4 w-4 rounded border-border bg-surface"
            />
            Share this food with other users
          </label>

          {mismatch && (
            <p className="rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-3 py-2 text-xs text-warning">
              Those macros work out to about {mismatch.impliedKcal.toLocaleString()} kcal per 100 {unit}, not{' '}
              {factsFromInput(payload, entryMode, payload.servingSize).energyKcalPer100.toLocaleString()}. Worth
              checking whether the calories and the macros are stated the same way — it will save
              as entered either way.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}

/**
 * Open Food Facts search. Everything here degrades: no key is needed, but the service is
 * rate-limited and sometimes down, in which case this panel says so and the manual tab is the
 * answer (constitution: external APIs degrade gracefully).
 */
function LookupTab({
  available,
  reason,
  onImported,
  onUseManually,
}: {
  available: boolean;
  reason?: string;
  onImported: () => void;
  onUseManually: (result: FoodLookupResult) => void;
}) {
  const [query, setQuery] = useState('');
  const [barcode, setBarcode] = useState('');
  const [status, setStatus] = useState<FoodLookupResponse>({ available, results: [] });
  const [searching, setSearching] = useState(false);
  const { run, pending, error } = useAction();

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY) {
      setStatus({ available, results: [] });
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      api
        .get<FoodLookupResponse>(`/nutrition/foods/lookup?q=${encodeURIComponent(trimmed)}`)
        .then((response) => {
          if (!cancelled) setStatus(response);
        })
        .catch((caught: unknown) => {
          if (!cancelled) {
            setStatus({
              available: false,
              // Spec 029: searching Open Food Facts is online only; nothing about it is kept.
              reason:
                caught instanceof NetworkError
                  ? 'Searching products needs a connection. Your own foods still work offline; add this one by hand when you are back.'
                  : 'The lookup could not be reached. Add the food by hand instead.',
              results: [],
            });
          }
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, available]);

  /** A catalogue row (spec 050) by its id, which also covers USDA foods; a typed barcode by code. */
  const importByCode = (code: string, worldId?: string) =>
    void run(async () => {
      if (worldId) await api.post(`/nutrition/foods/world/${worldId}`);
      else await api.post('/nutrition/foods/import', { code });
    }).then((ok) => {
      if (ok) onImported();
    });

  return (
    <div className="space-y-3">
      {!available && reason && (
        <p className="rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-3 py-2 text-xs text-warning">
          {reason}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Search by name" hint="at least three letters">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="greek yoghurt"
          />
        </Field>
        <Field label="Or a barcode">
          <div className="flex gap-2">
            <Input
              inputMode="numeric"
              value={barcode}
              onChange={(event) => setBarcode(event.target.value)}
              placeholder="Digits under the bars"
            />
            <button
              type="button"
              className="btn-ghost shrink-0"
              disabled={pending || barcode.trim().length < 6}
              onClick={() => importByCode(barcode.trim())}
            >
              Import
            </button>
          </div>
        </Field>
      </div>

      {error && (
        <p className="rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {searching && <Spinner label="Searching Open Food Facts…" />}

      {!searching && status.results.length > 0 && (
        <>
          <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {status.results.map((result) => (
              <li key={result.worldId ?? result.code} className="flex items-center gap-2 px-2 py-1.5">
                {/* LP-261: the row opens its numbers to check; + adds it as it is. */}
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1 py-1 text-left hover:bg-surface-raised"
                  onClick={() => onUseManually(result)}
                  title="Copy these numbers into the form so you can check them"
                >
                  <FoodThumb
                    name={result.name}
                    imageUrl={result.imageUrl}
                    brand={result.brand}
                    macros={{ proteinMg: result.proteinMgPer100 ?? 0, carbMg: result.carbMgPer100 ?? 0, fatMg: result.fatMgPer100 ?? 0 }}
                    size={36}
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-sm">
                      <span className="truncate">{result.name}</span>
                      {result.verified && <BadgeCheck size={14} className="shrink-0 text-info" aria-label="Checked figures" />}
                    </span>
                    <span className="block truncate text-xs text-ink-faint">{[result.brand, lookupKcalText(result)].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-solid/15 text-accent disabled:opacity-50"
                  disabled={pending || result.energyKcalPer100 == null}
                  onClick={() => importByCode(result.code, result.worldId)}
                  aria-label={`Add ${result.name}`}
                >
                  <Plus size={18} />
                </button>
              </li>
            ))}
          </ul>
          <p className="text-[11px] leading-snug text-ink-faint">
            Tap a food to check its numbers first, or + to add it. Basic foods (✓) from USDA FoodData Central; packaged ones from Open Food Facts (ODbL, crowd-sourced: check against the packet).
          </p>
        </>
      )}

      {!searching && query.trim().length >= MIN_QUERY && status.results.length === 0 && (
        <p className="text-xs text-ink-faint">
          {status.reason ?? 'Nothing found. The packet in your hand is more reliable anyway.'}
        </p>
      )}
    </div>
  );
}

/**
 * LP-62: photograph the nutrition table and the AI copies it into the form (per 100, exactly as
 * printed; what the label lacks stays empty). Counts as one AI photo; the photo is not kept. The
 * first time on a device it asks, naming the provider, like the meal guess.
 */
function LabelReader({ onRead }: { onRead: (reading: LabelReading) => void }) {
  const status = useApi<MealGuessStatus>(`/nutrition/meal-guess?today=${todayLocal()}`).data;
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<'idle' | 'ask' | 'reading'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const provider = status?.provider;
  if (!status?.enabled) return null;

  const send = async (photo: File) => {
    setState('reading');
    setMessage(null);
    try {
      const reading = await api.post<LabelReading>(`/nutrition/meal-guess/label?today=${todayLocal()}`, { photo: await mealPhotoBase64(photo, LABEL_PHOTO_EDGE), consent: true });
      if (reading.readable) {
        onRead(reading);
        setMessage(`Read from the label. Check it against the pack before saving.${reading.note ? ` ${reading.note}` : ''}`);
      } else setMessage(reading.note ?? 'No nutrition table could be read in that photo. Try closer, flat and in good light.');
    } catch (caught) {
      setMessage(caught instanceof NetworkError ? 'Reading a label needs a connection.' : caught instanceof Error ? caught.message : 'The label could not be read.');
    } finally {
      setState('idle');
      setFile(null);
    }
  };

  return (
    <div className="rounded-xl border border-dashed border-border p-3 text-sm">
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = '';
          if (!chosen || !provider) return;
          if (hasMealGuessConsent(provider)) void send(chosen);
          else {
            setFile(chosen);
            setState('ask');
          }
        }}
      />
      {state === 'ask' && provider && file ? (
        <div className="space-y-2">
          <p className="text-ink-muted">The photo is sent to {PROVIDER_NAME[provider]} to read the label. Nothing else about you is sent, and the photo is not kept.</p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                giveMealGuessConsent(provider);
                void send(file);
              }}
            >
              Read it
            </button>
            <button type="button" className="btn-ghost" onClick={() => setState('idle')}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-ink-muted">{state === 'reading' ? 'Reading the label…' : 'Fill this in from a photo of the nutrition table.'}</span>
          <button type="button" className="btn-ghost" disabled={state === 'reading' || (status.remainingToday ?? 1) <= 0} onClick={() => input.current?.click()}>
            {state === 'reading' ? <Spinner /> : 'Read the label'}
          </button>
        </div>
      )}
      {message && <p className="mt-2 text-xs text-ink-muted" role="status">{message}</p>}
      {(status.remainingToday ?? 1) <= 0 && status.limitMessage && <p className="mt-2 text-xs text-ink-faint">{status.limitMessage}</p>}
    </div>
  );
}

'use client';

import { useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import type { MealEntry, MealGuessStatus, MealLeftovers } from '@life-portal/shared-types';
import { api, NetworkError } from '../lib/api';
import { useApi } from '../lib/hooks';
import { todayLocal } from '../lib/local-day';
import { mealPhotoBase64 } from '../lib/media';
import { PROVIDER_NAME, giveMealGuessConsent, hasMealGuessConsent } from '../lib/meal-guess';
import { foodWrites, isUnsaved } from '../lib/nutrition-offline';
import { MEAL_PHOTO_NOTE } from './meal-guess-review';
import { Input, Modal } from './ui';

/**
 * LP-60: "Add what's left". A meal logged from a photo can be corrected with a photo of what is
 * left: the AI estimates it per food, the amounts eaten drop by it, and nothing changes until the
 * person saves. Offered only on the meal's own row of foods logged from a photo, never asked for.
 * Free for the person (a follow-up), like answering the AI's questions.
 */
export function MealLeftoversButton({ entries }: { entries: MealEntry[] }) {
  const photoEntries = entries.filter((entry) => entry.note === MEAL_PHOTO_NOTE && !isUnsaved(entry));
  const status = useApi<MealGuessStatus>(photoEntries.length ? `/nutrition/meal-guess?today=${todayLocal()}` : null).data;
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'idle' | 'ask' | 'reading' | 'review'>('idle');
  const [file, setFile] = useState<File | null>(null);
  const [eaten, setEaten] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const provider = status?.provider;
  if (!photoEntries.length || !status?.enabled || !provider) return null;

  const read = async (photo: File) => {
    setState('reading');
    setError(null);
    try {
      const result = await api.post<MealLeftovers>(`/nutrition/meal-guess/leftovers?today=${todayLocal()}`, {
        photo: await mealPhotoBase64(photo),
        consent: true,
        items: photoEntries.map((entry) => ({ name: entry.facts.name, amount: entry.amount, unit: entry.unit })),
      });
      setEaten(photoEntries.map((entry, index) => String(Math.max(0, entry.amount - (result.left[index] ?? 0)))));
      setNote(result.note ?? null);
      setState('review');
    } catch (caught) {
      setError(caught instanceof NetworkError ? 'Reading a photo needs a connection.' : caught instanceof Error ? caught.message : 'The photo could not be read.');
      setState('idle');
    }
  };

  return (
    <div className="px-2.5 pb-2 sm:px-4">
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = '';
          if (!chosen) return;
          if (hasMealGuessConsent(provider)) void read(chosen);
          else {
            setFile(chosen);
            setState('ask');
          }
        }}
      />
      <button type="button" className="inline-flex items-center gap-1.5 text-xs font-medium text-accent" disabled={state === 'reading'} onClick={() => input.current?.click()}>
        <Camera size={14} aria-hidden />
        {state === 'reading' ? 'Reading what’s left…' : 'Add what’s left'}
      </button>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}

      <Modal
        open={state === 'ask'}
        onClose={() => setState('idle')}
        title="Read what’s left with AI?"
        submitLabel="Read it"
        onSubmit={() => {
          giveMealGuessConsent(provider);
          if (file) void read(file);
        }}
      >
        <p className="text-sm text-ink-muted">The photo is sent to {PROVIDER_NAME[provider]} with the names and amounts of these foods. Nothing else about you is sent, and the photo is not kept.</p>
      </Modal>

      <Modal
        open={state === 'review'}
        onClose={() => setState('idle')}
        title="What you ate"
        submitLabel="Save amounts"
        pending={saving}
        onSubmit={() => {
          setSaving(true);
          void (async () => {
            for (const [index, entry] of photoEntries.entries()) {
              const amount = Math.round(Number(eaten[index]));
              if (Number.isFinite(amount) && amount >= 1 && amount !== entry.amount) await foodWrites.updateEntry(entry, { amount });
              else if (Number.isFinite(amount) && amount < 1) await foodWrites.removeEntry(entry);
            }
          })()
            .then(() => {
              setState('idle');
            })
            .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'The amounts could not be saved.'))
            .finally(() => setSaving(false));
        }}
      >
        <p className="text-xs text-ink-muted">Logged amount less what the AI sees left. Correct anything before saving; a food at 0 is removed.</p>
        {note && <p className="text-sm text-warning">{note}</p>}
        <ul className="space-y-2">
          {photoEntries.map((entry, index) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block truncate">{entry.facts.name}</span>
                <span className="block text-xs text-ink-faint">
                  logged {entry.amount} {entry.unit}
                </span>
              </span>
              <span className="flex w-28 shrink-0 items-center gap-1">
                <Input
                  inputMode="numeric"
                  aria-label={`Eaten of ${entry.facts.name}`}
                  value={eaten[index] ?? ''}
                  onChange={(event) => setEaten((list) => list.map((value, at) => (at === index ? event.target.value : value)))}
                />
                <span className="text-xs text-ink-faint">{entry.unit}</span>
              </span>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}

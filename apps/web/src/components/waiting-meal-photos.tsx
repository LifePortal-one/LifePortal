'use client';

import { useState } from 'react';
import { CloudOff, Sparkles } from 'lucide-react';
import type { MealGuess } from '@life-portal/shared-types';
import { diaryPublicationLabel } from '@life-portal/shared-domain';
import { useWaitingMealPhotos, type WaitingPhoto } from '../lib/meal-photo-queue';
import { MealGuessReview } from './meal-guess-review';

/**
 * LP-138: meal photos taken offline, on Food: waiting for a connection, or read and ready to
 * check and log. Nothing is logged until the person does it in the review, as with any photo.
 */
export function WaitingMealPhotos({ today }: { today: string }) {
  const { items, drop } = useWaitingMealPhotos();
  const [open, setOpen] = useState<{ item: WaitingPhoto; guess: MealGuess } | null>(null);
  if (!items.length) return null;
  return (
    <section className="card mb-5 space-y-3 p-4" aria-label="Meal photos to check">
      {items.map((item) => (
        <div key={item.id} className="flex flex-wrap items-center gap-3">
          {/* LP-436: on a phone the buttons go under the text, so the meal and day are never cut off. */}
          <div className="flex min-w-[13rem] flex-1 items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- the phone's own thumbnail. */}
            <img src={`data:image/jpeg;base64,${item.thumb}`} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
            <div className="min-w-0 flex-1 text-sm">
              {item.guess ? (
                <p className="flex items-center gap-1 font-medium">
                  <Sparkles size={14} className="shrink-0 text-accent" aria-hidden /> Your photo is read
                </p>
              ) : item.problem ? (
                <p className="font-medium">Could not be read</p>
              ) : (
                <p className="flex items-center gap-1 font-medium">
                  <CloudOff size={14} className="shrink-0 text-ink-muted" aria-hidden /> Waiting for a connection
                </p>
              )}
              <p className="text-xs text-ink-muted">{item.problem ?? diaryPublicationLabel(item.day, item.slot)}</p>
            </div>
          </div>
          <div className="ml-auto flex shrink-0 gap-3">
            {item.guess && (
              <button type="button" className="btn-primary shrink-0" onClick={() => setOpen({ item, guess: item.guess! })}>
                Check
              </button>
            )}
            <button type="button" className="btn-ghost shrink-0" onClick={() => void drop(item.id)}>
              Discard
            </button>
          </div>
        </div>
      ))}
      {open && (
        <MealGuessReview
          guess={open.guess}
          photo={open.item.photo}
          onGuess={(guess) => setOpen({ ...open, guess })}
          photoUrl={`data:image/jpeg;base64,${open.item.photo}`}
          day={open.item.day}
          today={today}
          slot={open.item.slot}
          onClose={() => setOpen(null)}
          onLogged={() => {
            void drop(open.item.id);
            setOpen(null);
          }}
        />
      )}
    </section>
  );
}

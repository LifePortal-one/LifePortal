'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { SpendCategory } from '@life-portal/shared-types';
import { Input } from '../ui';

export type Picked = { categoryId: string } | { newCategory: string };

/** Every category as a button, and a new one typed in place (LP-615). */
export function CategoryPicker({ categories, current, disabled, onPick }: { categories: readonly SpendCategory[]; current?: string; disabled?: boolean; onPick: (picked: Picked) => void }) {
  const [naming, setNaming] = useState(categories.length === 0);
  const [name, setName] = useState('');
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {categories.map((category) => (
          <button key={category.id} type="button" aria-pressed={current === category.id} disabled={disabled} className={clsx('min-h-11 rounded-full border px-3.5 text-sm font-semibold', current === category.id ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink')} onClick={() => onPick({ categoryId: category.id })}>
            {category.name}
          </button>
        ))}
        {!naming && <button type="button" disabled={disabled} className="min-h-11 rounded-full border border-dashed border-border px-3.5 text-sm font-semibold text-accent" onClick={() => setNaming(true)}>+ New category</button>}
      </div>
      {naming && (
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (name.trim()) onPick({ newCategory: name.trim() }); }}>
          <Input autoFocus={categories.length > 0} aria-label="New category" maxLength={60} placeholder="Gifts" value={name} onChange={(event) => setName(event.target.value)} />
          <button type="submit" className="btn-primary min-h-11 shrink-0" disabled={disabled || !name.trim()}>Add</button>
        </form>
      )}
    </div>
  );
}

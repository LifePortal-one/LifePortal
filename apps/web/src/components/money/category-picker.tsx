'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { SpendCategory } from '@life-portal/shared-types';
import { categoryTree } from '@life-portal/shared-domain';
import { Input, Select } from '../ui';
import { NewGroup } from './new-group';

export type Picked = { categoryId: string } | { newCategory: string; groupId?: string };

/**
 * Every category as a button, and a new one typed in place (LP-615). A group is a box with its own
 * name first, which can be picked too (LP-617). `without` are not offered.
 */
export function CategoryPicker({ categories, without = [], current, disabled, onPick }: { categories: readonly SpendCategory[]; without?: readonly string[]; current?: string; disabled?: boolean; onPick: (picked: Picked) => void }) {
  const [naming, setNaming] = useState(categories.length === 0);
  const [grouping, setGrouping] = useState(false);
  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState('');
  const tree = categoryTree(categories);
  const button = (category: SpendCategory, group = false) => (
    <button key={category.id} type="button" aria-pressed={current === category.id} disabled={disabled} className={clsx('min-h-11 rounded-full border px-3.5 text-sm', group ? 'font-bold' : 'font-semibold', current === category.id ? 'border-accent-solid bg-accent-solid text-on-accent' : group ? 'border-transparent text-ink' : 'border-border bg-surface-raised text-ink')} onClick={() => onPick({ categoryId: category.id })}>
      {category.name}
    </button>
  );
  const offered = (category: SpendCategory) => !without.includes(category.id);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {tree.filter(({ category, inside }) => !inside.length && offered(category)).map(({ category }) => button(category))}
        {tree.filter(({ inside }) => inside.some(offered)).map(({ category, inside }) => (
          <div key={category.id} role="group" aria-label={category.name} className="flex w-full flex-wrap items-center gap-2 rounded-2xl border border-border p-2">
            {offered(category) ? button(category, true) : <p className="px-3.5 text-sm font-bold text-ink-muted">{category.name}</p>}
            {inside.filter(offered).map((each) => button(each))}
          </div>
        ))}
        {tree.filter(({ category, inside }) => inside.length > 0 && !inside.some(offered) && offered(category)).map(({ category }) => button(category))}
        {!naming && <button type="button" disabled={disabled} className="min-h-11 rounded-full border border-dashed border-border px-3.5 text-sm font-semibold text-accent" onClick={() => setNaming(true)}>+ New category</button>}
        {!grouping && categories.length > 0 && <button type="button" disabled={disabled} className="min-h-11 rounded-full border border-dashed border-border px-3.5 text-sm font-semibold text-accent" onClick={() => setGrouping(true)}>+ New group</button>}
      </div>
      {grouping && <NewGroup categories={categories} onDone={() => setGrouping(false)} />}
      {naming && (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (name.trim()) onPick({ newCategory: name.trim(), ...(groupId ? { groupId } : {}) }); }}>
          <div className="flex gap-2">
            <Input autoFocus={categories.length > 0} aria-label="New category" maxLength={60} placeholder="Gifts" value={name} onChange={(event) => setName(event.target.value)} />
            <button type="submit" className="btn-primary min-h-11 shrink-0" disabled={disabled || !name.trim()}>Add</button>
          </div>
          {tree.length > 0 && <GroupSelect label="Where the new category goes" categories={categories} value={groupId} onChange={setGroupId} />}
        </form>
      )}
    </div>
  );
}

/** Any category that is in no group can hold others. */
export function GroupSelect({ label, categories, value, onChange, self }: { label: string; categories: readonly SpendCategory[]; value: string; onChange: (groupId: string) => void; self?: string }) {
  return (
    <Select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">On its own</option>
      {categoryTree(categories).filter(({ category }) => category.id !== self).map(({ category }) => <option key={category.id} value={category.id}>Inside {category.name}</option>)}
    </Select>
  );
}

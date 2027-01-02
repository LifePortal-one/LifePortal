'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { SpendCategory, SpendProject } from '@life-portal/shared-types';
import { categoryTree } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import { ErrorNote, Input } from '../ui';
import { refreshMoney } from './parts';

type One = { id: string; name: string };

/** LP-618: a group of categories, made in one step. */
export const NewGroup = ({ categories, onDone }: { categories: readonly SpendCategory[]; onDone: () => void }) => (
  <GroupMaker loose={categoryTree(categories).filter((each) => !each.inside.length).map((each) => each.category)} example="Car" onDone={onDone}
    onMake={async (name, inside) => {
      const { id } = await api.post<SpendCategory>('/spending/categories', { name });
      for (const each of inside) if (each !== id) await api.patch(`/spending/categories/${each}`, { groupId: id });
    }} />
);

/** LP-626: a group of names, such as Friends. */
export const NewNameGroup = ({ projects, onDone }: { projects: readonly SpendProject[]; onDone: () => void }) => (
  <GroupMaker loose={projects.filter((each) => !each.group && !each.groupId)} example="Friends" onDone={onDone}
    onMake={async (name, inside) => {
      const { id } = await api.post<SpendProject>('/spending/projects', { name, group: true });
      for (const each of inside) if (each !== id) await api.patch(`/spending/projects/${each}`, { groupId: id });
    }} />
);

/** Its name, and what goes in it. */
function GroupMaker({ loose: all, example, onMake, onDone }: { loose: readonly One[]; example: string; onMake: (name: string, inside: string[]) => Promise<void>; onDone: () => void }) {
  const [name, setName] = useState('');
  const [inside, setInside] = useState<string[]>([]);
  const { run, pending, error } = useAction();
  const loose = all.filter((each) => each.name.toLowerCase() !== name.trim().toLowerCase());
  const make = async () => { await onMake(name, inside); await refreshMoney(); };
  return (
    <form className="space-y-3 rounded-2xl border border-border p-3" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (name.trim()) void run(make, { revalidate: false }).then((ok) => ok && onDone()); }}>
      <p className="text-[15px] font-semibold">New group</p>
      <Input autoFocus aria-label="Name of the group" maxLength={40} placeholder={example} value={name} onChange={(event) => setName(event.target.value)} />
      {loose.length > 0 && (
        <>
          <p className="text-sm">Tap what goes in it. You can add more later.</p>
          <div className="flex flex-wrap gap-2">
            {loose.map((each) => {
              const on = inside.includes(each.id);
              return <button key={each.id} type="button" aria-pressed={on} className={clsx('min-h-11 rounded-full border px-3.5 text-sm font-semibold', on ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink')} onClick={() => setInside((old) => (on ? old.filter((id) => id !== each.id) : [...old, each.id]))}>{on ? '✓ ' : ''}{each.name}</button>;
            })}
          </div>
        </>
      )}
      {error && <ErrorNote message={error} />}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-ghost min-h-11" onClick={onDone}>Cancel</button>
        <button type="submit" className="btn-primary min-h-11" disabled={pending || !name.trim()}>Make the group</button>
      </div>
    </form>
  );
}

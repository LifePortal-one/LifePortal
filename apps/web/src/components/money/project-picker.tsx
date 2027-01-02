'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { SpendProject } from '@life-portal/shared-types';
import { categoryPath, categoryTree } from '@life-portal/shared-domain';
import { Input, Select } from '../ui';

export const ME = 'Me';
export const WHO_HINT = 'A person, a car, an app, a trip';

export type PickedProject = { projectId: string } | { newProject: string; groupId?: string } | { none: true };

/**
 * Who or what a payment is for, across categories (LP-618, LP-622): a person, a car, an app. `current`: an
 * id, or `''` for the person themself, which every payment is unless they say otherwise.
 */
export function ProjectPicker({ projects, current, disabled, canBeNone = true, onPick }: { projects: readonly SpendProject[]; current?: string; disabled?: boolean; canBeNone?: boolean; onPick: (picked: PickedProject) => void }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState('');
  const tree = categoryTree(projects);
  const isGroup = (each: (typeof tree)[number]) => each.category.group || each.inside.length > 0;
  const add = () => {
    const clean = name.trim();
    if (disabled || !clean) return;
    onPick(canBeNone && clean.toLowerCase() === ME.toLowerCase() ? { none: true } : { newProject: clean, ...(groupId ? { groupId } : {}) });
    setNaming(false);
    setName('');
  };
  const chip = (key: string, label: string, pick: PickedProject, group = false) => (
    <button key={key} type="button" aria-pressed={current === key} disabled={disabled} className={clsx('min-h-11 rounded-full border px-3.5 text-sm', group ? 'font-bold' : 'font-semibold', current === key ? 'border-accent-solid bg-accent-solid text-on-accent' : group ? 'border-transparent text-ink' : 'border-border bg-surface-raised text-ink')} onClick={() => onPick(pick)}>{label}</button>
  );
  return (
    <div className="space-y-2" role="group" aria-label="Who or what it is for">
      <div className="flex flex-wrap gap-2">
        {canBeNone && chip('', ME, { none: true })}
        {tree.filter((each) => !isGroup(each)).map(({ category: each }) => chip(each.id, each.name, { projectId: each.id }))}
        {tree.filter(isGroup).map(({ category: each, inside }) => (
          <div key={each.id} role="group" aria-label={each.name} className="flex w-full flex-wrap items-center gap-2 rounded-2xl border border-border p-2">
            {chip(each.id, each.name, { projectId: each.id }, true)}
            {inside.map((one) => chip(one.id, one.name, { projectId: one.id }))}
          </div>
        ))}
        {!naming && <button type="button" disabled={disabled} className="min-h-11 rounded-full border border-dashed border-border px-3.5 text-sm font-semibold text-accent" onClick={() => setNaming(true)}>+ Add a name</button>}
      </div>
      {naming && (
        // Not a form: this is shown inside dialogs that are one.
        <div className="flex gap-2">
          <Input autoFocus aria-label="New name" maxLength={40} placeholder={WHO_HINT} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
          <button type="button" className="btn-primary min-h-11 shrink-0" disabled={disabled || !name.trim()} onClick={add}>Add</button>
        </div>
      )}
      {naming && <NameGroupSelect label="Where the new name goes" projects={projects} value={groupId} onChange={setGroupId} />}
    </div>
  );
}

/** LP-626: the group a name is in. Nothing while there are no groups. */
export function NameGroupSelect({ label, projects, value, onChange }: { label: string; projects: readonly SpendProject[]; value: string; onChange: (groupId: string) => void }) {
  const groups = projects.filter((each) => each.group);
  if (!groups.length) return null;
  return (
    <Select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">In no group</option>
      {groups.map((each) => <option key={each.id} value={each.id}>In {each.name}</option>)}
    </Select>
  );
}

export function ProjectSelect({ label, projects, value, none, me, onChange }: { label: string; me?: boolean; projects: readonly SpendProject[]; value: string; none: string; onChange: (projectId: string) => void }) {
  return (
    <Select aria-label={label} value={(me && value === 'none') || projects.some((each) => each.id === value) ? value : ''} onChange={(event) => onChange(event.target.value)}>
      <option value="">{none}</option>
      {me && <option value="none">{ME}</option>}
      {categoryTree(projects).flatMap(({ category, inside }) => [category, ...inside]).map((each) => <option key={each.id} value={each.id}>{categoryPath(projects, each.id)}</option>)}
    </Select>
  );
}

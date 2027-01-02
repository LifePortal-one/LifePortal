'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { SpendProject } from '@life-portal/shared-types';
import { Input, Select } from '../ui';

export const ME = 'Me';
export const WHO_HINT = 'A person, a car, an app, a trip';

export type PickedProject = { projectId: string } | { newProject: string } | { none: true };

/**
 * Who or what a payment is for, across categories (LP-618, LP-622): a person, a car, an app. `current`: an
 * id, or `''` for the person themself, which every payment is unless they say otherwise.
 */
export function ProjectPicker({ projects, current, disabled, canBeNone = true, onPick }: { projects: readonly SpendProject[]; current?: string; disabled?: boolean; canBeNone?: boolean; onPick: (picked: PickedProject) => void }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const add = () => {
    const clean = name.trim();
    if (disabled || !clean) return;
    onPick(canBeNone && clean.toLowerCase() === ME.toLowerCase() ? { none: true } : { newProject: clean });
    setNaming(false);
    setName('');
  };
  const chip = (key: string, label: string, pick: PickedProject) => (
    <button key={key} type="button" aria-pressed={current === key} disabled={disabled} className={clsx('min-h-11 rounded-full border px-3.5 text-sm font-semibold', current === key ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink')} onClick={() => onPick(pick)}>{label}</button>
  );
  return (
    <div className="space-y-2" role="group" aria-label="Who or what it is for">
      <div className="flex flex-wrap gap-2">
        {canBeNone && chip('', ME, { none: true })}
        {projects.map((project) => chip(project.id, project.name, { projectId: project.id }))}
        {!naming && <button type="button" disabled={disabled} className="min-h-11 rounded-full border border-dashed border-border px-3.5 text-sm font-semibold text-accent" onClick={() => setNaming(true)}>+ Add a name</button>}
      </div>
      {naming && (
        // Not a form: this is shown inside dialogs that are one.
        <div className="flex gap-2">
          <Input autoFocus aria-label="New name" maxLength={40} placeholder={WHO_HINT} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
          <button type="button" className="btn-primary min-h-11 shrink-0" disabled={disabled || !name.trim()} onClick={add}>Add</button>
        </div>
      )}
    </div>
  );
}

export function ProjectSelect({ label, projects, value, none, me, onChange }: { label: string; me?: boolean; projects: readonly SpendProject[]; value: string; none: string; onChange: (projectId: string) => void }) {
  return (
    <Select aria-label={label} value={(me && value === 'none') || projects.some((each) => each.id === value) ? value : ''} onChange={(event) => onChange(event.target.value)}>
      <option value="">{none}</option>
      {me && <option value="none">{ME}</option>}
      {projects.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
    </Select>
  );
}

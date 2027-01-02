'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { SpendProject } from '@life-portal/shared-types';
import { Input, Select } from '../ui';

export type PickedProject = { projectId: string } | { newProject: string } | { none: true };

/** LP-618: what a payment is for, across categories. `current`: an id, or `''` for none. */
export function ProjectPicker({ projects, current, disabled, canBeNone = true, onPick }: { projects: readonly SpendProject[]; current?: string; disabled?: boolean; canBeNone?: boolean; onPick: (picked: PickedProject) => void }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const add = () => {
    if (disabled || !name.trim()) return;
    onPick({ newProject: name.trim() });
    setNaming(false);
    setName('');
  };
  const chip = (key: string, label: string, pick: PickedProject) => (
    <button key={key} type="button" aria-pressed={current === key} disabled={disabled} className={clsx('min-h-11 rounded-full border px-3.5 text-sm font-semibold', current === key ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink')} onClick={() => onPick(pick)}>{label}</button>
  );
  return (
    <div className="space-y-2" role="group" aria-label="Project">
      <div className="flex flex-wrap gap-2">
        {canBeNone && projects.length > 0 && chip('', 'No project', { none: true })}
        {projects.map((project) => chip(project.id, project.name, { projectId: project.id }))}
        {!naming && <button type="button" disabled={disabled} className="min-h-11 rounded-full border border-dashed border-border px-3.5 text-sm font-semibold text-accent" onClick={() => setNaming(true)}>+ New project</button>}
      </div>
      {naming && (
        // Not a form: this is shown inside dialogs that are one.
        <div className="flex gap-2">
          <Input autoFocus aria-label="New project" maxLength={40} placeholder="An app, a car, a trip, a person" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
          <button type="button" className="btn-primary min-h-11 shrink-0" disabled={disabled || !name.trim()} onClick={add}>Add</button>
        </div>
      )}
    </div>
  );
}

export function ProjectSelect({ label, projects, value, none, onChange }: { label: string; projects: readonly SpendProject[]; value: string; none: string; onChange: (projectId: string) => void }) {
  return (
    <Select aria-label={label} value={projects.some((each) => each.id === value) ? value : ''} onChange={(event) => onChange(event.target.value)}>
      <option value="">{none}</option>
      {projects.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
    </Select>
  );
}

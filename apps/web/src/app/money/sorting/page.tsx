'use client';

import { useRef, useState } from 'react';
import type { Expense, MoneyOverview, SortAnswerInput, SortGroup, SortingCategory, SortingProject, SortingView, SpendCategory, SpendPayment, SpendProject } from '@life-portal/shared-types';
import { ASK_DAYS, categoryPath, categoryTree, formatCents, formatDay, lineKind } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { AnswerSheet } from '../../../components/money/answer-sheet';
import { CategoryPicker, GroupSelect, type Picked } from '../../../components/money/category-picker';
import { NewGroup, NewNameGroup } from '../../../components/money/new-group';
import { ME, NameGroupSelect, ProjectPicker, ProjectSelect, WHO_HINT, type PickedProject } from '../../../components/money/project-picker';
import { CategorySheet, saidBy, sortedAs, useFiled } from '../../../components/money/category-sheet';
import { BankMessage, Card, Divider, Fill, Line, MONEY_FILL, Note, refreshMoney, useToday, whole } from '../../../components/money/parts';
import { ErrorNote, Field, Input, Modal, Select, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';

export default function SortingPage() {
  return (
    <AppShell>
      <PageHeader title="Sort my payments" />
      <Sorting />
    </AppShell>
  );
}

/** LP-615: the AI looks at every shop, asks about what it is unsure of, and each answer covers every payment there. */
function Sorting() {
  const today = useToday();
  const view = useApi<SortingView>(today ? `/spending/sorting?today=${today}` : null, { refreshInterval: (latest) => (latest?.working ? 2000 : 0) });
  const [skipped, setSkipped] = useState<string[]>([]);
  /** One of the older ones they do remember, asked about like the rest. */
  const [remembered, setRemembered] = useState<SortGroup | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState<{ key: string; name: string } | null>(null);
  const [choosing, setChoosing] = useState<SortGroup | null>(null);
  const [single, setSingle] = useState<SpendPayment | null>(null);
  /** A transfer that was no spending: to a debt, savings or stocks. */
  const [moving, setMoving] = useState<SpendPayment | null>(null);
  const money = useApi<MoneyOverview>(moving && today ? `/money?today=${today}` : null);
  const [grouping, setGrouping] = useState(false);
  const [groupingNames, setGroupingNames] = useState(false);
  const [project, setProject] = useState<SortingProject | 'new' | null>(null);
  const filedAs = useFiled();
  const [category, setCategory] = useState<SortingCategory | 'new' | null>(null);
  const { run, pending, error } = useAction();
  const data = view.data;
  if (view.error) return <ErrorNote message={(view.error as Error).message} />;
  if (!data || !today) return <Spinner label="Looking at your payments…" />;

  const show = (cents: number) => whole(cents, data.currency);
  const nameOf = (id?: string) => categoryPath(data.categories, id);
  /** The answer is the new view; the other Money screens read theirs again when opened. */
  const send = (work: () => Promise<SortingView>) =>
    run(async () => {
      await view.mutate(await work(), { revalidate: false });
      void refreshMoney();
    }, { revalidate: false });
  const answer = (answers: SortAnswerInput[]) => send(() => api.put<SortingView>(`/spending/sorting/answers?today=${today}`, { answers }));
  const forProject = (group: SortGroup, picked: PickedProject) => void send(() => api.put<SortingView>(`/spending/sorting/projects?today=${today}`, { key: group.key, ...picked }));
  const projectOf = (id?: string) => data.projects.find((each) => each.id === id)?.name;
  const say = async (group: SortGroup, given: Omit<SortAnswerInput, 'key'>) => {
    if (!(await answer([{ key: group.key, ...given }]))) return;
    setLast({ key: group.key, name: group.name });
    setChoosing(null);
  };

  const asked = [...data.questions.filter((each) => !skipped.includes(each.key)), ...data.questions.filter((each) => skipped.includes(each.key))];
  // A server one version older does not send them.
  const older = data.older ?? [];
  const group = older.find((each) => remembered && each.key === remembered.key && each.last === remembered.last) ?? asked[0];
  const sure = new Map<string, SortGroup[]>();
  for (const each of data.sure) if (each.guess?.categoryId) sure.set(each.guess.categoryId, [...(sure.get(each.guess.categoryId) ?? []), each]);
  const byMoney = [...sure].map(([id, groups]) => ({ id, groups, cents: groups.reduce((sum, each) => sum + each.cents, 0) })).sort((a, b) => b.cents - a.cents);
  const agree = (groups: SortGroup[]) => void answer(groups.map((each) => ({ key: each.key, categoryId: each.guess?.categoryId })));
  const left = data.shops - data.looked;
  const tree = categoryTree(data.categories).map((each) => ({ ...each, cents: [each.category, ...each.inside].reduce((sum, one) => sum + one.cents, 0) })).sort((a, b) => b.cents - a.cents);

  return (
    <div className="space-y-3">
      {data.available && !data.allowed && (
        <Card title="Let the AI sort your payments">
          <p className="text-[15px]">It looks at every shop you ever paid, puts each in a category, makes new categories where yours do not fit, and asks you only about what it is not sure of.</p>
          <Note>What goes to Anthropic: each shop’s name, how often, when and how much you paid there, your categories and bills by name, the names you gave for who or what payments are for, and what you already said. Never your name, cards, bank texts, balances, or who a transfer was with. After this, each new shop is looked at as its payment arrives. You can stop it here.</Note>
          <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => void send(() => api.put<SortingView>(`/spending/sorting/allowed?today=${today}`, { allowed: true }))}>Sort all my payments</button>
        </Card>
      )}
      {!data.available && <Note>The server has no Anthropic key, so nothing is guessed. You can still sort by hand.</Note>}
      {data.working && (
        <Card title="The AI is looking" aside={`${data.looked} of ${data.shops} shops`}>
          <Fill ratio={data.shops ? data.looked / data.shops : 0} fill={MONEY_FILL.life} label="Shops looked at" />
          <Note>You can leave this page; it goes on.</Note>
        </Card>
      )}
      {error && <ErrorNote message={error} />}
      {data.problem && !data.working && <ErrorNote message={data.problem} />}
      {data.allowed && !data.working && left > 0 && <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => void send(() => api.post<SortingView>(`/spending/sorting/again?today=${today}`, {}))}>Look at the {left} {left === 1 ? 'shop' : 'shops'} left</button>}

      {data.apart.map((each) => (
        <Card key={each.categoryId} title="Two things in one name?">
          <p className="text-[15px]">“{nameOf(each.categoryId)}” could be <strong>{each.name}</strong>, for <strong>{each.project}</strong>. Then you see {each.project} across everything, and {each.name} on its own. Its payments come along.</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-primary min-h-11" disabled={pending} onClick={() => void send(() => api.put<SortingView>(`/spending/sorting/apart?today=${today}`, { categoryId: each.categoryId, apart: true }))}>Yes, take it apart</button>
            <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => void send(() => api.put<SortingView>(`/spending/sorting/apart?today=${today}`, { categoryId: each.categoryId, apart: false }))}>Leave it</button>
          </div>
        </Card>
      ))}
      {data.unplaced.length > 0 && (
        <Card title="Who or what are these for?">
          <Note>You pay this shop for more than one of your names, and these amounts are new.</Note>
          {data.unplaced.map((each) => <button key={each.id} type="button" className="block min-h-11 w-full" onClick={() => setSingle(each)}><Line name={each.merchant} sub={[formatDay(each.day), filedAs(each)].filter(Boolean).join(' · ')} amount={formatCents(each.amountCents, each.currency)} /></button>)}
        </Card>
      )}
      {data.joins.map((join) => (
        <Card key={join.of.join()} title={join.group ? 'Put these in one group?' : 'Are these the same?'}>
          <p className="text-[15px]">{join.of.map(nameOf).filter(Boolean).join(', ')}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-primary min-h-11" disabled={pending} onClick={() => void send(() => api.put<SortingView>(`/spending/sorting/joins?today=${today}`, { of: join.of, join: true, group: join.group }))}>{join.group ? `Yes, in ${join.name}` : `Yes, call it ${join.name}`}</button>
            <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => void send(() => api.put<SortingView>(`/spending/sorting/joins?today=${today}`, { of: join.of, join: false, group: join.group }))}>{join.group ? 'Leave them' : 'Keep them apart'}</button>
          </div>
        </Card>
      ))}

      {last && (
        <p className="flex items-center justify-between gap-3 text-sm text-ink-muted" role="status">
          <span className="min-w-0 break-words">Done: {last.name}</span>
          <button type="button" className="min-h-11 shrink-0 font-semibold text-accent" disabled={pending} onClick={() => void answer([{ key: last.key, clear: true }]).then((ok) => { if (ok) setLast(null); })}>Undo</button>
        </p>
      )}
      <div ref={top} className="scroll-mt-28">
      {group ? (
        <Ask key={`${group.key}-${group.last}`} group={group} left={data.questions.length} show={show} categories={data.categories} projects={data.projects} pending={pending} onProject={(picked) => forProject(group, picked)} onSay={(given) => void say(group, given)} onMove={setMoving} onOpen={setSingle} old={older.includes(group)} onSkip={() => older.includes(group) ? setRemembered(null) : setSkipped((old) => [...old.filter((key) => key !== group.key), group.key])} />
      ) : !data.working && data.shops > 0 && <Card><Note>Nothing to ask. {data.sure.length > 0 ? 'Below is what the AI is sure of.' : 'Everything is sorted.'}</Note></Card>}
      </div>

      {byMoney.length > 0 && (
        <Card title="The AI is sure of these" aside={`${data.sure.length}`}>
          <Note>They already count. Agreeing teaches it; tap a name to change one.</Note>
          {byMoney.map(({ id, groups, cents }) => (
            <details key={id} className="border-t border-border pt-2">
              <summary className="min-h-11 cursor-pointer list-none">
                <Line fill={MONEY_FILL.life} name={nameOf(id)} sub={groups.slice(0, 3).map((each) => each.name).join(', ') + (groups.length > 3 ? ` and ${groups.length - 3} more` : '')} amount={show(cents)} />
              </summary>
              <div className="space-y-2 py-2">
                {groups.map((each) => (
                  <button key={each.key} type="button" className="block min-h-11 w-full" onClick={() => setChoosing(each)}>
                    <Line name={each.name} sub={`${times(each)} · ${each.guess?.confidence}% sure`} amount={show(each.cents)} />
                  </button>
                ))}
                <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => agree(groups)}>Yes, all {nameOf(id)}</button>
              </div>
            </details>
          ))}
          <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => agree(data.sure)}>Agree with all {data.sure.length}</button>
        </Card>
      )}

      <Card title="Your categories and groups" aside={`${data.categories.length}`}>
        <Note>Tap one to rename it, put it in a group, or remove it.</Note>
        {tree.map(({ category: each, inside, cents }) => (
          <div key={each.id} className="space-y-3">
            <Divider />
            <button type="button" className="block min-h-11 w-full" onClick={() => setCategory(each)}>
              <Line name={each.name} sub={inside.length ? `Group, ${inside.length} inside` : about(each)} amount={show(cents)} />
            </button>
            {inside.length > 0 && (
              <div className="space-y-2 border-l-2 border-border pl-3">
                {inside.map((one) => <button key={one.id} type="button" className="block min-h-11 w-full" onClick={() => setCategory(one)}><Line name={one.name} sub={about(one)} amount={show(one.cents)} /></button>)}
              </div>
            )}
          </div>
        ))}
        {grouping ? <NewGroup categories={data.categories} onDone={() => setGrouping(false)} /> : (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost min-h-11" onClick={() => setGrouping(true)}>+ New group</button>
            <button type="button" className="btn-ghost min-h-11" onClick={() => setCategory('new')}>+ New category</button>
          </div>
        )}
      </Card>

      <Card title="Who and what it’s for">
        <Note>Every payment is for you, unless you say it was for someone or something else: a person, a car, an app, a trip. Groups, such as Friends, add theirs up.</Note>
        {/* A server one version older does not send it. */}
        {data.me && <><Divider /><Line name={ME} sub={`${data.me.count} ${data.me.count === 1 ? 'payment' : 'payments'}`} amount={show(data.me.cents)} /></>}
        {categoryTree(data.projects).map(({ category: each, inside }) => (
          <div key={each.id} className="space-y-3">
            <Divider />
            <button type="button" className="block min-h-11 w-full" onClick={() => setProject(each)}>
              <Line name={each.name} sub={each.group ? `Group, ${inside.length || 'nothing'} inside` : counted(each.count)} amount={show(inside.reduce((sum, one) => sum + one.cents, each.cents))} />
            </button>
            {inside.length > 0 && (
              <div className="space-y-2 border-l-2 border-border pl-3">
                {inside.map((one) => <button key={one.id} type="button" className="block min-h-11 w-full" onClick={() => setProject(one)}><Line name={one.name} sub={counted(one.count)} amount={show(one.cents)} /></button>)}
                {each.count > 0 && <Line name={`${each.name}, all together`} sub={counted(each.count)} amount={show(each.cents)} />}
              </div>
            )}
          </div>
        ))}
        {groupingNames ? <NewNameGroup projects={data.projects} onDone={() => setGroupingNames(false)} /> : (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost min-h-11" aria-label="New group of names" onClick={() => setGroupingNames(true)}>+ New group</button>
            <button type="button" className="btn-ghost min-h-11" onClick={() => setProject('new')}>+ Add a name</button>
          </div>
        )}
      </Card>

      {older.length > 0 && (
        <details className="card p-4">
          <summary className="min-h-11 cursor-pointer text-[15px] font-semibold">Older ones, not asked about ({older.length})</summary>
          <div className="space-y-2 pt-2">
            <Note>Transfers and cash from more than {ASK_DAYS} days ago. They count as not explained, never as spending. Tap one if you remember it.</Note>
            {older.map((each) => (
              <button key={`${each.key}-${each.last}`} type="button" className="block min-h-11 w-full" onClick={() => { setRemembered(each); top.current?.scrollIntoView({ block: 'start' }); }}>
                <Line name={each.name} sub={`${formatDay(each.last)}${each.count > 1 ? ` · ${times(each)}` : ''}`} amount={show(each.cents)} />
              </button>
            ))}
          </div>
        </details>
      )}
      {data.answered.length > 0 && (
        <details className="card p-4">
          <summary className="min-h-11 cursor-pointer text-[15px] font-semibold">What you said ({data.answered.length})</summary>
          <div className="space-y-2 pt-2">
            {data.answered.map((each) => (
              <button key={`${each.key}-${each.last}`} type="button" className="block min-h-11 w-full" onClick={() => setChoosing(each)}>
                <Line name={each.name} sub={each.answer?.notSpending ? 'Not spending' : each.answer?.differs ? 'Differs each time' : [nameOf(each.answer?.categoryId), projectOf(each.project?.all?.projectId)].filter(Boolean).join(' for ')} amount={show(each.cents)} />
              </button>
            ))}
          </div>
        </details>
      )}
      {data.allowed && !data.working && data.answered.length > 0 && data.shops > 0 && <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void send(() => api.post<SortingView>(`/spending/sorting/again?today=${today}`, {}))}>Look again with my answers</button>}
      {data.allowed && <button type="button" className="min-h-11 w-full text-sm text-ink-muted underline" disabled={pending} onClick={() => void send(() => api.put<SortingView>(`/spending/sorting/allowed?today=${today}`, { allowed: false }))}>Stop sorting with AI</button>}

      {choosing && (
        <Modal open onClose={() => setChoosing(null)} title={choosing.name} error={error}>
          <Note>{times(choosing)}, {show(choosing.cents)} in all. Your answer is for all of them.</Note>
          <CategoryPicker categories={data.categories} current={choosing.answer?.categoryId ?? choosing.guess?.categoryId} disabled={pending} onPick={(picked) => void say(choosing, picked)} />
          {(choosing.kind === 'shop' || choosing.kind === 'person') && <ForProject group={choosing} projects={data.projects} pending={pending} onPick={(picked) => { forProject(choosing, picked); setChoosing(null); }} />}
          <Others group={choosing} pending={pending} onSay={(given) => void say(choosing, given)} />
          <Each group={choosing} categories={data.categories} onOpen={(payment) => { setChoosing(null); setSingle(payment); }} />
          {choosing.answer && <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void say(choosing, { clear: true })}>Take my answer back</button>}
        </Modal>
      )}
      {single && <CategorySheet payment={single} today={today} onClose={() => setSingle(null)} />}
      {moving && money.error && <ErrorNote message={(money.error as Error).message} />}
      {moving && money.data && <AnswerSheet payment={moving} overview={money.data} onClose={() => setMoving(null)} onSpending={() => { setSingle(moving); setMoving(null); }} />}
      {project && <ProjectForm project={project === 'new' ? undefined : project} all={data.projects} onClose={() => setProject(null)} />}
      {category && <CategoryForm category={category === 'new' ? undefined : category} all={data.categories} projects={data.projects} onClose={() => setCategory(null)} />}
    </div>
  );
}

const counted = (count: number) => `${count} ${count === 1 ? 'payment' : 'payments'}`;
const about = (category: SortingCategory) => `${category.count} ${category.count === 1 ? 'payment' : 'payments'}${category.lineIds?.length ? ' · pays a bill' : ''}`;

/** The payments one answer covers, to answer or split one of them alone. */
function Each({ group, categories, onOpen }: { group: SortGroup; categories: readonly SpendCategory[]; onOpen: (payment: SpendPayment) => void }) {
  const [open, setOpen] = useState(false);
  const { data, error } = useApi<SpendPayment[]>(open ? `/spending/payments?shop=${encodeURIComponent(group.key)}` : null);
  if (!open) return <button type="button" className="min-h-11 w-full text-sm text-accent" onClick={() => setOpen(true)}>{group.count > 1 ? `Answer or split one of the ${group.count}` : 'Only this one, or split it'}</button>;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return <Spinner label="Opening…" />;
  return (
    <div className="max-h-80 space-y-2 overflow-y-auto border-l-2 border-border pl-3">
      {data.map((payment) => <button key={payment.id} type="button" className="block min-h-11 w-full" onClick={() => onOpen(payment)}><Line name={formatDay(payment.day)} sub={[sortedAs(payment, categories), saidBy(payment)].filter(Boolean).join(' · ') || 'Not sorted'} amount={formatCents(payment.amountCents, payment.currency)} /></button>)}
    </div>
  );
}

const times = (group: SortGroup) => `${group.count} ${group.count === 1 ? 'payment' : 'payments'}`;

function Others({ group, pending, onSay }: { group: SortGroup; pending: boolean; onSay: (given: Omit<SortAnswerInput, 'key'>) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {group.count > 1 && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => onSay({ differs: true })}>Differs each time</button>}
      <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => onSay({ notSpending: true })}>Not spending</button>
    </div>
  );
}

function ForProject({ group, projects, pending, onPick }: { group: SortGroup; projects: readonly SpendProject[]; pending: boolean; onPick: (picked: PickedProject) => void }) {
  const current = group.project?.all ? (group.project.all.projectId ?? '') : (group.guess?.projectId ?? (group.project?.sums?.length ? undefined : ''));
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Who or what is it for?{current && !group.project?.all ? ' The AI thinks so.' : ''}</p>
      <ProjectPicker projects={projects} current={current} disabled={pending} onPick={onPick} />
    </div>
  );
}

function ProjectForm({ project, all, onClose }: { project?: SortingProject; all: readonly SortingProject[]; onClose: () => void }) {
  const [name, setName] = useState(project?.name ?? '');
  const [groupId, setGroupId] = useState(project?.groupId ?? '');
  const held = all.filter((each) => project && each.groupId === project.id).map((each) => each.id);
  const [inside, setInside] = useState(held);
  const candidates = project?.group ? [...all.filter((each) => held.includes(each.id)), ...all.filter((each) => !each.group && !each.groupId)] : [];
  const store = async () => {
    if (!project) return api.post('/spending/projects', { name, ...(groupId ? { groupId } : {}) });
    await api.patch(`/spending/projects/${project.id}`, { name, ...(groupId !== (project.groupId ?? '') ? { groupId: groupId || null } : {}) });
    for (const { id } of candidates) if (inside.includes(id) !== held.includes(id)) await api.patch(`/spending/projects/${id}`, { groupId: inside.includes(id) ? project.id : null });
  };
  const { run, pending, error } = useAction();
  const save = (work: () => Promise<unknown>) => void run(async () => { await work(); await refreshMoney(); }, { revalidate: false }).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} title={project ? project.name : 'Add a name'} pending={pending} error={error} onSubmit={() => save(store)}>
      <Field label="Name"><Input required maxLength={40} placeholder={WHO_HINT} value={name} onChange={(event) => setName(event.target.value)} /></Field>
      {!project?.group && all.some((each) => each.group) && <Field label="Group"><NameGroupSelect label="Group" projects={all} value={groupId} onChange={setGroupId} /></Field>}
      {candidates.length > 0 && (
        <fieldset>
          <legend className="label">Who or what is in it</legend>
          {candidates.map((each) => (
            <label key={each.id} className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent-solid" checked={inside.includes(each.id)} onChange={(event) => setInside((old) => (event.target.checked ? [...old, each.id] : old.filter((id) => id !== each.id)))} />
              {each.name}
            </label>
          ))}
        </fieldset>
      )}
      {project && <button type="button" className="btn-ghost min-h-11 w-full text-danger" disabled={pending} onClick={() => { if (window.confirm(project.group ? `Remove the group ${project.name}? The names in it stay.${project.count ? ' Payments for the group as a whole count as for you.' : ''}` : `Remove ${project.name}? Its payments stay, and count as for you.`)) save(() => api.delete(`/spending/projects/${project.id}`)); }}>Remove {project.name}</button>}
    </Modal>
  );
}

/** One question: the likeliest answers as buttons, everything else one tap away. */
function Ask({ group, left, show, categories, projects, pending, onProject, onSay, onOpen, onMove, onSkip, old }: { old: boolean; group: SortGroup; left: number; show: (cents: number) => string; categories: SortingCategory[]; projects: readonly SpendProject[]; pending: boolean; onProject: (picked: PickedProject) => void; onSay: (given: Omit<SortAnswerInput, 'key'>) => void; onOpen: (payment: SpendPayment) => void; onMove: (payment: SpendPayment) => void; onSkip: () => void }) {
  const likely = [group.guess?.categoryId, group.guess?.otherId].flatMap((id) => categories.find((each) => each.id === id) ?? []);
  const [more, setMore] = useState(likely.length === 0);
  const [which, setWhich] = useState(false);
  const pick = (picked: Picked) => onSay(picked);
  const payments = useApi<SpendPayment[]>(`/spending/payments?shop=${encodeURIComponent(group.key)}`);
  // Those asked about: an amount answered before is asked about again when it comes back.
  const mine = (payments.data ?? []).filter((each) => each.day >= group.first && each.day <= group.last && !each.move && !each.decision && !each.likelyPair);
  const transfer = group.kind === 'amount' || group.kind === 'person';
  return (
    <Card title="What is this?" aside={old ? 'An older one' : `${left} to answer`}>
      <div>
        <p className="break-words text-2xl font-bold">{group.name}</p>
        <Note>
          {times(group)}, {show(group.cents)}{group.count > 1 ? ` in all, about ${show(group.cents / group.count)} each` : ''} · {group.first === group.last ? formatDay(group.last) : `${formatDay(group.first)} to ${formatDay(group.last)}`}
        </Note>
      </div>
      <BankMessage payment={mine[0]} />
      {(group.kind === 'shop' || group.kind === 'person') && <ForProject group={group} projects={projects} pending={pending} onPick={onProject} />}
      {likely.map((category, place) => (
        <button key={category.id} type="button" className={place ? 'btn-ghost min-h-11 w-full' : 'btn-primary min-h-11 w-full'} disabled={pending} onClick={() => pick({ categoryId: category.id })}>
          {categoryPath(categories, category.id)}{!place && group.guess ? ` (AI, ${group.guess.confidence}% sure)` : ''}
        </button>
      ))}
      {more ? <CategoryPicker categories={categories} without={likely.map((each) => each.id)} disabled={pending} onPick={pick} /> : <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setMore(true)}>Something else</button>}
      {transfer && <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending || !mine.length} onClick={() => (mine.length === 1 ? onMove(mine[0]) : setWhich(!which))}>To a debt, savings or stocks</button>}
      {transfer && which && mine.length > 1 && (
        <div className="max-h-80 space-y-2 overflow-y-auto border-l-2 border-border pl-3">
          <Note>Which one?</Note>
          {mine.map((payment) => <button key={payment.id} type="button" className="block min-h-11 w-full" onClick={() => onMove(payment)}><Line name={formatDay(payment.day)} amount={formatCents(payment.amountCents, payment.currency)} /></button>)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Others group={group} pending={pending} onSay={onSay} />
        {(left > 1 || old) && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={onSkip}>Skip</button>}
      </div>
      <Each group={group} categories={categories} onOpen={onOpen} />
    </Card>
  );
}

function CategoryForm({ category, all, projects, onClose }: { category?: SortingCategory; all: SortingCategory[]; projects: readonly SpendProject[]; onClose: () => void }) {
  const expenses = useApi<Expense[]>('/cashflow/expenses');
  const [name, setName] = useState(category?.name ?? '');
  const [lines, setLines] = useState(category?.lineIds ?? []);
  const [into, setInto] = useState('');
  const [groupId, setGroupId] = useState(category?.groupId ?? '');
  const [usual, setUsual] = useState(category?.projectId ?? '');
  const [plainName, setPlainName] = useState('');
  const held = all.filter((each) => category && each.groupId === category.id).map((each) => each.id);
  const [inside, setInside] = useState(held);
  // What can go in it: whatever is in no group and holds nothing.
  const loose = categoryTree(all).filter((each) => each.category.id !== category?.id && !each.inside.length).map((each) => each.category);
  const candidates = [...all.filter((each) => held.includes(each.id)), ...loose];
  const { run, pending, error } = useAction();
  const bills = (expenses.data ?? []).filter((each) => lines.includes(each.id) || (each.active && each.recurrence && lineKind(each) !== 'life'));
  const save = (work: () => Promise<unknown>) => void run(async () => { await work(); await refreshMoney(); }, { revalidate: false }).then((ok) => ok && onClose());
  const store = async () => {
    const wanted = groupId ? [] : inside;
    // Out first, so that it can go in a group itself.
    for (const id of held) if (!wanted.includes(id)) await api.patch(`/spending/categories/${id}`, { groupId: null });
    const body = { name, lineIds: lines, groupId: groupId || null, projectId: usual || null };
    const { id } = category ? await api.patch<SpendCategory>(`/spending/categories/${category.id}`, body) : await api.post<SpendCategory>('/spending/categories', body);
    for (const each of wanted) if (!held.includes(each)) await api.patch(`/spending/categories/${each}`, { groupId: id });
  };
  return (
    <Modal open onClose={onClose} title={category ? category.name : 'New category'} pending={pending} error={error} onSubmit={() => save(store)}>
      <Field label="Name"><Input required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></Field>
      {all.some((each) => each.id !== category?.id) && !inside.length && <Field label="Where it goes"><GroupSelect label="Where it goes" categories={all} self={category?.id} value={groupId} onChange={setGroupId} /></Field>}
      {!groupId && candidates.length > 0 && (
        <details open={held.length > 0}>
          <summary className="min-h-11 cursor-pointer py-3 text-[15px] font-medium">{held.length ? 'What is inside it' : 'Make it a group: what goes in it'}{inside.length > 0 && ` (${inside.length})`}</summary>
          {candidates.map((each) => (
            <label key={each.id} className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent-solid" checked={inside.includes(each.id)} onChange={(event) => setInside((old) => (event.target.checked ? [...old, each.id] : old.filter((id) => id !== each.id)))} />
              {each.name}
            </label>
          ))}
        </details>
      )}
      {projects.length > 0 && <Field label="Usually for"><ProjectSelect label="Usually for" projects={projects} value={usual} none={ME} onChange={setUsual} /></Field>}
      {bills.length > 0 && (
        <fieldset>
          <legend className="label">Does it pay one of these? Then it is no daily life.</legend>
          {bills.map((bill) => (
            <label key={bill.id} className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent-solid" checked={lines.includes(bill.id)} onChange={(event) => setLines((old) => (event.target.checked ? [...old, bill.id] : old.filter((id) => id !== bill.id)))} />
              {bill.label}
            </label>
          ))}
        </fieldset>
      )}
      {category && !held.length && (
        <details className="border-t border-border">
          <summary className="min-h-11 cursor-pointer py-3 text-[15px] font-medium">It says what it was and who it was for</summary>
          <div className="space-y-3">
            <Note>Such as “Tom’s lunch” or “Hosting, my app”: say the plain category, then the name. Its payments come along.</Note>
            <Input aria-label="The plain category" maxLength={40} placeholder="Hosting" value={plainName} onChange={(event) => setPlainName(event.target.value)} />
            {plainName.trim() ? <ProjectPicker projects={projects} canBeNone={false} disabled={pending} onPick={(picked) => { if (!('none' in picked)) save(() => api.put(`/spending/categories/${category.id}/apart`, { name: plainName, ...picked })); }} /> : null}
          </div>
        </details>
      )}
      {category && (
        <div className="space-y-2 border-t border-border pt-3">
          {category.count > 0 && (
            <Field label="Remove it, and move its payments to">
              <Select value={into} onChange={(event) => setInto(event.target.value)}>
                <option value="">Nowhere: sort them again</option>
                {all.filter((each) => each.id !== category.id).map((each) => <option key={each.id} value={each.id}>{categoryPath(all, each.id)}</option>)}
              </Select>
            </Field>
          )}
          <button type="button" className="btn-ghost min-h-11 w-full text-danger" disabled={pending} onClick={() => save(() => api.delete(`/spending/categories/${category.id}${into ? `?into=${into}` : ''}`))}>Remove {category.name}</button>
        </div>
      )}
    </Modal>
  );
}

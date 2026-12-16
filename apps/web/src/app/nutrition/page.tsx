'use client';

import { WaitingMealPhotos } from '../../components/waiting-meal-photos';
import clsx from 'clsx';
import { listInWords } from '../../lib/list-in-words';
import { MACRO_COLORS, withAlpha } from '../../lib/macro-colors';
import { healthAvailable } from '../../lib/native-health';
import Link from 'next/link';
import { Apple, BookmarkPlus, Bot, CalendarCheck, CookingPot, ChevronDown, Info, Pencil, Plus, Search, Share2, Sparkles, Tags, Trash2, UserRound, Utensils, X, Zap, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { RecipeEditor } from '../../components/page-library';
import { FollowingStrip, FoodRuleNotes, MealPlans, MealRules, PlannedLines, eachFoodRules, limitText, plansOnDay, ruleSources, ruleState, useFollowedPlans } from '../../components/meal-plans';
import { Programmes } from '../../components/programmes';
import { LogRecipeSheet } from '../../components/recipe-log';
import { recipeGroups, type MealItem } from '../../lib/recipe-groups';
import type {
  PortalState,
  PostSelection,
  Estimate,
  Food,
  FoodWithUsage,
  MealEntry,
  MealSlot,
  MealSuggestion,
  NutritionOverview,
  NutritionTargets,
  PlanRuleMetric,
  RecentMeal,
  SavedMeal,
  SlotTotals,
  TargetFigure,
} from '@life-portal/shared-types';
import {
  checkFoodRules,
  servingsText,
  servingWord,
  sumTotals,
  referenceOf,
  type CombinedRule,
  type SourcedRule,
  figureValue,
  formatDay,
  GOAL_PLAN,
  isRecorded,
  mgToG,
  relativeDays,
  brandKey,
  weekBalance,
} from '@life-portal/shared-domain';
import { AppShell } from '../../components/app-shell';
import { CheatQueue } from '../../components/cheat-queue';
import { BrandFilter } from '../../components/brand-filter';
import { BrandsManager } from '../../components/brands-manager';
import { FoodCard } from '../../components/food-card';
import { FoodThumb } from '../../components/food-thumb';
import { useBrands } from '../../lib/brands';
import { GlassPill } from '../../components/glass-pill';
import { FoodHero, MacroLine, SLOT_STYLES } from '../../components/food-day';
import { MacroSplit } from '../../components/macro-split';
import { useCollapsedSlot } from '../../lib/food-collapsed';
import { SwipeRow, type SwipeAction } from '../../components/swipe-row';
import { FoodForm } from '../../components/food-form';
import { FoodPicker } from '../../components/food-picker';
import { LogFoodModal } from '../../components/log-food-modal';
import { MEAL_ROW_ATTR, MealDragArea, MealDropPlaceholder, dropTargetClass, orderAfterDrop, useMealDrag, type MealDropTarget } from '../../components/meal-drag';
import { MealLeftoversButton } from '../../components/meal-leftovers';
import { NutritionRing } from '../../components/home-widget';
import {
  AppleHealthPanel,
  HealthSyncButton,
} from '../../components/apple-health';
import { NutritionSettings } from '../../components/nutrition-settings';
import { PublicFoodsPanel } from '../../components/public-foods-panel';
import {
  Chip,
  EmptyState,
  ErrorNote,
  EstimateMark,
  Field,
  Input,
  Modal,
  Panel,
  Spinner,
} from '../../components/ui';
import { WeekBalancePanel } from '../../components/week-balance';
import { WeighInPanel } from '../../components/weigh-in-panel';
import { lazyPart } from '../../components/lazy-part';
import { api } from '../../lib/api';
import {
  discardFoodWrite,
  foodWrites,
  isUnsaved,
  foodsOf,
  useFoodOffline,
  useNutritionDay,
  useRefusedFood,
  useUpdatedAfterSync,
} from '../../lib/nutrition-offline';
import { mealsNotKept, unsavedCount, weekDayNotKept } from '../../lib/offline/nutrition-overlay';
import { useAction, useApi } from '../../lib/hooks';
import { mealContextNow, useToday } from '../../lib/local-day';
import { ShareItemSheet } from '../../components/share-item';
import { WIDGET_LOG_EVENT, takeWidgetLog } from '../../lib/native-widgets';

// LP-377: the chart's library loads when there is a chart to draw.
const WeightTrend = lazyPart(() => import('../../components/weight-trend').then((m) => m.WeightTrend));

const SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snacks',
  uncategorized: 'Anything else',
};

const MISSING_INPUT_LABELS: Record<string, string> = {
  sex: 'your sex',
  heightCm: 'your height',
  birthDate: 'your date of birth',
  weighIn: 'a weigh-in',
};

type Tab = 'today' | 'foods' | 'you';
const TABS: readonly { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'today', label: 'Today', icon: Utensils },
  { id: 'foods', label: 'Foods', icon: Apple },
  { id: 'you', label: 'You', icon: UserRound },
];

export default function NutritionPage() {
  return (
    <AppShell>
      <Nutrition />
    </AppShell>
  );
}

function Nutrition() {
  // The day is the eater's, not the server's, so it is resolved on the client after mount —
  // computing it during render would disagree with the server's HTML.
  const [dayStartHour, setDayStartHour] = useState(4);
  const today = useToday(dayStartHour);
  // LP-442: only a day the person went to is held; otherwise the page is on today, whatever day that
  // has become since it was opened.
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const day = chosenDay ?? today;
  const setDay = (next: string) => setChosenDay(next === today ? null : next);
  const [tab, setTab] = useState<Tab>('today');
  const portal = useApi<PortalState>('/portal');
  const canPost =
    portal.data?.access.foodPosts &&
    portal.data.access.social &&
    portal.data.access.nutrition;
  // Owner, 2026-12-07: Share opens the sheet (send to a friend, copy a link, or Post), not the new post page.
  const [sharing, setSharingSource] = useState<PostSelection | null>(null);
  const setSharing = (source: PostSelection) => setSharingSource(source);
  const [recentEntry, setRecentEntry] = useState<MealEntry | null>(null);
  const [logging, setLogging] = useState<{
    slot: MealSlot;
    entry?: MealEntry;
      /** Logging straight from the food list: this food, already chosen. */
    food?: FoodWithUsage;
  } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'you') setTab('you');
    if (params.get('tab') === 'foods') setTab('foods');
    if (params.get('log') === '1') {
      setLogging({ slot: mealContextNow().slot });
      window.history.replaceState(null, '', window.location.pathname);
    }
    // LP-143: the food widget's + while Food is already mounted (tabs never unmount).
    const openLog = () => {
      if (!takeWidgetLog()) return;
      setTab('today');
      setLogging({ slot: mealContextNow().slot });
    };
    openLog();
    window.addEventListener(WIDGET_LOG_EVENT, openLog);
    return () => window.removeEventListener(WIDGET_LOG_EVENT, openLog);
  }, []);

  // LP-467, LP-470: a food dropped in another meal or another place: a move is an edit of the entry,
  // then the meal's order is saved (both queued offline, in that order).
  const { run: runMove, error: moveError } = useAction();
  const dropEntry = (entry: MealEntry, target: MealDropTarget, slots: readonly SlotTotals[]) =>
    void runMove(async () => {
      const shown = slots.find((each) => each.slot === target.slot)?.entries ?? [];
      const rows = recipeGroups(shown.filter((each) => each.id !== entry.id)).map((item) =>
        item.kind === 'group' ? item.entries.map((each) => each.id) : [item.entry.id],
      );
      const ids = orderAfterDrop(rows, entry.id, target.index);
      if (target.slot !== entry.slot) await foodWrites.updateEntry(entry, { slot: target.slot });
      else if (ids.join() === shown.map((each) => each.id).join()) return;
      await foodWrites.orderEntries({ day: entry.day, slot: target.slot, ids });
    }, { revalidate: false });

  const key = today && day ? `/nutrition?today=${today}&day=${day}` : null;
  // Spec 042: the meal plan in use, as it applies to the day on screen.
  const plans = useFollowedPlans(today, day);
  // Spec 029: the day kept on this device, with meals still waiting to be sent applied.
  // Nothing here reads it again after a write: a food write puts its answer on screen and the day is
  // read once, soon after (LP-378), and any other write reads what it changed (`useAction`).
  const { data: loaded, error, isLoading } = useNutritionDay(key);
  // LP-431: while another day is read, the last one holds the page's height and place, out of sight.
  // Not SWR's `keepPreviousData`: that would hide the app's kept copy of the new day (LP-137).
  const [held, setHeld] = useState<NutritionOverview>();
  if (loaded && loaded !== held) setHeld(loaded);
  // Only across a change of day: the same day gone (another account) is a first load again.
  const data = loaded ?? (held && (held.day !== day || held.today !== today) ? held : undefined);
  const waiting = !loaded;

  // The profile decides when a day starts, which decides which day this is. One correction.
  useEffect(() => {
    if (data && data.profile.dayStartHour !== dayStartHour)
      setDayStartHour(data.profile.dayStartHour);
  }, [data, dayStartHour]);

  if ((isLoading && !data) || !today || !day) return <Spinner label="Adding up today…" />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return null;

  const { targets, dayTotals, profile } = data;
  const allEntries = dayTotals.slots.flatMap((slot) => slot.entries);
  // Spec 043: what the followed plans' rules come to on this day, from the weights and the app's
  // own calorie target (which a plan's daily calorie rule replaces).
  const planState = plansOnDay(
    plans,
    allEntries,
    {
      weightGrams: targets.weightGrams,
      targetWeightGrams: profile.targetWeightGrams,
      dayEnergyKcal: figureValue(targets.energyKcal),
      dayEnergyEstimated: !!targets.energyKcal && !isRecorded(targets.energyKcal),
    },
    { day: dayTotals.totals, slot: (slot) => dayTotals.slots.find((each) => each.slot === slot)?.totals ?? dayTotals.totals },
  );
  const viewingToday = day === today;
  // LP-433: without a connection, a day this device does not have: its totals are not known.
  const notKept = mealsNotKept(data);

  return (
    <>
      {sharing && <ShareItemSheet selection={{ source: sharing }} title="Share" onClose={() => setSharingSource(null)} />}
      {/* The same strip as Training: the views as tabs, then the page's own actions as trailing
          cells. Logging is the accent cell, on screen in every view. */}
      <header
        className="glass-tabs mb-4 flex items-stretch gap-1 rounded-2xl border p-1"
        aria-label="Food controls"
        data-no-tab-swipe
      >
        <div role="group" aria-label="Food views" className="relative grid min-w-0 flex-1 grid-cols-3 gap-1">
          <GlassPill />
          {TABS.map((option) => {
            const Icon = option.icon;
            const selected = tab === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setTab(option.id)}
                aria-pressed={selected}
                className={clsx(
                  'flex min-h-[3rem] flex-col items-center justify-center gap-0.5 rounded-xl border border-transparent px-1 py-1.5 text-xs font-semibold transition-colors',
                  selected ? 'glass-tab-on' : 'text-ink-muted hover:bg-ink/5 hover:text-ink',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                <span className="max-w-full text-center">{option.label}</span>
              </button>
            );
          })}
        </div>
        <Link
          href="/settings/mcp"
          className="flex min-h-[3rem] w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted transition-colors hover:bg-ink/5 hover:text-ink"
          aria-label="Connect AI assistant"
          title="Connect AI assistant"
        >
          <Bot size={18} aria-hidden />
        </Link>
        <button
          type="button"
          data-haptic
          className="flex min-h-[3rem] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl bg-gradient-to-br from-train-legs-solid to-train-core-solid px-3 text-xs font-semibold text-white shadow transition-opacity hover:opacity-90"
          onClick={() => setLogging({ slot: mealContextNow(dayStartHour).slot })}
        >
          <Plus className="h-4 w-4" aria-hidden />
          <span>Log food</span>
        </button>
      </header>

      {/* LP-138: meal photos taken offline, read now and waiting to be checked. */}
      <WaitingMealPhotos today={today} />

      {canPost && recentEntry && (
        <div className="card mb-5 flex flex-wrap items-center gap-3 p-4">
          <p className="flex-1 text-sm">Food logged. Share it with a post?</p>
          <button
            className="btn-ghost"
            onClick={() => {
              setSharing({ kind: 'entry', entryId: recentEntry.id });
              setRecentEntry(null);
            }}
          >
            Share this food
          </button>
          <button className="btn-ghost" onClick={() => setRecentEntry(null)}>
            Dismiss
          </button>
        </div>
      )}
      {tab === 'today' && (
        <div className="space-y-4">
          <FoodHero
            day={day}
            today={today}
            onChange={setDay}
            week={waiting ? weekWhileWaiting(data, today, day) : data.week}
            waiting={waiting}
            onShare={
              !waiting && canPost && dayTotals.entryCount > 0
                ? () => setSharing({ kind: 'day', day })
                : undefined
            }
          />

          <div className="relative">
            {waiting && (
              <div role="status" className="absolute inset-0 z-10">
                <div className="sticky top-[max(var(--header-offset),var(--top-chrome))]">
                  <Spinner label={viewingToday ? 'Adding up today…' : 'Adding up the day…'} />
                </div>
              </div>
            )}
            <div className={clsx('space-y-4', waiting && 'invisible')}>
              <FoodSyncNotes overview={data} />
              {notKept ? (
                <p role="status" className="card p-3 text-sm text-ink-muted">
                  What you logged on this day is not on this device. It shows when there is a connection. You can still log food here.
                </p>
              ) : (
                <MacroTiles totals={dayTotals.totals} targets={targets} rules={planState.dayRules} />
              )}
              <FollowingStrip plans={plans} entries={allEntries} day={day} />
              {targets.available && (
                <p className="text-xs text-ink-faint">
                  Goal: {GOAL_PLAN[profile.goal].label}
                </p>
              )}

              {!targets.available && (
                <MissingInputs targets={targets} onFix={() => setTab('you')} />
              )}

              <div className="grid gap-5 lg:grid-cols-3">
                <MealDragArea className="space-y-3 lg:col-span-2" onDrop={(entry, target) => dropEntry(entry, target, dayTotals.slots)}>
                  {moveError && <ErrorNote message={moveError} />}
                  {dayTotals.slots.map((slot) => (
                    <SlotSection
                      key={`${data.day}:${slot.slot}`}
                      slot={slot}
                      day={day}
                      notKept={notKept}
                      suggestions={data.suggestions.filter(
                        (row) => row.slot === slot.slot,
                      )}
                      foods={data.foods}
                      onAdd={() => setLogging({ slot: slot.slot })}
                      onEdit={(entry) => setLogging({ slot: entry.slot, entry })}
                      onShare={canPost ? setSharing : undefined}
                      recipes={data.savedMeals}
                      planned={
                        plans.length
                          ? {
                              marks: planState.marks,
                              lines: <PlannedLines items={planState.openAt(slot.slot)} slot={slot.slot} day={day} />,
                              rules: <MealRules rules={planState.rulesAt(slot.slot)} totals={slot.totals} />,
                              foodRules: eachFoodRules(plans),
                              count: planState.openAt(slot.slot).length,
                              kcal: planState.openAt(slot.slot).reduce((sum, item) => sum + item.line.totals.energyKcal, 0),
                            }
                          : undefined
                      }
                    />
                  ))}
                  {!viewingToday && (
                    <p className="text-xs text-ink-faint">
                      You are looking at {formatDay(day)},{' '}
                      {relativeDays(today, day)}. Anything logged here lands on that
                      day.
                    </p>
                  )}
                </MealDragArea>

                <div className="space-y-5">
                  {/* LP-439: no sums for a week whose meals are not on this device. */}
                  {!data.week.days.some(weekDayNotKept) && <WeekBalancePanel week={data.week} />}
                  <CheatSection overview={data} today={today} />
                  <RepeatPanel overview={data} day={day} />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'foods' && (
        <FoodsTab
          overview={data}
          onShare={canPost ? setSharing : undefined}
          onLog={(food) => setLogging({ slot: mealContextNow(dayStartHour).slot, food })}
        />
      )}

      {tab === 'you' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-5">
            {/* Keyed on the server's own version, so a real change re-seeds the form and an
                ordinary refetch does not (see the note in NutritionSettings). */}
            <NutritionSettings
              key={profile.updatedAt}
              profile={profile}
              targetPlans={plans
                .filter((plan) => plan.rules.some((rule) => rule.scope === 'day'))
                .map((plan) => ({ planId: plan.planId, name: plan.name }))}
            />
            <WeighInPanel
              weighIns={data.weighIns}
              today={today}
            />
          </div>
          <div className="space-y-5">
            <TargetsPanel targets={targets} />
            <WeightTrend weighIns={data.weighIns} />
          </div>
        </div>
      )}

      {logging && (
        <LogFoodModal
          open
          onClose={() => setLogging(null)}
          foods={data.foods}
          day={day}
          today={today}
          slot={logging.slot}
          entry={logging.entry}
          food={logging.food}
          onLogged={(entry) => {
            // A meal not yet saved cannot be shared: a post needs the server's row.
            if (entry && !isUnsaved(entry)) setRecentEntry(entry);
          }}
        />
      )}
    </>
  );
}

// ------------------------------------------------------------------ today

/** LP-431: the strip before the day tapped is read: the week on screen when it has it, else the bare dates. */
function weekWhileWaiting(held: NutritionOverview, today: string, day: string) {
  const known = held.today === today && held.week.days.some((each) => each.day === day);
  return known ? held.week : weekBalance([], today, undefined, day);
}

function MacroTiles({
  totals,
  targets,
  rules = [],
}: {
  totals: SlotTotals['totals'];
  targets: NutritionTargets;
  /** Spec 043: daily rules from followed plans. One replaces the app's target on its tile. */
  rules?: CombinedRule[];
}) {
  const [healthOpen, setHealthOpen] = useState(false);
  // LP-132: the activity card wherever there is Health data (the app sends it, every device shows
  // it), and in the iPhone app before there is any, to connect.
  const [canConnect, setCanConnect] = useState(false);
  useEffect(() => setCanConnect(healthAvailable()), []);
  const ios = !!targets.activity || canConnect;
  const tiles = [
    {
      label: 'Calories',
      eaten: totals.energyKcal,
      target: figureValue(targets.energyKcal),
      unit: 'kcal',
      figure: targets.energyKcal,
    },
    {
      label: 'Protein',
      eaten: mgToG(totals.proteinMg),
      target: figureValue(targets.proteinG),
      unit: 'g',
      figure: targets.proteinG,
    },
    {
      label: 'Carbs',
      eaten: mgToG(totals.carbMg),
      target: figureValue(targets.carbG),
      unit: 'g',
      figure: targets.carbG,
    },
    {
      label: 'Fat',
      eaten: mgToG(totals.fatMg),
      target: figureValue(targets.fatG),
      unit: 'g',
      figure: targets.fatG,
    },
  ];

  const colors = [MACRO_COLORS.kcal, MACRO_COLORS.protein, MACRO_COLORS.carbs, MACRO_COLORS.fat];
  const metrics = ['energy', 'protein', 'carb', 'fat'] as const;
  const ruleFor = (index: number) => rules.find((rule) => rule.metric === metrics[index] && !rule.missing && (rule.low !== undefined || rule.high !== undefined));
  return (
    <div className="space-y-3">
      {/* Four across, as on Home's Food card: glass tiles, each lit from above in its own
          macro's colour (the one palette). */}
      <div className="grid grid-cols-4 gap-1.5 sm:gap-3">
        {tiles.map((tile, i) => (
          <div
            key={tile.label}
            className="card glass macro-tile rounded-2xl px-1 py-2.5 sm:p-4"
            style={{
              backgroundImage: `radial-gradient(130% 80% at 50% 0%, ${withAlpha(colors[i], 0.2)}, transparent 62%)`,
              borderColor: withAlpha(colors[i], 0.3),
            }}
          >
            {(() => {
              const rule = ruleFor(i);
              const reference = rule ? referenceOf(rule) : undefined;
              const target = rule && reference !== undefined ? (i === 0 ? reference : mgToG(reference)) : tile.target;
              const state = rule ? ruleState(rule, i === 0 ? totals.energyKcal : [totals.proteinMg, totals.carbMg, totals.fatMg][i - 1]) : undefined;
              return (
                <>
                  <NutritionRing
                    explain
                    metric={{
                      label: tile.label,
                      value: tile.eaten,
                      target,
                      unit: tile.unit,
                      color: colors[i],
                      basis: rule
                        ? rule.estimated
                          ? 'From a plan you follow, using your latest weigh-in or calorie estimate.'
                          : undefined
                        : tile.figure && !isRecorded(tile.figure)
                          ? (tile.figure as Estimate<number>).basis
                          : undefined,
                    }}
                  />
                  {/* A plan's daily rule replaces the app's target here, and says whose it is. */}
                  {rule && (
                    <p className={clsx('mt-1 truncate text-center text-[10px] font-semibold leading-tight', state?.tone)} title={`${ruleSources(rule)}: ${rule.rules.map((each) => each.text).join('; ')}`}>
                      {state?.status === 'met' ? '✓ ' : ''}
                      {limitText(rule)}
                    </p>
                  )}
                </>
              );
            })()}
          </div>
        ))}
      </div>
      {ios && (
        <>
          <div className="card glass flex items-center justify-between gap-2 rounded-2xl px-3 py-2">
            <span className="flex items-center gap-2 text-sm font-medium">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-train-arms-solid text-white">
                <Zap className="h-4 w-4" aria-hidden />
              </span>
              Activity adjustment
            </span>
            <div className="flex items-center gap-2">
              <strong className="whitespace-nowrap text-sm">
                {(targets.activity?.adjustmentKcal ?? 0) >= 0 ? '+' : ''}
                {(targets.activity?.adjustmentKcal ?? 0).toLocaleString()} kcal
              </strong>
              <HealthSyncButton />
              <button
                type="button"
                className="flex h-10 w-10 items-center justify-center rounded-full text-train-arms hover:bg-train-arms/10"
                aria-label="Activity adjustment and Apple Health details"
                title="Activity and Apple Health details"
                onClick={() => setHealthOpen(true)}
              >
                <Info size={19} />
              </button>
            </div>
          </div>
          <Modal
            open={healthOpen}
            onClose={() => setHealthOpen(false)}
            title="Activity & Apple Health"
            wide
          >
            {healthOpen && <AppleHealthPanel activity={targets.activity} />}
          </Modal>
        </>
      )}
    </div>
  );
}

function MissingInputs({
  targets,
  onFix,
}: {
  targets: NutritionTargets;
  onFix: () => void;
}) {
  const missing = targets.missingInputs.map(
    (input) => MISSING_INPUT_LABELS[input] ?? input,
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-4 py-3 text-sm text-warning">
      <p>
        No targets yet — they need {listInWords(missing)}. Logging still works; it
        just cannot tell you what is left.
      </p>
      <button type="button" className="btn-ghost shrink-0" onClick={onFix}>
        Fill it in
      </button>
    </div>
  );
}

function SlotSection({
  slot,
  day,
  notKept,
  suggestions,
  foods,
  onAdd,
  onEdit,
  onShare,
  planned,
  recipes = [],
}: {
  slot: SlotTotals;
  day: string;
  /** LP-433: the day's meals are not on this device, so an empty meal is not said to be empty. */
  notKept: boolean;
  /** Already filtered to this slot and ranked by the API. */
  suggestions: MealSuggestion[];
  foods: FoodWithUsage[];
  onAdd: () => void;
  onEdit: (entry: MealEntry) => void;
  onShare?: (source: PostSelection) => void;
  /** Spec 042: the plan in use: meals that count for it, and its lines not eaten yet here. */
  planned?: { marks: Set<string>; lines: ReactNode; rules: ReactNode; count: number; kcal: number; foodRules: SourcedRule[] };
  /** Spec 044: the person's recipes, for the names of recipes logged into this meal. */
  recipes?: SavedMeal[];
}) {
  const { run, pending } = useAction();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());

  const updatedAfterSync = useUpdatedAfterSync();
  // Spec 029: kept on the device and applied at once; a meal never sent is just withdrawn.
  const remove = (entry: MealEntry) =>
    void run(async () => foodWrites.removeEntry(entry), { revalidate: false });

  const saveAsMeal = () =>
    void run(async () =>
      api.post('/nutrition/meals/from-day', {
        name: name.trim(),
        day,
        slot: slot.slot,
      }),
    ).then((ok) => {
      if (ok) {
        setSaving(false);
        setName('');
      }
    });

  const { icon: SlotIcon, style } = SLOT_STYLES[slot.slot];
  const label = SLOT_LABELS[slot.slot];
  const [collapsed, setCollapsed] = useCollapsedSlot(slot.slot);
  const mealDrag = useMealDrag();
  const landsHere = mealDrag.target?.slot === slot.slot ? mealDrag.target.index : null;
  const carriedFromHere = slot.entries.some((each) => each.id === mealDrag.draggingId);
  const action = 'flex h-10 w-9 items-center justify-center rounded-lg text-ink-muted transition hover:bg-surface hover:text-ink active:scale-95';
  const rowAction = 'flex h-9 w-8 items-center justify-center rounded-lg text-ink-faint transition hover:bg-surface hover:text-ink';

  const renderEntry = (entry: MealEntry, top = false) => {
            // On a phone the row's actions are behind it: swipe left, or all the way to remove.
            const actions: SwipeAction[] = [
              ...(onShare && !isUnsaved(entry)
                ? [{ label: `Share ${entry.facts.name}`, short: 'Share', tone: 'accent' as const, icon: Share2, onClick: () => onShare({ kind: 'entry' as const, entryId: entry.id }) }]
                : []),
              { label: `Edit ${entry.facts.name}`, short: 'Edit', icon: Pencil, onClick: () => onEdit(entry) },
              { label: `Remove ${entry.facts.name}`, short: 'Remove', icon: Trash2, onClick: () => remove(entry), danger: true, disabled: pending },
            ];
            return (
            // LP-470: the carried food folds away (it stays in the tree: its touch must keep reaching the list).
            <li key={entry.id} {...(top ? { [MEAL_ROW_ATTR]: entry.id } : {})} hidden={mealDrag.draggingId === entry.id}>
              <SwipeRow actions={actions} className="rounded-xl">
              {/* LP-467, LP-470: hold to lift the food, carry it to another meal or place. */}
              <div
                className="flex select-none items-center gap-2 rounded-xl bg-surface px-2.5 py-2 text-[15px] leading-snug [-webkit-touch-callout:none]"
                onPointerDown={mealDrag.press(entry)}
                onContextMenu={(event) => event.preventDefault()}
              >
              {/* The food's photo, else its brand's logo, else an icon from its name. */}
              <FoodThumb
                name={entry.facts.name}
                imageUrl={foods.find((food) => food.id === entry.foodId)?.image?.url}
                brand={entry.facts.brand}
                macros={entry.totals}
                size={38}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">
                  {entry.facts.name}
                  {entry.facts.brand && <span className="ml-1 text-xs font-normal text-ink-faint">{entry.facts.brand}</span>}
                </p>
                {/* Amount on one line, the macros on their own: side by side, fat was cut off at phone width. */}
                <p className="truncate text-[13px] text-ink-muted">
                  {entry.amount} {entry.unit}
                  {entry.servings > 0 && ` · ${entry.servings} ${servingWord(entry.servings)}`}
                </p>
                <p className="text-[13px] text-ink-muted">
                  <MacroLine totals={entry.totals} />
                </p>
                {planned?.marks.has(entry.id) && (
                  <p className="flex items-center gap-1 text-[11px] font-medium text-success">
                    <CalendarCheck size={12} aria-hidden /> In your plan
                  </p>
                )}
                {/* Spec 043: a followed rule on each food that this meal breaks. */}
                {planned && planned.foodRules.length > 0 && <FoodRuleNotes checks={checkFoodRules(planned.foodRules, entry.facts, entry.slot, entry.amount)} onlyBroken />}
                {isUnsaved(entry) && (
                  <p className="text-[11px] font-medium text-warning">Not saved yet · on this device</p>
                )}
                {updatedAfterSync.has(entry.id) && updatedAfterSync.get(entry.id) !== entry.totals.energyKcal && (
                  <p className="text-[11px] text-ink-faint">
                    Updated after sync: the food changed since, so it was saved at {entry.totals.energyKcal.toLocaleString()} kcal, not{' '}
                    {updatedAfterSync.get(entry.id)}.
                  </p>
                )}
              </div>
              <span className="shrink-0 text-right leading-tight">
                <span className="tabular block text-base font-bold">{entry.totals.energyKcal.toLocaleString()}</span>
                <span className="block text-[10px] text-ink-faint">kcal</span>
              </span>
              {/* With a mouse or trackpad the same three actions stay visible. */}
              <div className="pointer-fine-flex shrink-0 items-center">
                {onShare && !isUnsaved(entry) && (
                  <button
                    type="button"
                    className={rowAction}
                    onClick={() => onShare({ kind: 'entry', entryId: entry.id })}
                    aria-label={`Share ${entry.facts.name}`}
                    title="Share"
                  >
                    <Share2 size={15} aria-hidden="true" />
                  </button>
                )}
                <button type="button" className={rowAction} onClick={() => onEdit(entry)} aria-label={`Edit ${entry.facts.name}`} title="Edit">
                  <Pencil size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={clsx(rowAction, 'hover:text-danger')}
                  onClick={() => remove(entry)}
                  disabled={pending}
                  aria-label={`Remove ${entry.facts.name}`}
                  title="Remove"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              </div>
              </SwipeRow>
            </li>
            );
  };

  // Spec 044: the foods logged together from one recipe, as one row that opens to them.
  const renderGroup = (group: Extract<MealItem, { kind: 'group' }>) => {
    const open = openGroups.has(group.id);
    const recipe = recipes.find((each) => each.id === group.savedMealId);
    const name = recipe?.name ?? 'Recipe';
    const totals = sumTotals(group.entries.map((each) => each.totals));
    const unsaved = group.entries.some(isUnsaved);
    const makes = recipe?.servings ?? 1;
    const amount = group.servings !== undefined && (makes > 1 || group.servings !== 1) ? `${servingsText(group.servings)} ${makes > 1 ? servingWord(group.servings) : '× recipe'} · ` : '';
    const removeAll = () =>
      void run(async () => {
        for (const each of group.entries) await foodWrites.removeEntry(each);
      }, { revalidate: false });
    const actions: SwipeAction[] = [
      ...(onShare && group.savedMealId && !unsaved
        ? [{ label: `Share ${name}`, short: 'Share', tone: 'accent' as const, icon: Share2, onClick: () => onShare({ kind: 'combination' as const, savedMealId: group.savedMealId as string }) }]
        : []),
      { label: `Remove ${name}`, short: 'Remove', icon: Trash2, onClick: removeAll, danger: true, disabled: pending },
    ];
    const toggle = () =>
      setOpenGroups((now) => {
        const next = new Set(now);
        if (next.has(group.id)) next.delete(group.id);
        else next.add(group.id);
        return next;
      });
    return (
      <li key={group.id} {...{ [MEAL_ROW_ATTR]: group.id }}>
        <SwipeRow actions={actions} className="rounded-xl">
          <div className="flex items-center gap-2 rounded-xl bg-surface px-2.5 py-2 text-[15px] leading-snug">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open} onClick={toggle}>
              <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg bg-accent-solid/15 text-accent">
                <CookingPot size={20} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{name}</span>
                <span className="block truncate text-[13px] text-ink-muted">
                  {amount}
                  {group.entries.length} {group.entries.length === 1 ? 'food' : 'foods'}
                </span>
                <span className="block text-[13px] text-ink-muted">
                  <MacroLine totals={totals} />
                </span>
                {group.entries.some((each) => planned?.marks.has(each.id)) && (
                  <span className="flex items-center gap-1 text-[11px] font-medium text-success">
                    <CalendarCheck size={12} aria-hidden /> In your plan
                  </span>
                )}
                {unsaved && <span className="block text-[11px] font-medium text-warning">Not saved yet · on this device</span>}
              </span>
              <span className="shrink-0 text-right leading-tight">
                <span className="tabular block text-base font-bold">{totals.energyKcal.toLocaleString()}</span>
                <span className="block text-[10px] text-ink-faint">kcal</span>
              </span>
              <ChevronDown className={clsx('h-4 w-4 shrink-0 text-ink-faint transition-transform', open && 'rotate-180')} aria-hidden />
            </button>
            <div className="pointer-fine-flex shrink-0 items-center">
              <button type="button" className={clsx(rowAction, 'hover:text-danger')} onClick={removeAll} disabled={pending} aria-label={`Remove ${name}`} title="Remove the recipe">
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </SwipeRow>
        {/* Its foods, each changed on its own: "less rice today". */}
        {open && <ul className="ml-3 mt-1 space-y-1 border-l-2 border-border pl-2">{group.entries.map((each) => renderEntry(each))}</ul>}
      </li>
    );
  };

  return (
    <section
      data-meal-slot={slot.slot}
      {...(collapsed ? { 'data-meal-collapsed': '' } : {})}
      className={clsx('card overflow-hidden border-l-4 transition-shadow', style.edge, dropTargetClass(landsHere !== null && !carriedFromHere))}
      aria-label={label}
    >
      <header className="flex items-center gap-2.5 p-2.5 sm:p-4">
        {/* The icon and title fold the meal away: its total and macro line stay in the header. */}
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <span
            className={clsx('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow', style.gradient)}
            aria-hidden
          >
            <SlotIcon className="h-5 w-5" />
          </span>
          <span className="block min-w-0 flex-1">
            <span className="flex items-center gap-1">
              {/* A heading by role: an <h2> may not sit inside a button. */}
              <span role="heading" aria-level={2} className="text-base font-bold leading-tight">{label}</span>
              <ChevronDown className={clsx('h-4 w-4 shrink-0 text-ink-faint transition-transform duration-200', collapsed && '-rotate-90')} aria-hidden />
              {collapsed && slot.entries.length > 0 && (
                <span className="text-[11px] font-medium text-ink-faint">
                  {slot.entries.length} item{slot.entries.length === 1 ? '' : 's'}
                </span>
              )}
              {collapsed && !!planned?.count && <span className="text-[11px] font-medium text-ink-faint">· {planned.count} planned</span>}
            </span>
            {slot.entries.length === 0 ? (
              <span className="block text-xs text-ink-faint">{planned?.count ? `Planned · ${planned.kcal.toLocaleString()} kcal` : notKept ? 'Not on this device' : 'Nothing yet'}</span>
            ) : (
              <>
                <span className="block text-[13px] leading-snug text-ink-muted">
                  <span className={clsx('font-semibold tabular', style.text)}>{slot.totals.energyKcal.toLocaleString()} kcal</span>
                  {' · '}
                  <MacroLine totals={slot.totals} />
                </span>
                <MacroSplit macros={slot.totals} className="mt-1.5" />
              </>
            )}
          </span>
        </button>
        <div className="flex shrink-0 items-center">
          {onShare && slot.entries.length > 0 && (
            <button
              type="button"
              className={action}
              aria-label={`Share ${label.toLowerCase()}`}
              title="Share meal"
              onClick={() => onShare({ kind: 'meal', day, slot: slot.slot })}
            >
              <Share2 size={18} aria-hidden="true" />
            </button>
          )}
          {slot.entries.length > 0 && (
            <button
              type="button"
              className={action}
              onClick={() => setSaving(true)}
              aria-label={`Save ${label.toLowerCase()} as a meal`}
              title="Save as meal"
            >
              <BookmarkPlus size={18} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            data-haptic
            className={clsx('ml-1 flex h-10 w-10 items-center justify-center rounded-xl transition', style.tint, style.text)}
            title={`Add to ${label.toLowerCase()}`}
            onClick={() => {
              setCollapsed(false);
              onAdd();
            }}
            aria-label={`Add to ${label}`}
          >
            <Plus size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Spec 043: this meal's rules from the plans followed, shown even when folded. */}
      {planned?.rules}

      {!collapsed && (slot.entries.length > 0 || landsHere !== null) && (
        <ul className="space-y-1 px-1.5 pb-1.5 sm:px-4 sm:pb-3">
          {/* LP-470: where a carried food would land, a gap its size opens among the other rows. */}
          {rowsWithPlaceholder(recipeGroups(slot.entries), mealDrag.draggingId, landsHere, (item) =>
            item.kind === 'group' ? renderGroup(item) : renderEntry(item.entry, true),
          ).map((row) => row ?? <MealDropPlaceholder key="placeholder" height={mealDrag.height} />)}
        </ul>
      )}

      {!collapsed && planned?.lines}

      {!collapsed && <MealLeftoversButton entries={slot.entries} />}

      {!collapsed && (
        <SlotSuggestions
          suggestions={suggestions}
          foods={foods}
          day={day}
          slot={slot.slot}
          slotLabel={SLOT_LABELS[slot.slot]}
        />
      )}

      <Modal
        open={saving}
        onClose={() => setSaving(false)}
        title={`Save ${SLOT_LABELS[slot.slot].toLowerCase()} as a meal`}
        onSubmit={saveAsMeal}
        submitLabel="Save meal"
        pending={pending}
      >
        <Field label="Call it" hint="e.g. my oatmeal bowl">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </Field>
        <p className="text-xs text-ink-faint">
          Saves the {slot.entries.length} item
          {slot.entries.length === 1 ? '' : 's'} and their amounts. Logging it
          later uses whatever those foods say then.
        </p>
      </Modal>
    </section>
  );
}

/**
 * The one-tap strip: what this slot has eaten before, ranked by the API, logged on a single press.
 *
 * The amount shown is the portion from the last day it appeared and the calories are the food's
 * numbers as they are now, so the button says exactly what pressing it adds. There is no
 * confirmation step on purpose — the entry lands in the list directly above with its own ✕.
 */
function SlotSuggestions({
  suggestions,
  foods,
  day,
  slot,
  slotLabel,
}: {
  suggestions: MealSuggestion[];
  foods: FoodWithUsage[];
  day: string;
  slot: MealSlot;
  slotLabel: string;
}) {
  const { run, pending, error } = useAction();

  if (suggestions.length === 0) return null;

  // Spec 029: kept on the device and shown at once; sent when there is a connection.
  const log = (suggestion: MealSuggestion) =>
    void run(async () => {
      const food = foods.find((row) => row.id === suggestion.foodId);
      if (!food) throw new Error('That food is not on this device. Log it once you are online.');
      await foodWrites.logEntry(food, { day, slot: suggestion.slot, amount: suggestion.amount });
    }, { revalidate: false });

  const { style } = SLOT_STYLES[slot];
  return (
    <div className="mx-1.5 mb-2 sm:mx-4 sm:mb-3">
      <p className={clsx('mb-1 flex items-center gap-1 px-1 text-[11px] font-semibold', style.text)}>
        <Sparkles className="h-3 w-3" aria-hidden /> Suggestions
        <span className="font-normal text-ink-faint">· tap to add</span>
      </p>
      {/* Each chip is as wide as its own name, so they wrap like tags: several short ones share a
          line and a long one takes its own. */}
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((suggestion) => (
          <button
            key={suggestion.foodId}
            type="button"
            className={clsx(
              'flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-dashed py-1 pl-2 pr-2.5 text-left text-xs transition active:scale-95 disabled:opacity-50',
              style.border,
              style.tint,
            )}
            data-haptic
            aria-label={`Add suggested ${suggestion.name}, ${suggestion.amount} ${suggestion.unit}, to ${slotLabel.toLowerCase()}`}
            onClick={() => log(suggestion)}
            disabled={pending}
            title={
              suggestion.dayCount > 1
                ? `${suggestion.amount} ${suggestion.unit}. ${slotLabel} on ${suggestion.dayCount} of the last 14 days, most recently ${formatDay(suggestion.lastDay)}`
                : `${suggestion.amount} ${suggestion.unit}. ${slotLabel}, ${formatDay(suggestion.lastDay)}`
            }
          >
            <Plus size={13} className={clsx('shrink-0', style.text)} aria-hidden="true" />
            <span className="min-w-0 truncate font-medium text-ink">{suggestion.name}</span>
            <span className="tabular shrink-0 text-[11px] text-ink-muted">{suggestion.totals.energyKcal.toLocaleString()}</span>
          </button>
        ))}
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ cheat day

function CheatSection({
  overview,
  today,
}: {
  overview: NutritionOverview;
  today: string;
}) {
  const { cheat, foods, profile } = overview;
  const [adding, setAdding] = useState(false);
  const [foodId, setFoodId] = useState<string | undefined>();
  const [amount, setAmount] = useState('');
  const { run, pending } = useAction();

  const selected = foods.find((food) => food.id === foodId);

  const add = () =>
    void run(async () =>
      api.post('/nutrition/cheat', {
        foodId,
        amount: Math.max(
          1,
          Math.round(Number(amount) || selected?.servingSize || 100),
        ),
      }),
    ).then((ok) => {
      if (ok) {
        setAdding(false);
        setFoodId(undefined);
        setAmount('');
      }
    });

  const countdown =
    cheat.daysUntil == null
      ? undefined
      : cheat.isToday
        ? 'today — enjoy it'
        : cheat.daysUntil === 1
          ? 'tomorrow'
          : `in ${cheat.daysUntil} days`;

  return (
    <Panel
      title="Cheat day"
      description={
        cheat.nextDay
          ? `${formatDay(cheat.nextDay)}, ${countdown}`
          : 'No cheat day set. One is worth setting — a diet with no release valve does not last.'
      }
      actions={
        <button
          type="button"
          className="btn-ghost"
          onClick={() => setAdding(true)}
        >
          + Queue
        </button>
      }
    >
      {cheat.queue.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <Chip tone="neutral">
            queued: {cheat.queueTotals.energyKcal.toLocaleString()} kcal
          </Chip>
          {cheat.bankedKcal > 0 && (
            <Chip tone="good">
              {cheat.bankedKcal.toLocaleString()} kcal banked
            </Chip>
          )}
        </div>
      )}

      <CheatQueue
        queue={cheat.queue}
        canLog={cheat.isToday}
        logDay={today}
        logSlot="uncategorized"
      />

      {!cheat.isToday && cheat.queue.some((row) => !row.eaten) && (
        <p className="mt-3 text-xs text-ink-faint">
          &ldquo;Log it&rdquo; appears on the day itself. Until then this is a
          list, in the order you want it.
        </p>
      )}

      {profile.cheatDays.length === 0 && cheat.queue.length > 0 && (
        <p className="mt-3 text-xs text-warning">
          Set a cheat day under &ldquo;You&rdquo; and this list gets a date.
        </p>
      )}

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Queue something for the cheat day"
        onSubmit={add}
        submitLabel="Add to queue"
        pending={pending}
        wide
      >
        <Field label="Food">
          <FoodPicker
            foods={foods}
            selectedId={foodId}
            onSelect={(food) => {
              setFoodId(food.id);
              setAmount(String(food.servingSize));
            }}
          />
        </Field>
        {selected && (
          <Field
            label={`How much (${selected.unit})`}
            hint={`1 serving = ${selected.servingSize} ${selected.unit}`}
          >
            <Input
              inputMode="numeric"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </Field>
        )}
      </Modal>
    </Panel>
  );
}

/** How long "Repeat" rests after a tap. */
const REPEAT_REST_MS = 1000;

function RepeatPanel({
  overview,
  day,
}: {
  overview: NutritionOverview;
  day: string;
}) {
  const { run, pending } = useAction();
  // Spec 044: how many servings, and at which meal, before it is logged (offline too, spec 029).
  const [logging, setLogging] = useState<SavedMeal | null>(null);
  const meals = overview.recentMeals.filter((meal) => meal.day !== day);

  if (meals.length === 0 && overview.savedMeals.length === 0) return null;

  // LP-427: like any meal it shows at once, works offline and is never logged twice by a retry. Only
  // a meal this device cannot rebuild is asked of the server.
  const repeat = (meal: RecentMeal) => {
    const foods = foodsOf(meal, overview.foods);
    const { day: sourceDay, slot } = meal;
    if (foods)
      void run(async () => {
        await foodWrites.logFoods(foods, { day, slot, label: `${SLOT_LABELS[slot]} again` });
        // It is saved in an instant and shows further up the page: the button rests a moment, so a
        // second tap of the same press is not a second meal.
        await new Promise((resolve) => setTimeout(resolve, REPEAT_REST_MS));
      }, { revalidate: false });
    else void run(() => api.post('/nutrition/entries/repeat', { sourceDay, sourceSlot: slot, day, slot }));
  };

  const logMeal = (meal: SavedMeal) => setLogging(meal);

  return (
    <Panel
      title="Log it again"
      description="The same thing, on this day."
    >
      {overview.savedMeals.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {overview.savedMeals.map((meal) => (
            <li
              key={meal.id}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <span className="min-w-0 truncate">
                {meal.name}
                <span className="ml-1 text-xs text-ink-faint">
                  {meal.totals.energyKcal.toLocaleString()} kcal · {meal.components.length} {meal.components.length === 1 ? 'food' : 'foods'}
                </span>
              </span>
              <button
                type="button"
                className="btn-ghost shrink-0"
                onClick={() => logMeal(meal)}
                disabled={pending || !meal.loggable}
                title={
                  meal.loggable
                    ? undefined
                    : 'One of its foods is gone — fix it under Foods'
                }
              >
                Log
              </button>
            </li>
          ))}
        </ul>
      )}

      {meals.length > 0 && (
        <ul className="space-y-1.5 border-t border-border pt-3">
          {meals.slice(0, 5).map((meal) => (
            <li
              key={`${meal.day}-${meal.slot}`}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <span className="min-w-0 truncate text-ink-muted">
                {SLOT_LABELS[meal.slot]}, {formatDay(meal.day)}
                <span className="ml-1 text-xs text-ink-faint">
                  {meal.totals.energyKcal.toLocaleString()} kcal
                </span>
              </span>
              <button
                type="button"
                className="btn-ghost shrink-0"
                onClick={() => repeat(meal)}
                disabled={pending}
              >
                Repeat
              </button>
            </li>
          ))}
        </ul>
      )}
      <LogRecipeSheet meal={logging} foods={overview.foods} day={day} onClose={() => setLogging(null)} />
    </Panel>
  );
}

// ------------------------------------------------------------------ foods tab

function FoodsTab({
  overview,
  onShare,
  onLog,
}: {
  overview: NutritionOverview;
  onShare?: (source: PostSelection) => void;
  /** Opens the log sheet with this food chosen. */
  onLog: (food: FoodWithUsage) => void;
}) {
  const [view, setView] = useState<'foods' | 'recipes'>('foods');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'favourites' | 'archived'>('all');
  // One of the person's most used brands, or every brand.
  const [brand, setBrand] = useState<string | null>(null);
  const [managingBrands, setManagingBrands] = useState(false);
  const brands = useBrands();
  const [editing, setEditing] = useState<Food | null>(null);
  const [adding, setAdding] = useState(false);
  const { run, pending } = useAction();

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return overview.foods.filter((food) => {
      if (filter === 'archived' ? !food.archived : food.archived) return false;
      if (filter === 'favourites' && !food.favourite) return false;
      if (brand && brandKey(food.brand) !== brand) return false;
      if (!needle) return true;
      return `${food.name} ${food.brand ?? ''}`.toLowerCase().includes(needle);
    });
  }, [overview.foods, query, filter, brand]);
  const counts = useMemo(
    () => ({
      all: overview.foods.filter((food) => !food.archived).length,
      favourites: overview.foods.filter((food) => food.favourite && !food.archived)
        .length,
      archived: overview.foods.filter((food) => food.archived).length,
    }),
    [overview.foods],
  );

  const toggleFavourite = (food: Food) =>
    void run(async () =>
      api.patch(`/nutrition/foods/${food.id}`, { favourite: !food.favourite }),
    );

  const remove = (food: Food) =>
    void run(async () => api.delete(`/nutrition/foods/${food.id}`));

  return (
    <div className="space-y-5">
      {/* LP-115: your foods and your recipes, one switch apart (recipes were easy to miss below). */}
      <div className="flex gap-1 rounded-full border border-border p-1" role="group" aria-label="Foods or recipes">
        {(['foods', 'recipes'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={view === option}
            onClick={() => setView(option)}
            className={clsx('flex-1 rounded-full px-3 py-1.5 text-sm font-medium', view === option ? 'bg-ink text-surface' : 'text-ink-muted hover:bg-ink/5')}
          >
            {option === 'foods' ? 'Foods' : 'Recipes'}
          </button>
        ))}
      </div>
      {view === 'foods' && (
      <Panel
        title="Your foods"
        description={`${counts.all} foods · most eaten first`}
        actions={
          <>
            {onShare && overview.foods.some((f) => !f.archived) && (
              <button
                className="btn-ghost px-2.5"
                onClick={() => onShare({ kind: 'database' })}
                aria-label="Share database"
                title="Share database"
              >
                <Share2 size={15} />
                <span className="hidden sm:inline">Share database</span>
              </button>
            )}
            <button
              type="button"
              className="btn-primary px-3"
              onClick={() => setAdding(true)}
            >
              <Plus size={15} /> Add<span className="hidden sm:inline"> a food</span>
            </button>
          </>
        }
      >
        <div className="mb-4 space-y-2">
          <div className="relative">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"
              aria-hidden
            />
            <Input
              type="search"
              placeholder="Search by name or brand…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-9"
            />
          </div>
          <div
            className="flex gap-1.5 overflow-x-auto"
            role="group"
            aria-label="Show"
          >
            {(
              [
                ['all', 'All'],
                ['favourites', '★ Favourites'],
                ['archived', 'Archived'],
              ] as const
            ).map(([value, label]) =>
              value === 'archived' && counts.archived === 0 ? null : (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  aria-pressed={filter === value}
                  className={clsx(
                    'flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition',
                    filter === value
                      ? 'border-accent bg-accent/10 text-ink'
                      : 'border-border text-ink-muted hover:text-ink',
                  )}
                >
                  {label}
                  <span className="tabular text-ink-faint">{counts[value]}</span>
                </button>
              ),
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <BrandFilter foods={overview.foods} value={brand} onChange={setBrand} className="min-w-0 flex-1" />
            <button
              type="button"
              onClick={() => setManagingBrands(true)}
              className="ml-auto flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium text-ink-muted transition hover:text-ink"
            >
              <Tags size={13} aria-hidden /> Brands
            </button>
          </div>
          {!overview.foodLookup.available && (
            <p className="text-xs text-warning">
              Open Food Facts is unavailable — manual entry works as normal
            </p>
          )}
        </div>

        {shown.length === 0 ? (
          <EmptyState
            message={
              overview.foods.length === 0
                ? 'Nothing here yet. Add the ten things you eat most and the rest takes care of itself.'
                : 'Nothing matching that.'
            }
            action={
              <button
                type="button"
                className="btn-primary"
                onClick={() => setAdding(true)}
              >
                Add a food
              </button>
            }
          />
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {shown.map((food) => (
              <FoodCard
                key={food.id}
                food={food}
                busy={pending}
                onEdit={() => setEditing(food)}
                onFavourite={() => toggleFavourite(food)}
                onDelete={() => remove(food)}
                brand={brands.find(food.brand)}
                onLog={food.archived ? undefined : () => onLog(food)}
                onShare={
                  onShare
                    ? () => onShare({ kind: 'food', foodId: food.id })
                    : undefined
                }
              />
            ))}
          </ul>
        )}
      </Panel>
      )}

      <BrandsManager open={managingBrands} onClose={() => setManagingBrands(false)} />

      {view === 'recipes' && (
        <SavedMealsPanel
          overview={overview}
          onShare={onShare}
        />
      )}

      {/* Spec 042: days of meals, built from the recipes and foods above. */}
      <Panel title="Meal plans" description="Plan days of eating, log a day in one tap, and share a plan.">
        <MealPlans canLog />
      </Panel>

      {/* Spec 042: a meal plan paired with a training plan. */}
      <Panel title="Programmes" description="A meal plan and a training plan that go together: start both, or share them as one post.">
        <Programmes canUse />
      </Panel>

      {view === 'foods' && (
        <PublicFoodsPanel
          hasPublicFoods={overview.hasPublicFoodsToImport}
        />
      )}

      <FoodForm
        open={adding}
        onClose={() => setAdding(false)}
        lookupAvailable={overview.foodLookup.available}
        lookupReason={overview.foodLookup.reason}
      />
      {editing && (
        <FoodForm
          open
          onClose={() => setEditing(null)}
          food={editing}
          lookupAvailable={overview.foodLookup.available}
          lookupReason={overview.foodLookup.reason}
        />
      )}
    </div>
  );
}

function SavedMealsPanel({
  overview,
  onShare,
}: {
  overview: NutritionOverview;
  onShare?: (source: PostSelection) => void;
}) {
  const { run, pending } = useAction();
  // Spec 042: a recipe can be written here too, with or without foods behind it.
  const [editing, setEditing] = useState<SavedMeal | 'new' | null>(null);

  const remove = (id: string) =>
    void run(async () => api.delete(`/nutrition/meals/${id}`));

  return (
    <Panel
      title="Recipes and saved meals"
      description="Recipes with their method, and groups of foods you log together. Write a recipe, or save a logged meal from its bookmark icon."
    >
      <button type="button" className="btn-ghost mb-2" onClick={() => setEditing('new')}>
        New recipe
      </button>
      {editing !== null && (
        <RecipeEditor
          meal={editing === 'new' ? undefined : editing}
          foods={overview.foods.filter((food) => !food.archived)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
          }}
        />
      )}
      {overview.savedMeals.length === 0 ? (
        <EmptyState message="None yet. Log a breakfast you repeat, then tap its bookmark icon to save it." />
      ) : (
        <ul className="divide-y divide-border">
          {overview.savedMeals.map((meal) => (
            <li key={meal.id} className="py-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 truncate">
                  {meal.name}
                  <span className="ml-2 text-xs text-ink-faint">
                    {meal.components.length ? `${meal.totals.energyKcal.toLocaleString()} kcal · P ${mgToG(meal.totals.proteinMg)}g` : 'no nutrition numbers'}
                  </span>
                </p>
                <div className="flex shrink-0 items-center gap-3">
                  <button type="button" className="text-xs text-accent" aria-label={`Edit ${meal.name}`} onClick={() => setEditing(meal)}>
                    Edit
                  </button>
                  {onShare && (meal.loggable || (!meal.components.length && !!(meal.ingredients?.length || meal.steps?.length))) && (
                    <button
                      type="button"
                      className="text-xs text-accent"
                      aria-label={`Share ${meal.name}`}
                      onClick={() =>
                        onShare({ kind: 'combination', savedMealId: meal.id })
                      }
                    >
                      Share
                    </button>
                  )}
                  <button
                    type="button"
                    className="p-1 text-xs text-ink-faint hover:text-danger"
                    onClick={() => remove(meal.id)}
                    disabled={pending}
                    aria-label={`Delete ${meal.name}`}
                  >
                    ✕
                  </button>
                </div>
              </div>
              <p className="mt-0.5 text-xs text-ink-faint">
                {meal.components
                  .map((component) =>
                    component.missing
                      ? 'a food that no longer exists'
                      : `${component.name} ${component.amount}${component.unit ?? ''}`,
                  )
                  .join(' + ')}
              </p>
              {!meal.loggable && (
                <p className="mt-1 text-xs text-warning">
                  One of its foods is gone, so this cannot be logged until it is
                  fixed.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ targets

function TargetsPanel({ targets }: { targets: NutritionTargets }) {
  if (!targets.available) {
    const missing = targets.missingInputs.map(
      (input) => MISSING_INPUT_LABELS[input] ?? input,
    );
    return (
      <Panel title="Your targets">
        <p className="text-sm text-ink-muted">
          {missing.length > 0
            ? `Still missing ${listInWords(missing)}. Fill that in on the left and every target appears here with the equation behind it.`
            : 'Fill in the numbers on the left and the targets appear here, each one showing how it was worked out.'}
        </p>
      </Panel>
    );
  }

  const rows: { label: string; figure?: TargetFigure; unit: string }[] = [
    { label: 'Basal rate', figure: targets.bmr, unit: 'kcal' },
    { label: 'Maintenance', figure: targets.tdee, unit: 'kcal' },
    { label: 'Daily calories', figure: targets.energyKcal, unit: 'kcal' },
    { label: 'Protein', figure: targets.proteinG, unit: 'g' },
    { label: 'Carbs', figure: targets.carbG, unit: 'g' },
    { label: 'Fat', figure: targets.fatG, unit: 'g' },
    { label: 'Fibre', figure: targets.fibreG, unit: 'g' },
  ];

  const plan = targets.plan;
  const metricLabel: Record<PlanRuleMetric, string> = { energy: 'Calories', protein: 'Protein', carb: 'Carbs', fat: 'Fat', fibre: 'Fibre', sugar: 'Sugar', satFat: 'Saturated fat' };
  const appValue: Partial<Record<PlanRuleMetric, number>> = { energy: plan?.app.energyKcal, protein: plan?.app.proteinG, carb: plan?.app.carbG, fat: plan?.app.fatG };
  const limit = (rule: NonNullable<typeof plan>['rules'][number]) => {
    const unit = rule.metric === 'energy' ? 'kcal' : 'g';
    const f = (n: number) => `${n.toLocaleString('en-GB')} ${unit}`;
    if (rule.target !== undefined) return `about ${f(rule.target)}`;
    if (rule.low !== undefined && rule.high !== undefined) return rule.conflict ? `at least ${f(rule.low)} and at most ${f(rule.high)}` : `${rule.low.toLocaleString('en-GB')}–${f(rule.high)}`;
    return rule.low !== undefined ? `at least ${f(rule.low)}` : `at most ${f(rule.high as number)}`;
  };
  return (
    <Panel
      title="Your targets"
      description="Every figure says where it came from. Tap “est” to see how it was worked out."
    >
      {/* Spec 043: daily rules from followed plans replace the app's own numbers. */}
      {plan && (
        <div className="mb-3 rounded-xl border border-accent/30 bg-accent-solid/5 p-3">
          <p className="text-sm font-semibold">From plans you follow</p>
          <ul className="mt-1 space-y-1 text-sm">
            {plan.rules.map((rule) => (
              <li key={rule.metric} className={rule.conflict ? 'text-danger' : undefined}>
                {metricLabel[rule.metric]}: {limit(rule)} <span className="text-ink-faint">· {rule.planNames.join(', ')}</span>
                {appValue[rule.metric] !== undefined && (
                  <span className="text-ink-faint">
                    {' '}
                    (the app would suggest {appValue[rule.metric]?.toLocaleString('en-GB')} {rule.metric === 'energy' ? 'kcal' : 'g'})
                  </span>
                )}
                {rule.conflict && <span> · your plans disagree here</span>}
              </li>
            ))}
          </ul>
          {plan.carbFromRest && <p className="mt-1 text-xs text-ink-faint">Carbs are the calories left after protein and fat.</p>}
          <p className="mt-1 text-xs text-ink-faint">Stop following them in Food → Today to go back to the app’s targets.</p>
        </div>
      )}
      {/* Spec 043: the target weight against the goal. */}
      {targets.targetWeight && (
        <p className={clsx('mb-3 rounded-xl px-3 py-2 text-sm', targets.targetWeight.status === 'mismatch' ? 'bg-warning-solid/10 text-warning' : 'bg-surface text-ink-muted')}>
          {targets.targetWeight.status === 'there'
            ? `You are within a kilogram of your target weight of ${targets.targetWeight.grams / 1000} kg.`
            : targets.targetWeight.status === 'heading'
              ? `Target weight ${targets.targetWeight.grams / 1000} kg (${targets.targetWeight.diffKg > 0 ? '+' : ''}${targets.targetWeight.diffKg} kg): about ${targets.targetWeight.weeks?.value} weeks at this goal's pace.`
              : `Your target weight of ${targets.targetWeight.grams / 1000} kg is ${targets.targetWeight.diffKg > 0 ? 'above' : 'below'} where you are, but this goal ${targets.projectedWeeklyChangeKg && targets.projectedWeeklyChangeKg !== 0 ? (targets.projectedWeeklyChangeKg > 0 ? 'gains' : 'loses') : 'keeps your weight steady'}. Choose a goal that ${targets.targetWeight.diffKg > 0 ? 'gains' : 'loses'} weight to head there.`}
          {targets.targetWeight.weeks && <EstimateMark basis={targets.targetWeight.weeks.basis} />}
        </p>
      )}
      <dl className="divide-y divide-border">
        {rows.map((row) =>
          row.figure == null ? null : (
            <div
              key={row.label}
              className="flex items-baseline justify-between gap-3 py-2"
            >
              <dt className="text-sm text-ink-muted">
                {row.label}
                {isRecorded(row.figure) ? (
                  <span className="ml-1.5 text-[10px] uppercase tracking-wide text-ink-faint">
                    yours
                  </span>
                ) : (
                  <EstimateMark
                    basis={(row.figure as Estimate<number>).basis}
                  />
                )}
              </dt>
              <dd className="tabular text-sm font-semibold">
                {row.figure.value.toLocaleString()}
                <span className="ml-1 text-xs font-normal text-ink-faint">
                  {row.unit}
                </span>
              </dd>
            </div>
          ),
        )}
      </dl>

      <div className="mt-3 space-y-2 text-xs">
        {targets.bodyFatRecordedPct != null ? (
          <p className="text-ink-faint">
            Using your recorded body fat of{' '}
            {Math.round(targets.bodyFatRecordedPct * 1000) / 10}%, so protein
            and fat are set against lean mass.
          </p>
        ) : (
          targets.bodyFatPct && (
            <p className="text-ink-faint">
              Body fat looks like roughly{' '}
              {Math.round(targets.bodyFatPct.value * 100)}%
              <EstimateMark basis={targets.bodyFatPct.basis} /> — shown for
              reference only. It is not used in the calorie maths; record a
              measured figure with a weigh-in and it will be.
            </p>
          )
        )}

        {targets.projectedWeeklyChangeKg != null && (
          <p
            className={clsx(
              targets.rateVerdict === 'fast'
                ? 'text-warning'
                : targets.rateVerdict === 'slow'
                  ? 'text-ink-faint'
                  : 'text-success',
            )}
          >
            At this target you would change about{' '}
            <span className="tabular font-semibold">
              {targets.projectedWeeklyChangeKg > 0 ? '+' : ''}
              {targets.projectedWeeklyChangeKg} kg
            </span>{' '}
            a week
            <EstimateMark basis="Energy difference from maintenance × 7 ÷ 7,700 kcal per kg. A rule of thumb: real loss slows as you get lighter, because maintenance falls with you." />
            {targets.rateVerdict === 'fast' &&
              ' — faster than is usually worth it.'}
            {targets.rateVerdict === 'slow' &&
              ' — slow enough to be hard to see week to week.'}
          </p>
        )}

        {targets.floorApplied && (
          <p className="rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-3 py-2 text-warning">
            {targets.floorApplied.reason}
          </p>
        )}

        {targets.macroAdjustment && (
          <p className="rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-3 py-2 text-warning">
            {targets.macroAdjustment.reason}
          </p>
        )}

        {targets.goalNote && (
          <p className="text-ink-faint">{targets.goalNote}</p>
        )}
      </div>
    </Panel>
  );
}

/**
 * Spec 029: what is waiting on this device, said plainly. Totals that include meals not yet saved
 * say so; a meal the server refused (its food was deleted meanwhile, say) stays listed with the
 * reason until it is discarded, never silently dropped.
 */
function FoodSyncNotes({ overview }: { overview: NutritionOverview }) {
  const offline = useFoodOffline();
  const refused = useRefusedFood();
  const unsaved = unsavedCount(overview);
  if (!offline && !refused.length && !unsaved) return null;
  return (
    <div className="space-y-2">
      {(offline || unsaved > 0) && (
        <p className="text-xs text-warning">
          {offline ? 'No connection. ' : ''}
          {unsaved > 0
            ? mealsNotKept(overview)
              ? // LP-435: such a day shows no totals.
                `${unsaved} meal${unsaved === 1 ? ' is' : 's are'} not saved yet; kept on this device and sent when there is a connection.`
              : `These totals include ${unsaved} meal${unsaved === 1 ? '' : 's'} not saved yet; they are kept on this device and sent when there is a connection.`
            : 'Changes are kept on this device and sent when it is back.'}
        </p>
      )}
      {refused.map((item) => (
        <div
          key={item.id}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-3 py-2 text-xs"
        >
          <p className="min-w-0 flex-1">
            <span className="font-medium">{item.label ?? 'A change'} was not saved.</span>{' '}
            {item.lastError ?? 'The server refused it.'}
          </p>
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs"
            onClick={() => {
              if (window.confirm('Discard this change? It is not on the server.')) void discardFoodWrite(item.id);
            }}
          >
            Discard
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * LP-470: a meal's rows with `null` where the placeholder goes: at `index` among the rows other than
 * the carried food's (which stays, folded, where it was).
 */
function rowsWithPlaceholder(items: MealItem[], carriedId: string | null, index: number | null, render: (item: MealItem) => ReactNode): (ReactNode | null)[] {
  const out: (ReactNode | null)[] = [];
  let seen = 0;
  for (const item of items) {
    const carried = item.kind === 'entry' && item.entry.id === carriedId;
    if (!carried && seen === index) out.push(null);
    if (!carried) seen += 1;
    out.push(render(item));
  }
  if (index !== null && index >= seen) out.push(null);
  return out;
}

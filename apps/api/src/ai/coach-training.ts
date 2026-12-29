import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  MEAL_PLAN_LIMITS,
  MEAL_SLOTS,
  PLAN_LIMITS,
  PLAN_RULE_BASES,
  PLAN_RULE_KINDS,
  PLAN_RULE_LIMITS,
  PLAN_RULE_METRICS,
  PLAN_RULE_SCOPES,
  type PlanRule,
  type PlanRuleInput,
  type AiCard,
  type AiLogItem,
  type AiMealPlanCard,
  type AiTrainingPlanCard,
  type ExerciseListItem,
  type MealSlot,
  type PlanDetail,
  type PlanTarget,
  type WorkoutSet,
} from '@life-portal/shared-types';
import { NutritionService } from '../nutrition/nutrition.service';
import { MealPlansService } from '../nutrition/meal-plans';
import { WorldFoodsService } from '../nutrition/world-foods';
import { CatalogueService } from '../training/catalogue.service';
import { PlansService } from '../training/plans.service';
import { SessionsService } from '../training/sessions.service';
import { TrainingSummaryService } from '../training/summary.service';
import { TrainingRankService } from '../training/rank.service';
import { TrainingProfileService } from '../training/profile.service';
import { ProgressService } from '../training/progress.service';
import { TrainingLevelService } from '../training/level.service';
import { describePlanRule, planRuleProblem, trainingDaysText, rankImportMatches } from '@life-portal/shared-domain';
import type { ChatTool } from './chat-providers';
import { coachAlternatives, keptAlternatives, savedAlternatives, slotBefore } from './coach-alternatives';
import { proposedTargets } from './coach-targets';

export { proposedTargets };

/**
 * LP-119/120/121: what the AI coach knows about the person's training, and the plans it can
 * propose. Reads go through Training's own services, so the coach sees exactly what the person's
 * own Training screens show them, nothing of anyone else's. Proposals are cards: nothing is saved
 * until the person taps Save, and then through the same writes as the plan editors.
 */
/**
 * LP-199: rules the coach wrote, checked like the rules editor checks them (`planRuleProblem`).
 * The coach writes grams; a macro's amount, per-kg and per-100 numbers are stored in mg.
 * `undefined` when the coach left the list out (a change then keeps the plan's rules).
 */
export function coachRules(raw: unknown, max: number, problems: string[]): PlanRuleInput[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rules: PlanRuleInput[] = [];
  for (const item of raw.slice(0, max)) {
    const each = item?.each === true;
    const rule = {
      metric: item?.metric,
      scope: item?.scope,
      kind: item?.kind,
      basis: item?.basis,
      ...(each ? { each: true } : {}),
    } as PlanRuleInput;
    const grams = rule.metric !== 'energy' && rule.basis !== 'share';
    const number = (value: unknown) => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? Math.round(grams ? n * 1000 : n) : undefined;
    };
    if (rule.kind === 'between') Object.assign(rule, { low: number(item?.low), high: number(item?.high) });
    else Object.assign(rule, { value: number(item?.value) });
    if (rule.kind === 'about' && number(item?.tolerancePct) !== undefined) rule.tolerancePct = Math.round(Number(item.tolerancePct));
    const problem = planRuleProblem(rule);
    if (problem) problems.push(`a rule (${[item?.metric, item?.scope, item?.kind, item?.basis].join(' ')}): ${problem}`);
    else rules.push(rule);
  }
  return rules;
}

/** LP-199: a rule as the coach reads it back: the sentence, and the fields to send it again. */
export function ruleLine(rule: PlanRule | PlanRuleInput): string {
  const grams = rule.metric !== 'energy' && rule.basis !== 'share';
  const n = (value?: number) => (value === undefined ? undefined : grams ? value / 1000 : value);
  const fields = { metric: rule.metric, scope: rule.scope, kind: rule.kind, basis: rule.basis, value: n(rule.value), low: n(rule.low), high: n(rule.high), tolerancePct: rule.tolerancePct, each: rule.each || undefined };
  return `${describePlanRule(rule)} ${JSON.stringify(fields)}`;
}

/** LP-199: the shape of a rule the coach writes; numbers in grams, kcal or percent. */
const ruleList = (description: string) => ({
  type: 'array',
  description,
  items: {
    type: 'object',
    properties: {
      metric: { type: 'string', enum: [...PLAN_RULE_METRICS], description: 'energy (kcal), protein, carb, fat, fibre; sugar and satFat only with each: true.' },
      scope: { type: 'string', enum: [...PLAN_RULE_SCOPES], description: 'The whole day or one meal.' },
      kind: { type: 'string', enum: [...PLAN_RULE_KINDS] },
      basis: { type: 'string', enum: [...PLAN_RULE_BASES], description: 'amount: kcal, or grams of the macro. perKg / perKgTarget: the same per kg of current / target weight. share: whole percent of the calories there from the macro (energy at a meal: of the day\'s calories). per100: per 100 g of a food, only with each: true.' },
      value: { type: 'number', description: 'For atLeast, atMost, about. Grams for a macro (e.g. 1.8 per kg, 150), kcal for energy, percent for a share. 0 for between.' },
      low: { type: 'number', description: 'For between, else 0.' },
      high: { type: 'number', description: 'For between, else 0.' },
      tolerancePct: { type: 'number', description: 'For about: percent either side (default 10), else 0.' },
      each: { type: 'boolean', description: 'true: checked on each food at that place rather than the total ("each snack under 10 g sugar per 100 g").' },
    },
    required: ['metric', 'scope', 'kind', 'basis', 'value'],
    additionalProperties: false,
  },
});
const RULES_FOR_EVERY_DAY = ruleList('Rules for every day of the plan (at most 20). When changing a plan: the whole list as it should be, or leave out to keep its rules as they are.');
const RULES_FOR_ONE_DAY = ruleList('Rules for this day only (at most 10). When changing a plan: the whole list for this day, or leave out to keep them.');

export const TRAINING_TOOLS: ChatTool[] = [
  {
    name: 'get_training',
    description:
      'The person\'s training: workouts this week, level, their training plans (and what is next), and their recent workouts (day, plan, minutes, exercises). Use before talking about their training or proposing a plan.',
    parameters: { type: 'object', properties: { days: { type: 'integer', description: 'How far back for recent workouts, 1 to 60.' } }, required: ['days'], additionalProperties: false },
  },
  {
    name: 'get_workout',
    description: 'One workout in full: every exercise with its sets (weight, reps, time, distance). The id comes from get_training.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'get_exercise',
    description:
      'One exercise\'s history for the person: their recent sessions of it with sets, estimated one-rep max, records, and strength rank. By name; it answers with the closest exercise it found.',
    parameters: { type: 'object', properties: { name: { type: 'string', description: 'e.g. "bench press".' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'search_exercises',
    description:
      'Find exercises the person can use (the shared catalogue and their own) by name, muscle or equipment. Returns refs "ex:<id>" for propose_workout_plan. Look up every exercise of a plan in ONE call: put all the names in query, separated by ";" (e.g. "bench press; lat pulldown; cable fly"). Use empty strings for filters you do not need.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'One name, or several separated by ";" (up to 15), or empty.' },
        muscle: { type: 'string', description: 'A muscle such as chest, back, quadriceps, hamstrings, glutes, shoulders, biceps, triceps, abdominals, calves; or empty.' },
        equipment: { type: 'string', description: 'barbell, dumbbell, kettlebell, cable, machine, band, bodyweight, plate, other; or empty.' },
      },
      required: ['query', 'muscle', 'equipment'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_plan',
    description:
      'One of the person\'s training plans in full: each workout (with its id) and each exercise as an "ex:<id>" ref with sets, reps, weight, rest and note. The plan id comes from get_training ("plan:<id>"). Read it before proposing changes to it.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'get_meal_plans',
    description:
      'The person\'s meal plans. With an empty id: each plan\'s id, name, days and whether they follow it. With an id: the plan in full, each day (with its id) and each line as a ref ("own:<id>" food or "meal:<id>" recipe) with its amount and kcal. Read it before proposing changes to it.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'propose_workout_plan',
    strict: false,
    description:
      'Show the person a card with a training plan to save: workouts (days) of exercises from search_exercises, each with its sets. Nothing is saved until they tap Save. Fit it to what they told you (days a week, equipment, goal, level) and to their history. To CHANGE one of their plans instead, read it with get_plan, give its id in replacePlanId and send the whole plan as it should be after the change (keep each workout\'s id), with what changed in a few words in changes; when only the name, description, training days or next workout change, leave workouts out and they stay as they are. It can also set the weekdays the plan is trained on (trainingDays) and which workout comes next (nextWorkout).',
    parameters: {
      type: 'object',
      properties: {
        replacePlanId: { type: 'string', description: 'The id of the plan of theirs this changes (from get_plan), or empty for a new plan.' },
        changes: { type: 'string', description: 'When changing a plan: what changed, short, e.g. "Push: dips → cable fly". Else empty.' },
        name: { type: 'string' },
        description: { type: 'string', description: 'One or two sentences on who it is for and how to progress, or empty.' },
        trainingDays: { type: 'array', items: { type: 'integer' }, description: 'The weekdays it is trained on, 1 Monday to 7 Sunday, e.g. [2, 4, 6, 7]. An empty list clears them; leave out to keep them as they are (or for a new plan without fixed days).' },
        nextWorkout: { type: 'string', description: 'The name (or id) of the workout they should do next, when they say which, or when they want to switch to this plan (give its first workout): saving it then makes this their current plan, and the plan before it stops being offered. Leave out otherwise: workouts follow in order. Never reorder the workouts for this.' },
        workouts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'When changing a plan: the workout\'s id from get_plan to keep it, or empty for a new workout.' },
              name: { type: 'string', description: 'e.g. "Upper A" or "Monday: legs".' },
              exercises: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    ref: { type: 'string', description: 'An "ex:<id>" ref from search_exercises.' },
                    sets: { type: 'integer', description: 'Working sets, 1 to 10.' },
                    reps: { type: 'integer', description: 'Reps per set (the bottom of a range), or 0 for a timed exercise.' },
                    repsMax: { type: 'integer', description: 'The top of a rep range, or 0 for a fixed number.' },
                    seconds: { type: 'integer', description: 'Seconds per set for a timed exercise, or 0.' },
                    weightKg: { type: 'number', description: 'A starting weight in kg from their history, or 0 to leave it for them.' },
                    restSeconds: { type: 'integer', description: 'Rest between sets, 0 to 900.' },
                    note: { type: 'string', description: 'A short cue, or empty.' },
                    alternatives: {
                      type: 'array',
                      description: `Other exercises that can take this one's place, in order, at most ${PLAN_LIMITS.alternatives}. The full list as it should be. To remove them send an empty list []: left out, the plan's stay.`,
                      items: {
                        type: 'object',
                        properties: {
                          ref: { type: 'string', description: 'An "ex:<id>" ref from search_exercises or get_plan.' },
                          sets: { type: 'integer' },
                          reps: { type: 'integer' },
                          repsMax: { type: 'integer' },
                          seconds: { type: 'integer' },
                          weightKg: { type: 'number', description: 'From their history of this exercise, or leave out.' },
                          restSeconds: { type: 'integer' },
                        },
                        required: ['ref'],
                        additionalProperties: false,
                      },
                    },
                    rotation: { type: 'string', enum: ['rotate', 'pick'], description: 'With alternatives: rotate takes turns from workout to workout, pick asks the person at each start (for backups, such as when a machine is taken). Left out, it stays as it is, or rotate for new ones.' },
                  },
                  required: ['ref', 'sets', 'reps', 'repsMax', 'seconds', 'weightKg', 'restSeconds', 'note'],
                  additionalProperties: false,
                },
              },
            },
            required: ['name', 'exercises'],
            additionalProperties: false,
          },
        },
      },
      required: ['name', 'description'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_meal_plan',
    strict: false,
    description:
      'Show the person a card with a meal plan to save: days of meals, each food a ref from search_foods with grams or ml, and rules if they help (a plan may be rules alone, with no days: its rules apply every day once they follow it). Nothing is saved until they tap Save. Aim each day at their targets; prefer their own foods. To CHANGE one of their meal plans instead, read it with get_meal_plans, give its id in replaceMealPlanId and send every day as it should be after the change (keep each day\'s id; a recipe line stays as its "meal:<id>" ref), with what changed in changes.',
    parameters: {
      type: 'object',
      properties: {
        replaceMealPlanId: { type: 'string', description: 'The id of the meal plan of theirs this changes, or empty for a new plan.' },
        changes: { type: 'string', description: 'When changing a plan: what changed, short. Else empty.' },
        name: { type: 'string' },
        description: { type: 'string', description: 'One or two sentences, or empty.' },
        rules: RULES_FOR_EVERY_DAY,
        days: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              rules: RULES_FOR_ONE_DAY,
              id: { type: 'string', description: 'When changing a plan: the day\'s id from get_meal_plans, or empty.' },
              name: { type: 'string', description: 'e.g. "Day 1" or "Training day".' },
              meals: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    slot: { type: 'string', enum: [...MEAL_SLOTS] },
                    ref: { type: 'string', description: 'A ref from search_foods, or a "meal:<id>" recipe already in the plan.' },
                    amount: { type: 'number', description: 'Grams or ml (for a recipe: its amount from get_meal_plans, or 0).' },
                  },
                  required: ['slot', 'ref', 'amount'],
                  additionalProperties: false,
                },
              },
            },
            required: ['name', 'meals'],
            additionalProperties: false,
          },
        },
      },
      required: ['name', 'description', 'days'],
      additionalProperties: false,
    },
  },
];

export const TRAINING_TOOL_NAMES = new Set(TRAINING_TOOLS.map((tool) => tool.name));

const kg = (grams?: number) => (grams == null ? undefined : `${Math.round(grams / 100) / 10} kg`);
const minutes = (seconds: number) => `${Math.round(seconds / 60)} min`;
const daysBefore = (day: string, count: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - count);
  return date.toISOString().slice(0, 10);
};

/** A record's value in its own unit (records keep grams, reps, seconds, metres, or s/km). */
function recordValue(kind: string, value: number): string {
  if (kind === 'heaviest' || kind === 'best_1rm' || kind === 'best_volume') return kg(value) ?? String(value);
  if (kind === 'longest' || kind === 'longest_duration') return `${value} s`;
  if (kind === 'farthest' || kind === 'longest_distance') return `${value} m`;
  if (kind === 'fastest_pace') return `${value} s/km`;
  return `${value} reps`;
}

/** A set as the coach reads it: "60 kg × 8", "bodyweight × 12", "45 s", "2,000 m in 9 min". */
/**
 * LP-318: adds a plan card to this answer's cards. A card changing a plan that already has a card
 * in this answer takes that card's place (the model sometimes proposes the same change two or three
 * times in one turn), so a plan is never saved twice from one answer. False when the answer is full.
 */
/**
 * LP-322: the most cards one answer may carry (each saved on its own tap, or all with "Apply all").
 * Enough for a day's meals, or a swap (remove one entry, log another) with room to spare.
 */
export const MAX_CARDS_PER_ANSWER = 5;

export function addPlanCard(cards: AiCard[], card: AiCard & { kind: 'trainingPlan' | 'mealPlan' }): boolean {
  const replacing = card.replaces?.id;
  const same = replacing ? cards.findIndex((each) => each.kind === card.kind && (each as typeof card).replaces?.id === replacing) : -1;
  if (same >= 0) {
    cards[same] = card;
    return true;
  }
  if (cards.length >= MAX_CARDS_PER_ANSWER) return false;
  cards.push(card);
  return true;
}

/** LP-522: the alternatives on a card, for the coach to describe. */
function alternativesText(workouts: AiTrainingPlanCard['plan']['workouts']): string {
  const lines = workouts.flatMap((workout) =>
    workout.exercises.flatMap((exercise) =>
      exercise.alternatives?.length ? [`${workout.name}, ${exercise.name}: ${exercise.alternatives.map((alt) => alt.name).join(', ')} (${exercise.rotation === 'pick' ? 'they pick' : 'taking turns'})`] : [],
    ),
  );
  return lines.length ? ` Alternatives: ${lines.join('; ')}.` : '';
}

export function setText(set: Pick<WorkoutSet, 'reps' | 'weightGrams' | 'assistGrams' | 'durationSeconds' | 'distanceMeters' | 'type'>): string {
  const parts: string[] = [];
  if (set.reps != null) parts.push(set.weightGrams != null ? `${kg(set.weightGrams)} × ${set.reps}` : set.assistGrams != null ? `assisted ${kg(set.assistGrams)} × ${set.reps}` : `${set.reps} reps`);
  if (set.distanceMeters != null) parts.push(`${set.distanceMeters} m`);
  if (set.durationSeconds != null) parts.push(set.durationSeconds >= 120 ? minutes(set.durationSeconds) : `${set.durationSeconds} s`);
  const text = parts.join(' in ') || 'set';
  return set.type && set.type !== 'working' ? `${text} (${set.type})` : text;
}

@Injectable()
export class CoachTrainingTools {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly plans: PlansService,
    private readonly sessions: SessionsService,
    private readonly summary: TrainingSummaryService,
    private readonly rank: TrainingRankService,
    private readonly profile: TrainingProfileService,
    private readonly progress: ProgressService,
    private readonly level: TrainingLevelService,
    private readonly nutrition: NutritionService,
    private readonly world: WorldFoodsService,
    private readonly mealPlans: MealPlansService,
  ) {}

  /** One line for the coach's context each turn: enough to know whether to look further. */
  async contextLine(userId: string, today: string): Promise<string> {
    try {
      const [summary, list] = await Promise.all([this.summary.summary(userId, today), this.plans.list(userId)]);
      const plans = list.own.map((plan) => plan.name).slice(0, 5);
      return `Training: ${summary.workoutsThisWeek} workout(s) this week${summary.daysSinceLast != null ? `, last one ${summary.daysSinceLast} day(s) ago` : ''}${plans.length ? `; their plans: ${plans.join(', ')}` : '; no plans of their own yet'}${summary.nextPlanWorkout ? `; next up: ${summary.nextPlanWorkout.workoutName}` : ''}. get_training has the details.`;
    } catch {
      return 'Training: not available.';
    }
  }

  /** One tool call. Never throws: a problem is the answer. */
  async run(userId: string, today: string, name: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    switch (name) {
      case 'get_training':
        return this.training(userId, today, Math.min(60, Math.max(1, Math.round(Number(args['days']) || 14))));
      case 'get_workout':
        return this.workout(userId, typeof args['id'] === 'string' ? args['id'] : '');
      case 'get_exercise':
        return this.exercise(userId, today, typeof args['name'] === 'string' ? args['name'] : '');
      case 'search_exercises':
        return this.searchExercises(userId, args);
      case 'get_plan':
        return this.plan(userId, typeof args['id'] === 'string' ? args['id'] : '');
      case 'get_meal_plans':
        return this.mealPlan(userId, typeof args['id'] === 'string' ? args['id'] : '');
      case 'propose_workout_plan':
        return this.proposeWorkoutPlan(userId, args, cards);
      case 'propose_meal_plan':
        return this.proposeMealPlan(userId, args, cards);
      default:
        return `There is no tool called ${name}.`;
    }
  }

  private async training(userId: string, today: string, days: number): Promise<string> {
    const [summary, level, profile, list, page, now] = await Promise.all([
      this.summary.summary(userId, today),
      this.level.level(userId, today).catch(() => undefined),
      this.profile.read(userId),
      this.plans.list(userId),
      this.sessions.list(userId),
      this.plans.nextUp(userId, today),
    ]);
    const from = daysBefore(today, days - 1);
    const recent = page.sessions.filter((session) => session.day >= from && session.status === 'finished').slice(0, 20);
    const lines = [
      `Unit they use: ${profile.weightUnit}. Default rest ${profile.defaultRestSeconds} s.${level ? ` Level ${level.level}.` : ''}`,
      `This week: ${summary.workoutsThisWeek} workout(s), ${minutes(summary.secondsThisWeek)}.${summary.latestRecord ? ` Latest record: ${summary.latestRecord.exerciseName} (${summary.latestRecord.kind}) on ${summary.latestRecord.day}.` : ''}`,
      list.own.length
        ? `Their plans: ${list.own.map((plan) => `plan:${plan.id} ${plan.name} (${plan.id === now?.planId ? 'current plan, ' : ''}${plan.workoutCount} workouts${plan.lastDoneDay ? `, last done ${plan.lastDoneDay}` : ''}${plan.trainingDays?.length ? `, trained on ${trainingDaysText(plan.trainingDays)}` : ''}${plan.nextWorkout ? `, next: ${plan.nextWorkout.name}` : ''})`).join('; ')}.`
        : 'No plans of their own yet.',
      recent.length ? `Workouts in the last ${days} day(s), newest first (id | day | plan | minutes | exercises):` : `No finished workouts in the last ${days} day(s).`,
      ...recent.map((session) => `${session.id} | ${session.day} | ${session.plan ? `${session.plan.planName}: ${session.plan.workoutName}` : 'free workout'} | ${Math.round(session.durationSeconds / 60)} | ${session.exerciseNames.join(', ')} (${session.setCount} sets)`),
    ];
    return lines.join('\n');
  }

  private async workout(userId: string, id: string): Promise<string> {
    if (!/^[0-9a-f]{24}$/.test(id)) return 'Give a workout id from get_training.';
    const session = await this.sessions.detail(userId, id).catch(() => null);
    if (!session) return 'No such workout.';
    return [
      `${session.day}${session.plan ? `, ${session.plan.planName}: ${session.plan.workoutName}` : ''}, ${minutes(session.durationSeconds)}${session.notes ? `. Notes: ${session.notes.slice(0, 200)}` : ''}`,
      ...session.exercises.map((exercise) => `${exercise.snapshot.name}: ${exercise.sets.map(setText).join(', ') || 'no sets'}`),
    ].join('\n');
  }

  private async plan(userId: string, raw: string): Promise<string> {
    const id = raw.replace(/^plan:/, '');
    if (!/^[0-9a-f]{24}$/.test(id)) return 'Give a plan id from get_training ("plan:<id>").';
    const plan = await this.plans.detail(userId, id).catch(() => null);
    if (!plan) return 'No such plan.';
    const target = (targets: PlanTarget[]) => {
      const first = targets[0];
      if (!first) return 'no sets';
      const what = first.durationSeconds != null ? `${first.durationSeconds} s` : `${first.reps ?? '?'}${first.repsMax ? `–${first.repsMax}` : ''} reps`;
      return `${targets.length} × ${what}${first.weightGrams ? ` @ ${kg(first.weightGrams)}` : ''}`;
    };
    return [
      `plan:${plan.id} "${plan.name}"${plan.isOwn ? '' : ' (a ready-made plan: it cannot be changed, only copied as a new plan)'}${plan.description ? `: ${plan.description.slice(0, 200)}` : ''}`,
      plan.trainingDays?.length ? `Training days: ${trainingDaysText(plan.trainingDays)} (${plan.trainingDays.join(', ')}).` : 'No fixed training days.',
      ...plan.workouts.map((workout) =>
        [
          `Workout ${workout.id} "${workout.name}"${workout.isNext ? ' (next up)' : ''}:`,
          ...workout.exercises.map(
            (exercise) =>
              `- ex:${exercise.exerciseId} ${exercise.exercise.name}: ${target(exercise.targets)}${exercise.restSeconds ? `, rest ${exercise.restSeconds} s` : ''}${exercise.note ? `, note "${exercise.note}"` : ''}${exercise.alternatives?.length ? `; alternatives (${exercise.rotation === 'pick' ? 'they pick at each start' : 'they take turns'}): ${exercise.alternatives.map((alt) => `ex:${alt.exerciseId} ${alt.exercise.name}, ${alt.targets?.length ? target(alt.targets) : 'same sets'}`).join('; ')}` : ''}${exercise.superset ? '; in a superset' : ''}`,
          ),
        ].join('\n'),
      ),
    ].join('\n');
  }

  private async mealPlan(userId: string, id: string): Promise<string> {
    if (!id) {
      const plans = await this.mealPlans.list(userId);
      return plans.length
        ? plans.map((plan) => `${plan.id} "${plan.name}": ${plan.days.length} day(s), about ${plan.dailyAverage.energyKcal} kcal a day${plan.activeSince ? `, following since ${plan.activeSince}` : ''}`).join('\n')
        : 'No meal plans yet.';
    }
    const plan = await this.mealPlans.one(userId, id).catch(() => null);
    if (!plan) return 'No such meal plan.';
    return [
      `${plan.id} "${plan.name}"${plan.description ? `: ${plan.description.slice(0, 200)}` : ''}`,
      ...(plan.rules?.length ? ['Rules for every day:', ...plan.rules.map((rule) => `- ${ruleLine(rule)}`)] : []),
      ...plan.days.map((day) =>
        [
          `Day ${day.id} "${day.name}" (${day.totals.energyKcal} kcal):`,
          ...(day.rules?.length ? ['Rules for this day:', ...day.rules.map((rule) => `- ${ruleLine(rule)}`)] : []),
          ...day.entries.map(
            (entry) =>
              `- ${entry.slot}: ${entry.savedMealId ? `meal:${entry.savedMealId}` : `own:${entry.foodId}`} ${entry.name}${entry.amount ? ` ${entry.amount} ${entry.unit ?? 'g'}` : ''}, ${entry.totals.energyKcal} kcal${entry.options?.length ? ' (has other options: kept)' : ''}`,
          ),
        ].join('\n'),
      ),
    ].join('\n');
  }

  private async findExercise(userId: string, name: string): Promise<ExerciseListItem | undefined> {
    const words = name.trim().slice(0, 60);
    if (words.length < 2) return undefined;
    return (await this.catalogue.list(userId, { q: words, limit: 1 }))[0];
  }

  private async exercise(userId: string, today: string, name: string): Promise<string> {
    const found = await this.findExercise(userId, name);
    if (!found) return `No exercise matches "${name}".`;
    const [history, rank] = await Promise.all([this.progress.history(userId, found.id), this.rank.rank(userId, found.id, today).catch(() => undefined)]);
    if (!history.sessions.length) return `${found.name}: they have not logged it yet.`;
    const best = (session: (typeof history.sessions)[number]) => (session.oneRepMax ? `, estimated 1RM ${kg(session.oneRepMax.valueGrams)}` : '');
    return [
      `${found.name} (${found.primaryMuscles.join(', ')}, ${found.equipmentType}):`,
      ...history.sessions.slice(0, 8).map((session) => `${session.day}: ${session.sets.map(setText).join(', ')}${best(session)}`),
      history.records.length ? `Records: ${history.records.map((record) => `${record.kind.replace(/_/g, ' ')} ${recordValue(record.kind, record.value)} on ${record.day}`).join('; ')}` : 'No records yet.',
      rank?.status === 'ranked' && rank.current ? `Strength rank: ${rank.current.tier} ${rank.current.division}` : '',
    ].filter(Boolean).join('\n');
  }

  private async searchExercises(userId: string, args: Record<string, unknown>): Promise<string> {
    const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim().slice(0, 40) : '');
    const query = text('query');
    const muscle = text('muscle').toLowerCase();
    const equipment = text('equipment').toLowerCase();
    if (!query && !muscle && !equipment) return 'Give a name, a muscle or equipment.';
    const line = (row: ExerciseListItem) => `ex:${row.id} | ${row.name}${row.aliases?.length ? ` (also called ${row.aliases.slice(0, 5).join(', ')})` : ''} | ${row.primaryMuscles.join(', ')} | ${row.equipmentType} | ${row.measure}${row.recent ? ' | they did it lately' : ''}${row.isOwn ? ' | their own' : ''}`;
    const filters = { ...(muscle ? { muscle } : {}), ...(equipment ? { equipment } : {}) };
    // LP-120: several names at once ("bench press; lat pulldown"), the best three for each, so a
    // whole plan is looked up in one call instead of one round per exercise.
    const names = (args['query'] as string ?? '').split(';').map((name) => name.trim().slice(0, 40)).filter((name) => name.length >= 2).slice(0, 15);
    if (names.length > 1) {
      const found = await Promise.all(names.map((name) => this.catalogue.list(userId, { q: name, ...filters, limit: 3, aliases: true })));
      const near = found.some((rows) => !rows.length) ? await this.nearest(userId) : undefined;
      return names.map((name, at) => `${name}:\n${found[at].length ? found[at].map(line).join('\n') : near?.(name, 3) || '(nothing found)'}`).join('\n');
    }
    const rows = await this.catalogue.list(userId, { ...(query ? { q: query } : {}), ...filters, limit: 15, aliases: true });
    if (!rows.length) return (query && (await this.nearest(userId))(query, 6)) || 'Nothing found. Try other words, or fewer filters.';
    return rows.map(line).join('\n');
  }

  /** LP-562: nothing has the words asked for, so the names closest to them, said to be only that. */
  private async nearest(userId: string): Promise<(name: string, limit: number) => string> {
    const all = await this.catalogue.forMatching(userId);
    return (name, limit) => {
      const rows = rankImportMatches(name, all, limit, 0.5);
      return rows.length ? `(nothing by that name; the closest, check they are the same movement)\n${rows.map((row) => `ex:${row.id} | ${row.name}${row.aliases.length ? ` (also called ${row.aliases.slice(0, 5).join(', ')})` : ''} | ${row.measure}${row.isOwn ? ' | their own' : ''}`).join('\n')}` : '';
    };
  }

  private async proposeWorkoutPlan(userId: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    let name = typeof args['name'] === 'string' ? args['name'].replace(/\s+/g, ' ').trim().slice(0, PLAN_LIMITS.name) : '';
    const description = typeof args['description'] === 'string' ? args['description'].trim().slice(0, 300) : '';
    // LP-197: changes to one of their own plans.
    const replaceId = typeof args['replacePlanId'] === 'string' ? args['replacePlanId'].replace(/^plan:/, '').trim() : '';
    let replaces: { id: string; name: string; workoutIds: Set<string> } | undefined;
    let current: PlanDetail | null = null;
    if (replaceId) {
      current = /^[0-9a-f]{24}$/.test(replaceId) ? await this.plans.detail(userId, replaceId).catch(() => null) : null;
      if (!current || !current.isOwn) return 'No card was made: that is not one of their own plans (a ready-made plan cannot be changed; propose a new one).';
      replaces = { id: current.id, name: current.name, workoutIds: new Set(current.workouts.map((workout) => workout.id)) };
      name ||= current.name;
    }
    if (name.length < 2) return 'No card was made: give the plan a name.';
    const changes = typeof args['changes'] === 'string' ? args['changes'].trim().slice(0, 300) : '';
    const workoutsIn = Array.isArray(args['workouts']) ? args['workouts'].slice(0, Math.min(replaces ? PLAN_LIMITS.workouts : 7, PLAN_LIMITS.workouts)) : [];
    const refs = workoutsIn.flatMap((workout) => (Array.isArray(workout?.exercises) ? workout.exercises : []).map((exercise: { ref?: unknown }) => String(exercise?.ref ?? '')));
    const others = workoutsIn.flatMap((workout) => (Array.isArray(workout?.exercises) ? workout.exercises : []).flatMap((exercise: { alternatives?: unknown }) => (Array.isArray(exercise?.alternatives) ? exercise.alternatives : []).map((alt: { ref?: unknown }) => String(alt?.ref ?? ''))));
    const ids = [...new Set([...refs, ...others].filter((ref) => /^ex:[0-9a-f]{24}$/.test(ref)).map((ref) => ref.slice(3)))];
    const known = new Map<string, ExerciseListItem>();
    for (const id of ids) {
      const exercise = await this.catalogue.get(userId, id).catch(() => undefined);
      if (exercise) known.set(id, { id: exercise.id, name: exercise.name, primaryMuscles: exercise.primaryMuscles, equipmentType: exercise.equipmentType, measure: exercise.measure, isOwn: false });
    }
    const problems: string[] = [];
    /** LP-522: alternatives that go with an exercise taken out, so the coach can say so. */
    const lost: string[] = [];
    const workouts: AiTrainingPlanCard['plan']['workouts'] = [];
    for (const workout of workoutsIn) {
      const workoutName = typeof workout?.name === 'string' ? workout.name.trim().slice(0, PLAN_LIMITS.name) : '';
      const exercises: AiTrainingPlanCard['plan']['workouts'][number]['exercises'] = [];
      const entries: { alternatives?: unknown; rotation?: unknown }[] = [];
      for (const entry of (Array.isArray(workout?.exercises) ? workout.exercises : []).slice(0, Math.min(12, PLAN_LIMITS.exercises))) {
        const ref = String(entry?.ref ?? '');
        const exercise = /^ex:[0-9a-f]{24}$/.test(ref) ? known.get(ref.slice(3)) : undefined;
        if (!exercise) {
          problems.push(`${ref || '(empty)'}: use a ref from search_exercises`);
          continue;
        }
        entries.push(entry);
        const rest = Math.round(Number(entry.restSeconds));
        const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, PLAN_LIMITS.note) : '';
        exercises.push({
          exerciseId: exercise.id,
          name: exercise.name,
          ...(Number.isFinite(rest) && rest > 0 ? { restSeconds: Math.min(PLAN_LIMITS.restMax, rest) } : {}),
          ...(note ? { note } : {}),
          targets: proposedTargets({ sets: Number(entry.sets), reps: Number(entry.reps), repsMax: Number(entry.repsMax), seconds: Number(entry.seconds), weightKg: Number(entry.weightKg) }, exercise.measure),
        });
      }
      const keepId = typeof workout?.id === 'string' && replaces?.workoutIds.has(workout.id) ? workout.id : undefined;
      // LP-522: alternatives, against the workout as it is.
      const before = keepId ? current!.workouts.find((each) => each.id === keepId)!.exercises : [];
      const after = exercises.map((exercise) => exercise.exerciseId);
      const continued = new Set<string>();
      exercises.forEach((exercise, at) => {
        const slot = slotBefore(before, after, at);
        const from = slot.same ?? slot.replaced;
        if (from) continued.add(from.id);
        Object.assign(exercise, coachAlternatives({ entry: entries[at], main: { ...known.get(exercise.exerciseId)!, targets: exercise.targets }, known, ...slot, problems }));
      });
      for (const gone of before) if (!continued.has(gone.id) && gone.alternatives?.length) lost.push(`${gone.exercise.name} (${gone.alternatives.map((alt) => alt.exercise.name).join(', ')})`);
      if (exercises.length) workouts.push({ ...(keepId ? { id: keepId } : {}), name: workoutName || `Workout ${workouts.length + 1}`, exercises });
    }
    // LP-521: only the name, days or next workout change: the workouts are shown and kept as they are.
    if (current && !workoutsIn.length) {
      for (const workout of current.workouts) {
        workouts.push({
          id: workout.id,
          name: workout.name,
          exercises: workout.exercises.map((exercise) => ({
            exerciseId: exercise.exerciseId,
            name: exercise.exercise.name,
            ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
            ...(exercise.note ? { note: exercise.note } : {}),
            targets: exercise.targets,
            ...keptAlternatives(exercise),
          })),
        });
      }
    }
    if (!workouts.length) return `No card was made. ${problems.join('; ') || 'Give at least one workout with exercises.'}`;
    // LP-521: the weekdays, and the workout that comes next.
    const trainingDays = Array.isArray(args['trainingDays'])
      ? [...new Set(args['trainingDays'].map(Number))].filter((day) => Number.isInteger(day) && day >= 1 && day <= 7).sort((a, b) => a - b)
      : undefined;
    const wanted = typeof args['nextWorkout'] === 'string' ? args['nextWorkout'].trim() : '';
    const next = wanted ? workouts.findIndex((workout) => workout.id === wanted || workout.name.toLowerCase() === wanted.toLowerCase()) : -1;
    if (wanted && next < 0) problems.push(`nextWorkout "${wanted.slice(0, 60)}": no workout of the plan has that name, so what comes next is not set`);
    const added = addPlanCard(cards, {
      id: randomUUID(),
      kind: 'trainingPlan',
      plan: { name, ...(description ? { description } : {}), workouts, ...(trainingDays ? { trainingDays } : {}), ...(next >= 0 ? { next } : {}) },
      ...(replaces ? { replaces: { id: replaces.id, name: replaces.name }, ...(changes ? { changes } : {}) } : {}),
      status: 'proposed',
    });
    if (!added) return 'That is enough cards for one answer.';
    const dropped = replaces ? [...replaces.workoutIds].filter((id) => !workouts.some((workout) => workout.id === id)).length : 0;
    return `A card is shown ${replaces ? `with changes to their plan "${replaces.name}"${dropped ? ` (${dropped} of its workouts would be removed)` : ''}` : `for the plan "${name}"`}: ${workouts.map((workout) => `${workout.name} (${workout.exercises.length} exercises)`).join(', ')}.${trainingDays ? ` Training days: ${trainingDays.length ? trainingDaysText(trainingDays) : 'none fixed'}.` : ''}${next >= 0 ? ` Next up: ${workouts[next].name}. Saving makes this their current plan.` : ''}${alternativesText(workouts)}${lost.length ? ` Taken out together with their alternatives: ${lost.join('; ')}. Say so, or keep those alternatives on another exercise.` : ''} Nothing is saved until the person taps Save.${problems.length ? ` Left out: ${problems.join('; ')}.` : ''}`;
  }

  private async proposeMealPlan(userId: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const name = typeof args['name'] === 'string' ? args['name'].replace(/\s+/g, ' ').trim().slice(0, MEAL_PLAN_LIMITS.name) : '';
    if (name.length < 2) return 'No card was made: give the plan a name.';
    const description = typeof args['description'] === 'string' ? args['description'].trim().slice(0, 300) : '';
    const replaceId = typeof args['replaceMealPlanId'] === 'string' ? args['replaceMealPlanId'].trim() : '';
    let current: Awaited<ReturnType<MealPlansService['one']>> | undefined;
    if (replaceId) {
      current = (await this.mealPlans.one(userId, replaceId).catch(() => null)) ?? undefined;
      if (!current) return 'No card was made: that is not one of their meal plans.';
    }
    const changes = typeof args['changes'] === 'string' ? args['changes'].trim().slice(0, 300) : '';
    const recipes = new Map((current?.days ?? []).flatMap((day) => day.entries).filter((entry) => entry.savedMealId).map((entry) => [entry.savedMealId!, entry]));
    const daysIn = Array.isArray(args['days']) ? args['days'].slice(0, Math.min(current ? MEAL_PLAN_LIMITS.days : 7, MEAL_PLAN_LIMITS.days)) : [];
    const own = await this.nutrition.listFoods(userId);
    const worlds = new Map<string, Awaited<ReturnType<WorldFoodsService['get']>> | undefined>();
    const problems: string[] = [];
    const rules = coachRules(args['rules'], PLAN_RULE_LIMITS.perPlan, problems);
    const days: AiMealPlanCard['plan']['days'] = [];
    for (const day of daysIn) {
      const dayRules = coachRules(day?.rules, PLAN_RULE_LIMITS.perDay, problems);
      const entries: AiMealPlanCard['plan']['days'][number]['entries'] = [];
      for (const meal of (Array.isArray(day?.meals) ? day.meals : []).slice(0, Math.min(20, MEAL_PLAN_LIMITS.entriesPerDay))) {
        const ref = typeof meal?.ref === 'string' ? meal.ref : '';
        const amount = Math.round(Number(meal?.amount));
        const slot = (MEAL_SLOTS as readonly string[]).includes(String(meal?.slot)) ? (meal.slot as MealSlot) : 'uncategorized';
        // LP-197: a recipe line already in the plan being changed stays as it is.
        if (ref.startsWith('meal:')) {
          const recipe = recipes.get(ref.slice(5));
          if (recipe) entries.push({ savedMealId: recipe.savedMealId!, slot, name: recipe.name, amount: recipe.amount ?? 0, unit: recipe.unit ?? 'g', energyKcal: Math.round(recipe.totals.energyKcal), proteinMg: Math.round(recipe.totals.proteinMg) });
          else problems.push(`${ref}: only a recipe already in this plan`);
          continue;
        }
        if (!Number.isFinite(amount) || amount < 1 || amount > 3000) {
          problems.push(`${ref}: the amount must be 1 to 3000`);
          continue;
        }
        let item: AiLogItem | undefined;
        if (ref.startsWith('own:')) {
          const food = own.find((each) => each.id === ref.slice(4));
          if (food) item = { ref: { kind: 'own', foodId: food.id }, name: food.name, amount, unit: food.unit, energyKcal: Math.round((food.energyKcalPer100 * amount) / 100), proteinMg: Math.round((food.proteinMgPer100 * amount) / 100) };
        } else if (ref.startsWith('world:')) {
          const worldId = ref.slice(6);
          if (!worlds.has(worldId)) worlds.set(worldId, await this.world.get(worldId).catch(() => undefined));
          const row = worlds.get(worldId);
          if (row) item = { ref: { kind: 'world', worldId }, name: row.name, amount, unit: row.unit, energyKcal: Math.round((row.energyKcalPer100 * amount) / 100), proteinMg: Math.round(((row.proteinMgPer100 ?? 0) * amount) / 100) };
        }
        if (!item) {
          problems.push(`${ref || '(empty)'}: use a ref from search_foods`);
          continue;
        }
        entries.push({ ...item, slot });
      }
      const keepId = typeof day?.id === 'string' && current?.days.some((each) => each.id === day.id) ? day.id : undefined;
      if (entries.length || dayRules?.length)
        days.push({ ...(keepId ? { id: keepId } : {}), name: (typeof day?.name === 'string' ? day.name.trim().slice(0, MEAL_PLAN_LIMITS.dayName) : '') || `Day ${days.length + 1}`, entries, ...(dayRules ? { rules: dayRules } : {}) });
    }
    // A plan of rules alone is a plan (its rules apply every day); a change may also touch only the rules.
    if (!days.length && !rules?.length && !(current && rules)) return `No card was made. ${problems.join('; ') || 'Give at least one day with foods, or rules.'}`;
    const added = addPlanCard(cards, {
      id: randomUUID(),
      kind: 'mealPlan',
      plan: { name, ...(description ? { description } : {}), ...(rules ? { rules } : {}), days },
      ...(current ? { replaces: { id: current.id, name: current.name }, ...(changes ? { changes } : {}) } : {}),
      status: 'proposed',
    });
    if (!added) return 'That is enough cards for one answer.';
    const perDay = days.map((day) => `${day.name} ${day.entries.reduce((sum, entry) => sum + entry.energyKcal, 0)} kcal${day.rules?.length ? ` (rules: ${day.rules.map(describePlanRule).join('; ')})` : ''}`);
    const summary = [...(rules?.length ? [`every day: ${rules.map(describePlanRule).join('; ')}`] : []), ...perDay].join(', ') || 'no days';
    return `A card is shown ${current ? `with changes to their meal plan "${current.name}"` : `for the meal plan "${name}"`}: ${summary}. Nothing is saved until the person taps Save.${problems.length ? ` Left out: ${problems.join('; ')}.` : ''}`;
  }

  /** The person tapped Save on a training plan card: one of their own plans, like the editor saves. */
  async saveTrainingPlan(userId: string, card: AiTrainingPlanCard): Promise<string> {
    if (card.replaces) return this.changeTrainingPlan(userId, card);
    const made = await this.plans.create(userId, {
      // The card's own id, so a Save tried again never makes the plan twice.
      requestId: card.id,
      name: card.plan.name,
      ...(card.plan.description ? { description: card.plan.description } : {}),
      workouts: card.plan.workouts.map((workout) => ({
        name: workout.name,
        exercises: workout.exercises.map((exercise) => ({
          exerciseId: exercise.exerciseId,
          ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
          ...(exercise.note ? { note: exercise.note } : {}),
          targets: exercise.targets,
          ...savedAlternatives(exercise),
        })),
      })),
      ...(card.plan.trainingDays?.length ? { trainingDays: card.plan.trainingDays } : {}),
    });
    await this.setNext(userId, made, card.plan.next);
    return made.id;
  }

  /** LP-521: the card's next workout, by its place: the saved plan keeps the card's order. */
  private async setNext(userId: string, plan: PlanDetail, next?: number): Promise<void> {
    const workout = next === undefined ? undefined : plan.workouts[next];
    if (workout) await this.plans.chooseNext(userId, plan.id, workout.id);
  }

  /**
   * LP-197: Save on changes to one of their plans. The plan is replaced as the card shows it, but
   * what the coach does not change is kept from the plan as it is now: a kept workout keeps its
   * id (history, "next up"), and an exercise still in its workout keeps its id and superset. Its
   * alternatives are the card's (LP-522). Ready-made plans cannot be changed (`replace` refuses them).
   */
  private async changeTrainingPlan(userId: string, card: AiTrainingPlanCard): Promise<string> {
    const current = await this.plans.detail(userId, card.replaces!.id);
    const updated = await this.plans.replace(userId, current.id, {
      name: card.plan.name,
      ...(card.plan.description ? { description: card.plan.description } : current.description ? { description: current.description } : {}),
      // LP-521: left out, the days stay; a save without them would clear them.
      ...((card.plan.trainingDays ?? current.trainingDays) ? { trainingDays: card.plan.trainingDays ?? current.trainingDays } : {}),
      workouts: card.plan.workouts.map((workout) => {
        const before = workout.id ? current.workouts.find((each) => each.id === workout.id) : undefined;
        const after = workout.exercises.map((exercise) => exercise.exerciseId);
        return {
          ...(before ? { id: before.id } : {}),
          name: workout.name,
          exercises: workout.exercises.map((exercise, at) => {
            const { same: was, replaced } = slotBefore(before?.exercises ?? [], after, at);
            // LP-522: an exercise that took another's place stays in its superset.
            const superset = (was ?? replaced)?.superset;
            return {
              ...(was ? { id: was.id } : {}),
              exerciseId: exercise.exerciseId,
              ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
              ...(exercise.note ? { note: exercise.note } : {}),
              ...(superset ? { superset } : {}),
              ...savedAlternatives(exercise, was),
              targets: exercise.targets,
            };
          }),
        };
      }),
    });
    await this.setNext(userId, updated, card.plan.next);
    return updated.id;
  }

  /**
   * LP-197: Save on changes to one of their meal plans: replaced as the card shows it, keeping its
   * rules (plan and day), day ids, and a line's other options and extra meal slots when the same
   * food or recipe is still at that meal.
   */
  private async changeMealPlan(userId: string, card: AiMealPlanCard, foodId: (ref: AiLogItem['ref']) => Promise<string>): Promise<string> {
    const current = await this.mealPlans.one(userId, card.replaces!.id);
    const days = [];
    for (const day of card.plan.days) {
      const before = day.id ? current.days.find((each) => each.id === day.id) : undefined;
      const entries = [];
      for (const entry of day.entries) {
        const food = entry.savedMealId ? undefined : await foodId(entry.ref!);
        const was = before?.entries.find((each) => each.slot === entry.slot && (entry.savedMealId ? each.savedMealId === entry.savedMealId : each.foodId === food));
        entries.push({
          ...(was ? { id: was.id } : {}),
          slot: entry.slot,
          ...(was?.slots ? { slots: was.slots } : {}),
          ...(entry.savedMealId ? { savedMealId: entry.savedMealId } : { foodId: food }),
          ...(entry.amount ? { amount: entry.amount } : {}),
          ...(was?.options?.length ? { options: was.options.map((option) => ({ ...(option.savedMealId ? { savedMealId: option.savedMealId } : {}), ...(option.foodId ? { foodId: option.foodId } : {}), ...(option.amount ? { amount: option.amount } : {}) })) } : {}),
        });
      }
      const dayRules = day.rules ?? before?.rules;
      days.push({ ...(before ? { id: before.id } : {}), name: day.name, entries, ...(dayRules?.length ? { rules: dayRules } : {}) });
    }
    // LP-199: rules the coach sent replace the plan's; left out, the plan keeps its own.
    const rules = card.plan.rules ?? current.rules;
    // A change that sent rules only keeps the plan's days as they are.
    const keepDays = !card.plan.days.length && card.plan.rules !== undefined;
    const updated = await this.mealPlans.replace(userId, current.id, {
      name: card.plan.name,
      ...(card.plan.description ? { description: card.plan.description } : current.description ? { description: current.description } : {}),
      ...(rules?.length ? { rules } : {}),
      days: keepDays ? current.days.map((day) => ({ id: day.id, name: day.name, ...(day.rules?.length ? { rules: day.rules } : {}), entries: day.entries.map((entry) => ({ id: entry.id, slot: entry.slot, ...(entry.slots ? { slots: entry.slots } : {}), ...(entry.savedMealId ? { savedMealId: entry.savedMealId } : { foodId: entry.foodId, amount: entry.amount }), ...(entry.options?.length ? { options: entry.options.map((option) => ({ ...(option.savedMealId ? { savedMealId: option.savedMealId } : {}), ...(option.foodId ? { foodId: option.foodId } : {}), ...(option.amount ? { amount: option.amount } : {}) })) } : {}) })) })) : days,
    });
    return updated.id;
  }

  /** The person tapped Save on a meal plan card: database foods become theirs, then the plan. */
  async saveMealPlan(userId: string, card: AiMealPlanCard): Promise<string> {
    const added = new Map<string, string>();
    const foodId = async (ref: AiLogItem['ref']): Promise<string> => {
      if (ref.kind === 'own') return ref.foodId;
      if (ref.kind !== 'world') throw new Error('Only foods can be in a meal plan.');
      if (!added.has(ref.worldId)) added.set(ref.worldId, (await this.nutrition.addWorldFood(userId, ref.worldId)).id);
      return added.get(ref.worldId)!;
    };
    if (card.replaces) return this.changeMealPlan(userId, card, foodId);
    const days = [];
    for (const day of card.plan.days) {
      const entries = [];
      for (const entry of day.entries) entries.push(entry.savedMealId ? { slot: entry.slot, savedMealId: entry.savedMealId } : { slot: entry.slot, foodId: await foodId(entry.ref!), amount: entry.amount });
      days.push({ name: day.name, entries, ...(day.rules?.length ? { rules: day.rules } : {}) });
    }
    const made = await this.mealPlans.create(userId, { name: card.plan.name, ...(card.plan.description ? { description: card.plan.description } : {}), ...(card.plan.rules?.length ? { rules: card.plan.rules } : {}), days });
    return made.id;
  }
}

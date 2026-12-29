import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  EQUIPMENT_TYPES,
  MEAL_SLOTS,
  MEASURES,
  MUSCLES,
  PROGRAMME_LIMITS,
  RECIPE_LIMITS,
  type AiCard,
  type AiEntryEditCard,
  type AiExerciseCard,
  type AiFoodEditCard,
  type AiLogItem,
  type AiMealPlanCard,
  type AiProfileCard,
  type AiProgrammeCard,
  type AiRecipeCard,
  type AiTargetsCard,
  type AiTrainingPlanCard,
  type AiWeighInCard,
  type ExerciseInput,
  type MealSlot,
} from '@life-portal/shared-types';
import { addDays } from '@life-portal/shared-domain';
import { NutritionService } from '../nutrition/nutrition.service';
import { MealPlansService } from '../nutrition/meal-plans';
import { WorldFoodsService } from '../nutrition/world-foods';
import { CatalogueService } from '../training/catalogue.service';
import { PlansService } from '../training/plans.service';
import { ProgrammesService } from '../programmes/programmes.module';
import { CoachTrainingTools, MAX_CARDS_PER_ANSWER, TRAINING_TOOLS } from './coach-training';
import { cardAnswer, CoachEdits, DECIDED, directly, OTHER_DAY_WORDS, type FoodEditCopy } from './coach-edits';
import type { ChatTool } from './chat-providers';
import type { CreateSavedMealDto, UpdateProfileDto } from '../nutrition/nutrition.dto';

/** The plan tools' own parameters, reused inside a programme. */
const planParameters = (name: string) => {
  const tool = TRAINING_TOOLS.find((each) => each.name === name)!;
  const { replacePlanId, replaceMealPlanId, changes, ...properties } = (tool.parameters as { properties: Record<string, unknown> }).properties;
  void replacePlanId;
  void replaceMealPlanId;
  void changes;
  return { type: 'object', properties, additionalProperties: false };
};

/**
 * LP-122, LP-200: the rest of the coach's cards: a programme, a recipe, a weigh-in, new targets
 * and an exercise of their own. Like every card, nothing is written until the person taps Save,
 * and Save goes through the module's own service and its checks.
 */
export const CARD_TOOLS: ChatTool[] = [
  {
    name: 'propose_programme',
    strict: false,
    description:
      'Show a card with a programme: a training plan and a meal plan under one name (a cut, a bulk, a 12-week block). Each half is either a new plan, written exactly as for propose_workout_plan / propose_meal_plan, or one of their plans by id (from get_training "plan:<id>" or get_meal_plans). One half may be left out. Save makes the new plans and the programme; "Save and start" also follows its meal plan from today. Use this instead of two separate cards when they want both together.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string', description: 'One or two sentences, or empty.' },
        trainingPlanId: { type: 'string', description: 'One of their training plans to use, or empty.' },
        trainingPlan: { ...planParameters('propose_workout_plan'), description: 'A new training plan, or leave out.' },
        mealPlanId: { type: 'string', description: 'One of their meal plans to use, or empty.' },
        mealPlan: { ...planParameters('propose_meal_plan'), description: 'A new meal plan, or leave out.' },
      },
      required: ['name', 'description'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_recipe',
    strict: false,
    description:
      'Show a card with a recipe to save to their recipes: foods from search_foods with grams or ml, how many servings it makes, and optionally ingredients in words (things without numbers, like "a pinch of salt") and the method, one step each. Totals are worked out from the foods. Nothing is saved until they tap Save.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        slot: { type: 'string', enum: [...MEAL_SLOTS], description: 'The meal it is usually eaten at.' },
        servings: { type: 'number', description: 'How many servings the whole recipe makes (1 if unsure).' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { ref: { type: 'string', description: 'A ref from search_foods.' }, amount: { type: 'number', description: 'Grams or ml for the whole recipe.' } },
            required: ['ref', 'amount'],
            additionalProperties: false,
          },
        },
        ingredients: { type: 'array', items: { type: 'string' }, description: 'Extra ingredients in words, or empty.' },
        steps: { type: 'array', items: { type: 'string' }, description: 'The method, one step each, or empty.' },
      },
      required: ['name', 'slot', 'servings', 'items', 'ingredients', 'steps'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_weigh_in',
    description: 'Record a body weight the person told you (today or a day in the last 60), as a card. Never guess a weight; only one they said.',
    parameters: {
      type: 'object',
      properties: { day: { type: 'string', description: 'YYYY-MM-DD.' }, otherDayWords: OTHER_DAY_WORDS, weightKg: { type: 'number' }, decided: DECIDED },
      required: ['day', 'otherDayWords', 'weightKg', 'decided'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_targets',
    description:
      'Show a card that sets their own daily targets (kcal, protein, fat, carbs) and target weight, each beside what it is now. Use 0 for anything not to change. Their own figures replace what the app works out from their profile; explain why before proposing, and never go below 1,200 kcal (women) or 1,500 kcal (men) without a doctor.',
    parameters: {
      type: 'object',
      properties: {
        energyKcal: { type: 'number' },
        proteinG: { type: 'number' },
        fatG: { type: 'number' },
        carbG: { type: 'number' },
        targetWeightKg: { type: 'number' },
      },
      required: ['energyKcal', 'proteinG', 'fatG', 'carbG', 'targetWeightKg'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_exercise',
    strict: false,
    description:
      'Show a card that adds an exercise of their own, for one search_exercises does not find (search first, with a few spellings). Once saved, it can be used in plans and workouts.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        primaryMuscles: { type: 'array', items: { type: 'string', enum: [...MUSCLES] } },
        secondaryMuscles: { type: 'array', items: { type: 'string', enum: [...MUSCLES] } },
        equipmentType: { type: 'string', enum: [...EQUIPMENT_TYPES] },
        measure: { type: 'string', enum: [...MEASURES], description: 'What a set records.' },
        instructions: { type: 'array', items: { type: 'string' }, description: 'Short cues, one each, or empty.' },
      },
      required: ['name', 'primaryMuscles', 'equipmentType', 'measure'],
      additionalProperties: false,
    },
  },
];
export const CARD_TOOL_NAMES = new Set(CARD_TOOLS.map((tool) => tool.name));

const kg = (grams: number) => `${Math.round(grams / 100) / 10} kg`;

@Injectable()
export class CoachCardTools {
  /** LP-306: changing their foods, meals and profile, and `get_food`. */
  readonly edits: CoachEdits;

  constructor(
    private readonly training: CoachTrainingTools,
    private readonly nutrition: NutritionService,
    private readonly world: WorldFoodsService,
    private readonly mealPlans: MealPlansService,
    private readonly plans: PlansService,
    private readonly catalogue: CatalogueService,
    private readonly programmes: ProgrammesService,
  ) {
    this.edits = new CoachEdits(nutrition);
  }

  async run(userId: string, today: string, name: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    if (cards.length >= MAX_CARDS_PER_ANSWER) return 'That is enough cards for one answer.';
    switch (name) {
      case 'propose_programme':
        return this.programme(userId, today, args, cards);
      case 'propose_recipe':
        return this.recipe(userId, args, cards);
      case 'propose_weigh_in':
        return this.weighIn(userId, today, args, cards);
      case 'propose_targets':
        return this.targets(userId, today, args, cards);
      case 'propose_exercise':
        return this.exercise(args, cards);
      case 'propose_food_change':
      case 'propose_meal_change':
      case 'propose_profile':
        return this.edits.run(userId, today, name, args, cards);
      default:
        return `There is no tool called ${name}.`;
    }
  }

  private async programme(userId: string, today: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const name = typeof args['name'] === 'string' ? args['name'].replace(/\s+/g, ' ').trim().slice(0, PROGRAMME_LIMITS.name) : '';
    if (name.length < 2) return 'No card was made: give the programme a name.';
    const description = typeof args['description'] === 'string' ? args['description'].trim().slice(0, 300) : '';
    const card: AiProgrammeCard = { id: randomUUID(), kind: 'programme', name, ...(description ? { description } : {}), status: 'proposed' };
    const notes: string[] = [];

    const trainingId = typeof args['trainingPlanId'] === 'string' ? args['trainingPlanId'].replace(/^plan:/, '').trim() : '';
    const trainingIn = args['trainingPlan'] && typeof args['trainingPlan'] === 'object' ? (args['trainingPlan'] as Record<string, unknown>) : undefined;
    if (trainingIn) {
      const made: AiCard[] = [];
      const said = await this.training.run(userId, today, 'propose_workout_plan', { ...trainingIn, replacePlanId: '', changes: '' }, made);
      const plan = made[0] as AiTrainingPlanCard | undefined;
      if (!plan) return `No card was made: the training plan: ${said}`;
      card.trainingPlan = plan.plan;
      notes.push(said.replace(/^A card is shown /, 'Training plan ').replace(/ Nothing is saved.*?(?= Left out|$)/, ''));
    } else if (trainingId) {
      const list = await this.plans.list(userId);
      const found = [...list.own, ...list.shared].find((plan) => plan.id === trainingId);
      if (!found) return 'No card was made: that training plan is not one of theirs.';
      card.trainingPlanRef = { id: found.id, name: found.name };
    }

    const mealId = typeof args['mealPlanId'] === 'string' ? args['mealPlanId'].trim() : '';
    const mealIn = args['mealPlan'] && typeof args['mealPlan'] === 'object' ? (args['mealPlan'] as Record<string, unknown>) : undefined;
    if (mealIn) {
      const made: AiCard[] = [];
      const said = await this.training.run(userId, today, 'propose_meal_plan', { ...mealIn, replaceMealPlanId: '', changes: '' }, made);
      const plan = made[0] as AiMealPlanCard | undefined;
      if (!plan) return `No card was made: the meal plan: ${said}`;
      card.mealPlan = plan.plan;
      notes.push(said.replace(/^A card is shown /, 'Meal plan ').replace(/ Nothing is saved.*?(?= Left out|$)/, ''));
    } else if (mealId) {
      const found = await this.mealPlans.one(userId, mealId).catch(() => null);
      if (!found) return 'No card was made: that meal plan is not one of theirs.';
      card.mealPlanRef = { id: found.id, name: found.name };
    }
    if (!card.trainingPlan && !card.trainingPlanRef && !card.mealPlan && !card.mealPlanRef) return 'No card was made: give a training plan, a meal plan, or both.';
    cards.push(card);
    return `A card is shown for the programme "${name}". ${[
      ...notes,
      ...(card.trainingPlanRef ? [`Training: their plan "${card.trainingPlanRef.name}".`] : []),
      ...(card.mealPlanRef ? [`Meals: their plan "${card.mealPlanRef.name}".`] : []),
    ].join(' ')} Nothing is saved until the person taps Save.`;
  }

  private async recipe(userId: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const name = typeof args['name'] === 'string' ? args['name'].replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (name.length < 2) return 'No card was made: give the recipe a name.';
    const slot = (MEAL_SLOTS as readonly string[]).includes(String(args['slot'])) ? (args['slot'] as MealSlot) : undefined;
    const servings = Math.round(Number(args['servings']));
    const lines = (key: string, max: number, length: number) =>
      (Array.isArray(args[key]) ? (args[key] as unknown[]) : [])
        .filter((line): line is string => typeof line === 'string' && line.trim().length > 0)
        .slice(0, max)
        .map((line) => line.trim().slice(0, length));
    const ingredients = lines('ingredients', RECIPE_LIMITS.ingredients, RECIPE_LIMITS.ingredientLength);
    const steps = lines('steps', RECIPE_LIMITS.steps, RECIPE_LIMITS.stepLength);
    const own = await this.nutrition.listFoods(userId);
    const items: AiLogItem[] = [];
    const problems: string[] = [];
    for (const raw of (Array.isArray(args['items']) ? args['items'] : []).slice(0, 20)) {
      const ref = typeof raw?.ref === 'string' ? raw.ref : '';
      const amount = Math.round(Number(raw?.amount));
      if (!Number.isFinite(amount) || amount < 1 || amount > 5000) {
        problems.push(`${ref}: the amount must be 1 to 5000`);
        continue;
      }
      let item: AiLogItem | undefined;
      if (ref.startsWith('own:')) {
        const food = own.find((each) => each.id === ref.slice(4));
        if (food) item = { ref: { kind: 'own', foodId: food.id }, name: food.name, amount, unit: food.unit, energyKcal: Math.round((food.energyKcalPer100 * amount) / 100), proteinMg: Math.round((food.proteinMgPer100 * amount) / 100) };
      } else if (ref.startsWith('world:')) {
        const row = await this.world.get(ref.slice(6)).catch(() => undefined);
        if (row) item = { ref: { kind: 'world', worldId: ref.slice(6) }, name: row.name, amount, unit: row.unit, energyKcal: Math.round((row.energyKcalPer100 * amount) / 100), proteinMg: Math.round(((row.proteinMgPer100 ?? 0) * amount) / 100) };
      }
      if (item) items.push(item);
      else problems.push(`${ref || '(empty)'}: use a ref from search_foods`);
    }
    if (!items.length && !ingredients.length && !steps.length) return `No card was made. ${problems.join('; ') || 'Give foods, ingredients or steps.'}`;
    const card: AiRecipeCard = {
      id: randomUUID(),
      kind: 'recipe',
      name,
      ...(slot ? { slot } : {}),
      ...(servings > 1 && servings <= RECIPE_LIMITS.servingsMax ? { servings } : {}),
      items,
      ...(ingredients.length ? { ingredients } : {}),
      ...(steps.length ? { steps } : {}),
      status: 'proposed',
    };
    cards.push(card);
    const kcal = items.reduce((sum, item) => sum + item.energyKcal, 0);
    return `A card is shown for the recipe "${name}": ${kcal} kcal in all${card.servings ? `, ${Math.round(kcal / card.servings)} kcal a serving` : ''}. Nothing is saved until the person taps Save.${problems.length ? ` Left out: ${problems.join('; ')}.` : ''}`;
  }

  /** Only the weight: the day's body fat and note stay as they were. */
  private async setWeight(userId: string, day: string, weightGrams: number): Promise<void> {
    const now = (await this.nutrition.recentWeighIns(userId, 90)).find((row) => row.day === day);
    await this.nutrition.upsertWeighIn(userId, day, { day, weightGrams, baseVersion: now?.version ?? 0 } as never, { weightOnly: true });
  }

  /**
   * LP-519: takes back what a weigh-in or meal-change card did. `copy` is the meal as it was before
   * the card deleted it. Refused when the person has changed it since: theirs is the newer word.
   */
  async undo(userId: string, card: AiWeighInCard | AiEntryEditCard | AiFoodEditCard, copy?: Record<string, unknown>): Promise<void> {
    if (card.kind === 'foodEdit') return this.edits.undoFood(userId, card, copy as unknown as FoodEditCopy | undefined);
    if (card.kind === 'weighIn') {
      const now = (await this.nutrition.recentWeighIns(userId, 90)).find((row) => row.day === card.day);
      if (!now) return;
      if (now.weightGrams !== card.weightGrams) throw new ConflictException('This weigh-in was changed since. You can edit it in Food.');
      if (card.replacesGrams !== undefined) await this.setWeight(userId, card.day, card.replacesGrams);
      else await this.nutrition.removeWeighIn(userId, now.id);
      return;
    }
    if (card.remove) {
      if (!copy) throw new ConflictException('This meal can no longer be put back. Log it again in Food.');
      return this.nutrition.putBackEntry(userId, copy);
    }
    const now = await this.nutrition.getEntry(userId, card.entryId);
    if (!now) throw new NotFoundException('This meal is no longer in your diary.');
    const { changes } = card;
    if ((changes.amount !== undefined && now.amount !== changes.amount) || (changes.slot && now.slot !== changes.slot) || (changes.day && now.day !== changes.day)) {
      throw new ConflictException('This meal was changed since. You can edit it in Food.');
    }
    await this.nutrition.updateEntry(userId, card.entryId, {
      ...(changes.amount !== undefined ? { amount: card.amount } : {}),
      ...(changes.slot ? { slot: card.slot } : {}),
      ...(changes.day ? { day: card.day } : {}),
    });
  }

  private async weighIn(userId: string, today: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const day = typeof args['day'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args['day']) ? args['day'] : '';
    if (!day || day > today || day < addDays(today, -60)) return `No card was made: the day must be between ${addDays(today, -60)} and ${today}.`;
    const weightGrams = Math.round(Number(args['weightKg']) * 1000);
    if (!Number.isFinite(weightGrams) || weightGrams < 20_000 || weightGrams > 400_000) return 'No card was made: give the weight in kg (20 to 400).';
    const before = (await this.nutrition.recentWeighIns(userId, 60)).find((row) => row.day === day);
    const card: AiWeighInCard = { id: randomUUID(), kind: 'weighIn', day, weightGrams, ...(before ? { replacesGrams: before.weightGrams } : {}), status: 'proposed', ...directly(args) };
    cards.push(card);
    return cardAnswer(card, `record ${kg(weightGrams)} on ${day}${before ? ` (replacing ${kg(before.weightGrams)} already there)` : ''}`, 'Save');
  }

  private async targets(userId: string, today: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const pick = (key: string, low: number, high: number) => {
      const n = Math.round(Number(args[key]));
      return Number.isFinite(n) && n >= low && n <= high ? n : undefined;
    };
    const energyKcal = pick('energyKcal', 800, 8000);
    const proteinG = pick('proteinG', 1, 500);
    const fatG = pick('fatG', 1, 500);
    const carbG = pick('carbG', 1, 1000);
    const weightKg = Number(args['targetWeightKg']);
    const targetWeightGrams = Number.isFinite(weightKg) && weightKg >= 20 && weightKg <= 400 ? Math.round(weightKg * 1000) : undefined;
    if ([energyKcal, proteinG, fatG, carbG, targetWeightGrams].every((value) => value === undefined)) return 'No card was made: give at least one target (kcal 800–8000, protein and fat 1–500 g, carbs 1–1000 g, weight 20–400 kg).';
    const [now, profile] = await Promise.all([this.nutrition.targets(userId, today), this.nutrition.profile(userId)]);
    const card: AiTargetsCard = {
      id: randomUUID(),
      kind: 'targets',
      ...(energyKcal !== undefined ? { energyKcal } : {}),
      ...(proteinG !== undefined ? { proteinG } : {}),
      ...(fatG !== undefined ? { fatG } : {}),
      ...(carbG !== undefined ? { carbG } : {}),
      ...(targetWeightGrams !== undefined ? { targetWeightGrams } : {}),
      now: {
        ...(now.energyKcal ? { energyKcal: Math.round(now.energyKcal.value) } : {}),
        ...(now.proteinG ? { proteinG: Math.round(now.proteinG.value) } : {}),
        ...(now.fatG ? { fatG: Math.round(now.fatG.value) } : {}),
        ...(now.carbG ? { carbG: Math.round(now.carbG.value) } : {}),
        ...(profile.targetWeightGrams ? { targetWeightGrams: profile.targetWeightGrams } : {}),
      },
      status: 'proposed',
    };
    cards.push(card);
    const change = (label: string, next?: number, was?: number, unit = '') => (next === undefined ? [] : [`${label} ${was ?? '?'} → ${next}${unit}`]);
    return `A card is shown with new targets: ${[
      ...change('kcal', energyKcal, card.now.energyKcal),
      ...change('protein', proteinG, card.now.proteinG, ' g'),
      ...change('fat', fatG, card.now.fatG, ' g'),
      ...change('carbs', carbG, card.now.carbG, ' g'),
      ...(targetWeightGrams !== undefined ? [`target weight ${card.now.targetWeightGrams ? kg(card.now.targetWeightGrams) : 'none'} → ${kg(targetWeightGrams)}`] : []),
    ].join(', ')}. Nothing is saved until the person taps Save.`;
  }

  private async exercise(args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const name = typeof args['name'] === 'string' ? args['name'].replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (name.length < 2) return 'No card was made: give the exercise a name.';
    const muscles = (key: string) => [...new Set((Array.isArray(args[key]) ? args[key] : []).filter((muscle: unknown) => (MUSCLES as readonly unknown[]).includes(muscle)) as string[])].slice(0, 6);
    const primaryMuscles = muscles('primaryMuscles');
    if (!primaryMuscles.length) return 'No card was made: give at least one primary muscle from the list.';
    const equipmentType = (EQUIPMENT_TYPES as readonly unknown[]).includes(args['equipmentType']) ? (args['equipmentType'] as string) : 'other';
    const measure = (MEASURES as readonly unknown[]).includes(args['measure']) ? (args['measure'] as string) : 'weight_reps';
    const secondaryMuscles = muscles('secondaryMuscles').filter((muscle) => !primaryMuscles.includes(muscle));
    const instructions = (Array.isArray(args['instructions']) ? args['instructions'] : [])
      .filter((line: unknown): line is string => typeof line === 'string' && line.trim().length > 0)
      .slice(0, 8)
      .map((line: string) => line.trim().slice(0, 200));
    cards.push({
      id: randomUUID(),
      kind: 'exercise',
      exercise: { name, primaryMuscles, ...(secondaryMuscles.length ? { secondaryMuscles } : {}), equipmentType, measure, ...(instructions.length ? { instructions } : {}) },
      status: 'proposed',
    } satisfies AiExerciseCard);
    return `A card is shown to add the exercise "${name}" (${primaryMuscles.join(', ')}, ${equipmentType}). Nothing is saved until the person taps Save; after that it can be found with search_exercises.`;
  }

  /**
   * The person tapped Save. Returns what Save made, to be kept on the card. `done` holds what an
   * earlier, failed Save already made, so a retry never makes a plan twice.
   */
  async save(
    userId: string,
    today: string,
    card: AiProgrammeCard | AiRecipeCard | AiWeighInCard | AiTargetsCard | AiExerciseCard | AiFoodEditCard | AiEntryEditCard | AiProfileCard,
    keep: (patch: Record<string, string>) => Promise<void>,
    successor?: (entryId: string) => Promise<string | undefined>,
  ): Promise<Record<string, string>> {
    switch (card.kind) {
      case 'foodEdit':
      case 'entryEdit':
      case 'profile':
        return this.edits.save(userId, card, keep, successor);
      case 'programme': {
        let planId = card.planId ?? card.trainingPlanRef?.id;
        if (!planId && card.trainingPlan) {
          planId = await this.training.saveTrainingPlan(userId, { id: card.id, kind: 'trainingPlan', plan: card.trainingPlan, status: 'proposed' });
          await keep({ planId });
        }
        let mealPlanId = card.mealPlanId ?? card.mealPlanRef?.id;
        if (!mealPlanId && card.mealPlan) {
          mealPlanId = await this.training.saveMealPlan(userId, { id: card.id, kind: 'mealPlan', plan: card.mealPlan, status: 'proposed' });
          await keep({ mealPlanId });
        }
        const made = await this.programmes.create(userId, { name: card.name, ...(card.description ? { description: card.description } : {}), ...(planId ? { trainingPlanId: planId } : {}), ...(mealPlanId ? { mealPlanId } : {}) });
        return { programmeId: made.id, ...(planId ? { planId } : {}), ...(mealPlanId ? { mealPlanId } : {}) };
      }
      case 'recipe': {
        const components = [];
        for (const item of card.items) {
          const foodId = item.ref.kind === 'own' ? item.ref.foodId : item.ref.kind === 'world' ? (await this.nutrition.addWorldFood(userId, item.ref.worldId)).id : undefined;
          if (foodId) components.push({ foodId, amount: Math.round(item.amount) });
        }
        const made = await this.nutrition.createSavedMeal(userId, {
          name: card.name,
          ...(card.slot ? { defaultSlot: card.slot } : {}),
          components,
          ...(card.ingredients ? { ingredients: card.ingredients } : {}),
          ...(card.steps ? { steps: card.steps } : {}),
          ...(card.servings ? { servings: card.servings } : {}),
        } as CreateSavedMealDto);
        return { savedMealId: made.id };
      }
      case 'weighIn':
        await this.setWeight(userId, card.day, card.weightGrams);
        return {};
      case 'targets':
        await this.nutrition.updateProfile(userId, {
          ...(card.energyKcal !== undefined ? { energyOverrideKcal: card.energyKcal } : {}),
          ...(card.proteinG !== undefined ? { proteinOverrideG: card.proteinG } : {}),
          ...(card.fatG !== undefined ? { fatOverrideG: card.fatG } : {}),
          ...(card.carbG !== undefined ? { carbOverrideG: card.carbG } : {}),
          ...(card.targetWeightGrams !== undefined ? { targetWeightGrams: card.targetWeightGrams } : {}),
        } as UpdateProfileDto);
        return {};
      case 'exercise': {
        const made = await this.catalogue.create(userId, card.exercise as ExerciseInput);
        return { exerciseId: made.id };
      }
    }
  }
}

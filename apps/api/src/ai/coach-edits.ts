import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  ACTIVITY_LEVELS,
  MEAL_SLOTS,
  NUTRITION_GOALS,
  SEXES,
  type AiCard,
  type AiEntryEditCard,
  type AiFoodEditCard,
  type AiFoodFields,
  type AiProfileCard,
  type AiProfileFields,
  type MealSlot,
  type NutritionFacts,
} from '@life-portal/shared-types';
import { addDays, labelDoubt, mgToG, type LabelDoubt } from '@life-portal/shared-domain';
import type { NutritionService } from '../nutrition/nutrition.service';
import type { UpdateFoodDto, UpdateProfileDto } from '../nutrition/nutrition.dto';
import type { ChatTool } from './chat-providers';

/**
 * LP-519 (owner, 2026-12-25): what the person clearly asked for is done with the answer, not after
 * one more tap. The model says whether they had decided; the app does it only for the tools that
 * take this (a log, a weigh-in, a change to a logged meal), and each of those can be undone.
 */
export const DECIDED = {
  type: 'boolean',
  description:
    'true when the person told you to do it, said they ate it or weighed it, or corrected you: it is done at once and the card offers Undo. Also true when you worked out the amount yourself. false only while they are still considering (a question, "should I", "maybe", "what if"), sent a photo without saying they ate it, or it was your idea: then they tap a button.',
};

/** LP-561: what makes a card for a day other than today: the person's own words, checked by the app. */
export const OTHER_DAY_WORDS = {
  type: 'string',
  description: 'The person\'s own words that name a day other than today, copied exactly in their language ("yesterday", "on Sunday", "the 27th"), from this message or what they said just before. Empty when it is for today. Without them the card is made for today.',
};
export const directly = (args: Record<string, unknown>): { direct?: true } => (args['decided'] === true ? { direct: true } : {});

/** LP-551: how the coach gets past a doubt about numbers it copied, once it has looked at them again. */
export const REREAD = {
  type: 'boolean',
  description: 'false. true only after a tool told you the numbers look misread, you read every row again, and they are printed that way.',
};
/** LP-551: what the numbers given are for. */
export const BASIS = {
  type: 'string',
  enum: ['per100', 'portion'],
  description: 'portion: only a portion\'s numbers are printed; give them exactly as printed, with what the portion weighs, and the app converts them. per100: they are per 100 g or ml.',
};
const NUMBERS = ['energyKcal', 'proteinG', 'carbG', 'fatG', 'sugarG', 'satFatG', 'fibreG', 'saltG'];
/**
 * LP-551: the note on a food whose numbers were printed for a portion. It is also how the coach's tools
 * know that a new weight for it must keep the portion's numbers; a person who rewrites the note loses only that.
 */
export const PORTION_NOTE = 'Added by the AI coach from the numbers printed for a portion in a photo; per 100 is worked out from the portion\'s weight. Check them against it.';
/** What one serving of a food holds, in the tools' own fields. */
function portionNumbers(food: NutritionFacts & { servingSize: number }): Record<string, number> {
  const of = (key: string, value: number | undefined, scale = 1000) => (value === undefined ? [] : [[key, (value * food.servingSize) / 100 / scale]]);
  return Object.fromEntries([
    ...of('energyKcal', food.energyKcalPer100, 1),
    ...of('proteinG', food.proteinMgPer100),
    ...of('carbG', food.carbMgPer100),
    ...of('fatG', food.fatMgPer100),
    ...of('sugarG', food.sugarMgPer100),
    ...of('satFatG', food.satFatMgPer100),
    ...of('fibreG', food.fibreMgPer100),
    ...of('saltG', food.sodiumMgPer100 === undefined ? undefined : food.sodiumMgPer100 * 2.5),
  ]);
}
/** A tool's numbers for a portion of this weight, turned into per 100; unknown ones (-1) stay so. */
export function perHundred(args: Record<string, unknown>, weight: number): Record<string, unknown> {
  return { ...args, ...Object.fromEntries(NUMBERS.flatMap((key) => (Number(args[key]) > 0 ? [[key, (Number(args[key]) * 100) / weight]] : []))) };
}
/** LP-551: why numbers copied from a photo made no card, in the coach's terms. */
export function doubtText(doubt: LabelDoubt): string {
  const why =
    doubt.kind === 'swapped'
      ? `the calories only fit if ${doubt.a} and ${doubt.b} change places (per 100, protein ${doubt.fits.proteinG.toFixed(1)} g, carbohydrate ${doubt.fits.carbG.toFixed(1)} g, fat ${doubt.fits.fatG.toFixed(1)} g fits), so you most likely took one row's words for the other's`
      : doubt.kind === 'part'
        ? `${doubt.part} cannot be more than ${doubt.whole}`
        : doubt.kind === 'kilojoules'
          ? `the energy you gave is in kilojoules (kJ, კლჯ), about 4.2 times the kcal: use the figure printed in kcal`
          : `protein, carbohydrate and fat come to about ${doubt.energyKcal} kcal per 100, far from the energy you gave (a per-portion number among the per-100 ones?)`;
  return `No card was made: ${why}. Read every row again by its printed words (a photo sent with this message is still in front of you; look_at_photo for an earlier one) and call again with the right numbers, or with the same ones and reread true if they really are printed that way.`;
}

/** LP-551: it read again and stands by numbers that do not add up: the person looks before anything is saved. */
export const doubtLeft = (doubt: LabelDoubt | undefined): string =>
  !doubt ? '' : ` It was not done at once, because ${doubt.kind === 'swapped' ? `the calories fit better with ${doubt.a} and ${doubt.b} the other way round` : 'the numbers do not add up'}: tell them that in a few words and ask them to check it against the photo before they tap.`;

/** What a tool answers about its card: what the model may then say differs. */
export function cardAnswer(card: { direct?: true }, what: string, button: 'Log' | 'Add' | 'Save'): string {
  return card.direct
    ? `Done with your answer: ${what}. The card shows it as done, with Undo. Say it is done in a few words; never tell them to tap ${button}.`
    : `A card is shown to ${what}. Nothing is saved until the person taps ${button}.`;
}

/** How a card the app carried out itself reads in the history; undefined for every other card. */
export function doneState(card: { status: string; direct?: true; undone?: true }): string | undefined {
  if (card.undone) return 'you did it when they asked, then the person tapped Undo: it was taken back';
  if (card.direct && card.status === 'logged') return 'done when they asked for it';
  return undefined;
}

/**
 * LP-306: the coach can change what the person could change by hand (and what the personal
 * connector can): one of their foods, a logged meal, the profile behind their targets. Like
 * every card, nothing changes until the person taps Save, and Save goes through the diary's own
 * service and its checks.
 */
export const EDIT_TOOLS: ChatTool[] = [
  {
    name: 'get_food',
    description:
      'One of the person\'s own foods in full: name, brand, serving, every number per 100 g or ml (fibre, sugar, saturated fat and salt included, "unknown" when not filled in), and the meals of it logged on a day when you give one.',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'An "own:<id>" ref from search_foods or get_day.' },
        day: { type: 'string', description: 'YYYY-MM-DD to list that day\'s meals of it, or empty.' },
      },
      required: ['ref', 'day'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_food_change',
    strict: false,
    description:
      'Change one of the person\'s own foods, as a card: fill in only what changes (numbers per 100 g or ml, in grams; salt, not sodium), or set remove to delete it (a food that was logged is archived instead). Read it with get_food first. When only how much they ate was wrong, use propose_meal_change alone, not this. Meals already logged keep the numbers they were logged with; to correct one day\'s meals of this food too, give relogDay: those meals are logged again with the new numbers. With decided true it is done at once and the card offers Undo (never a delete); otherwise nothing changes until the person taps Save.',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'An "own:<id>" ref.' },
        remove: { type: 'boolean', description: 'Delete the food instead of changing it.' },
        name: { type: 'string' },
        brand: { type: 'string' },
        servingSizeG: { type: 'number', description: 'What one serving of the food is, in g or ml. Never how much they ate.' },
        printed: { type: 'string', description: 'When the numbers come from a photo, filled in first: every row as printed, its own words then its numbers.' },
        basis: { ...BASIS, description: `${BASIS.description} With portion, servingSizeG is its weight; when only that weight was wrong, give it with relogDay and relogAmount and no numbers, and the portion keeps its own. Leave out for per 100.` },
        energyKcal: { type: 'number', description: 'Per 100.' },
        proteinG: { type: 'number', description: 'Per 100.' },
        carbG: { type: 'number', description: 'Per 100.' },
        fatG: { type: 'number', description: 'Per 100.' },
        fibreG: { type: 'number', description: 'Per 100.' },
        sugarG: { type: 'number', description: 'Per 100.' },
        satFatG: { type: 'number', description: 'Per 100.' },
        saltG: { type: 'number', description: 'Per 100.' },
        relogDay: { type: 'string', description: 'YYYY-MM-DD: also correct that day\'s logged meals of this food. Leave out otherwise.' },
        relogAmount: { type: 'number', description: 'With relogDay, when the amount was wrong too: the right grams or ml.' },
        reread: REREAD,
        decided: DECIDED,
      },
      required: ['ref', 'decided'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_meal_change',
    strict: false,
    description:
      'Show a card that corrects a logged meal (its amount, its meal or its day) or deletes it, using the "entry:<id>" from get_day. Its numbers stay as they were logged: to log a different food, delete this one and propose_log the other. With decided true it is done at once; otherwise nothing changes until the person taps Save.',
    parameters: {
      type: 'object',
      properties: {
        entry: { type: 'string', description: 'An "entry:<id>" from get_day.' },
        remove: { type: 'boolean', description: 'Delete the meal.' },
        amount: { type: 'number', description: 'Grams or ml eaten.' },
        ateOtherThanPortion: { type: 'boolean', description: 'true only after this tool told you to: they ate more or less than one portion.' },
        slot: { type: 'string', enum: [...MEAL_SLOTS] },
        day: { type: 'string', description: 'YYYY-MM-DD, to move it to another day.' },
        decided: DECIDED,
      },
      required: ['entry', 'decided'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_profile',
    strict: false,
    description:
      'Show a card that changes the profile the app works out their targets from: sex, height, birth date, how active they are, their goal. Fill in only what changes, and only what they told you. Nothing changes until the person taps Save.',
    parameters: {
      type: 'object',
      properties: {
        sex: { type: 'string', enum: [...SEXES] },
        heightCm: { type: 'number' },
        birthDate: { type: 'string', description: 'YYYY-MM-DD.' },
        activityLevel: { type: 'string', enum: [...ACTIVITY_LEVELS] },
        goal: { type: 'string', enum: [...NUTRITION_GOALS] },
      },
      required: [],
      additionalProperties: false,
    },
  },
];
export const EDIT_TOOL_NAMES = new Set(EDIT_TOOLS.map((tool) => tool.name));

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HEX = /^[0-9a-f]{24}$/;
const FACT_KEYS = ['energyKcal', 'proteinMg', 'carbMg', 'fatMg', 'fibreMg', 'sugarMg', 'satFatMg', 'sodiumMg'] as const;
type FactKey = (typeof FACT_KEYS)[number];
/** A food's stored number for a key: `fibreMg` is `fibreMgPer100`, and so on. */
const per100 = (food: NutritionFacts, key: FactKey): number | undefined => food[`${key}Per100` as keyof NutritionFacts];
const LABEL: Record<FactKey | 'name' | 'brand' | 'servingSize', string> = {
  name: 'name',
  brand: 'brand',
  servingSize: 'serving',
  energyKcal: 'kcal',
  proteinMg: 'protein',
  carbMg: 'carbohydrate',
  fatMg: 'fat',
  fibreMg: 'fibre',
  sugarMg: 'sugar',
  satFatMg: 'saturated fat',
  sodiumMg: 'salt',
};
/** A food field as the coach reads it: grams, and salt rather than sodium. */
export function fieldText(key: keyof AiFoodFields, value: string | number | undefined, unit: 'g' | 'ml' = 'g'): string {
  if (value === undefined || value === '') return 'unknown';
  if (key === 'name' || key === 'brand') return `"${value}"`;
  if (key === 'servingSize') return `${value} ${unit}`;
  if (key === 'energyKcal') return `${value} kcal`;
  if (key === 'sodiumMg') return `${mgToG((value as number) * 2.5, 2)} g`;
  return `${mgToG(value as number, 1)} g`;
}
const grams = (value: unknown, max: number): number | undefined => {
  const n = Number(value);
  return value !== undefined && value !== null && value !== '' && Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
};
const MAX_RELOG = 12;
/** A food and its meals as they were before a direct correction. Never leaves the API. */
export interface FoodEditCopy {
  food: Record<string, unknown>;
  entries: Record<string, unknown>[];
}

export class CoachEdits {
  constructor(private readonly nutrition: NutritionService) {}

  /** `get_food`: a lookup, never a card. */
  async food(userId: string, today: string, args: Record<string, unknown>): Promise<string> {
    const id = String(args['ref'] ?? '').replace(/^own:/, '');
    if (!HEX.test(id)) return 'Give an "own:<id>" ref from search_foods or get_day.';
    const food = await this.nutrition.ownFood(userId, id);
    if (!food) return 'That is not one of their foods.';
    const lines = [
      `own:${food.id} | ${food.name}${food.brand ? ` (${food.brand})` : ''}${food.archived ? ' | archived' : ''} | serving ${food.servingSize} ${food.unit}${food.servingLabel ? ` (${food.servingLabel})` : ''} | entered ${food.entryMode === 'per_serving' ? 'per serving' : 'per 100'}`,
      `Per 100 ${food.unit}: ${FACT_KEYS.map((key) => `${LABEL[key]} ${fieldText(key, per100(food, key))}`).join(', ')}.`,
    ];
    const day = typeof args['day'] === 'string' && DAY.test(args['day']) ? args['day'] : '';
    if (day && day <= today) {
      const meals = (await this.nutrition.listEntries(userId, { day })).filter((entry) => entry.foodId === food.id);
      lines.push(
        meals.length
          ? `Logged on ${day}: ${meals.map((entry) => `entry:${entry.id} ${entry.slot} ${entry.amount} ${entry.unit}, fibre ${fieldText('fibreMg', entry.facts.fibreMgPer100 === undefined ? undefined : Math.round((entry.facts.fibreMgPer100 * entry.amount) / 100))} as logged`).join('; ')}.`
          : `Not logged on ${day}.`,
      );
    }
    return lines.join('\n');
  }

  async run(userId: string, today: string, name: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    switch (name) {
      case 'propose_food_change':
        return this.foodChange(userId, today, args, cards);
      case 'propose_meal_change':
        return this.mealChange(userId, today, args, cards);
      case 'propose_profile':
        return this.profile(userId, args, cards);
      default:
        return `There is no tool called ${name}.`;
    }
  }

  private async foodChange(userId: string, today: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const id = String(args['ref'] ?? '').replace(/^own:/, '');
    if (!HEX.test(id)) return 'No card was made: give an "own:<id>" ref (only their own foods can be changed).';
    const food = await this.nutrition.ownFood(userId, id);
    if (!food) return 'No card was made: that is not one of their foods.';
    const before: AiFoodFields = {
      name: food.name,
      ...(food.brand ? { brand: food.brand } : {}),
      servingSize: food.servingSize,
      ...Object.fromEntries(FACT_KEYS.flatMap((key) => (per100(food, key) === undefined ? [] : [[key, per100(food, key)]]))),
    };
    const card: AiFoodEditCard = { id: randomUUID(), kind: 'foodEdit', foodId: food.id, name: food.name, unit: food.unit, changes: {}, before, status: 'proposed' };

    if (args['remove'] === true) {
      card.remove = true;
      cards.push(card);
      return `A card is shown to delete their food "${food.name}" (archived instead if it was ever logged; logged meals keep it). Nothing changes until the person taps Save.`;
    }

    // A new weight for a food known only by its portion keeps the portion's numbers, asked for or not,
    // and today's one meal of a whole portion follows it.
    const newServing = grams(args['servingSizeG'], 5000);
    if (newServing && Math.round(newServing) !== food.servingSize && food.notes === PORTION_NOTE && !NUMBERS.some((key) => args[key] !== undefined)) {
      const day = typeof args['relogDay'] === 'string' && DAY.test(args['relogDay']) ? args['relogDay'] : today;
      const meals = (await this.nutrition.listEntries(userId, { day })).filter((entry) => entry.foodId === food.id);
      args = { ...args, basis: 'portion', relogDay: meals.length ? day : args['relogDay'], ...(args['relogAmount'] === undefined && meals.length === 1 && meals[0].amount === food.servingSize ? { relogAmount: newServing } : {}) };
    }
    if (args['basis'] === 'portion') {
      const weight = grams(args['servingSizeG'], 5000) || food.servingSize;
      // Only the portion's weight was wrong: its numbers stay, so those per 100 change.
      if (!NUMBERS.some((key) => args[key] !== undefined)) args = { ...args, ...portionNumbers(food) };
      args = perHundred(args, weight);
    }
    const changes: AiFoodFields = {};
    const name = typeof args['name'] === 'string' ? args['name'].replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    if (name.length >= 2 && name !== food.name) changes.name = name;
    const brand = typeof args['brand'] === 'string' ? args['brand'].replace(/\s+/g, ' ').trim().slice(0, 120) : undefined;
    if (brand !== undefined && brand !== (food.brand ?? '')) changes.brand = brand;
    const serving = grams(args['servingSizeG'], 5000);
    if (serving !== undefined && serving >= 1 && Math.round(serving) !== food.servingSize) changes.servingSize = Math.round(serving);
    const energy = grams(args['energyKcal'], 900);
    if (energy !== undefined) changes.energyKcal = Math.round(energy);
    const mg = (key: string, max = 100) => {
      const value = grams(args[key], max);
      return value === undefined ? undefined : Math.round(value * 1000);
    };
    const set = (key: FactKey, value: number | undefined) => {
      if (value !== undefined && value !== per100(food, key)) changes[key] = value;
    };
    set('proteinMg', mg('proteinG'));
    set('carbMg', mg('carbG'));
    set('fatMg', mg('fatG'));
    set('fibreMg', mg('fibreG'));
    set('sugarMg', mg('sugarG'));
    set('satFatMg', mg('satFatG'));
    const salt = mg('saltG');
    set('sodiumMg', salt === undefined ? undefined : Math.round(salt / 2.5));
    if (changes.energyKcal === food.energyKcalPer100) delete changes.energyKcal;
    if (!Object.keys(changes).length) return 'No card was made: nothing would change (fill in only what is different, per 100 g or ml).';
    card.changes = changes;
    // LP-551: numbers copied from a photo are checked as they will be saved, like a new food's.
    let doubt: LabelDoubt | undefined;
    if (typeof args['printed'] === 'string' && args['printed'].trim()) {
      const g = (key: FactKey) => {
        const value = changes[key] ?? per100(food, key);
        return value === undefined ? undefined : value / 1000;
      };
      doubt = labelDoubt({ energyKcal: changes.energyKcal ?? food.energyKcalPer100, proteinG: g('proteinMg') ?? 0, carbG: g('carbMg') ?? 0, fatG: g('fatMg') ?? 0, fibreG: g('fibreMg'), sugarG: g('sugarMg'), satFatG: g('satFatMg') });
      if (doubt && args['reread'] !== true) return doubtText(doubt);
    }
    if (!doubt) Object.assign(card, directly(args));

    const notes: string[] = [];
    const relogDay = typeof args['relogDay'] === 'string' && DAY.test(args['relogDay']) ? args['relogDay'] : '';
    const changesNumbers = FACT_KEYS.some((key) => changes[key] !== undefined);
    if (relogDay && changesNumbers) {
      if (relogDay > today || relogDay < addDays(today, -14)) notes.push(`Meals were not included: relogDay must be within the last 14 days.`);
      else {
        const meals = (await this.nutrition.listEntries(userId, { day: relogDay })).filter((entry) => entry.foodId === food.id);
        const plain = meals.filter((entry) => !entry.savedMealId && !entry.mealLogId && !entry.cheatMealId);
        if (plain.length < meals.length) notes.push(`${meals.length - plain.length} meal(s) of it on ${relogDay} came from a recipe, a saved meal or the cheat list and are left as logged.`);
        if (plain.length) card.relog = { day: relogDay, entryIds: plain.slice(0, MAX_RELOG).map((entry) => entry.id) };
        const amount = Math.round(Number(args['relogAmount']));
        if (args['relogAmount'] !== undefined && amount >= 1 && amount <= 20_000) {
          if (card.relog?.entryIds.length === 1) {
            if (amount !== plain[0].amount) Object.assign(card.relog, { amount, amountBefore: plain[0].amount });
          } else notes.push('relogAmount was not used: it needs exactly one plain meal of it on that day (use propose_meal_change).');
        }
        if (!meals.length) notes.push(`It was not logged on ${relogDay}.`);
      }
    } else if (args['relogAmount'] !== undefined) notes.push('The amount was not changed: use propose_meal_change for it.');
    cards.push(card);
    const list = (Object.keys(changes) as (keyof AiFoodFields)[]).map((key) => `${LABEL[key]} ${fieldText(key, before[key], food.unit)} → ${fieldText(key, changes[key], food.unit)}`);
    const what = `${list.join(', ')}${card.relog ? `; its ${card.relog.entryIds.length} meal(s) on ${card.relog.day} are logged again with the new numbers${card.relog.amount ? ` and ${card.relog.amount} ${food.unit} instead of ${card.relog.amountBefore}` : ''}` : '; meals already logged keep their numbers'}`;
    return `${cardAnswer(card, `change their food "${food.name}": ${what}`, 'Save')}${doubtLeft(doubt)}${notes.length ? ` ${notes.join(' ')}` : ''}`;
  }

  private async mealChange(userId: string, today: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const id = String(args['entry'] ?? '').replace(/^entry:/, '');
    if (!HEX.test(id)) return 'No card was made: give an "entry:<id>" from get_day.';
    const entry = await this.nutrition.getEntry(userId, id);
    if (!entry) return 'No card was made: there is no such meal in their diary (read the day again with get_day).';
    const kcal = Math.round((entry.facts.energyKcalPer100 * entry.amount) / 100);
    const card: AiEntryEditCard = {
      id: randomUUID(),
      kind: 'entryEdit',
      entryId: entry.id,
      foodId: entry.foodId,
      name: entry.facts.name,
      unit: entry.unit,
      day: entry.day,
      slot: entry.slot,
      amount: entry.amount,
      energyKcal: kcal,
      changes: {},
      status: 'proposed',
      ...directly(args),
    };
    if (args['remove'] === true) {
      card.remove = true;
      cards.push(card);
      return cardAnswer(card, `delete ${entry.facts.name} ${entry.amount} ${entry.unit} (${kcal} kcal) from ${entry.slot} on ${entry.day}`, 'Save');
    }
    const amount = Math.round(Number(args['amount']));
    if (cards.some((each) => each.kind === 'foodEdit' && each.relog?.amount && each.relog.entryIds.includes(entry.id)) && args['remove'] !== true && !args['slot'] && !args['day']) return 'No card was made: the food card in this answer already corrects this meal.';
    // LP-551: "the portion weighs 235 g" is about the food; as an amount it would change the calories printed for it.
    if (args['amount'] !== undefined && args['ateOtherThanPortion'] !== true && amount !== entry.amount && entry.foodId) {
      const food = await this.nutrition.ownFood(userId, entry.foodId);
      if (food?.notes === PORTION_NOTE && entry.amount === food.servingSize) {
        return `No card was made: this food's numbers were printed for one portion, taken as ${food.servingSize} ${food.unit}. If they told you what the portion weighs, use propose_food_change with ref own:${food.id}, servingSizeG ${amount} and relogDay ${entry.day}: the meal and the food are both put right and keep the portion's calories. If they ate more or less than one portion, call this again with ateOtherThanPortion true.`;
      }
    }
    if (args['amount'] !== undefined && Number.isFinite(amount) && amount >= 1 && amount <= 20_000 && amount !== entry.amount) card.changes.amount = amount;
    const slot = (MEAL_SLOTS as readonly string[]).includes(String(args['slot'])) ? (args['slot'] as MealSlot) : undefined;
    if (slot && slot !== entry.slot) card.changes.slot = slot;
    const day = typeof args['day'] === 'string' && DAY.test(args['day']) ? args['day'] : '';
    if (day && day !== entry.day) {
      if (day > today || day < addDays(today, -60)) return `No card was made: a meal can be moved to a day between ${addDays(today, -60)} and ${today}.`;
      card.changes.day = day;
    }
    if (!Object.keys(card.changes).length) return 'No card was made: nothing would change.';
    cards.push(card);
    const what = [
      ...(card.changes.amount ? [`${entry.amount} → ${card.changes.amount} ${entry.unit} (${kcal} → ${Math.round((entry.facts.energyKcalPer100 * card.changes.amount) / 100)} kcal)`] : []),
      ...(card.changes.slot ? [`${entry.slot} → ${card.changes.slot}`] : []),
      ...(card.changes.day ? [`${entry.day} → ${card.changes.day}`] : []),
    ];
    return cardAnswer(card, `correct ${entry.facts.name} on ${entry.day}: ${what.join(', ')}`, 'Save');
  }

  private async profile(userId: string, args: Record<string, unknown>, cards: AiCard[]): Promise<string> {
    const now = await this.nutrition.profile(userId);
    const before: AiProfileFields = {
      ...(now.sex ? { sex: now.sex } : {}),
      ...(now.heightCm ? { heightCm: now.heightCm } : {}),
      ...(now.birthDate ? { birthDate: now.birthDate } : {}),
      ...(now.activityLevel ? { activityLevel: now.activityLevel } : {}),
      ...(now.goal ? { goal: now.goal } : {}),
    };
    const changes: AiProfileFields = {};
    if ((SEXES as readonly unknown[]).includes(args['sex']) && args['sex'] !== now.sex) changes.sex = args['sex'] as string;
    const height = Math.round(Number(args['heightCm']));
    if (args['heightCm'] !== undefined && height >= 100 && height <= 250 && height !== now.heightCm) changes.heightCm = height;
    const birth = typeof args['birthDate'] === 'string' && DAY.test(args['birthDate']) ? args['birthDate'] : '';
    if (birth && birth !== now.birthDate && birth >= '1900-01-01') changes.birthDate = birth;
    if ((ACTIVITY_LEVELS as readonly unknown[]).includes(args['activityLevel']) && args['activityLevel'] !== now.activityLevel) changes.activityLevel = args['activityLevel'] as string;
    if ((NUTRITION_GOALS as readonly unknown[]).includes(args['goal']) && args['goal'] !== now.goal) changes.goal = args['goal'] as string;
    if (!Object.keys(changes).length) return 'No card was made: nothing would change (height 100–250 cm, a birth date, or a sex, activity level or goal from the list).';
    cards.push({ id: randomUUID(), kind: 'profile', changes, before, status: 'proposed' } satisfies AiProfileCard);
    return `A card is shown changing their profile: ${Object.entries(changes)
      .map(([key, value]) => `${key} ${before[key as keyof AiProfileFields] ?? 'not set'} → ${value}`)
      .join(', ')}. Their targets are worked out again from it once they tap Save.`;
  }

  /**
   * The person tapped Save. `keep` records progress on the card, so a retry after a failure
   * never logs a meal twice (a meal already deleted counts as deleted).
   *
   * `successor` (LP-308) names the meal a food card logged again in place of one it deleted, so a
   * correction card for the old meal is applied to the new one whichever card is saved first.
   */
  async save(
    userId: string,
    card: AiFoodEditCard | AiEntryEditCard | AiProfileCard,
    keep: (patch: Record<string, string>) => Promise<void>,
    successor: (entryId: string) => Promise<string | undefined> = async () => undefined,
  ): Promise<Record<string, string>> {
    switch (card.kind) {
      case 'foodEdit': {
        if (card.remove) {
          await this.nutrition.removeFood(userId, card.foodId);
          return {};
        }
        const food = await this.nutrition.ownFood(userId, card.foodId);
        if (!food) throw new Error('That food is gone.');
        const servingSize = card.changes.servingSize ?? food.servingSize;
        // The service reads numbers in the food's own basis; the card's are per 100.
        const scale = food.entryMode === 'per_serving' ? servingSize / 100 : 1;
        const facts = Object.fromEntries(FACT_KEYS.flatMap((key) => (card.changes[key] === undefined ? [] : [[key, Math.round(card.changes[key]! * scale)]])));
        await this.nutrition.updateFood(userId, card.foodId, {
          ...(card.changes.name !== undefined ? { name: card.changes.name } : {}),
          ...(card.changes.brand !== undefined ? { brand: card.changes.brand } : {}),
          ...(card.changes.servingSize !== undefined ? { servingSize: card.changes.servingSize } : {}),
          ...facts,
        } as UpdateFoodDto);
        // Each meal is logged again (a fresh snapshot of the corrected food), then the old one is
        // deleted: a different snapshot is a different meal, as when the person does it by hand.
        const done = { ...(card.relogged ?? {}) };
        for (const entryId of card.relog?.entryIds ?? []) {
          if (done[entryId]) {
            await this.nutrition.removeEntry(userId, entryId);
            continue;
          }
          const old = await this.nutrition.getEntry(userId, entryId);
          if (!old || old.foodId !== card.foodId) continue;
          const made = await this.nutrition.createEntry(
            userId,
            { day: old.day, slot: old.slot, foodId: card.foodId, amount: card.relog?.amount ?? old.amount, ...(old.note ? { note: old.note } : {}) },
            old.planEntryId ? { planEntryId: old.planEntryId } : undefined,
          );
          done[entryId] = made.id;
          await keep({ [`relogged.${entryId}`]: made.id });
          await this.nutrition.removeEntry(userId, entryId);
        }
        return {};
      }
      case 'entryEdit': {
        const entryId = await this.currentEntry(userId, card.entryId, successor);
        if (!entryId) {
          // Deleting a meal already gone counts as done (spec 030).
          if (card.remove) return {};
          throw new NotFoundException('This meal is no longer in your diary. Ask the coach again.');
        }
        if (card.remove) await this.nutrition.removeEntry(userId, entryId);
        else await this.nutrition.updateEntry(userId, entryId, card.changes);
        return entryId === card.entryId ? {} : { entryId };
      }
      case 'profile':
        await this.nutrition.updateProfile(userId, card.changes as UpdateProfileDto);
        return {};
    }
  }

  /** LP-551: the food and the meals a direct card is about to change, for its Undo. */
  async copy(userId: string, card: AiFoodEditCard): Promise<FoodEditCopy | undefined> {
    const food = await this.nutrition.foodCopy(userId, card.foodId);
    if (!food) return undefined;
    const entries = await Promise.all((card.relog?.entryIds ?? []).map((id) => this.nutrition.entryCopy(userId, id)));
    return { food, entries: entries.filter((entry): entry is Record<string, unknown> => !!entry) };
  }

  /**
   * LP-551: takes back a food correction the coach made when asked: the meals as they were, then the
   * food. Refused when either was changed since. The food goes last, so a retry after a failure passes
   * the same check; a meal already put back is skipped.
   */
  async undoFood(userId: string, card: AiFoodEditCard, copy?: FoodEditCopy): Promise<void> {
    const food = await this.nutrition.ownFood(userId, card.foodId);
    if (!food || !copy) throw new NotFoundException('This food can no longer be put back. You can edit it in Food.');
    const value = (key: keyof AiFoodFields) => (key === 'name' ? food.name : key === 'brand' ? (food.brand ?? '') : key === 'servingSize' ? food.servingSize : per100(food, key));
    // A brand may be saved under its known spelling, so it is not compared.
    if ((Object.keys(card.changes) as (keyof AiFoodFields)[]).some((key) => key !== 'brand' && value(key) !== card.changes[key])) {
      throw new ConflictException('This food was changed since. You can edit it in Food.');
    }
    const back: { entry: Record<string, unknown>; madeId: string }[] = [];
    for (const entry of copy.entries) {
      const oldId = String(entry['_id']);
      const madeId = card.relogged?.[oldId];
      if (!madeId) continue;
      const made = await this.nutrition.getEntry(userId, madeId);
      // Deleted by the person since: it stays deleted. Gone because an earlier try put the old one back: done.
      if (!made) continue;
      if (made.amount !== (card.relog?.amount ?? entry['amount']) || made.slot !== entry['slot'] || made.day !== entry['day']) {
        throw new ConflictException('This meal was changed since. You can edit it in Food.');
      }
      back.push({ entry, madeId });
    }
    for (const { entry, madeId } of back) {
      await this.nutrition.putBackEntry(userId, entry);
      await this.nutrition.removeEntry(userId, madeId);
    }
    await this.nutrition.putBackFood(userId, card.foodId, copy.food);
  }

  /** LP-308: the meal as it is now, following food cards that logged it again (a few steps at most). */
  private async currentEntry(userId: string, entryId: string, successor: (entryId: string) => Promise<string | undefined>): Promise<string | undefined> {
    let id: string | undefined = entryId;
    for (let step = 0; id && step < 5; step++) {
      if (await this.nutrition.getEntry(userId, id)) return id;
      id = await successor(id);
    }
    return undefined;
  }
}

/** How the model sees one of these cards in the history. */
export function editCardText(card: AiFoodEditCard | AiEntryEditCard | AiProfileCard): string {
  const state = doneState(card) ?? (card.status === 'logged' ? 'the person saved it' : card.status === 'dismissed' ? 'the person tapped Not now: nothing was saved' : 'not tapped (yet): nothing is saved from it');
  switch (card.kind) {
    case 'foodEdit':
      return card.remove
        ? `[card deleting their food "${card.name}" (own:${card.foodId}); ${state}]`
        : `[card changing their food "${card.name}" (own:${card.foodId}): ${(Object.keys(card.changes) as (keyof AiFoodFields)[]).map((key) => `${LABEL[key]} → ${fieldText(key, card.changes[key], card.unit)}`).join(', ')}${card.relog ? `, logging again ${card.relog.entryIds.length} meal(s) on ${card.relog.day}${card.relog.amount ? ` as ${card.relog.amount} ${card.unit}` : ''}` : ''}; ${state}]`;
    case 'entryEdit':
      return card.remove
        ? `[card deleting ${card.name} ${card.amount} ${card.unit} from ${card.slot} on ${card.day}; ${state}]`
        : `[card correcting ${card.name} on ${card.day}: ${Object.entries(card.changes).map(([key, value]) => `${key} → ${value}`).join(', ')}; ${state}]`;
    case 'profile':
      return `[profile card: ${Object.entries(card.changes).map(([key, value]) => `${key} → ${value}`).join(', ')}; ${state}]`;
  }
}

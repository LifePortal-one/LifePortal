import type { AiCard, AiEntryEditCard, AiFoodEditCard, AiProfileCard } from '@life-portal/shared-types';
import { CoachEdits } from './coach-edits';

const FOOD = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const TODAY = '2026-12-09';
const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  day: TODAY,
  slot: 'lunch',
  foodId: FOOD,
  amount: 225,
  unit: 'g',
  facts: { name: 'Buckwheat', servingSize: 200, energyKcalPer100: 92, proteinMgPer100: 3_400, fatMgPer100: 600, carbMgPer100: 19_900 },
  ...extra,
});

function fixture(entryMode: 'per_100' | 'per_serving' = 'per_100') {
  const food = {
    id: FOOD,
    name: 'Buckwheat',
    unit: 'g',
    servingSize: 200,
    entryMode,
    energyKcalPer100: 92,
    proteinMgPer100: 3_400,
    fatMgPer100: 600,
    carbMgPer100: 19_900,
  };
  const entries = [entry('e'.repeat(24)), entry('f'.repeat(24), { mealLogId: 'recipe' })];
  let next = 0;
  const nutrition = {
    ownFood: jest.fn(async (_user: string, id: string) => (id === FOOD ? food : undefined)),
    listEntries: jest.fn(async () => entries),
    getEntry: jest.fn(async (_user: string, id: string) => entries.find((each) => each.id === id) ?? null),
    updateFood: jest.fn(async () => food),
    createEntry: jest.fn(async () => ({ id: `new${++next}` })),
    removeEntry: jest.fn(async () => ({ deleted: true })),
    removeFood: jest.fn(async () => ({ archived: true })),
    updateEntry: jest.fn(async () => ({})),
    profile: jest.fn(async () => ({ sex: 'female', heightCm: 168, activityLevel: 'light', goal: 'fat_loss' })),
    updateProfile: jest.fn(async () => ({})),
  };
  return { edits: new CoachEdits(nutrition as never), nutrition };
}

describe('the coach\'s change cards (LP-306)', () => {
  it('proposes only what changes, per 100, salt as sodium, and re-logs only plain meals of that day', async () => {
    const { edits } = fixture();
    const cards: AiCard[] = [];
    const said = await edits.run('u', TODAY, 'propose_food_change', { ref: `own:${FOOD}`, energyKcal: 92, proteinG: 3.4, fibreG: 2.7, saltG: 0.05, relogDay: TODAY }, cards);
    const card = cards[0] as AiFoodEditCard;
    expect(card.changes).toEqual({ fibreMg: 2_700, sodiumMg: 20 });
    expect(card.relog).toEqual({ day: TODAY, entryIds: ['e'.repeat(24)] });
    expect(said).toMatch(/A card is shown/);
    expect(said).toMatch(/1 meal\(s\) of it .* recipe/);
  });

  it('makes no card when nothing would change, or the food is not theirs', async () => {
    const { edits } = fixture();
    const cards: AiCard[] = [];
    expect(await edits.run('u', TODAY, 'propose_food_change', { ref: `own:${FOOD}`, energyKcal: 92 }, cards)).toMatch(/No card was made/);
    expect(await edits.run('u', TODAY, 'propose_food_change', { ref: 'world:123', fibreG: 1 }, cards)).toMatch(/No card was made/);
    expect(cards).toHaveLength(0);
  });

  it('saves numbers in the food\'s own basis when it is entered per serving', async () => {
    const { edits, nutrition } = fixture('per_serving');
    const cards: AiCard[] = [];
    await edits.run('u', TODAY, 'propose_food_change', { ref: `own:${FOOD}`, fibreG: 2.7 }, cards);
    await edits.save('u', cards[0] as AiFoodEditCard, async () => undefined);
    expect(nutrition.updateFood).toHaveBeenCalledWith('u', FOOD, { fibreMg: 5_400 });
    expect(nutrition.createEntry).not.toHaveBeenCalled();
  });

  it('logs each meal again before deleting the old one, and a retry never logs one twice', async () => {
    const { edits, nutrition } = fixture();
    const cards: AiCard[] = [];
    await edits.run('u', TODAY, 'propose_food_change', { ref: `own:${FOOD}`, fibreG: 2.7, relogDay: TODAY }, cards);
    const card = cards[0] as AiFoodEditCard;
    const kept: Record<string, string> = {};
    await edits.save('u', card, async (patch) => void Object.assign(kept, patch));
    expect(nutrition.createEntry).toHaveBeenCalledWith('u', { day: TODAY, slot: 'lunch', foodId: FOOD, amount: 225 }, undefined);
    expect(nutrition.createEntry.mock.invocationCallOrder[0]).toBeLessThan(nutrition.removeEntry.mock.invocationCallOrder[0]);
    expect(nutrition.removeEntry).toHaveBeenCalledWith('u', 'e'.repeat(24));
    expect(kept).toEqual({ [`relogged.${'e'.repeat(24)}`]: 'new1' });

    // The save failed after logging: the retry only finishes the delete.
    nutrition.createEntry.mockClear();
    await edits.save('u', { ...card, relogged: { ['e'.repeat(24)]: 'new1' } }, async () => undefined);
    expect(nutrition.createEntry).not.toHaveBeenCalled();
  });

  it('corrects or deletes a logged meal through the diary, and refuses an unknown one', async () => {
    const { edits, nutrition } = fixture();
    const cards: AiCard[] = [];
    expect(await edits.run('u', TODAY, 'propose_meal_change', { entry: `entry:${'0'.repeat(24)}`, amount: 100 }, cards)).toMatch(/No card was made/);
    await edits.run('u', TODAY, 'propose_meal_change', { entry: `entry:${'e'.repeat(24)}`, amount: 150, slot: 'dinner' }, cards);
    await edits.run('u', TODAY, 'propose_meal_change', { entry: `entry:${'e'.repeat(24)}`, remove: true }, cards);
    const [change, remove] = cards as AiEntryEditCard[];
    expect(change.changes).toEqual({ amount: 150, slot: 'dinner' });
    await edits.save('u', change, async () => undefined);
    await edits.save('u', remove, async () => undefined);
    expect(nutrition.updateEntry).toHaveBeenCalledWith('u', 'e'.repeat(24), { amount: 150, slot: 'dinner' });
    expect(nutrition.removeEntry).toHaveBeenCalledWith('u', 'e'.repeat(24));
  });

  it('applies a meal correction to the meal a food card logged again in its place (LP-308)', async () => {
    const { edits, nutrition } = fixture();
    const cards: AiCard[] = [];
    await edits.run('u', TODAY, 'propose_meal_change', { entry: `entry:${'e'.repeat(24)}`, amount: 250 }, cards);
    const card = cards[0] as AiEntryEditCard;
    const relogged = 'b'.repeat(24);
    // The food card has since logged the meal again and deleted the old one.
    nutrition.getEntry.mockImplementation(async (_user: string, id: string) => (id === relogged ? entry(relogged) : null) as never);
    const successor = jest.fn(async (id: string) => (id === 'e'.repeat(24) ? relogged : undefined));
    expect(await edits.save('u', card, async () => undefined, successor)).toEqual({ entryId: relogged });
    expect(nutrition.updateEntry).toHaveBeenCalledWith('u', relogged, { amount: 250 });
  });

  it('says plainly that a meal is gone, without its id, and deleting one already gone counts as done', async () => {
    const { edits, nutrition } = fixture();
    const cards: AiCard[] = [];
    await edits.run('u', TODAY, 'propose_meal_change', { entry: `entry:${'e'.repeat(24)}`, amount: 250 }, cards);
    await edits.run('u', TODAY, 'propose_meal_change', { entry: `entry:${'e'.repeat(24)}`, remove: true }, cards);
    const [change, remove] = cards as AiEntryEditCard[];
    nutrition.getEntry.mockResolvedValue(null as never);
    await expect(edits.save('u', change, async () => undefined)).rejects.toThrow('This meal is no longer in your diary. Ask the coach again.');
    expect(await edits.save('u', remove, async () => undefined)).toEqual({});
    expect(nutrition.updateEntry).not.toHaveBeenCalled();
    expect(nutrition.removeEntry).not.toHaveBeenCalled();
  });

  it('changes only the profile fields that differ', async () => {
    const { edits, nutrition } = fixture();
    const cards: AiCard[] = [];
    await edits.run('u', TODAY, 'propose_profile', { sex: 'female', heightCm: 170, goal: 'recomp', activityLevel: 'nonsense' }, cards);
    const card = cards[0] as AiProfileCard;
    expect(card.changes).toEqual({ heightCm: 170, goal: 'recomp' });
    expect(card.before).toMatchObject({ heightCm: 168, goal: 'fat_loss' });
    await edits.save('u', card, async () => undefined);
    expect(nutrition.updateProfile).toHaveBeenCalledWith('u', { heightCm: 170, goal: 'recomp' });
  });
});

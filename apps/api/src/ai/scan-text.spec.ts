import type { MealScanItem } from '@life-portal/shared-types';
import { scanText } from './ai-chat';

const stew: MealScanItem = { name: 'Stew', amount: 300, unit: 'g', kind: 'estimate', energyKcal: 300, proteinMg: 15000 };

describe('scanText (LP-559)', () => {
  it('says what the AI saw while nothing is logged', () => {
    const text = scanText({ items: [stew] });
    expect(text).toContain('about 300 kcal');
    expect(text).toContain('- Stew 300 g, 300 kcal (my estimate)');
    expect(text).toContain('Not in your diary yet');
  });

  it('says the amount that was logged when the review changed it', () => {
    const text = scanText({ items: [{ ...stew, logged: true, loggedAmount: 150, loggedKcal: 150 }] });
    expect(text).toContain('about 150 kcal');
    expect(text).toContain('- Stew 150 g, 150 kcal (my estimate; you logged 150 g, I saw 300 g)');
    expect(text).toContain('It is in your diary');
  });

  it('keeps the AI\'s figures for an item logged before the amount was kept', () => {
    expect(scanText({ items: [{ ...stew, logged: true }] })).toContain('- Stew 300 g, 300 kcal (my estimate)');
  });
});

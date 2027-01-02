import type { ReceiptItem } from '@life-portal/shared-types';
import { addsUp, fitsSearch, readReceipt, receiptGap, receiptParts, receiptPrompt, unitCents } from './receipts';

const FOOD = { id: 'a'.repeat(24), name: 'Groceries' };
const CHORES = { id: 'b'.repeat(24), name: 'Chores', groupId: 'c'.repeat(24) };
const HOME = { id: 'c'.repeat(24), name: 'Home' };
const categories = [FOOD, CHORES, HOME];
const known = new Set(categories.map((each) => each.id));
const item = (cents: number, categoryId?: string, over: Partial<ReceiptItem> = {}): ReceiptItem => ({ name: 'Thing', cents, ...(categoryId ? { categoryId } : {}), ...over });
const receipt = (items: ReceiptItem[], otherCents = 0) => ({ currency: 'GEL' as const, items, otherCents });
const paid = (amountCents: number, over = {}) => ({ amountCents, currency: 'GEL' as const, ...over });

describe('receipts (LP-623)', () => {
  it('makes a split of the products, the largest first', () => {
    expect(receiptParts(receipt([item(300, CHORES.id), item(500, FOOD.id), item(200, FOOD.id)]), paid(1000), known)).toEqual([{ categoryId: FOOD.id, cents: 700 }, { categoryId: CHORES.id, cents: 300 }]);
  });

  it('keeps what was for someone else apart', () => {
    const ana = 'd'.repeat(24);
    expect(receiptParts(receipt([item(600, FOOD.id), item(400, FOOD.id, { projectId: ana })]), paid(1000), known)).toEqual([{ categoryId: FOOD.id, cents: 600 }, { categoryId: FOOD.id, projectId: ana, cents: 400 }]);
  });

  it('offers none while the sums differ, a product has no category, or its category is gone', () => {
    expect(receiptGap(receipt([item(900, FOOD.id)]), paid(1000))).toBe(100);
    expect(receiptParts(receipt([item(900, FOOD.id)]), paid(1000), known)).toBeUndefined();
    expect(receiptParts(receipt([item(1000)]), paid(1000), known)).toBeUndefined();
    expect(receiptParts(receipt([item(1000, 'e'.repeat(24))]), paid(1000), known)).toBeUndefined();
    expect(receiptParts(receipt([]), paid(1000), known)).toBeUndefined();
  });

  it('shares a service charge, a discount, rounding and money paid back, and always adds up', () => {
    const sum = (parts?: { cents: number }[]) => parts?.reduce((all, part) => all + part.cents, 0);
    expect(receiptParts(receipt([item(500, FOOD.id), item(500, CHORES.id)], 100), paid(1100), known)).toEqual([{ categoryId: FOOD.id, cents: 550 }, { categoryId: CHORES.id, cents: 550 }]);
    expect(sum(receiptParts(receipt([item(333, FOOD.id), item(333, CHORES.id), item(334, HOME.id)], -99), paid(900), known))).toBe(900);
    expect(addsUp(receiptGap(receipt([item(998, FOOD.id)]), paid(1000)))).toBe(true);
    expect(receiptParts(receipt([item(600, FOOD.id), item(400, CHORES.id)]), paid(1000, { notReallySpentCents: 500 }), known)).toEqual([{ categoryId: FOOD.id, cents: 300 }, { categoryId: CHORES.id, cents: 200 }]);
  });

  it('splits a payment in another currency in the same proportion', () => {
    const other = { amountCents: 400, currency: 'USD' as const };
    expect(receiptGap(receipt([item(1000, FOOD.id)]), other)).toBeUndefined();
    expect(receiptParts(receipt([item(750, FOOD.id), item(250, CHORES.id)]), other, known)).toEqual([{ categoryId: FOOD.id, cents: 300 }, { categoryId: CHORES.id, cents: 100 }]);
  });

  it('reads an answer, and trusts none of it', () => {
    const line = { printed: 'KVERCXI 10', name: 'Eggs, 10', amount: 6.9, count: 2, unit: 'pcs', category: 'C1', unsure: false };
    expect(readReceipt({ receipt: true, currency: 'gel', items: [line, { ...line, amount: -3 }, { ...line, amount: 'x' }, { ...line, name: '', category: 'C9', count: 0.53, unit: 'kg', unsure: true }], other: 1.2 }, categories)).toEqual({
      currency: 'GEL',
      otherCents: 120,
      items: [
        { name: 'Eggs, 10', printed: 'KVERCXI 10', cents: 690, count: 2, categoryId: FOOD.id },
        { name: 'KVERCXI 10', cents: 690, count: 0.53, unit: 'kg', unsure: true },
      ],
    });
    expect(readReceipt({ receipt: false, currency: 'GEL', items: [line], other: 0 }, categories)).toBeNull();
    expect(readReceipt({ receipt: true, currency: 'GEL', items: [], other: 0 }, categories)).toBeNull();
    expect(readReceipt(null, categories)).toBeNull();
    expect(readReceipt({ receipt: true, currency: 'XXX', items: [line], other: 0 }, categories)?.currency).toBe('GEL');
  });

  it('sends the names of the categories and nothing else', () => {
    expect(receiptPrompt(categories)).toBe('Their categories:\nC1 Groceries\nC2 Chores (in Home)\nC3 Home\n\nRead the receipt.');
  });

  it('finds a product by its plain or printed name, and the price of one', () => {
    expect(fitsSearch({ name: 'Eggs, 10', printed: 'KVERCXI' }, 'kverc')).toBe(true);
    expect(fitsSearch({ name: 'Eggs, 10' }, '10 eggs')).toBe(true);
    expect(fitsSearch({ name: 'Eggs, 10' }, 'milk')).toBe(false);
    expect(unitCents({ cents: 1380, count: 2 })).toBe(690);
    expect(unitCents({ cents: 690 })).toBe(690);
  });
});

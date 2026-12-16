import { orderAfterDrop } from './meal-drag';

describe('orderAfterDrop (LP-470)', () => {
  const rows = [['a'], ['r1', 'r2'], ['b']];

  it('puts the food at its place among the rows, a recipe staying whole', () => {
    expect(orderAfterDrop(rows, 'x', 0)).toEqual(['x', 'a', 'r1', 'r2', 'b']);
    expect(orderAfterDrop(rows, 'x', 2)).toEqual(['a', 'r1', 'r2', 'x', 'b']);
  });

  it('puts it last past the end (a folded meal) and first before the start', () => {
    expect(orderAfterDrop(rows, 'x', Number.MAX_SAFE_INTEGER)).toEqual(['a', 'r1', 'r2', 'b', 'x']);
    expect(orderAfterDrop(rows, 'x', -1)[0]).toBe('x');
    expect(orderAfterDrop([], 'x', 3)).toEqual(['x']);
  });
});

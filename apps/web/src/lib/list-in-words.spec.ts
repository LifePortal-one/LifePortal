import { listInWords } from './list-in-words';

describe('listInWords', () => {
  it('joins the last item with "and"', () => {
    expect(listInWords(['your sex', 'a weigh-in', 'your height', 'your date of birth'])).toBe(
      'your sex, a weigh-in, your height and your date of birth',
    );
    expect(listInWords(['a weigh-in', 'your height'])).toBe('a weigh-in and your height');
  });

  it('leaves one item alone, and an empty list empty', () => {
    expect(listInWords(['a weigh-in'])).toBe('a weigh-in');
    expect(listInWords([])).toBe('');
  });
});

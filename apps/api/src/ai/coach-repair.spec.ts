import { afterRepair, claimsCard } from './ai-chat';

describe('the coach says a card is ready only when it is (LP-104, LP-486)', () => {
  it('takes a statement about a card as a claim, and an offer as none', () => {
    expect(claimsCard('A card is ready to cut the amount to 270 g. Tap Save to apply it.')).toBe(true);
    expect(claimsCard('Overhead extensions stretch the long head. Want me to make a card to swap it in your Push days?')).toBe(false);
    expect(claimsCard('No card was made: that plan is not one of theirs.')).toBe(false);
    // LP-519: done, says the answer.
    expect(claimsCard('I’ve logged one banana for lunch.')).toBe(true);
    expect(claimsCard('Logged: one banana, about 118 g.')).toBe(true);
    expect(claimsCard('You have logged 900 kcal today.')).toBe(false);
  });

  it('keeps the first answer and adds the repair under it only when it said more than OK', () => {
    const first = 'Try overhead cable extensions: the long head works in a stretch. I can swap it in.';
    expect(afterRepair(first, 'OK', false)).toBe(first);
    expect(afterRepair(first, 'Done.', true)).toBe(first);
    expect(afterRepair(first, 'No card was made yet: that was only an offer.', false)).toBe(`${first}\n\nNo card was made yet: that was only an offer.`);
    expect(afterRepair(first, 'Here is the card.', false)).toContain('(No card was made this time.');
  });
});

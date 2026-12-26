import { mentionsAsNames, mentionBeingTyped, mentionedUsernames, mentionMatches, mentionParts } from './mentions';

describe('tags in a comment', () => {
  it('finds each username once, and not an email address', () => {
    expect(mentionedUsernames('@Levan look, (@ana_b) and @levan. mail me@example.com or @me')).toEqual(['levan', 'ana_b']);
  });
  it('cuts the text at the tags of people it knows, keeping every character', () => {
    const levan = { username: 'levan', userId: '1' };
    expect(mentionParts('Hey @Levan, and @nobody', [levan])).toEqual([{ text: 'Hey ' }, { text: '@Levan', who: levan }, { text: ', and @nobody' }]);
    expect(mentionParts('plain', undefined)).toEqual([{ text: 'plain' }]);
  });
  it('reads as names in a notification', () => {
    expect(mentionsAsNames('@levan see @ana', [{ username: 'levan', displayName: 'Levan B' }])).toBe('@Levan B see @ana');
  });
  it('knows the tag being typed, in any alphabet', () => {
    expect(mentionBeingTyped('hi @', 4)).toEqual({ start: 3, query: '' });
    expect(mentionBeingTyped('hi @lev there', 7)).toEqual({ start: 3, query: 'lev' });
    expect(mentionBeingTyped('@ლევ', 4)).toEqual({ start: 0, query: 'ლევ' });
    expect(mentionBeingTyped('hi @lev there', 13)).toBeNull();
    expect(mentionBeingTyped('a@lev', 5)).toBeNull();
  });
  it('matches the start of a username or of any word of the name', () => {
    const people = [{ displayName: 'Vache Katsadze', username: 'vache' }, { displayName: 'ლევან ბ', username: 'levan' }];
    expect(mentionMatches(people, 'kats')).toEqual([people[0]]);
    expect(mentionMatches(people, 'ლევ')).toEqual([people[1]]);
    expect(mentionMatches(people, '')).toEqual(people);
    expect(mentionMatches(people, 'x')).toEqual([]);
  });
});

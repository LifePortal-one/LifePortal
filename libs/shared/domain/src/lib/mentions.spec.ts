import { editTagged, isNameTag, mentionsAsNames, mentionBeingTyped, mentionedUsernames, mentionMatches, mentionParts, placeTag, resolveTags, trimTagged, withoutPlaced } from './mentions';

describe('tags in a comment', () => {
  it('finds each username once, and not an email address', () => {
    expect(mentionedUsernames('@Levan look, (@ana_b) and @levan. mail me@example.com or @me')).toEqual(['levan', 'ana_b']);
  });
  it('cuts the text at the tags of people it knows, keeping every character', () => {
    const levan = { username: 'levan', userId: '1', displayName: 'Levan B' };
    expect(mentionParts('Hey @Levan, and @nobody', [levan])).toEqual([{ text: 'Hey ' }, { text: '@Levan B', who: levan }, { text: ', and @nobody' }]);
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

describe('tags by name (LP-544)', () => {
  const vache = { userId: 'v', displayName: 'Vache Katsadze', username: 'user-1' };
  const tagged = placeTag({ text: 'Hey @va!', tags: [], caret: 7 }, 4, vache);

  it('puts the name in the text', () => {
    expect(tagged).toEqual({ text: 'Hey @Vache Katsadze !', caret: 20, tags: [{ userId: 'v', start: 4, length: 15 }] });
  });
  it('moves with what is written around it', () => {
    expect(editTagged(tagged, `Oh ${tagged.text}`, 3).tags).toEqual([{ userId: 'v', start: 7, length: 15 }]);
    expect(editTagged(tagged, `${tagged.text}!`, 22).tags).toEqual(tagged.tags);
    // The space after it goes alone.
    expect(editTagged(tagged, 'Hey @Vache Katsadze!', 19)).toEqual({ text: 'Hey @Vache Katsadze!', caret: 19, tags: tagged.tags });
  });
  it('loses its last word to a backspace, then all of it', () => {
    const near = { text: 'Hey @Vache Katsadze ok', tags: tagged.tags };
    const first = editTagged(near, 'Hey @Vache Katsadz ok', 18);
    expect(first).toEqual({ text: 'Hey @Vache ok', caret: 10, tags: [{ userId: 'v', start: 4, length: 6 }] });
    expect(editTagged(first, 'Hey @Vach ok', 9)).toEqual({ text: 'Hey  ok', caret: 4, tags: [] });
  });
  it('moves the tags after a shortened one', () => {
    const two = { text: '@Vache Katsadze @Ana', tags: [{ userId: 'v', start: 0, length: 15 }, { userId: 'a', start: 16, length: 4 }] };
    expect(editTagged(two, '@Vache Katsadz @Ana', 14)).toEqual({ text: '@Vache @Ana', caret: 6, tags: [{ userId: 'v', start: 0, length: 6 }, { userId: 'a', start: 7, length: 4 }] });
  });
  it('is plain words once changed inside, or when everything is replaced', () => {
    expect(editTagged(tagged, 'Hey @Vaxche Katsadze !', 8).tags).toEqual([]);
    expect(editTagged(tagged, '', 0)).toEqual({ text: '', caret: 0, tags: [] });
  });
  it('is the name or its first whole words, nothing else', () => {
    expect(['@Vache Katsadze', '@Vache', '@Vac', '@', '@Katsadze'].map((label) => isNameTag(label, vache.displayName))).toEqual([true, true, false, false, false]);
  });
  it('is drawn as written, and never read as a username', () => {
    const who = { ...vache, start: 4, length: 6 };
    expect(mentionParts('Hey @Vache ok', [who])).toEqual([{ text: 'Hey ' }, { text: '@Vache', who }, { text: ' ok' }]);
    expect(mentionedUsernames(withoutPlaced('Hey @Vache ok @vache', [who]))).toEqual(['vache']);
    expect(withoutPlaced('Hey @Vache ok', [who])).toBe('Hey        ok');
  });
  it('is trimmed with its text', () => {
    expect(trimTagged({ text: '  @Ana ', tags: [{ userId: 'a', start: 2, length: 4 }] })).toEqual({ text: '@Ana', tags: [{ userId: 'a', start: 0, length: 4 }] });
  });
});

it('resolves tags by place, then by username, only among those allowed', () => {
  const [ana, beka] = [{ userId: 'a', username: 'ana', displayName: 'Ana B' }, { userId: 'b', username: 'beka', displayName: 'Beka' }];
  const place = { userId: 'a', start: 3, length: 4 };
  expect(resolveTags('Hi @Ana and @beka @cy', [place], [ana, beka])).toEqual([{ ...ana, start: 3, length: 4 }, beka]);
  expect(resolveTags('Hi @Ana', [place], [beka])).toEqual([]);
  // Another's name in that place, and a second tag over the first, do not count.
  expect(resolveTags('Hi @Bob', [place], [ana])).toEqual([]);
  expect(resolveTags('Hi @Ana', [place, place], [ana])).toHaveLength(1);
});

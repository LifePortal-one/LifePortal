import { asksToLog, saysAnotherDay, coachMention, coachRoleLine, coachTagIn, tagCoachIn, chatWindow, cleanMemory } from './ai-chat';

const m = (role: 'user' | 'assistant', text: string) => ({ role, text });

describe('the AI chat window (LP-54)', () => {
  it('keeps the newest messages within the budget, oldest first, starting with the person', () => {
    const history = [m('user', 'a'.repeat(50)), m('assistant', 'b'.repeat(50)), m('user', 'c'.repeat(30)), m('assistant', 'd'.repeat(30)), m('user', 'e'.repeat(10))];
    expect(chatWindow(history, 80, 10).map((each) => each.text[0])).toEqual(['c', 'd', 'e']);
    // A window that would start with the AI's answer drops it.
    expect(chatWindow(history, 45, 10).map((each) => each.text[0])).toEqual(['e']);
    expect(chatWindow(history, 10_000, 2).map((each) => each.text[0])).toEqual(['e']);
  });

  it('always keeps the newest message, even a long one', () => {
    expect(chatWindow([m('user', 'x'.repeat(500))], 100, 10)).toHaveLength(1);
  });

  it('tidies a remembered fact', () => {
    expect(cleanMemory('  Vegetarian,\n  no fish ', 200)).toBe('Vegetarian, no fish');
    expect(cleanMemory('ok', 200)).toBeUndefined();
    expect(cleanMemory(42, 200)).toBeUndefined();
    expect(cleanMemory('a'.repeat(300), 200)).toHaveLength(200);
  });
});

describe('the two coaches (spec 058)', () => {
  it('reads @head and @assistant at the start of a message only', () => {
    expect(coachMention('@head how was my week?')).toEqual({ coach: 'head', text: 'how was my week?' });
    expect(coachMention('  @Assistant, log my oats')).toEqual({ coach: 'assistant', text: 'log my oats' });
    expect(coachMention('@head-coach: plan please')).toEqual({ coach: 'head', text: 'plan please' });
    expect(coachMention('@head')).toEqual({ coach: 'head', text: '' });
    expect(coachMention('@headache today')).toEqual({ text: '@headache today' });
    expect(coachMention('ask @head later')).toEqual({ text: 'ask @head later' });
  });

  it('tells each coach its role, and the assistant when the head coach is back', () => {
    expect(coachRoleLine('head')).toContain('You are the Head coach');
    expect(coachRoleLine('assistant', undefined, { asked: 'assistant' })).toContain('asked for you by name');
    // LP-516: only a coach that can pass a message on is told to.
    const first = coachRoleLine('assistant', undefined, { mayPassOn: true });
    expect(first).toContain('ask_head_coach');
    expect(first).not.toContain('The last answer');
    expect(first).not.toContain('friendly line');
    expect(coachRoleLine('assistant', undefined, { mayPassOn: true, introduce: true })).toContain('friendly line');
    expect(coachRoleLine('assistant', undefined, { mayPassOn: true, lastAnswer: 'head' })).toContain('The last answer was the Head coach');
    expect(coachRoleLine('assistant', undefined, { asked: 'assistant', lastAnswer: 'head' })).not.toContain('ask_head_coach');
    expect(coachRoleLine('assistant', { until: '2027-01-01' }, { mayPassOn: true })).not.toContain('ask_head_coach');
    expect(coachRoleLine('head', undefined, { passedOn: true })).toContain('passed you this message');
    expect(coachRoleLine('head')).not.toContain('passed you this message');
    const resting = coachRoleLine('assistant', { until: '2027-01-01' }, { asked: 'head' });
    expect(resting).toContain('resting until 2027-01-01');
    expect(resting).toContain('They asked for the Head coach');
    for (const line of [coachRoleLine('head'), first, resting]) expect(line).not.toMatch(/claude|gpt|sonnet|haiku|token|cost/i);
  });
});

describe('asksToLog (LP-519)', () => {
  it.each(['Log one banana too', 'Can you please log one more slice of bread', 'ok, add 200 g rice', 'запиши банан', 'ჩამიწერე ბანანი'])('hears an order in "%s"', (text) => expect(asksToLog(text)).toBe(true));
  it.each(['Should I log my coffee?', 'What did I log today?', 'I had a logical question', 'hi'])('hears none in "%s"', (text) => expect(asksToLog(text)).toBe(false));
});

describe('tagging a coach by name (LP-547)', () => {
  it('finds the tag where the server does', () => {
    expect(coachTagIn('@Head coach how?')).toEqual({ start: 0, length: 11 });
    expect(coachTagIn(' @head, how?')).toEqual({ start: 1, length: 5 });
    for (const text of ['@headache', 'ask @head', '@hea', '']) expect(coachTagIn(text)).toBeNull();
    expect(coachMention('@Head coach how?')).toEqual({ coach: 'head', text: 'how?' });
  });
  it('puts the name in front, in place of what was typed or of another coach', () => {
    expect(tagCoachIn('@hea', 'Head coach', { start: 0, end: 4 })).toEqual({ text: '@Head coach ', caret: 12 });
    expect(tagCoachIn('plan it @he now', 'Head coach', { start: 8, end: 11 })).toEqual({ text: '@Head coach plan it now', caret: 20 });
    expect(tagCoachIn('@Assistant coach plan', 'Head coach')).toEqual({ text: '@Head coach plan', caret: 16 });
  });
});

describe('a day other than today (LP-561)', () => {
  it('needs the person’s own words for it', () => {
    expect(saysAnotherDay('yesterday', ['Log this as lunch, yesterday!'])).toBe(true);
    expect(saysAnotherDay('გუშინ', ['გუშინ ვჭამე ბურგერი'])).toBe(true);
    expect(saysAnotherDay('on the 27th', ['I had it', 'on the 27th'])).toBe(true);
    expect(saysAnotherDay('yesterday', ['Log as lunch'])).toBe(false);
    expect(saysAnotherDay('Log as lunch', ['Log as lunch'])).toBe(false);
    expect(saysAnotherDay('today', ['Log for today'])).toBe(false);
    for (const nothing of ['', ' . ', undefined, 27]) expect(saysAnotherDay(nothing, ['Log as lunch'])).toBe(false);
  });
});

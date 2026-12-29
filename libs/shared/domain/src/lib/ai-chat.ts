/**
 * LP-54: which earlier messages go with a new one. The newest first, until about `budgetChars`
 * of text (≈ 4 characters a token) or `maxCount` messages; never a cut message, and the window
 * always starts with the person's message so the provider sees a well-formed conversation.
 * Messages arrive oldest first and leave oldest first.
 */
export function chatWindow<T extends { role: 'user' | 'assistant'; text: string }>(messages: T[], budgetChars: number, maxCount: number): T[] {
  const kept: T[] = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0 && kept.length < maxCount; index -= 1) {
    const length = messages[index].text.length;
    if (kept.length > 0 && used + length > budgetChars) break;
    kept.unshift(messages[index]);
    used += length;
  }
  while (kept.length > 0 && kept[0].role !== 'user') kept.shift();
  return kept;
}

/** A fact to remember, tidied: one line, at most `max` characters, or nothing. */
export function cleanMemory(text: unknown, max: number): string | undefined {
  if (typeof text !== 'string') return undefined;
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, max);
  return clean.length >= 3 ? clean : undefined;
}

/** Spec 058: the two coaches. The head coach is the tier's chat model, the assistant its fallback. */
export type CoachRole = 'head' | 'assistant';

/**
 * `@head` / `@assistant` (or `@head coach`, `@assistant coach`) at the start of a message picks
 * the coach for that message only. Returns the coach and the message without the mention.
 */
export function coachMention(text: string): { coach?: CoachRole; text: string } {
  const match = /^\s*@(head|assistant)(?:[\s_-]*coach)?(?=$|[\s,:.!?])[\s,:]*/i.exec(text);
  if (!match) return { text };
  return { coach: match[1].toLowerCase() as CoachRole, text: text.slice(match[0].length) };
}

/** Where the coach's tag is in the message, as `coachMention()` reads it: `@Head coach`, or `@head` (LP-547). */
export function coachTagIn(text: string): { start: number; length: number } | null {
  const match = /^(\s*)(@(?:head|assistant)(?:[\s_-]*coach)?)(?=$|[\s,:.!?])/i.exec(text);
  return match && { start: match[1].length, length: match[2].length };
}

/**
 * Tags a coach in front of the message, where a tag counts, in place of another. `typed` is the
 * `@he…` it was chosen by, wherever that is; it goes.
 */
export function tagCoachIn(text: string, label: string, typed?: { start: number; end: number }): { text: string; caret: number } {
  const before = coachMention(text.slice(0, typed?.start ?? text.length)).text.trimStart();
  const after = typed ? text.slice(typed.end) : '';
  const lead = `@${label} `;
  return { text: lead + before + (/(^|\s)$/.test(before) ? after.trimStart() : after), caret: lead.length + before.length };
}

/** What `coachRoleLine()` knows about this message beyond who answers it (LP-516). */
export interface CoachTurn {
  /** The coach asked for by name in this message (`@head`, `@assistant`). */
  asked?: CoachRole;
  /** The assistant may pass this message to the head coach (`ask_head_coach` is among its tools). */
  mayPassOn?: boolean;
  /** Nothing recent mentioned the head coach: say once, after a simple job, who does what. */
  introduce?: boolean;
  /** Who wrote the last answer, so a conversation the head coach is in stays with the head coach. */
  lastAnswer?: CoachRole;
  /** The assistant passed this message to the head coach, who is answering it now. */
  passedOn?: boolean;
}

/**
 * The line that tells a coach who it is (spec 058, FR-005). Never a model, a token or a cost.
 * `resting.until` is the day the head coach is back (YYYY-MM-DD), when it is resting. LP-516: the
 * assistant answers first, and this is where it learns what to do itself and what to pass on.
 */
export function coachRoleLine(coach: CoachRole, resting?: { until?: string }, turn: CoachTurn = {}): string {
  if (coach === 'head') {
    return `You are the Head coach, the senior of the two coaches in this chat. The Assistant coach, a lighter coach, answers first and passes you what deserves more thought. ${turn.passedOn ? 'It passed you this message: answer it yourself, without talking about the hand-over. ' : ''}Say who you are only when it matters.`;
  }
  const lines = ['You are the Assistant coach, the lighter of the two coaches in this chat; the Head coach is the senior one. Say who you are only when it matters, and be honest that the Head coach handles deeper analysis and longer plans better.'];
  if (resting) {
    lines.push(`The Head coach is resting${resting.until ? ` until ${resting.until}` : ' for now'}, so you are answering.`);
    if (turn.asked === 'head') lines.push('They asked for the Head coach: start with one short sentence saying it is resting and when it is back, then answer.');
  } else if (turn.mayPassOn) {
    lines.push(
      'You read every message first. Do the simple things yourself: logging, correcting or finding a food, a meal photo or a label, a weigh-in, what is left today, an idea for one meal or snack, a quick fact, how an exercise is done, a remembered fact, small talk.',
      'Pass the message to the Head coach by calling ask_head_coach, alone and before any other tool, when it deserves more thought: making or changing a training plan, a meal plan, a programme or their targets; why progress has stalled or how weeks of food, weight or training are going; pain, an injury, illness, medication, pregnancy or worrying signs about eating; a decision that matters to them; or when they ask for the Head coach or say your answer was not good enough.',
      'When you pass a message on, write nothing. Never tell them to ask the Head coach for something you should pass on yourself. When a short answer from their diary settles it, answer it yourself.',
    );
    if (turn.introduce) lines.push('If you do a job or answer a question in this message, end with one short, friendly line in your own words: small things like this you can do for them yourself, and for bigger ones, such as a plan or a deeper look, you two can ask the Head coach. Not after a greeting or thanks. This changes nothing about what you pass on: a message that asks for the Head coach still goes to them.');
    if (turn.lastAnswer === 'head') lines.push('The last answer was the Head coach\'s: when this message carries that on (an answer to its question, a change to what it proposed), pass it on. A new, simple request is yours.');
  } else if (turn.asked === 'assistant') lines.push('The person asked for you by name, so answer this one yourself. They can write @head at the start of a message to ask the Head coach.');
  return lines.join(' ');
}

/**
 * LP-519: whether a message plainly tells the coach to log something ("Log one banana too", "can
 * you add 200 g of rice"). Only used to notice an answer that did nothing about it, so a miss costs
 * nothing and a false hit costs one more question to the model.
 */
export function asksToLog(text: string): boolean {
  const said = text.trim().toLowerCase();
  if (/^(?:(?:ok|okay|hey|hi|and|also|now|so|yes|no|please|pls|just|can you|could you|would you|will you|i want you to)[\s,.!]+)*(?:log|add|record|track)\b/.test(said)) return true;
  return /^(?:пожалуйста[\s,]+)?(?:запиши|добавь)/.test(said) || /(?:ჩაწერე|ჩამიწერე|დაამატე|დამიმატე)/.test(said);
}

/** Words that say to log and which meal, never which day. */
const NOT_A_DAY = new Set('a an and add ate as at breakfast can dinner eat eaten for had have i it just log logged lunch meal my now please record snack that the them these this to track you'.split(' '));
const plainWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/**
 * LP-561: whether the words the coach gives as naming another day ("yesterday", "on Sunday", "the 27th")
 * are really in what was said, in any language. A small model once copied the day of an earlier card;
 * it has to point at the words now, and "log as lunch" names no day.
 */
export function saysAnotherDay(words: unknown, said: readonly string[]): boolean {
  if (typeof words !== 'string') return false;
  const quoted = plainWords(words);
  if (!quoted || quoted.split(' ').every((word) => NOT_A_DAY.has(word) || word === 'today')) return false;
  return said.some((text) => ` ${plainWords(text)} `.includes(` ${quoted} `));
}

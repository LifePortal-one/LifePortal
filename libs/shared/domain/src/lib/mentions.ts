/**
 * Tags in a comment (LP-541). Written in the app, a tag is the person's name in the text ("@Ana
 * Beridze", or "@Ana") with its place beside it (LP-544); typed by hand, it is `@username`. Pure.
 */

/** A tag by its place in the text; the text there is `@` and the name, or its first words. */
export interface PlacedTag {
  userId: string;
  start: number;
  length: number;
}

/** What a username looks like; nothing word-like may stand right before the `@` (an email address). */
const TAG = /(^|[^\p{L}\p{N}_@.-])@([a-z0-9][a-z0-9_-]{2,29})/giu;

/** The most people one comment may tag; the rest stay plain text. */
export const MENTIONS_MAX = 10;

/** The usernames written as tags, lower case, once each, in order. */
export function mentionedUsernames(text: string): string[] {
  return [...new Set([...text.matchAll(TAG)].map((match) => match[2].toLowerCase()))];
}

/** Whether a tag's text is this person's name: all of it, or its first whole words. */
export function isNameTag(label: string, displayName: string): boolean {
  const full = `@${displayName}`;
  return label.length > 1 && full.startsWith(label) && (label.length === full.length || full[label.length] === ' ');
}

/** The text with the placed tags blanked out, same length, so a name is never read as a username. */
export function withoutPlaced(text: string, tags: readonly { start?: number; length?: number }[]): string {
  return tags.reduce((left, { start, length }) => (start === undefined || !length ? left : left.slice(0, start) + ' '.repeat(length) + left.slice(start + length)), text);
}

/**
 * The text in pieces, each tag with who it is: a placed one reads as written, a `@username` as the
 * person's name now. Everything else is plain.
 */
export function mentionParts<T extends { username: string; displayName: string; start?: number; length?: number }>(text: string, mentions: readonly T[] | undefined): { text: string; who?: T }[] {
  const all = mentions ?? [];
  const byName = new Map(all.filter((who) => who.start === undefined).map((who) => [who.username.toLowerCase(), who]));
  const found = all.flatMap((who) => (who.start !== undefined && who.length && who.start + who.length <= text.length ? [{ at: who.start, length: who.length, who, shown: text.slice(who.start, who.start + who.length) }] : []));
  for (const match of withoutPlaced(text, all).matchAll(TAG)) {
    const who = byName.get(match[2].toLowerCase());
    if (who) found.push({ at: match.index + match[1].length, length: match[2].length + 1, who, shown: `@${who.displayName}` });
  }
  const parts: { text: string; who?: T }[] = [];
  let from = 0;
  for (const { at, length, who, shown } of found.sort((x, y) => x.at - y.at)) {
    if (at < from) continue;
    if (at > from) parts.push({ text: text.slice(from, at) });
    parts.push({ text: shown, who });
    from = at + length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** The text with each tag as the person's name ("@Ana Beridze"), for a notification. */
export function mentionsAsNames(text: string, mentions: readonly { username: string; displayName: string; start?: number; length?: number }[] | undefined): string {
  return mentionParts(text, mentions)
    .map((part) => part.text)
    .join('');
}

/** The tag being typed at the caret: where its `@` is and what follows it, in any alphabet. */
export function mentionBeingTyped(text: string, caret: number): { start: number; query: string } | null {
  const match = /(?:^|[^\p{L}\p{N}_@.-])@([\p{L}\p{N}_-]{0,30})$/u.exec(text.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, query: match[1] } : null;
}

/** The people a typed tag may mean: any word of the name, or the username, starts with it. */
export function mentionMatches<T extends { displayName: string; username: string }>(people: readonly T[], query: string, limit = 6): T[] {
  const wanted = query.toLowerCase();
  return people
    .filter((who) => who.username.toLowerCase().startsWith(wanted) || who.displayName.toLowerCase().split(/\s+/).some((word) => word.startsWith(wanted)))
    .slice(0, limit);
}

/**
 * Who a text tags, of those its writer may tag: by place first, where the words are really that
 * person's name (so a tag never says one person and leads to another), then by `@username`.
 */
export function resolveTags<T extends { userId: string; username: string; displayName: string }>(text: string, placed: readonly PlacedTag[], allowed: readonly T[]): (T & { start?: number; length?: number })[] {
  const byPlace: (T & { start: number; length: number })[] = [];
  let from = 0;
  for (const { userId, start, length } of [...placed].sort((a, b) => a.start - b.start)) {
    const who = start >= from ? allowed.find((each) => each.userId === userId) : undefined;
    if (!who || !isNameTag(text.slice(start, start + length), who.displayName)) continue;
    byPlace.push({ ...who, start, length });
    from = start + length;
  }
  const names = new Set(mentionedUsernames(withoutPlaced(text, byPlace)));
  return [...byPlace, ...allowed.filter((who) => names.has(who.username.toLowerCase()))].slice(0, MENTIONS_MAX);
}

export interface TaggedText {
  text: string;
  tags: PlacedTag[];
  caret: number;
}

/** Puts a person's name where their tag was being typed, with a space after it. */
export function placeTag(now: TaggedText, start: number, who: { userId: string; displayName: string }): TaggedText {
  const label = `@${who.displayName}`;
  const rest = now.text.slice(now.caret).replace(/^ /, '');
  const text = `${now.text.slice(0, start)}${label} ${rest}`;
  const moved = text.length - now.text.length;
  const caret = start + label.length + 1;
  const tags = now.tags.flatMap((tag) => (tag.start + tag.length <= start ? [tag] : tag.start >= now.caret ? [{ ...tag, start: tag.start + moved }] : []));
  return { text, caret, tags: [...tags, { userId: who.userId, start, length: label.length }].sort((a, b) => a.start - b.start) };
}

/**
 * The tags after the person edited the text, whose caret is now at `caret`. Deleting from the end
 * of a tag takes its last word at once ("@Ana Beridze" → "@Ana" → nothing), so the rest is still
 * the person's name. Any other change inside a tag leaves it as plain words.
 */
export function editTagged(before: Pick<TaggedText, 'text' | 'tags'>, text: string, caret: number): TaggedText {
  // What changed: everything after the caret was there before; before it, up to the first difference.
  const tail = Math.min(text.length - caret, before.text.length);
  const oldEnd = before.text.length - tail;
  let from = 0;
  while (from < Math.min(caret, oldEnd) && before.text[from] === text[from]) from++;
  const moved = text.length - before.text.length;
  const tags: PlacedTag[] = [];
  let cut: PlacedTag | undefined;
  for (const tag of before.tags) {
    const end = tag.start + tag.length;
    if (end <= from) tags.push(tag);
    else if (tag.start >= oldEnd) tags.push({ ...tag, start: tag.start + moved });
    else if (caret === from && from > tag.start && oldEnd === end) cut = tag;
  }
  if (!cut) return { text, tags, caret };
  const label = before.text.slice(cut.start, cut.start + cut.length);
  const space = label.trimEnd().lastIndexOf(' ');
  const kept = space > 0 ? label.slice(0, space).trimEnd() : '';
  const at = cut.start + kept.length;
  const lost = from - at;
  return {
    text: text.slice(0, at) + text.slice(from),
    caret: at,
    tags: [...tags.map((tag) => (tag.start >= from ? { ...tag, start: tag.start - lost } : tag)), ...(kept ? [{ ...cut, length: kept.length }] : [])].sort((a, b) => a.start - b.start),
  };
}

/** The text without the spaces around it, its tags moved along. */
export function trimTagged(now: Pick<TaggedText, 'text' | 'tags'>): { text: string; tags: PlacedTag[] } {
  const lead = now.text.length - now.text.trimStart().length;
  return { text: now.text.trim(), tags: now.tags.map((tag) => ({ ...tag, start: tag.start - lead })) };
}

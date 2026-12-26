/** Tags in a comment (LP-541): `@username`, as the server finds them and the app draws them. Pure. */

/** What a username looks like; nothing word-like may stand right before the `@` (an email address). */
const TAG = /(^|[^\p{L}\p{N}_@.-])@([a-z0-9][a-z0-9_-]{2,29})/giu;

/** The most people one comment may tag; the rest stay plain text. */
export const MENTIONS_MAX = 10;

/** The usernames written as tags, lower case, once each, in order. */
export function mentionedUsernames(text: string): string[] {
  return [...new Set([...text.matchAll(TAG)].map((match) => match[2].toLowerCase()))];
}

/** The text in pieces: a tag of someone in `mentions` carries who; everything else is plain. */
export function mentionParts<T extends { username: string }>(text: string, mentions: readonly T[] | undefined): { text: string; who?: T }[] {
  const byName = new Map((mentions ?? []).map((who) => [who.username.toLowerCase(), who]));
  const parts: { text: string; who?: T }[] = [];
  let from = 0;
  for (const match of text.matchAll(TAG)) {
    const who = byName.get(match[2].toLowerCase());
    if (!who) continue;
    const at = match.index + match[1].length;
    if (at > from) parts.push({ text: text.slice(from, at) });
    from = at + match[2].length + 1;
    parts.push({ text: text.slice(at, from), who });
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** The text with each tag as the person's name ("@Ana Beridze"), for a notification. */
export function mentionsAsNames(text: string, mentions: readonly { username: string; displayName: string }[] | undefined): string {
  return mentionParts(text, mentions)
    .map((part) => (part.who ? `@${part.who.displayName}` : part.text))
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

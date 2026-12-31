'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { DietTopic, PeoplePage, PostSearchFilters, PostSearchType, SocialPerson } from '@life-portal/shared-types';
import { useSocialApi } from './social';
import { ExploreGrid } from './explore';
import { VerifiedMark } from './follow';
import { PageMark } from './identity-switcher';
import { Avatar } from './avatar';
import { OwnWallpaper } from './portal-wallpaper';
import { ErrorNote, Input, Spinner } from './ui';

/**
 * The Search tab (LP-38): a search bar, and a row of filters under it.
 *
 * - Nothing typed or chosen: Explore, public posts as a grid of tiles.
 * - Words: people and pages as plain rows (the first few, then "See all"), and posts that mention
 *   the words, as the same tiles.
 * - Filters (what a post is, a diet tag, kcal or protein): posts that hold it, with or without
 *   words. The numbers are per serving for one food and per day for a meal plan.
 */
type Filter = { id: string; label: string; set: Partial<PostSearchFilters> };
const FILTERS: Filter[] = [
  { id: 'meal', label: 'Meals', set: { type: 'meal' as PostSearchType } },
  { id: 'recipe', label: 'Recipes', set: { type: 'recipe' as PostSearchType } },
  { id: 'mealPlan', label: 'Meal plans', set: { type: 'mealPlan' as PostSearchType } },
  { id: 'training', label: 'Training', set: { type: 'training' as PostSearchType } },
  { id: 'photo', label: 'Photos', set: { type: 'photo' as PostSearchType } },
  { id: 'high-protein', label: 'High protein', set: { diet: 'high-protein' as DietTopic } },
  { id: 'protein30', label: '30 g+ protein', set: { minProteinG: 30 } },
  { id: 'kcal400', label: 'Under 400 kcal', set: { maxKcal: 400 } },
  { id: 'kcal600', label: 'Under 600 kcal', set: { maxKcal: 600 } },
  { id: 'low-carb', label: 'Low carb', set: { diet: 'low-carb' as DietTopic } },
  { id: 'low-fat', label: 'Low fat', set: { diet: 'low-fat' as DietTopic } },
  { id: 'low-sugar', label: 'Low sugar', set: { diet: 'low-sugar' as DietTopic } },
  { id: 'high-fibre', label: 'High fibre', set: { diet: 'high-fibre' as DietTopic } },
];
/** Filters setting the same field replace each other (one type, one diet tag, one kcal limit). */
const fieldOf = (filter: Filter) => Object.keys(filter.set)[0];
const PEOPLE_SHOWN = 4;

export function PeopleSearch() {
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [skip, setSkip] = useState(0);
  const [allPeople, setAllPeople] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(text.trim());
      setSkip(0);
      setAllPeople(false);
    }, 350);
    return () => clearTimeout(timer);
  }, [text]);
  const words = query.length >= 2;
  const people = useSocialApi<PeoplePage>(words ? `/social/search?q=${encodeURIComponent(query)}&skip=${skip}` : null);

  const filters = useMemo(() => Object.assign({}, ...FILTERS.filter((f) => chosen.includes(f.id)).map((f) => f.set)) as PostSearchFilters, [chosen]);
  const postsPath = useMemo(() => {
    const params = new URLSearchParams();
    if (words) params.set('q', query);
    for (const [key, value] of Object.entries(filters)) params.set(key, String(value));
    return `/posts/search?${params.toString()}`;
  }, [words, query, filters]);
  const searching = words || chosen.length > 0;

  const toggle = (filter: Filter) =>
    setChosen((now) =>
      now.includes(filter.id)
        ? now.filter((id) => id !== filter.id)
        : [...now.filter((id) => fieldOf(FILTERS.find((f) => f.id === id)!) !== fieldOf(filter)), filter.id],
    );

  const found = people.data?.people ?? [];
  const shownPeople = allPeople ? found : found.slice(0, PEOPLE_SHOWN);
  return (
    <div className="mx-auto max-w-3xl desk:max-w-5xl desk:pt-6">
      {/* Your wallpaper, behind every tab (owner, 2026-12-02); see `OwnWallpaper`. */}
      <OwnWallpaper enabled />
      {/* LP-573: its own layer. Over the wallpaper iOS's WebKit sometimes leaves a plain box in the
          flow undrawn (LP-310, the tiles), and the field vanished, leaving a gap. */}
      <div className="relative [transform:translateZ(0)]">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-ink-faint" aria-hidden />
        <Input
          ref={field}
          type="search"
          enterKeyHint="search"
          aria-label="Search people, pages and posts"
          maxLength={80}
          placeholder="Search"
          className="h-11 appearance-none rounded-full bg-surface-raised pl-11 pr-11 [&::-webkit-search-cancel-button]:appearance-none"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {text && (
          <button
            type="button"
            aria-label="Clear"
            className="absolute inset-y-0 right-0 z-10 flex w-11 items-center justify-center text-ink-muted"
            onClick={() => {
              setText('');
              field.current?.focus();
            }}
          >
            <X size={18} aria-hidden />
          </button>
        )}
      </div>
      {/* Scrolls sideways; at either end a swipe changes tabs (tab-host). */}
      <div className="no-scrollbar -mx-gutter mt-3 flex gap-2 overflow-x-auto px-gutter" role="group" aria-label="Filters">
        {FILTERS.map((filter) => {
          const on = chosen.includes(filter.id);
          return (
            <button
              key={filter.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(filter)}
              className={`press relative flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-sm font-medium ${on ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface-raised text-ink'}`}
            >
              {filter.label}
              {on && <X size={14} aria-hidden />}
            </button>
          );
        })}
      </div>

      <div className="mt-3">
        {!searching ? (
          <ExploreGrid />
        ) : (
          <>
            {words &&
              (people.error ? (
                <ErrorNote message={(people.error as Error).message} />
              ) : people.isLoading ? (
                <Spinner label="Searching…" />
              ) : found.length > 0 ? (
                <section aria-label="People and pages" className="mb-4">
                  {/* One card behind the rows, like every other list over a wallpaper. */}
                  <ul className="card divide-y divide-border/60 overflow-hidden p-0">
                    {shownPeople.map((person) => (
                      <li key={person.userId}>
                        <PersonRow person={person} />
                      </li>
                    ))}
                    {!allPeople && found.length > PEOPLE_SHOWN && (
                      <li>
                        <button type="button" className="press w-full px-3 py-2.5 text-left text-sm font-medium text-accent" onClick={() => setAllPeople(true)}>
                          See all {people.data?.hasMore ? `${found.length}+` : found.length}
                        </button>
                      </li>
                    )}
                    {allPeople && people.data?.hasMore && (
                      <li>
                        <button type="button" className="press w-full px-3 py-2.5 text-left text-sm font-medium text-accent" onClick={() => setSkip(people.data!.nextSkip)}>
                          More people
                        </button>
                      </li>
                    )}
                  </ul>
                </section>
              ) : chosen.length === 0 ? (
                <p className="card mb-4 p-4 text-center text-sm text-ink-muted">
                  No one found. A friend may need to turn on “Let people find me” in their profile.
                </p>
              ) : null)}
            <section aria-label="Posts">
              <ExploreGrid
                path={postsPath}
                empty={words ? `No public posts match “${query}”${chosen.length ? ' with these filters' : ''}.` : 'No public posts match these filters yet.'}
              />
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/** One result: photo, name with its marks, and @username (and "Friend" or "Following"). */
function PersonRow({ person }: { person: SocialPerson }) {
  const note =
    person.relationship === 'friends' ? 'Friend' : person.following ? 'Following' : person.relationship === 'incoming' ? 'Wants to be friends' : '';
  const body = (
    <>
      <Avatar name={person.displayName} url={person.avatarUrl} size={48} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center text-sm font-semibold">
          <span className="truncate">{person.displayName}</span>
          {person.verified && <VerifiedMark className="ml-1 shrink-0" />}
          {person.isPage && <PageMark className="ml-1.5 shrink-0" />}
        </span>
        <span className="block truncate text-sm text-ink-muted">
          @{person.username}
          {note && <span className="text-ink-faint"> · {note}</span>}
        </span>
      </span>
    </>
  );
  if (person.relationship === 'blocked')
    return <div className="flex items-center gap-3 px-3 py-2.5 opacity-60">{body}</div>;
  return (
    <Link href={`/people/${person.userId}`} className="press flex items-center gap-3 px-3 py-2.5 hover:bg-ink/5">
      {body}
    </Link>
  );
}

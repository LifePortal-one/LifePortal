'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Apple,
  CalendarDays,
  CookingPot,
  Dumbbell,
  Images,
  Layers,
  Library,
  ListChecks,
  Play,
  Quote,
  Utensils,
  type LucideIcon,
} from 'lucide-react';
import type { FoodPost, PostPage } from '@life-portal/shared-types';
import { postNutrition } from '@life-portal/shared-domain';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { masonryColumns } from '../lib/masonry';
import { Avatar } from './avatar';
import { ErrorNote } from './ui';

/**
 * LP-38: Explore, under the Search tab's search bar: public posts as a grid of tiles, two columns
 * on a phone and three on a wider screen, like Instagram's Explore but built from what people post
 * here. A post with a photo or video is its picture; a food, recipe or meal plan without one is a
 * tile of its numbers (kcal and the macro split); a training plan, workout or exercise is a tile of
 * its shape (workouts, exercises, minutes); text alone is a quote. Every tile opens the post.
 *
 * The posts come from `GET /posts/explore`: For You's public posts, newest first, without its
 * ranked session (so Explore never disturbs Home's feed).
 */
export function ExploreGrid({
  path = '/posts/explore',
  empty = 'Nothing to explore yet. Public posts will show here.',
}: {
  /** LP-38: search results use the same grid (`/posts/search?…`). */
  path?: string;
  empty?: string;
} = {}) {
  const first = useApi<PostPage>(path, { onReturn: 'feed' });
  const [more, setMore] = useState<FoodPost[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const sentinel = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const columns = useColumns();

  const posts = useMemo(() => {
    const seen = new Set<string>();
    return [...(first.data?.posts ?? []), ...more].filter((post) => !seen.has(post.id) && !!seen.add(post.id));
  }, [first.data, more]);
  const cursor = next === undefined ? first.data?.nextCursor : (next ?? undefined);

  const loadMore = useCallback(async () => {
    if (!cursor || busy.current) return;
    busy.current = true;
    setLoading(true);
    setError('');
    try {
      const page = await api.get<PostPage>(`${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`);
      setMore((rows) => [...rows, ...page.posts]);
      setNext(page.nextCursor ?? null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load more.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [cursor, path]);

  // A new search starts again from its first page.
  useEffect(() => {
    setMore([]);
    setNext(undefined);
    setError('');
  }, [path]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !cursor || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && void loadMore(), {
      rootMargin: '900px 0px',
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, loadMore]);

  // Explore needs For You (public discovery); without it the search bar stands alone.
  if (first.error) return null;
  if (!first.data) return <ExploreSkeleton />;
  if (!posts.length)
    return <p className="card p-4 text-center text-sm text-ink-muted">{empty}</p>;
  return (
    <>
      {/* Owner, 2026-12-06: filled in reading order, each tile into the shorter column, so more
          tiles only ever add to the bottom (CSS columns filled the left one first and reshuffled). */}
      <div className="flex items-start gap-1.5" aria-label="Explore">
        {masonryColumns(posts.map((post, index) => tileHeight(post, index)), columns).map((column, at) => (
          <div key={at} className="min-w-0 flex-1">
            {column.map((index) => (
              <ExploreTile key={posts[index].id} post={posts[index]} index={index} />
            ))}
          </div>
        ))}
      </div>
      <div ref={sentinel} />
      {loading && <ExploreSkeleton short />}
      {error && <ErrorNote message={error} />}
    </>
  );
}

/** Two columns on a phone, three from 640px (the `sm` breakpoint), as the wall had before. */
function useColumns(): number {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const query = window.matchMedia('(min-width: 640px)');
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide ? 3 : 2;
}

/**
 * A tile's expected height for a width of 1, only to keep the columns even: a picture's own
 * proportions (as `ExploreTile` draws it), a rough size for the text tiles.
 */
function tileHeight(post: FoodPost, index: number): number {
  const picture = post.media[0];
  if (picture) return Math.min(1.25, Math.max(1, picture.height / Math.max(1, picture.width)));
  if (post.kind) return 1;
  if (post.training) return 1.05;
  const lines = Math.ceil(((post.title?.length ?? 0) + (post.caption?.length ?? 0)) / 22);
  return 0.45 + Math.min(index % 3 === 0 ? 8 : 5, Math.max(1, lines)) * 0.12;
}

const FOOD: Record<NonNullable<FoodPost['kind']>, { label: string; icon: LucideIcon; tone: string }> = {
  entry: { label: 'Logged food', icon: Utensils, tone: 'from-warning-solid/25 to-warning-solid/5 text-warning' },
  food: { label: 'Food', icon: Apple, tone: 'from-success-solid/25 to-success-solid/5 text-success' },
  meal: { label: 'Meal', icon: CookingPot, tone: 'from-warning-solid/25 to-danger-solid/5 text-warning' },
  day: { label: 'Food day', icon: CalendarDays, tone: 'from-info-solid/25 to-info-solid/5 text-info' },
  combination: { label: 'Saved meal', icon: Layers, tone: 'from-special-solid/25 to-special-solid/5 text-special' },
  database: { label: 'Food list', icon: Library, tone: 'from-success-solid/25 to-info-solid/5 text-success' },
  mealPlan: { label: 'Meal plan', icon: ListChecks, tone: 'from-info-solid/25 to-special-solid/5 text-info' },
};
const TRAINING_LABEL = { workout: 'Workout', plan: 'Training plan', exercise: 'Exercise' } as const;

/** A tile's height varies a little with its content, so the two columns stagger like a wall. */
function ExploreTile({ post, index }: { post: FoodPost; index: number }) {
  const href = `/posts/${post.id}`;
  const picture = post.media[0];
  const name = post.title || post.contentLabel || post.items[0]?.name || '';
  // LP-310: `relative` on every tile, not just the photo ones. Over the wallpaper (a `fixed` layer
  // at z-index -30 on <body>) iOS's WebKit sometimes stopped drawing the tiles that were plain
  // boxes in the flow: on the Search tab only their avatars were left. A positioned tile is drawn
  // as its own layer, like the photo tiles, which never vanished.
  // LP-573: the tinted tiles have a solid surface under the tint, or the wallpaper shows through the words.
  const shell = 'relative mb-1.5 block break-inside-avoid overflow-hidden rounded-xl press';

  if (picture) {
    const src = picture.kind === 'video' ? picture.posterUrl : (picture.tileUrl ?? picture.url);
    // Portrait pictures stay tall and landscape ones short, within 4:5 and 1:1.
    const ratio = Math.min(1.25, Math.max(1, picture.height / Math.max(1, picture.width)));
    const label = post.recipe ? 'Recipe' : post.kind ? FOOD[post.kind].label : post.training ? TRAINING_LABEL[post.training.kind] : '';
    return (
      <Link href={href} className={`${shell} bg-ink/10`} style={{ aspectRatio: `1 / ${ratio}` }} aria-label={name || `Post by ${post.author.displayName}`}>
        {src && <img src={src} alt="" loading={index < 6 ? 'eager' : 'lazy'} decoding="async" className="h-full w-full object-cover" />}
        {(picture.kind === 'video' || post.media.length > 1) && (
          <span className="absolute right-1.5 top-1.5 flex gap-1 rounded-full bg-surface/70 p-1 text-ink backdrop-blur-sm">
            {picture.kind === 'video' && <Play size={14} fill="currentColor" aria-label="Video" />}
            {post.media.length > 1 && <Images size={14} aria-label={`${post.media.length} photos`} />}
          </span>
        )}
        {(label || name) && (
          // The veil is the theme's own surface (CLAUDE.md: never a fixed black over a picture).
          <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-surface/90 via-surface/50 to-transparent px-2.5 pb-2 pt-8 text-ink">
            {label && <span className="block text-[10px] font-semibold uppercase tracking-wide opacity-80">{label}</span>}
            {name && <span className="line-clamp-2 text-sm font-semibold leading-snug">{name}</span>}
          </span>
        )}
      </Link>
    );
  }

  if (post.kind) {
    const look = post.recipe ? { ...FOOD.meal, label: 'Recipe' } : FOOD[post.kind];
    const Icon = look.icon;
    const days = post.kind === 'mealPlan' ? Math.max(1, post.days?.length ?? 1) : 1;
    // Per serving for one food, per day for a plan: the same numbers search filters on.
    const facts = postNutrition(post);
    const kcal = Math.round(facts?.kcal ?? 0);
    const macros = facts && facts.proteinG + facts.carbG + facts.fatG > 0 ? facts : undefined;
    return (
      <Link href={href} className={`${shell} bg-surface-raised bg-gradient-to-br p-3 ${look.tone}`}>
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
          <Icon size={14} aria-hidden />
          {look.label}
        </span>
        <span className="mt-2 line-clamp-3 block text-base font-semibold leading-snug text-ink">{name || look.label}</span>
        {kcal > 0 && (
          <span className="mt-3 block text-ink">
            <span className="text-2xl font-bold tabular">{kcal.toLocaleString()}</span>
            <span className="ml-1 text-xs text-ink-muted">{days > 1 ? 'kcal a day' : 'kcal'}</span>
          </span>
        )}
        {macros && <MacroSplit protein={macros.proteinG} carbs={macros.carbG} fat={macros.fatG} />}
        <TileFooter post={post} detail={post.kind === 'mealPlan' ? `${days} day${days === 1 ? '' : 's'}` : post.itemCount > 1 ? `${post.itemCount} foods` : ''} />
      </Link>
    );
  }

  if (post.training) {
    const training = post.training;
    const plan = training.plan;
    const workout = training.workout;
    const exercises = plan ? plan.workouts.reduce((sum, w) => sum + w.exercises.length, 0) : (workout?.exercises.length ?? 0);
    const detail = plan
      ? `${plan.totalWorkouts} workout${plan.totalWorkouts === 1 ? '' : 's'}`
      : workout
        ? `${Math.round(workout.durationSeconds / 60)} min`
        : '';
    const nameOf = new Map(training.exercises.map((exercise) => [exercise.key, exercise.name]));
    const names = (plan ? plan.workouts.flatMap((w) => w.exercises) : (workout?.exercises ?? []))
      .map((exercise) => nameOf.get(exercise.key))
      .filter((value): value is string => !!value)
      .slice(0, 3);
    return (
      <Link href={href} className={`${shell} bg-surface-raised bg-gradient-to-br from-special-solid/25 to-accent-solid/5 p-3 text-special`}>
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
          <Dumbbell size={14} aria-hidden />
          {TRAINING_LABEL[training.kind]}
        </span>
        <span className="mt-2 line-clamp-3 block text-base font-semibold leading-snug text-ink">{name || plan?.name || workout?.name || training.label}</span>
        {exercises > 0 && (
          <span className="mt-3 block text-ink">
            <span className="text-2xl font-bold tabular">{exercises}</span>
            <span className="ml-1 text-xs text-ink-muted">exercise{exercises === 1 ? '' : 's'}</span>
          </span>
        )}
        {names.length > 0 && (
          <span className="mt-2 block space-y-0.5 text-xs text-ink-muted">
            {names.map((exerciseName, at) => (
              <span key={at} className="block truncate">
                · {exerciseName}
              </span>
            ))}
          </span>
        )}
        <TileFooter post={post} detail={detail} />
      </Link>
    );
  }

  return (
    <Link href={href} className={`${shell} bg-surface-raised p-3`}>
      <Quote size={16} className="text-ink-faint" aria-hidden />
      <span className={`mt-1 block whitespace-pre-line break-words text-sm leading-snug text-ink ${index % 3 === 0 ? 'line-clamp-[8]' : 'line-clamp-5'}`}>
        {post.title ? <strong className="block">{post.title}</strong> : null}
        {post.caption}
      </span>
      <TileFooter post={post} />
    </Link>
  );
}

/** Protein, carbs and fat as one bar, by their share of the energy (4/4/9 kcal per gram). */
function MacroSplit({ protein, carbs, fat }: { protein: number; carbs: number; fat: number }) {
  const parts = [
    { kcal: protein * 4, role: '--macro-protein', label: 'Protein' },
    { kcal: carbs * 4, role: '--macro-carbs', label: 'Carbs' },
    { kcal: fat * 9, role: '--macro-fat', label: 'Fat' },
  ];
  const total = parts.reduce((sum, part) => sum + part.kcal, 0);
  if (total <= 0) return null;
  return (
    <span role="img" className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-ink/10" aria-label="Protein, carbs and fat">
      {parts.map((part) => (
        <span key={part.role} title={part.label} style={{ width: `${(part.kcal / total) * 100}%`, background: `rgb(var(${part.role}))` }} />
      ))}
    </span>
  );
}

function TileFooter({ post, detail }: { post: FoodPost; detail?: string }) {
  return (
    <span className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-muted">
      <Avatar name={post.author.displayName} url={post.author.avatarUrl} size={18} />
      <span className="truncate">{post.author.displayName}</span>
      {detail && <span className="ml-auto shrink-0 tabular">{detail}</span>}
    </span>
  );
}

function ExploreSkeleton({ short = false }: { short?: boolean }) {
  const heights = short ? [140, 180] : [180, 240, 150, 210, 170, 230];
  return (
    <div className="columns-2 gap-1.5 sm:columns-3" aria-hidden>
      {heights.map((height, at) => (
        <div key={at} className="mb-1.5 animate-pulse rounded-xl bg-ink/10" style={{ height }} />
      ))}
    </div>
  );
}

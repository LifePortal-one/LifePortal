'use client';
import { APP_NAME } from '../lib/brand';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import clsx from 'clsx';
import { DESK_PANEL } from '../lib/desk';
import { useFileDrop } from '../lib/file-drop';
import {
  Camera,
  ChevronDown,
  Dumbbell,
  Globe,
  ImagePlus,
  Lock,
  Play,
  RotateCcw,
  Utensils,
  Users,
  X,
  Link2,
} from 'lucide-react';
import {
  MAX_POST_MEDIA,
  type Audience,
  type Food,
  type MealEntry,
  type MealSlot,
  type MediaConfig,
  type NutritionProfile,
  type PostPreview,
  type PostSelection,
  type PlanDetail,
  type SessionDetail,
  type TrainingPostPreview,
  type TrainingPostSelection,
} from '@life-portal/shared-types';
import { clampAspect, postHasContent, publicationMacros } from '@life-portal/shared-domain';
import { api, NetworkError } from '../lib/api';
import { revalidate, useApi } from '../lib/hooks';
import { actingPageId } from '../lib/identity';
import { mealContextNow } from '../lib/local-day';
import { prepareImage, prepareLibraryVideo, uploadMedia, type PreparedMedia } from '../lib/media';
import { splitPostDraft } from '../lib/post-draft';
import { draftProblem } from '../lib/offline/post-drafts';
import { keepPostDraft } from '../lib/post-drafts';
import { useOffline } from '../lib/social-offline';
import { CameraView } from './post-camera';
import { PostFoodPicker, type PickedFood } from './post-food-picker';
import { PostTrainingPicker } from './post-training-picker';
import { useCanShareTraining } from './training/share-training';
import {
  EMPTY_FOOD,
  NewFoodCard,
  newFoodNumbers,
  newFoodReady,
  type NewFoodDraft,
} from './new-food-card';
import { MacroRings } from './macro-rings';
import { TrainingAttachmentView } from './training/training-post';
import { WishEmbed } from './wishlist';
import { PublishedFoodMacros, PublishedNutritionSummary } from './published-nutrition';
import { ErrorNote, Spinner } from './ui';
import { requestNotificationOffer } from './notifications';
import { NativeGlassButton } from './native-glass-button';
import { fetchStoredFile } from '../lib/stored-file';
import { canPickNatively, pickNativePhotos } from '../lib/native-camera';
import { nativePreviewAvailable } from '../lib/native-camera-preview';
import { onNativeKeyboard, visibleArea } from '../lib/native-keyboard';
import { takeShared } from '../lib/share-in';

const audiences = {
  private: { label: 'Only me', icon: Lock },
  friends: { label: 'Friends', icon: Users },
  public: { label: `Everyone in ${APP_NAME}`, icon: Globe },
};
const LINK_ONLY_LABEL = 'Only people I send it to';
const SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  uncategorized: 'A meal',
};

interface Attachment {
  localId: string;
  media: PreparedMedia;
  /** `waiting`: no connection; it is uploaded when the post is published (spec 032). */
  status: 'uploading' | 'done' | 'failed' | 'waiting';
  progress: number;
  id?: string;
  error?: string;
  abort: AbortController;
}

/** Where the camera sits: half the screen, all of it, or out of the way. */
type CameraState = 'half' | 'full' | 'hidden';

/**
 * The new post page (`/new`). The composer is on top and the camera live underneath, like a
 * chat app's camera: drag the camera up to fill the screen, or down to put it away. Captures and
 * library photos drop into the composer, uploading while the person writes.
 *
 * A post can carry one food: picked from Food, or a new one typed here. A new food can be saved,
 * logged and posted in one go; the buttons say exactly which.
 */
export function PostComposer({
  onClose,
  onDone,
  initialSource,
  initialTraining,
  initialWish,
  defaultAudience,
  onFood,
}: {
  onClose: () => void;
  /** Spec 051: switch to the Food camera (shown when the person has Food). */
  onFood?: () => void;
  /** Where to go once something was saved or posted. */
  onDone?: (path: string) => void;
  initialSource?: PostSelection;
  /** Spec 036: something from Training to share. A post carries food or training, not both yet. */
  initialTraining?: TrainingPostSelection;
  /** LP-457: one of your wishes, shown in the post as it is whenever someone opens it. */
  initialWish?: string;
  defaultAudience?: Audience;
}) {
  const [wishId, setWishId] = useState<string | null>(initialWish ?? null);
  const [training, setTraining] = useState<TrainingPostSelection | null>(initialTraining ?? null);
  const [trainingPreview, setTrainingPreview] = useState<TrainingPostPreview | null>(null);
  const [trainingError, setTrainingError] = useState<string | null>(null);
  const [allowCopy, setAllowCopy] = useState(true);
  const [food, setFood] = useState<PickedFood | null>(
    initialSource ? { source: initialSource, label: '' } : null,
  );
  const [newFood, setNewFood] = useState<NewFoodDraft | null>(null);
  const [saveFood, setSaveFood] = useState(true);
  const [logFood, setLogFood] = useState(false);
  const created = useRef<{ foodId?: string; entryId?: string; key?: string }>({});
  const [preview, setPreview] = useState<PostPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [draft, setDraft] = useState({ title: '', caption: '' });
  const [captionOnly, setCaptionOnly] = useState(false);
  const [audience, setAudience] = useState<Audience>(defaultAudience ?? 'friends');
  // Link-only: a private post that opens for the people it is sent to. Not on anyone's wall.
  const [linkOnly, setLinkOnly] = useState(false);
  const audienceTouched = useRef(!!defaultAudience);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [picking, setPicking] = useState(false);
  // LP-115: one picker for Food and one for Training, each able to make something new.
  const [pickingTraining, setPickingTraining] = useState(false);
  const canCreateTraining = useCanShareTraining();
  const [camera, setCamera] = useState<CameraState>(initialSource || initialTraining || initialWish ? 'hidden' : 'half');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  // Spec 032: the last request got no answer, so a post is kept on the device instead.
  const [noConnection, setNoConnection] = useState(false);
  const deviceOffline = useOffline();
  const titleInput = useRef<HTMLTextAreaElement>(null);
  const captionInput = useRef<HTMLTextAreaElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const viewport = useVisualViewport();
  const mediaConfig = useApi<MediaConfig>('/media/config');
  const mediaAvailable = !!mediaConfig.data?.available;
  // Spec 040: a page has no nutrition profile, posts to everyone or to nobody, and (until its
  // library screens exist) posts text, photos and video.
  const isPage = !!actingPageId();
  const profile = useApi<{ profile: NutritionProfile }>(isPage ? null : '/nutrition/profile');
  const dayStartHour = profile.data?.profile.dayStartHour ?? 4;
  useEffect(() => {
    const preferred = profile.data?.profile.defaultFoodVisibility;
    if (preferred && !audienceTouched.current && !linkOnly) setAudience(preferred);
  }, [profile.data]);
  useEffect(() => {
    if (isPage && !audienceTouched.current) setAudience('public');
  }, [isPage]);
  const done = (path: string) => (onDone ? onDone(path) : onClose());

  const source = food?.source;
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    if (!source) return;
    let active = true;
    void api
      .post<PostPreview>('/posts/preview', { source })
      .then((result) => {
        if (active) setPreview(result);
      })
      .catch((e: unknown) => {
        if (!active) return;
        if (e instanceof NetworkError) {
          setNoConnection(true);
          setPreviewError('No connection. Its numbers are taken when the post is published.');
        } else setPreviewError(e instanceof Error ? e.message : 'Could not prepare this food.');
      });
    return () => {
      active = false;
    };
  }, [source, retry]);

  // Spec 036: what the Training selection would publish. Re-read whenever a switch changes.
  const trainingKey = training ? JSON.stringify(training) : null;
  useEffect(() => {
    setTrainingPreview(null);
    setTrainingError(null);
    if (!trainingKey) return;
    let active = true;
    void api
      .post<TrainingPostPreview>('/posts/preview', { training: JSON.parse(trainingKey) })
      .then((result) => {
        if (active) setTrainingPreview(result);
      })
      .catch((e: unknown) => {
        if (!active) return;
        if (e instanceof NetworkError) setTrainingError('No connection. The preview of what you share is made by the server, so this needs one.');
        else setTrainingError(e instanceof Error ? e.message : 'Could not prepare this.');
      });
    return () => {
      active = false;
    };
  }, [trainingKey, retry]);

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !picking) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, picking]);
  useEffect(
    () => () => {
      for (const item of attachmentsRef.current) {
        item.abort.abort();
        URL.revokeObjectURL(item.media.previewUrl);
      }
    },
    [],
  );

  const update = (localId: string, change: Partial<Attachment>) =>
    setAttachments((items) =>
      items.map((item) => (item.localId === localId ? { ...item, ...change } : item)),
    );
  const startUpload = useCallback((item: Attachment) => {
    update(item.localId, { status: 'uploading', progress: 0, error: undefined });
    uploadMedia(item.media, (progress) => update(item.localId, { progress }), item.abort.signal, { sizes: true })
      .then((id) => update(item.localId, { status: 'done', progress: 1, id }))
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        if (e instanceof NetworkError) {
          setNoConnection(true);
          update(item.localId, { status: 'waiting', progress: 0 });
          return;
        }
        update(item.localId, {
          status: 'failed',
          error: e instanceof Error ? e.message : 'Upload failed.',
        });
      });
  }, []);
  const add = useCallback(
    (media: PreparedMedia) => {
      if (attachmentsRef.current.length >= MAX_POST_MEDIA) {
        setError(`A post can have up to ${MAX_POST_MEDIA} photos and videos.`);
        return;
      }
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const item: Attachment = {
        localId: crypto.randomUUID(),
        media,
        status: offline ? 'waiting' : 'uploading',
        progress: 0,
        abort: new AbortController(),
      };
      setAttachments((items) => [...items, item]);
      if (!offline) startUpload(item);
      // A full-screen camera steps back so the capture is visible in the post.
      setCamera((state) => (state === 'full' ? 'half' : state));
    },
    [startUpload],
  );
  /** The library: on iPhone the system picker directly (LP-180), elsewhere the file input. */
  const openLibrary = () => {
    if (!canPickNatively()) return library.current?.click();
    void pickNativePhotos(Math.max(1, MAX_POST_MEDIA - attachments.length), { videos: true }).then((files) => {
      if (files.length) void addFiles(files);
    });
  };

  // LP-151: photos or a video shared from another app, chosen to be posted: added as from the library.
  useEffect(() => {
    const shared = takeShared();
    if (shared.length) {
      setCamera('hidden');
      void addFiles(shared);
    }
    // Once, on opening.
  }, []);

  // LP-265: photos and videos dragged in from the computer are added like picked ones.
  const dropping = useFileDrop((files) => void addFiles(files));

  async function addFiles(files: FileList | File[] | null) {
    if (!files) return;
    const room = MAX_POST_MEDIA - attachments.length;
    const chosen = Array.from(files).filter((file) => file.type.startsWith('image/') || file.type.startsWith('video/') || !file.type);
    if (chosen.length > room) setError(`A post can have up to ${MAX_POST_MEDIA} photos and videos.`);
    for (const file of chosen.slice(0, room)) {
      // LP-181: a video from the library, within the same 30 seconds as one recorded here.
      if (file.type.startsWith('video/')) {
        try {
          add(await prepareLibraryVideo(file));
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : 'That video could not be read.');
        }
        continue;
      }
      try {
        add(await prepareImage(file));
      } catch {
        setError('One of those photos could not be read.');
      }
    }
  }
  function remove(localId: string) {
    setAttachments((items) => {
      const item = items.find((i) => i.localId === localId);
      item?.abort.abort();
      if (item) URL.revokeObjectURL(item.media.previewUrl);
      return items.filter((i) => i.localId !== localId);
    });
  }
  function focusCaption() {
    requestAnimationFrame(() => {
      const input = captionInput.current;
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    });
  }

  const uploading = attachments.some((item) => item.status === 'uploading');
  const failed = attachments.some((item) => item.status === 'failed');
  const uploadsSettled = !uploading && !failed;
  const hasContent = postHasContent({
    title: draft.title,
    caption: draft.caption,
    mediaCount: attachments.length,
    hasFood: !!food || !!training || !!wishId,
  });
  const ready =
    hasContent &&
    uploadsSettled &&
    (!food || !!preview) &&
    (!training || !!trainingPreview) &&
    draft.caption.length <= 1000 &&
    !pending;
  const mediaIds = () => attachments.map((item) => item.id!).filter(Boolean);

  // Spec 032: with no connection the post is kept on this device and published later.
  const keepForLater = deviceOffline || noConnection || attachments.some((item) => item.status === 'waiting');
  const keepProblem = draftProblem(attachments.map((item) => ({ kind: item.media.kind, bytes: item.media.blob.size })));
  const canKeep =
    hasContent && !newFood && !wishId && (!training || !!trainingPreview) && !keepProblem && draft.caption.length <= 1000 && !pending && !uploading;

  async function keepDraft() {
    if (!canKeep) return;
    setPending(true);
    setError(null);
    try {
      await keepPostDraft({
        requestId,
        title: draft.title,
        caption: draft.caption,
        // A post kept for later cannot be link-only yet, so it is kept as "Only me": never wider.
        audience: linkOnly ? 'private' : audience,
        ...(food ? { source: food.source } : {}),
        // Spec 036: only what the author previewed; it is checked again before it is published.
        ...(training && trainingPreview ? { training, trainingHash: trainingPreview.trainingHash, allowCopy } : {}),
        // Photos already uploaded keep their ids, so a post that did reach the server is not doubled.
        photos: attachments.map((item) => ({ ...item.media, ...(item.status === 'done' && item.id ? { mediaId: item.id } : {}) })),
      });
      done('/');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not keep this post.');
    } finally {
      setPending(false);
    }
  }

  async function createPost(postSource?: PostSelection, hash?: string) {
    let previewHash = hash;
    if (postSource && !previewHash)
      previewHash = (await api.post<PostPreview>('/posts/preview', { source: postSource })).previewHash;
    const post = await api.post<{ id: string }>('/posts', {
      ...(postSource ? { source: postSource, previewHash } : {}),
      // Spec 036: the selection and the hash of the preview on screen; the server builds the rest.
      ...(training && trainingPreview ? { training, trainingHash: trainingPreview.trainingHash, allowCopy } : {}),
      ...(attachments.length ? { mediaIds: mediaIds() } : {}),
      ...(wishId ? { wishId } : {}),
      title: draft.title.trim(),
      caption: draft.caption.trim(),
      audience: linkOnly ? 'private' : audience,
      ...(linkOnly ? { linkOnly: true } : {}),
      requestId,
    });
    await revalidate('/posts');
    requestNotificationOffer('post');
    return post;
  }

  async function publish() {
    if (!ready) return;
    setPending(true);
    setError(null);
    try {
      const post = await createPost(food && preview ? food.source : undefined, preview?.previewHash);
      // A post for only the people it is sent to opens with its share sheet, to send it. Anything
      // else was chosen for the wall (sending without posting is the Share sheet's, owner 2026-12-07).
      done(`/posts/${post.id}${linkOnly ? '?share=1' : ''}`);
    } catch (e) {
      if (e instanceof NetworkError) {
        setNoConnection(true);
        setError('No connection. Tap “Post later” to keep it on this device and post it when you’re back online.');
        return;
      }
      setError(e instanceof Error ? e.message : 'Could not publish.');
    } finally {
      setPending(false);
    }
  }

  /**
   * Saves (and logs, and posts) the new food. Each step remembers what it made, so retrying after
   * a failure continues instead of making a second food or a second log entry.
   */
  async function submitNewFood(post: boolean) {
    if (!newFood || !newFoodReady(newFood) || !uploadsSettled) return;
    const keep = saveFood;
    const log = saveFood && logFood;
    const key = JSON.stringify([newFood, keep]);
    if (created.current.key !== key) created.current = { key };
    setPending(true);
    setError(null);
    try {
      if (!created.current.foodId) {
        const photo = keep ? attachments.find((item) => item.status === 'done')?.id : undefined;
        const food = await api.post<Food>('/nutrition/foods', {
          name: newFood.name.trim(),
          unit: newFood.unit,
          entryMode: 'per_serving',
          servingLabel: '1 portion',
          ...newFoodNumbers(newFood),
          // Posted without saving: the food exists only so the post can freeze its numbers.
          ...(keep ? {} : { archived: true }),
          ...(photo ? { imageMediaId: photo } : {}),
        });
        created.current.foodId = food.id;
      }
      const foodId = created.current.foodId;
      if (log && !created.current.entryId) {
        const context = mealContextNow(dayStartHour);
        const entry = await api.post<MealEntry>('/nutrition/entries', {
          day: context.day,
          slot: context.slot,
          foodId,
          servings: 1,
        });
        created.current.entryId = entry.id;
      }
      void revalidate('/nutrition');
      if (!post) {
        done('/nutrition');
        return;
      }
      const entryId = created.current.entryId;
      const result = await createPost(entryId ? { kind: 'entry', entryId } : { kind: 'food', foodId });
      done(`/posts/${result.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setPending(false);
    }
  }

  // ---------------------------------------------------------------- camera panel dragging
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const drag = useRef<{ y: number; start: number; t: number; moved: boolean } | null>(null);
  const total = () => root.current?.clientHeight ?? window.innerHeight;
  const heightFor = (state: CameraState) =>
    state === 'full' ? total() : state === 'half' ? Math.round(total() * 0.5) : 0;
  function dragStart(event: ReactPointerEvent) {
    drag.current = { y: event.clientY, start: heightFor(camera), t: performance.now(), moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }
  function dragMove(event: ReactPointerEvent) {
    const state = drag.current;
    if (!state) return;
    const dy = event.clientY - state.y;
    if (!state.moved && Math.abs(dy) < 6) return;
    state.moved = true;
    setDragHeight(Math.min(total(), Math.max(0, state.start - dy)));
  }
  function dragEnd(event: ReactPointerEvent) {
    const state = drag.current;
    drag.current = null;
    if (!state?.moved) {
      setDragHeight(null);
      return;
    }
    const dy = event.clientY - state.y;
    const velocity = dy / Math.max(1, performance.now() - state.t);
    const height = Math.min(total(), Math.max(0, state.start - dy));
    const stops: [CameraState, number][] = [
      ['hidden', 0],
      ['half', total() * 0.5],
      ['full', total()],
    ];
    let next = stops.reduce((best, stop) =>
      Math.abs(stop[1] - height) < Math.abs(best[1] - height) ? stop : best,
    )[0];
    // A flick moves one stop in its direction even when it did not travel far.
    if (Math.abs(velocity) > 0.6) {
      const order: CameraState[] = ['hidden', 'half', 'full'];
      const at = order.indexOf(camera);
      next = order[Math.min(2, Math.max(0, at + (velocity < 0 ? 1 : -1)))];
    }
    setDragHeight(null);
    setCamera(next);
  }

  // Spec 051: to Food, the camera first grows to the whole screen (its own height animation), then
  // the Food camera takes over in the same place and draws its frame.
  const goFood = () => {
    if (!onFood) return;
    setCamera('full');
    window.setTimeout(onFood, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300);
  };
  const cameraHeight =
    dragHeight ?? (camera === 'full' ? '100%' : camera === 'half' ? '50%' : 0);
  const cameraVisible = dragHeight !== null ? dragHeight > 40 : camera !== 'hidden';
  const AudienceIcon = linkOnly ? Link2 : audiences[audience].icon;
  const atLimit = attachments.length >= MAX_POST_MEDIA;
  const slotLabel = SLOT_LABELS[mealContextNow(dayStartHour).slot];
  const firstPhoto = attachments[0]?.media;
  const mergedPhoto = (newFood || (food && preview)) && attachments.length === 1;
  const [nativeCamera] = useState(() => nativePreviewAvailable());

  return (
    <>
    {/* LP-265: at desktop width the composer is a panel over the dimmed page, not the whole window. */}
    <div aria-hidden className="fixed inset-0 z-[49] hidden bg-ink/30 backdrop-blur-sm desk:block" />
    <div
      ref={root}
      data-kb-frame
      // LP-183: with the phone's camera behind the page, only the camera's window is clear.
      className={clsx('fixed inset-x-0 top-0 z-50 flex flex-col overflow-hidden', nativeCamera ? 'bg-transparent' : 'bg-surface', DESK_PANEL)}
      data-native-camera
      style={{ height: viewport.height, transform: `translateY(${viewport.offsetTop}px)` }}
      role="dialog"
      aria-modal="true"
      aria-label="New post"
      data-no-tab-swipe
    >
      {dropping && (
        <div aria-hidden className="pointer-events-none absolute inset-3 z-[60] flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-accent-solid bg-surface/85 text-accent backdrop-blur-sm">
          <ImagePlus size={36} />
          <p className="text-base font-semibold">Drop to add photos and videos</p>
        </div>
      )}
      <div
        className={clsx('flex min-h-0 flex-1 flex-col bg-surface', camera === 'full' && dragHeight === null && 'hidden')}
        onFocusCapture={(event) => {
          // Typing needs the room the keyboard leaves: the camera steps aside.
          const target = event.target as HTMLElement;
          if (target.matches('textarea, input:not([type=checkbox]), select')) setCamera('hidden');
        }}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-border px-2 pb-2 pt-[calc(var(--top-chrome)+0.25rem)]">
          <NativeGlassButton id="post-close" symbol="xmark" label="Close" onTap={onClose}>
          <button
            type="button"
            aria-label="Close"
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-ink/5"
            onClick={onClose}
          >
            <X size={22} />
          </button>
          </NativeGlassButton>
          {onFood ? (
            <div className="flex flex-1 justify-center">
              <div className="flex rounded-full bg-ink/5 p-0.5 text-sm font-semibold" role="tablist" aria-label="Camera mode">
                <button type="button" role="tab" aria-selected={false} aria-label="Switch to the Food camera" onClick={goFood} className="rounded-full px-3 py-1 text-ink-muted">
                  Food
                </button>
                <h2 role="tab" aria-selected className="rounded-full bg-surface px-3 py-1 shadow-sm">
                  New post
                </h2>
              </div>
            </div>
          ) : (
            <h2 className="flex-1 text-center text-base font-semibold">New post</h2>
          )}
          {newFood ? (
            <span className="h-10 w-16" />
          ) : (
            keepForLater ? (
              <button
                type="button"
                className="rounded-full bg-accent-solid px-4 py-1.5 text-sm font-semibold text-on-accent disabled:opacity-40"
                disabled={!canKeep}
                onClick={() => void keepDraft()}
              >
                {pending ? 'Saving…' : 'Post later'}
              </button>
            ) : (
              <button
                type="button"
                className="rounded-full bg-accent-solid px-4 py-1.5 text-sm font-semibold text-on-accent disabled:opacity-40"
                disabled={!ready}
                onClick={() => void publish()}
              >
                {pending ? 'Sharing…' : uploading ? 'Uploading…' : 'Share'}
              </button>
            )
          )}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {error && (
            <div className="px-4 pt-3">
              <ErrorNote message={error} />
            </div>
          )}
          {keepForLater && !error && (
            <p className="px-4 pt-3 text-xs text-warning">
              {newFood
                ? 'A new food needs a connection to save. Pick one from Food to post it later.'
                : (keepProblem ??
                  'No connection. “Post later” keeps it on this device and posts it when you’re back online. Nobody sees it before then.')}
            </p>
          )}
          <fieldset disabled={pending} className="space-y-1 px-4 pt-3">
            {!captionOnly && (
              <textarea
                ref={titleInput}
                rows={1}
                maxLength={1000}
                aria-label="Post title"
                placeholder="Title"
                value={draft.title}
                className="w-full resize-none border-0 bg-transparent text-lg font-semibold text-ink outline-none placeholder:text-ink-faint"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (!draft.title) setCaptionOnly(true);
                    focusCaption();
                  }
                }}
                onChange={(event) => {
                  const value = event.target.value;
                  event.currentTarget.style.height = 'auto';
                  event.currentTarget.style.height = `${Math.max(28, event.currentTarget.scrollHeight)}px`;
                  const next = splitPostDraft(value + (draft.caption ? `\n${draft.caption}` : ''));
                  setDraft(next);
                  if (!next.title && next.caption) {
                    setCaptionOnly(true);
                    focusCaption();
                  } else if (value.includes('\n')) focusCaption();
                }}
              />
            )}
            <textarea
              ref={captionInput}
              rows={captionOnly ? 4 : 2}
              maxLength={1000}
              aria-label="Post caption"
              placeholder={captionOnly ? 'What’s happening?' : 'Write something…'}
              value={draft.caption}
              className="w-full resize-none border-0 bg-transparent text-[15px] leading-relaxed text-ink outline-none placeholder:text-ink-faint"
              onChange={(event) => setDraft((current) => ({ ...current, caption: event.target.value }))}
            />
            {captionOnly && (
              <button
                type="button"
                className="text-xs text-ink-muted underline"
                onClick={() => {
                  setCaptionOnly(false);
                  requestAnimationFrame(() => titleInput.current?.focus());
                }}
              >
                Add a title
              </button>
            )}
            {draft.caption.length > 1000 && (
              <p role="alert" className="text-xs text-danger">
                Keep the text within 1,000 characters.
              </p>
            )}
          </fieldset>

          {attachments.length > 0 && !mergedPhoto && (
            <ul className="no-scrollbar mt-3 flex gap-2 overflow-x-auto px-4 pb-1" aria-label="Photos and videos">
              {attachments.map((item, index) => (
                <AttachmentTile
                  key={item.localId}
                  item={item}
                  index={index}
                  onRemove={() => remove(item.localId)}
                  onRetry={() => {
                    const next = { ...item, abort: new AbortController() };
                    setAttachments((items) => items.map((i) => (i.localId === item.localId ? next : i)));
                    startUpload(next);
                  }}
                />
              ))}
            </ul>
          )}
          {mergedPhoto && attachments[0].status !== 'done' && (
            <div className="mx-4 mt-3 flex items-center gap-2 text-xs text-ink-muted">
              {attachments[0].status === 'uploading' ? (
                <>Uploading photo… {Math.round(attachments[0].progress * 100)}%</>
              ) : (
                <>
                  {attachments[0].error ?? 'Upload failed.'}
                  <button type="button" className="underline" onClick={() => startUpload(attachments[0])}>
                    Retry
                  </button>
                </>
              )}
            </div>
          )}

          {newFood && (
            <NewFoodCard
              draft={newFood}
              onChange={setNewFood}
              photo={mergedPhoto ? firstPhoto : undefined}
              save={saveFood}
              log={logFood}
              onSave={setSaveFood}
              onLog={setLogFood}
              slotLabel={slotLabel}
              onRemove={() => setNewFood(null)}
              onKeep={() => void submitNewFood(false)}
              onPost={() => void submitNewFood(true)}
              busy={pending}
              disabled={!newFoodReady(newFood) || !uploadsSettled}
            />
          )}

          {wishId && (
            <div className="space-y-1.5">
              <WishEmbed wishId={wishId} />
              <p className="text-xs text-ink-faint">The wish keeps its own audience: people who cannot see it see the post without it.</p>
              <button type="button" className="text-xs font-medium text-ink-muted hover:text-ink" onClick={() => setWishId(null)}>
                Remove the wish
              </button>
            </div>
          )}
          {training && (
            <PickedTrainingCard
              selection={training}
              preview={trainingPreview}
              error={trainingError}
              allowCopy={allowCopy}
              onAllowCopy={setAllowCopy}
              onChange={setTraining}
              onRemove={() => setTraining(null)}
              onRetry={() => setRetry((value) => value + 1)}
            />
          )}
          {/* LP-116: a workout with a photo offers it, one tap to attach (the post gets its own copy). */}
          {training?.kind === 'workout' && mediaAvailable && (
            <WorkoutPhotoOffer
              sessionId={training.sessionId}
              hidden={attachments.length >= MAX_POST_MEDIA}
              onAdd={(file) => void addFiles([file] as unknown as FileList)}
            />
          )}

          {food && (
            <PickedFoodCard
              food={food}
              preview={preview}
              previewError={previewError}
              photo={mergedPhoto ? firstPhoto : undefined}
              onRemove={() => setFood(null)}
              onRetry={() => setRetry((value) => value + 1)}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 border-t border-border px-2 py-1.5">
          <ToolButton label={food ? 'Replace the food' : isPage ? 'Add from the library' : 'Add from Food'} pressed={!!food || !!newFood} onClick={() => setPicking(true)}>
            <Utensils size={21} />
          </ToolButton>
          {canCreateTraining && (
            <ToolButton label={training ? 'Replace the training' : 'Add from Training'} pressed={!!training} onClick={() => setPickingTraining(true)}>
              <Dumbbell size={21} />
            </ToolButton>
          )}
          {mediaAvailable && (
            <>
              <ToolButton label="Add photos" disabled={atLimit} onClick={openLibrary}>
                <ImagePlus size={21} />
              </ToolButton>
              {camera === 'hidden' && (
                <ToolButton label="Camera" disabled={atLimit} onClick={() => setCamera('half')}>
                  <Camera size={21} />
                </ToolButton>
              )}
            </>
          )}
          <div
            className="relative ml-auto flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm text-ink-muted hover:bg-ink/5 focus-within:ring-2 focus-within:ring-accent"
            title={linkOnly ? LINK_ONLY_LABEL : audiences[audience].label}
          >
            <AudienceIcon size={16} aria-hidden="true" />
            <span>{linkOnly ? 'Send only' : audience === 'public' ? 'Everyone' : audiences[audience].label}</span>
            <ChevronDown size={13} aria-hidden="true" />
            <select
              aria-label="Post audience"
              value={linkOnly ? 'link' : audience}
              onChange={(event) => {
                audienceTouched.current = true;
                if (event.target.value === 'link') return setLinkOnly(true);
                setLinkOnly(false);
                setAudience(event.target.value as Audience);
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            >
              {Object.entries(audiences)
                .filter(([key]) => !isPage || key !== 'friends')
                .map(([key, value]) => (
                  <option key={key} value={key}>
                    {value.label}
                  </option>
                ))}
              <option value="link">{LINK_ONLY_LABEL}</option>
            </select>
          </div>
        </div>
      </div>

      {mediaAvailable && (
        <div
          className={clsx(
            'relative shrink-0 touch-none overflow-hidden',
            dragHeight === null && 'transition-[height] duration-300 ease-out',
          )}
          style={{ height: cameraHeight }}
          onPointerDown={dragStart}
          onPointerMove={dragMove}
          onPointerUp={dragEnd}
          onPointerCancel={dragEnd}
        >
          <CameraView
            active={cameraVisible}
            onCapture={add}
            onLibrary={openLibrary}
            disabled={atLimit}
            top={
              <div
                className={clsx(
                  'absolute inset-x-0 top-0 z-10 flex items-center justify-between px-3',
                  camera === 'full' ? 'pt-[calc(var(--top-chrome)+0.5rem)]' : 'pt-2',
                )}
              >
                <span className="flex items-center gap-2">
                  {camera === 'full' ? (
                    <NativeGlassButton id="post-camera-close" symbol="xmark" label="Close" dark onTap={onClose}>
                    <button
                      type="button"
                      aria-label="Close"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={onClose}
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40"
                    >
                      <X size={22} />
                    </button>
                    </NativeGlassButton>
                  ) : (
                    <span className="h-10 w-10" />
                  )}
                  {onFood && camera === 'full' && (
                    <button
                      type="button"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={goFood}
                      aria-label="Switch to the Food camera"
                      className="flex h-10 items-center rounded-full bg-black/40 px-3 text-xs font-semibold uppercase tracking-widest"
                    >
                      Food
                    </button>
                  )}
                </span>
                <span aria-hidden className="h-1.5 w-10 rounded-full bg-white/70" />
                <button
                  type="button"
                  aria-label={camera === 'full' ? 'Show the post' : 'Put the camera away'}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => setCamera(camera === 'full' ? 'half' : 'hidden')}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40"
                >
                  <ChevronDown size={22} />
                </button>
              </div>
            }
          />
        </div>
      )}
      {/* Photos and videos (LP-181); a video is held to the same 30 seconds as a recorded one. */}
      <input
        ref={library}
        type="file"
        accept="image/*,video/mp4,video/quicktime,video/webm"
        multiple
        className="hidden"
        onChange={(event) => {
          void addFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {pickingTraining && (
        <PostTrainingPicker
          // Spec 042: food and training sit side by side on one post; adding one keeps the other.
          onPick={(selection) => {
            setNewFood(null);
            setTraining(selection);
          }}
          onClose={() => setPickingTraining(false)}
        />
      )}
      {picking && (
        <PostFoodPicker
          onPick={(picked) => {
            setNewFood(null);
            setFood(picked);
            setRetry(0);
          }}
          onClose={() => setPicking(false)}
          // A person's new food is the composer's own card (saved to Food only if asked); a page
          // makes a library food through the full form.
          onNewFood={
            isPage
              ? undefined
              : () => {
                  setFood(null);
                  setTraining(null);
                  setNewFood((current) => current ?? EMPTY_FOOD);
                }
          }
        />
      )}
    </div>
    </>
  );
}

/** A food picked from Food, joined to the post's only photo when there is exactly one. */
/**
 * LP-116: the attached workout's own photo, offered once. It is fetched from its signed link
 * (CORS, no-store, like the share image) and added like any chosen photo, so the post carries its
 * own copy through the post media path. Progress photos are never offered.
 */
function WorkoutPhotoOffer({ sessionId, hidden, onAdd }: { sessionId: string; hidden: boolean; onAdd: (file: File) => void }) {
  const detail = useApi<SessionDetail>(`/training/sessions/${sessionId}`);
  const [state, setState] = useState<'idle' | 'adding' | 'added' | 'failed'>('idle');
  const photo = detail.data?.photo;
  const url = photo?.photoUrl ?? photo?.thumbUrl;
  if (!url || hidden || state === 'added') return null;
  return (
    <div className="mx-3 mt-2 flex items-center gap-3 rounded-xl border border-border p-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
      <img src={photo?.thumbUrl ?? url} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
      <span className="min-w-0 flex-1 text-sm">{state === 'failed' ? 'The workout photo could not be added.' : 'Add the workout photo?'}</span>
      <button
        type="button"
        className="btn-primary shrink-0 px-3"
        disabled={state === 'adding'}
        onClick={() => {
          setState('adding');
          fetchStoredFile(url)
            .then((blob) => {
              if (!blob) throw new Error('unreadable');
              onAdd(new File([blob], 'workout.jpg', { type: blob.type || 'image/jpeg' }));
              setState('added');
            })
            .catch(() => setState('failed'));
        }}
      >
        {state === 'adding' ? 'Adding…' : 'Add'}
      </button>
    </div>
  );
}

/** A labelled switch row, for the choices on a Training attachment. */
function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1">
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-ink-faint">{hint}</span>}
      </span>
      <input type="checkbox" className="h-5 w-5 shrink-0 accent-[rgb(var(--accent-solid))]" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

/**
 * Spec 036: what is being shared from Training, as viewers will see it, with the author's
 * choices. The preview below the switches is the server's: exactly what will be published.
 */
function PickedTrainingCard({
  selection,
  preview,
  error,
  allowCopy,
  onAllowCopy,
  onChange,
  onRemove,
  onRetry,
}: {
  selection: TrainingPostSelection;
  preview: TrainingPostPreview | null;
  error: string | null;
  allowCopy: boolean;
  onAllowCopy: (value: boolean) => void;
  onChange: (next: TrainingPostSelection) => void;
  onRemove: () => void;
  onRetry: () => void;
}) {
  // A plan's workouts, to choose which ones to share. The author's own plan, read as they see it.
  const plan = useApi<PlanDetail>(selection.kind === 'plan' ? `/training/plans/${selection.planId}` : null);
  const chosen = selection.kind === 'plan' ? new Set(selection.workoutIds ?? plan.data?.workouts.map((workout) => workout.id) ?? []) : undefined;
  return (
    <div className="relative mx-4 mb-4 mt-3 overflow-hidden rounded-2xl border border-border bg-surface-raised p-3">
      <button
        type="button"
        aria-label="Remove from the post"
        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full text-ink-muted hover:bg-ink/5"
        onClick={onRemove}
      >
        <X size={16} />
      </button>
      {error ? (
        <div className="pr-8 text-sm text-ink-muted">
          <p>{error}</p>
          <button type="button" className="mt-2 text-accent" onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : !preview ? (
        <p className="pr-8 text-sm text-ink-muted">Preparing the preview…</p>
      ) : (
        <div className="pr-6">
          <TrainingAttachmentView training={preview.training} />
        </div>
      )}
      <div className="mt-3 divide-y divide-border border-t border-border pt-1">
        {selection.kind === 'workout' && (
          <>
            <Toggle
              label="Include weights and reps"
              hint="Off: others see the exercises and how many sets."
              checked={!!selection.includeSets}
              onChange={(includeSets) => onChange({ ...selection, includeSets })}
            />
            <Toggle
              label="Show records"
              hint="Shows each record this workout set, with its value."
              checked={!!selection.showRecords}
              onChange={(showRecords) => onChange({ ...selection, showRecords })}
            />
          </>
        )}
        {selection.kind === 'plan' && plan.data && plan.data.workouts.length > 1 && (
          <fieldset className="py-2">
            <legend className="text-sm">Workouts to share</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {plan.data.workouts.map((workout) => {
                const on = chosen?.has(workout.id) ?? true;
                return (
                  <button
                    key={workout.id}
                    type="button"
                    aria-pressed={on}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium ${on ? 'border-transparent bg-accent-solid text-on-accent' : 'border-border text-ink-muted'}`}
                    onClick={() => {
                      const next = new Set(chosen);
                      if (on) next.delete(workout.id);
                      else next.add(workout.id);
                      // At least one stays; all of them means "the whole plan".
                      if (!next.size) return;
                      const ids = plan.data!.workouts.map((item) => item.id).filter((id) => next.has(id));
                      onChange({ kind: 'plan', planId: selection.planId, ...(ids.length === plan.data!.workouts.length ? {} : { workoutIds: ids }) });
                    }}
                  >
                    {workout.name}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        <Toggle
          label="Allow copying"
          hint={selection.kind === 'exercise' ? 'Others can add it to their own exercises.' : 'Others can copy it into their own plans.'}
          checked={allowCopy}
          onChange={onAllowCopy}
        />
      </div>
    </div>
  );
}

function PickedFoodCard({
  food,
  preview,
  previewError,
  photo,
  onRemove,
  onRetry,
}: {
  food: PickedFood;
  preview: PostPreview | null;
  previewError: string | null;
  photo?: PreparedMedia;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const totals = preview ? publicationMacros(preview.publication.items) : undefined;
  return (
    <div className="relative mx-4 mb-4 mt-3 overflow-hidden rounded-2xl border border-border bg-surface-raised">
      {photo && preview && (
        <div className="bg-black" style={{ aspectRatio: String(clampAspect(photo.width, photo.height)) }}>
          {photo.kind === 'video' ? (
            <video src={photo.previewUrl} muted playsInline loop autoPlay className="h-full w-full object-cover" />
          ) : (
            <img src={photo.previewUrl} alt="" className="h-full w-full object-cover" />
          )}
        </div>
      )}
      <button
        type="button"
        aria-label="Remove food"
        className={`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full ${photo && preview ? 'bg-black/60 text-white' : 'text-ink-muted hover:bg-ink/5'}`}
        onClick={onRemove}
      >
        <X size={16} />
      </button>
      <div className="p-3">
        {!preview ? (
          previewError ? (
            <div className="pr-8">
              <ErrorNote message={previewError} />
              <button type="button" className="btn mt-2" onClick={onRetry}>
                Retry preview
              </button>
            </div>
          ) : (
            <Spinner label={food.label ? `Preparing ${food.label}…` : 'Preparing your post…'} />
          )
        ) : (
          <>
            <h3 className="mb-2 pr-8 text-sm font-semibold">{preview.publication.label}</h3>
            {food.source.kind === 'day' ? (
              <PublishedNutritionSummary totals={totals} targets={preview.publication.targets} diary />
            ) : (
              totals && (
                <MacroRings
                  kcal={totals.energyKcal}
                  proteinMg={totals.proteinG * 1000}
                  carbMg={totals.carbG * 1000}
                  fatMg={totals.fatG * 1000}
                />
              )
            )}
            <ul className="mt-3 max-h-56 divide-y divide-border overflow-y-auto text-sm">
              {preview.publication.items.map((item) => (
                <li key={item.key} className="py-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-medium">{item.name}</span>
                    <span className="shrink-0 text-xs text-ink-muted">
                      {item.amount === undefined ? `Per 100 ${item.unit}` : `${item.amount} ${item.unit}`}
                    </span>
                  </div>
                  <PublishedFoodMacros food={item} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function AttachmentTile({
  item,
  index,
  onRemove,
  onRetry,
}: {
  item: Attachment;
  index: number;
  onRemove: () => void;
  onRetry: () => void;
}) {
  return (
    <li
      className="relative h-36 shrink-0 overflow-hidden rounded-xl bg-ink/5"
      style={{ aspectRatio: `${Math.min(1.5, Math.max(0.6, item.media.width / item.media.height))}` }}
    >
      {item.media.kind === 'video' ? (
        <video src={item.media.previewUrl} muted playsInline loop autoPlay className="h-full w-full object-cover" />
      ) : (
        <img src={item.media.previewUrl} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
      )}
      {item.media.kind === 'video' && (
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          <Play size={10} fill="currentColor" />
          0:{String(Math.round((item.media.durationMs ?? 0) / 1000)).padStart(2, '0')}
        </span>
      )}
      {item.status === 'waiting' && (
        <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          Uploads later
        </span>
      )}
      {item.status !== 'done' && item.status !== 'waiting' && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/35">
          {item.status === 'uploading' ? (
            <ProgressRing value={item.progress} />
          ) : (
            <button
              type="button"
              aria-label="Retry upload"
              title={item.error}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black"
              onClick={onRetry}
            >
              <RotateCcw size={18} />
            </button>
          )}
        </span>
      )}
      <button
        type="button"
        aria-label={`Remove ${item.media.kind === 'video' ? 'video' : 'photo'} ${index + 1}`}
        className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
        onClick={onRemove}
      >
        <X size={15} />
      </button>
    </li>
  );
}

function ToolButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'flex h-10 w-10 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-30',
        pressed ? 'bg-accent/15 text-accent' : 'text-ink',
      )}
    >
      {children}
    </button>
  );
}

const RING = 2 * Math.PI * 16;
function ProgressRing({ value }: { value: number }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className="h-10 w-10 -rotate-90"
      role="progressbar"
      aria-label="Uploading"
      aria-valuenow={Math.round(value * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <circle cx="20" cy="20" r="16" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="4" />
      <circle
        cx="20"
        cy="20"
        r="16"
        fill="none"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={RING}
        strokeDashoffset={RING * (1 - Math.max(0.04, value))}
      />
    </svg>
  );
}

/**
 * The part of the screen the keyboard leaves visible. On iOS a fixed element does not move up
 * with the keyboard, so the page sizes itself to the visual viewport to keep its toolbar above it.
 */
function useVisualViewport() {
  const [state, setState] = useState<{ height: number | string; offsetTop: number }>({
    height: '100dvh',
    offsetTop: 0,
  });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    // In the apps the keyboard's own height too: the web view's visible area may not shrink.
    const update = () => {
      const area = visibleArea(vv, window.innerHeight);
      setState({ height: area.height, offsetTop: area.top });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    const stopNative = onNativeKeyboard(update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      stopNative();
    };
  }, []);
  return state;
}

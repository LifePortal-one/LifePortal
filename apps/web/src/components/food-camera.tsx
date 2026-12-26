'use client';

import { useHardwareShutter } from '../lib/hardware-shutter';
import clsx from 'clsx';
import { DESK_PANEL } from '../lib/desk';
import { Images, Search, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BarcodeScanResponse, FoodWithUsage, MealGuess, MealGuessStatus, MealSlot } from '@life-portal/shared-types';
import { perServingTotals, sameBarcode } from '@life-portal/shared-domain';
import { api, NetworkError } from '../lib/api';
import { barcodeReader, codeInPhoto, frameFrom } from '../lib/barcode-reader';
import { acquireCamera, releaseCamera } from '../lib/camera-stream';
import { rememberCaptureMode } from '../lib/capture';
import { revalidate, useApi } from '../lib/hooks';
import { giveMealGuessConsent, hasMealGuessConsent, PROVIDER_NAME } from '../lib/meal-guess';
import { mealContextNow, useToday } from '../lib/local-day';
import { captureFrame, mealPhotoBase64, prepareImage, type PreparedMedia } from '../lib/media';
import { takeShared } from '../lib/share-in';
import { afterFoodAdded } from '../lib/nutrition-after-write';
import { useNutritionDay } from '../lib/nutrition-offline';
import { FoodForm } from './food-form';
import { LogFoodModal } from './log-food-modal';
import { MealGuessReview } from './meal-guess-review';
import { keepMealPhoto } from '../lib/meal-photo-queue';
import { haptic } from '../lib/haptics';
import { NativeGlassButton } from './native-glass-button';
import { nativePreview, nativePreviewAvailable, rectOf, seeThrough } from '../lib/native-camera-preview';
import { nativePlatform } from '../lib/native';

/** How often a frame is read for a barcode. */
const SCAN_EVERY_MS = 280;
/** The same code is not acted on again this soon after its sheet closes. */
const SAME_CODE_PAUSE_MS = 4000;
/** LP-554: a photo of the packet just scanned is wanted as a photo, not as its barcode again. */
const PHOTO_OF_SAME_CODE_MS = 60_000;
/** How long the switch between Food and Post takes (the post page's camera animates as long). */
const SWITCH_MS = 300;

type Found =
  | { kind: 'looking'; code: string }
  | { kind: 'missing'; code: string; name?: string; note?: string; unanswered?: boolean }
  | { kind: 'offline'; code: string }
  | { kind: 'photo'; media: PreparedMedia };

/**
 * Spec 051: the Food camera, the centre button's default. Point it at a packet and the barcode is
 * read on its own (no button), looked up in the person's foods, then the world database, and its
 * log sheet opens with the food chosen. The shutter takes a photo of a meal for the meal reader
 * (AI, LP-37); until that is built the photo leads to search. Search is one tap for anyone who
 * would rather type. Logging stays on this screen, so a basket of packets is quick to scan.
 */
export function FoodCamera({ onClose, onPost }: { onClose: () => void; onPost?: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const library = useRef<HTMLInputElement>(null);
  const lastCode = useRef<{ code: string; at: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [logging, setLogging] = useState<{ day: string; slot: MealSlot; food?: FoodWithUsage } | null>(null);
  const [adding, setAdding] = useState<{ code: string; name?: string } | null>(null);
  const [logged, setLogged] = useState<string | null>(null);
  /** LP-138: a meal photo kept to be read when back online. */
  const [kept, setKept] = useState(false);

  const [dayStartHour, setDayStartHour] = useState(4);
  // LP-445: the camera can be left open overnight. Today moves on by itself; what is opened from here
  // takes its day and meal from the clock at the tap, and keeps them. The last day's foods stay until
  // the new day is read, so a packet scanned then (or offline) is still found.
  const today = useToday(dayStartHour);
  const { data: day } = useNutritionDay(today ? `/nutrition?today=${today}&day=${today}` : null, { keepPreviousData: true });
  useEffect(() => {
    if (day && day.profile.dayStartHour !== dayStartHour) setDayStartHour(day.profile.dayStartHour);
  }, [day, dayStartHour]);
  const foods = useMemo(() => day?.foods ?? [], [day]);
  const foodsRef = useRef(foods);
  foodsRef.current = foods;

  // The camera, while nothing covers it.
  const [review, setReview] = useState<{ guess: MealGuess; photoUrl: string; photo: string; day: string; slot: MealSlot } | null>(null);
  // Spec 052: whether the meal guess is on, with which provider, and today's allowance.
  const guessStatus = useApi<MealGuessStatus>('/nutrition/meal-guess');
  // Spec 051: on the way to Post: the frame goes and the picture shrinks before the page changes.
  const [leaving, setLeaving] = useState(false);
  const covered = !!logging || !!adding || found?.kind === 'photo' || !!review || leaving;
  // LP-182: in the app, the phone's own camera behind the page: full-quality photos, barcodes read
  // from the live picture, focus where tapped, the Camera Control. Elsewhere, the browser's camera.
  const [native] = useState(() => nativePreviewAvailable());
  const root = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const live = useRef({ scanning: false, onCode: (_code: string) => undefined as unknown, takePhoto: () => undefined as unknown });
  useEffect(() => {
    if (!native) return;
    let stopped = false;
    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    seeThrough(true);
    void nativePreview
      .start(rectOf(picture.current ?? root.current), { facing: 'back', barcodes: true })
      .then(() => {
        if (stopped) return;
        setReady(true);
        setFailed(null);
      })
      .catch(() => !stopped && setFailed('Camera access was not allowed. You can still search, or choose a photo.'));
    handles.push(nativePreview.onBarcode((code) => live.current.scanning && void live.current.onCode(code)));
    handles.push(nativePreview.onShutter(() => void live.current.takePhoto()));
    return () => {
      stopped = true;
      seeThrough(false);
      void nativePreview.stop();
      for (const handle of handles) void handle.then((h) => h.remove());
    };
  }, [native]);
  // A sheet over the camera (logging, a photo's review) is drawn by the page: the camera pauses
  // and the page is solid again while it shows.
  useEffect(() => {
    if (!native || !ready) return;
    seeThrough(!covered || leaving);
    void nativePreview.setVisible(!covered || leaving);
  }, [native, ready, covered, leaving]);
  // On the way to Post the picture settles into the bottom half, as the browser camera's does.
  useEffect(() => {
    if (!native || !ready) return;
    const place = () => void nativePreview.setRect(rectOf(picture.current));
    const frame = requestAnimationFrame(place);
    const timer = window.setTimeout(place, 320);
    // LP-209: an iPad turned, or its window resized beside another app.
    window.addEventListener('resize', place);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener('resize', place);
    };
  }, [native, ready, leaving]);
  useEffect(() => {
    let cancelled = false;
    if (native) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setFailed('This browser cannot open the camera here.');
      return;
    }
    void acquireCamera('environment')
      .then(async (stream) => {
        if (cancelled || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play().catch(() => undefined);
        setReady(true);
        setFailed(null);
      })
      .catch(() => !cancelled && setFailed('Camera access was not allowed. You can still search, or choose a photo.'));
    return () => {
      cancelled = true;
      releaseCamera();
    };
  }, []);

  const onCode = useCallback(
    async (code: string) => {
      const recent = lastCode.current;
      if (recent && recent.code === code && Date.now() - recent.at < SAME_CODE_PAUSE_MS) return;
      lastCode.current = { code, at: Date.now() };
      haptic('tap');
      setLogged(null);
      // The person's own food first: it works offline and keeps their own numbers.
      const own = foodsRef.current.find((food) => sameBarcode(food.barcode, code) && !food.archived);
      if (own) {
        setLogging({ ...mealContextNow(dayStartHour), food: own });
        return;
      }
      setFound({ kind: 'looking', code });
      try {
        // LP-427: looked up and added to the person's foods in one go, so the sheet opens sooner.
        const lookup = await api.post<BarcodeScanResponse>('/nutrition/foods/scan', { code });
        if (lookup.food) {
          void afterFoodAdded(lookup.food);
          setFound(null);
          setLogging({ ...mealContextNow(dayStartHour), food: lookup.food });
          return;
        }
        setFound({
          kind: 'missing',
          code,
          name: lookup.result?.name,
          note: lookup.result ? (lookup.reason ?? `“${lookup.result.name}” has no calorie figure in the database.`) : lookup.available ? undefined : lookup.reason,
          unanswered: !lookup.result && !lookup.available,
        });
      } catch (caught) {
        setFound(caught instanceof NetworkError ? { kind: 'offline', code } : { kind: 'missing', code, note: caught instanceof Error ? caught.message : undefined });
      }
    },
    [dayStartHour],
  );

  // Reading barcodes: a frame every few hundred milliseconds while the camera is in view.
  const scanning = ready && !failed && !covered && !found;
  live.current.scanning = scanning;
  live.current.onCode = onCode;
  useEffect(() => {
    // In the app the phone reads barcodes from its own picture (`barcode` events, above).
    if (!scanning || native) return;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      if (stopped) return;
      try {
        const read = await barcodeReader();
        canvas.current ??= document.createElement('canvas');
        const frame = video.current ? frameFrom(video.current, canvas.current) : null;
        const code = frame ? await read(frame) : null;
        // LP-454: reading goes on after a code. One that opens something covers the camera, which stops this
        // loop; one ignored as just seen changes nothing, so nothing would start the loop again.
        if (code && !stopped) void onCode(code);
      } catch {
        // A reader that cannot load leaves the shutter and search; nothing to tell here.
      }
      if (!stopped) timer = window.setTimeout(() => void tick(), SCAN_EVERY_MS);
    };
    timer = window.setTimeout(() => void tick(), SCAN_EVERY_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [scanning, onCode, native]);

  // LP-151: a photo shared from another app, chosen to be logged as a meal: read as if taken here.
  useEffect(() => {
    const [shared] = takeShared();
    if (shared) void prepareImage(shared).then((media) => setFound({ kind: 'photo', media })).catch(() => undefined);
  }, []);

  // LP-451: a barcode the database does not know leaves its card up, but the shutter still takes
  // the photo (the packet's own text is what the meal reader needs then); the photo replaces the card.
  const notFound = found?.kind === 'missing' || found?.kind === 'offline';
  const shutterFree = !found || notFound;

  /**
   * LP-554: a photo aimed at a barcode the camera did not read is that packet, not a meal. While the
   * not-found card is up the photo is for the packet's text, so its barcode is not looked for.
   */
  async function scannedFrom(photo: Blob): Promise<boolean> {
    if (found) return false;
    const code = await codeInPhoto(photo);
    const recent = lastCode.current;
    if (!code || (recent?.code === code && Date.now() - recent.at < PHOTO_OF_SAME_CODE_MS)) return false;
    void onCode(code);
    return true;
  }

  const taking = useRef(false);
  async function takePhoto() {
    if (!shutterFree || taking.current) return;
    taking.current = true;
    try {
      await shoot();
    } finally {
      taking.current = false;
    }
  }

  async function shoot() {
    if (native) {
      if (!ready || covered) return;
      const photo = await nativePreview.takePhoto().catch(() => null);
      if (photo && !(await scannedFrom(photo))) setFound({ kind: 'photo', media: await prepareImage(photo) });
      return;
    }
    if (!video.current?.videoWidth) return;
    const media = await captureFrame(video.current, false);
    if (await scannedFrom(media.blob)) URL.revokeObjectURL(media.previewUrl);
    else setFound({ kind: 'photo', media });
  }
  live.current.takePhoto = takePhoto;

  // On iPhone the native camera gets the volume buttons and the Camera Control itself (`shutter`).
  useHardwareShutter(ready && !failed && !covered && shutterFree && !(native && nativePlatform() === 'ios'), () => void takePhoto());

  const closeSheet = () => {
    setLogging(null);
    // Pointing at the same packet again does not reopen it straight away.
    if (lastCode.current) lastCode.current = { ...lastCode.current, at: Date.now() };
  };

  return (
    <div
      ref={root}
      className={clsx(
        'fixed inset-0 z-40 overflow-hidden text-white transition-colors duration-300 motion-reduce:transition-none',
        DESK_PANEL,
        leaving ? 'bg-surface' : native && !covered ? 'bg-transparent' : 'bg-black',
      )}
      data-no-tab-swipe
      data-native-camera
    >
      {/* Switching to Post, the picture settles into the bottom half, where the post page's camera
          sits, and the top becomes the page (owner, 2026-11-29). */}
      {native ? (
        // Where the phone's picture shows (behind the page); a tap focuses there.
        <div
          ref={picture}
          className={clsx('absolute inset-x-0 bottom-0 w-full', leaving ? 'h-1/2' : 'h-full')}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            void nativePreview.focus(event.clientX - box.left, event.clientY - box.top);
          }}
        />
      ) : (
        <video
          ref={video}
          playsInline
          muted
          autoPlay
          className={clsx(
            'absolute inset-x-0 bottom-0 w-full object-cover transition-[height] duration-300 ease-out motion-reduce:transition-none',
            leaving ? 'h-1/2' : 'h-full',
          )}
        />
      )}

      {/* Where to aim: the band the reader looks at. */}
      {!failed && (
        <div
          className={clsx(
            // Gone before the picture finishes shrinking, so it never hangs over the page.
            'scan-frame pointer-events-none absolute inset-0 flex items-center justify-center transition duration-150 motion-reduce:transition-none',
            leaving && 'scale-75 opacity-0',
          )}
        >
          <div
            className={clsx(
              'relative aspect-[3/2] w-[78%] max-w-sm rounded-3xl border-2 transition-colors',
              found?.kind === 'looking' ? 'border-success-solid' : 'border-white/70',
            )}
            style={{ boxShadow: '0 0 0 100vmax rgb(0 0 0 / 0.35)' }}
          >
            {scanning && <span className="scan-line absolute inset-x-4 top-1/2 h-0.5 rounded-full bg-white/80" aria-hidden />}
          </div>
        </div>
      )}

      <div
        className={clsx(
          'absolute inset-x-0 top-0 flex items-center justify-between px-4 pt-[calc(var(--top-chrome,env(safe-area-inset-top))+0.5rem)] transition-opacity duration-200',
          leaving && 'opacity-0',
        )}
      >
        {/* LP-73: iOS glass buttons over the camera in the iPhone app. */}
        <NativeGlassButton id="camera-close" symbol="xmark" label="Close" dark onTap={onClose}>
        <button type="button" aria-label="Close" onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 backdrop-blur">
          <X size={20} />
        </button>
        </NativeGlassButton>
        <NativeGlassButton id="camera-search" symbol="magnifyingglass" label="Search" title="Search" dark width={108} onTap={() => setLogging({ ...mealContextNow(dayStartHour) })}>
        <button
          type="button"
          onClick={() => setLogging({ ...mealContextNow(dayStartHour) })}
          className="flex h-10 items-center gap-2 rounded-full bg-black/40 px-4 text-sm font-semibold backdrop-blur"
        >
          <Search size={16} aria-hidden /> Search
        </button>
        </NativeGlassButton>
      </div>

      <p
        className={clsx(
          'pointer-events-none absolute inset-x-0 top-[calc(50%+min(39vw,12rem)/1.5+1rem)] px-8 text-center text-sm font-medium text-white/90 transition-opacity duration-200 [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]',
          leaving && 'opacity-0',
          // LP-452: the not-found card comes up over this line and would cut it in half.
          notFound && 'invisible',
        )}
      >
        {found?.kind === 'looking'
          ? `Found ${found.code}…`
          : logged
            ? `Logged ${logged}. Scan the next one.`
            : kept
              ? 'Photo kept. It is read when you are back online and waits on Food for you.'
              : 'Point at a barcode, or take a photo of your meal'}
      </p>

      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center">
          <p className="text-sm text-white/80">{failed}</p>
        </div>
      )}

      {notFound && (
        <div className="absolute inset-x-3 bottom-40 rounded-3xl bg-surface p-4 text-ink shadow-2xl" role="dialog" aria-label="Barcode not found">
          <p className="font-semibold">{found.kind === 'offline' ? 'No connection' : found.unanswered ? 'Could not look it up' : 'Not in the database yet'}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {found.kind === 'offline'
              ? `Looking up ${found.code} needs a connection. Your own foods work offline: search for it.`
              : (found.note ?? `Nobody has added ${found.code} yet. Add it once from the packet and the next scan finds it.`)}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {found.kind === 'missing' && (
              <button type="button" className="btn-primary" onClick={() => setAdding({ code: found.code, name: found.name })}>
                Add it
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={() => setLogging({ ...mealContextNow(dayStartHour) })}>
              Search
            </button>
            <button type="button" className="btn-ghost" onClick={() => setFound(null)}>
              Scan again
            </button>
          </div>
        </div>
      )}

      {found?.kind === 'photo' && (
        <MealPhoto
          media={found.media}
          status={guessStatus.data}
          onSearch={() => {
            URL.revokeObjectURL(found.media.previewUrl);
            setFound(null);
            setLogging({ ...mealContextNow(dayStartHour) });
          }}
          onRetake={() => {
            URL.revokeObjectURL(found.media.previewUrl);
            setFound(null);
          }}
          onGuess={(guess, photo) => {
            setFound(null);
            setReview({ guess, photoUrl: found.media.previewUrl, photo, ...mealContextNow(dayStartHour) });
          }}
          onKeep={async (photo) => {
            await keepMealPhoto({ ...photo, ...mealContextNow(dayStartHour) });
            URL.revokeObjectURL(found.media.previewUrl);
            setFound(null);
            setKept(true);
          }}
        />
      )}
      {review && (
        <MealGuessReview
          guess={review.guess}
          photo={review.photo}
          onGuess={(guess) => setReview({ ...review, guess })}
          photoUrl={review.photoUrl}
          day={review.day}
          today={today}
          slot={review.slot}
          onClose={() => {
            URL.revokeObjectURL(review.photoUrl);
            setReview(null);
          }}
          onLogged={(count) => {
            URL.revokeObjectURL(review.photoUrl);
            setReview(null);
            setLogged(count === 1 ? '1 food' : `${count} foods`);
            void guessStatus.mutate();
          }}
        />
      )}

      <div className="absolute inset-x-0 bottom-0 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        <div className="mb-4 flex justify-center gap-6 text-xs font-semibold uppercase tracking-widest" role="tablist" aria-label="Camera mode">
          <span role="tab" aria-selected className="text-warning-solid">
            Food
          </span>
          {onPost && (
            <button
              type="button"
              role="tab"
              aria-selected={false}
              className="font-semibold uppercase tracking-widest text-white/70"
              onClick={() => {
                rememberCaptureMode('post');
                if (leaving) return;
                setLeaving(true);
                // The post page takes over once the picture has reached its place.
                window.setTimeout(onPost, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SWITCH_MS);
              }}
            >
              Post
            </button>
          )}
        </div>
        <div className="flex items-center justify-around px-6">
          <button
            type="button"
            aria-label="Choose a photo of your meal"
            onClick={() => library.current?.click()}
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 backdrop-blur"
          >
            <Images size={21} />
          </button>
          <button
            type="button"
            aria-label="Take a photo of your meal"
            data-press
            disabled={!ready || !!failed}
            onClick={() => void takePhoto()}
            className="relative flex h-[76px] w-[76px] items-center justify-center disabled:opacity-40"
          >
            <span className="absolute inset-0 rounded-full border-[5px] border-white/60" aria-hidden />
            <span className="block h-[60px] w-[60px] rounded-full bg-white" />
          </button>
          <span className="h-11 w-11" aria-hidden />
        </div>
      </div>
      <input
        ref={library}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void prepareImage(file).then((media) => setFound({ kind: 'photo', media }));
        }}
      />

      {logging && (
        <LogFoodModal
          open
          onClose={closeSheet}
          foods={foods}
          day={logging.day}
          today={today ?? logging.day}
          slot={logging.slot}
          food={logging.food}
          onLogged={() => {
            setLogged(logging.food?.name ?? 'your meal');
            // LP-454: logged through the not-found card's Search, that card is done: it would hide the line
            // saying so, and stop the scanning.
            setFound(null);
            closeSheet();
          }}
        />
      )}
      {adding && (
        <FoodForm
          open
          onClose={() => {
            setAdding(null);
            setFound(null);
          }}
          lookupAvailable={false}
          initialName={adding.name}
          initialBarcode={adding.code}
          onSaved={(food) => {
            setAdding(null);
            setFound(null);
            void revalidate('/nutrition');
            if (food) setLogging({ ...mealContextNow(dayStartHour), food: { ...food, perServing: perServingTotals(food), useCount: 0 } });
          }}
        />
      )}
    </div>
  );
}

/**
 * Spec 052: a meal photo on its way to the meal guess. With the guess on and the person's
 * agreement given on this device, it is sent at once; the first time, it asks, naming the
 * provider. With the guess off (no model chosen yet), it says so and offers search.
 */
function MealPhoto({
  media,
  status,
  onSearch,
  onRetake,
  onGuess,
  onKeep,
}: {
  media: PreparedMedia;
  status?: MealGuessStatus;
  onSearch: () => void;
  onRetake: () => void;
  /** The guess, and the photo as it was sent (for a follow-up). */
  onGuess: (guess: MealGuess, photo: string) => void;
  /** LP-138: offline, keep the photo on the phone and read it when the connection returns. */
  onKeep?: (photo: { photo: string; thumb: string }) => Promise<void>;
}) {
  const [phase, setPhase] = useState<'ask' | 'reading' | 'failed'>('ask');
  const [problem, setProblem] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const provider = status?.provider;
  // `null` is no limit (LP-336).
  const enabled = !!status?.enabled && !!provider && (status.remainingToday ?? 1) > 0;

  const send = useCallback(async () => {
    if (!provider) return;
    setPhase('reading');
    setOffline(false);
    try {
      const [photo, thumb] = await Promise.all([mealPhotoBase64(media.blob), mealPhotoBase64(media.blob, 256)]);
      onGuess(await api.post<MealGuess>('/nutrition/meal-guess', { photo, thumb, consent: true }), photo);
    } catch (caught) {
      setOffline(caught instanceof NetworkError);
      setProblem(
        caught instanceof NetworkError
          ? onKeep
            ? 'Reading a photo needs a connection. Keep it on your phone and it is read when you are back online, then waits on Food for you to check; or search, your own foods work offline.'
            : 'Reading a photo needs a connection. Search instead; your own foods work offline.'
          : caught instanceof Error
            ? caught.message
            : 'The photo could not be read.',
      );
      setPhase('failed');
    }
  }, [media, provider, onGuess, onKeep]);

  // Agreed before on this device: no question, straight to reading.
  const started = useRef(false);
  useEffect(() => {
    if (enabled && provider && hasMealGuessConsent(provider, 'scan') && !started.current) {
      started.current = true;
      void send();
    }
  }, [enabled, provider, send]);

  return (
    <div className="absolute inset-0 flex flex-col bg-black/80 backdrop-blur" role="dialog" aria-label="Meal photo">
      {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, never uploaded. */}
      <img src={media.previewUrl} alt="Your meal" className="mx-auto mt-[calc(var(--top-chrome,env(safe-area-inset-top))+4rem)] max-h-[45vh] rounded-3xl object-contain" />
      <div className="mx-4 mt-6 rounded-3xl bg-surface p-4 text-ink">
        {phase === 'reading' ? (
          <p className="flex items-center gap-2 font-semibold" role="status">
            <Sparkles size={18} className="animate-pulse text-accent" aria-hidden /> Reading your meal…
          </p>
        ) : phase === 'failed' ? (
          <>
            <p className="font-semibold">Could not read the photo</p>
            <p className="mt-1 text-sm text-ink-muted">{problem}</p>
          </>
        ) : !enabled || !provider ? (
          <>
            <p className="flex items-center gap-2 font-semibold">
              <Sparkles size={18} className="text-accent" aria-hidden /> {status?.enabled ? (status.limitMessage ? 'No more meal photos for now' : 'That is today’s photos') : 'Reading meals from a photo is coming'}
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              {status?.enabled ? `${status.limitMessage ?? 'The meal guess resets tomorrow.'} For now, find what you ate by search.` : 'Soon this photo becomes a labelled estimate you check and log. For now, find what you ate by search.'}
            </p>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 font-semibold">
              <Sparkles size={18} className="text-accent" aria-hidden /> Read this meal with AI?
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              The photo is sent to {PROVIDER_NAME[provider]} to recognise the food and estimate amounts; nothing else about you is sent. It is also kept for 90 days in your own private storage, so you can find your scans later: only you can see it, and you can delete it. You check everything before it is logged.
            </p>
          </>
        )}
        {phase !== 'reading' && (
          <div className="mt-3 flex flex-wrap gap-2">
            {enabled && provider && phase === 'ask' && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  // LP-317: mark it started, or the effect above sees the new consent and sends it again.
                  started.current = true;
                  giveMealGuessConsent(provider, 'scan');
                  void send();
                }}
              >
                Read it
              </button>
            )}
            {phase === 'failed' && offline && onKeep && (
              <button
                type="button"
                className="btn-primary"
                disabled={keeping}
                onClick={() => {
                  setKeeping(true);
                  void Promise.all([mealPhotoBase64(media.blob), mealPhotoBase64(media.blob, 256)])
                    .then(([photo, thumb]) => onKeep({ photo, thumb }))
                    .catch((caught) => setProblem(caught instanceof Error ? caught.message : 'The photo could not be kept.'))
                    .finally(() => setKeeping(false));
                }}
              >
                Read it when back online
              </button>
            )}
            {phase === 'failed' && (
              <button type="button" className={offline && onKeep ? 'btn-ghost' : 'btn-primary'} onClick={() => void send()}>
                Try again
              </button>
            )}
            <button type="button" className={enabled && phase === 'ask' ? 'btn-ghost' : 'btn-primary'} onClick={onSearch}>
              Search
            </button>
            <button type="button" className="btn-ghost" onClick={onRetake}>
              Retake
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

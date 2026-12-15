'use client';
import { APP_NAME } from '../lib/brand';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp, Check, ShieldCheck } from 'lucide-react';
import {
  SETUP_STEPS,
  MODULES,
  isShareableModule,
  type Audience,
  type ModuleId,
  type PortalPreferences,
  type MyPlan,
  type PortalState,
  type NutritionProfile,
  type WeighIn,
} from '@life-portal/shared-types';
import { api } from '../lib/api';
import { revalidate, useApi } from '../lib/hooks';
import { ErrorNote, Select, Spinner } from './ui';
import { NutritionOnboarding } from './nutrition-onboarding';
import { hasSavedBodyNumbers } from '../lib/body-numbers';
import { AppleHealthPanel } from './apple-health';
import { useIsIOS } from '../lib/ios-device';
import { healthAvailable } from '../lib/native-health';
import { todayLocal } from '../lib/local-day';
import { usePlusCheckout } from '../lib/plus-checkout';
import { PlanPicker } from './plan-picker';
import { PlusPurchase, StoreFinePrint } from './plus-purchase';
import { checkoutTrialTerms } from './trial-card';
import {
  InterestPicker,
  hasForYou,
  interestsCopy,
} from './for-you-preferences';

export function PortalPreferencesPanel({
  mode,
}: {
  mode: 'setup' | 'modules' | 'privacy';
}) {
  const { data, error, isLoading } = useApi<PortalState>('/portal');
  // LP-132: the Apple Health step is for the iPhone app, which reads Health itself.
  const isIos = useIsIOS();
  // LP-133: and on Android, Health Connect, through the same plugin.
  const ios = isIos === null ? null : healthAvailable();
  if (isLoading || ios === null) return <Spinner />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  return data ? (
    <PreferencesEditor initial={data} mode={mode} ios={ios} />
  ) : null;
}
const CARD_ID: Record<ModuleId, string> = {
  nutrition: 'nutrition',
  money: 'cashflow',
  stocks: 'stocks',
  loans: 'loans',
  items: 'items',
  personal: 'personal',
  projects: 'projects',
  epam: 'board:epam',
  training: 'training',
  wishlist: 'wishlist',
};
const INTERESTS_STEP = SETUP_STEPS.indexOf('interests-v1');
const TRIAL_STEP = SETUP_STEPS.indexOf('plus-trial-v1');
const READY_STEP = SETUP_STEPS.indexOf('ready');
const MERGED_INTO_MODULES: string[] = ['privacy', 'home'];
const STEPS = [
  'Your modules',
  'Your privacy',
  'Your Home',
  'Your food & activity',
  // LP-133: Apple Health on an iPhone, Health Connect on Android.
  'Your health app',
  'Your interests',
  'A free week of Plus',
  'Ready to begin',
];
function PreferencesEditor({
  initial,
  mode,
  ios,
}: {
  initial: PortalState;
  mode: 'setup' | 'modules' | 'privacy';
  ios: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(initial.selectedModules);
  const [visibility, setVisibility] = useState(initial.moduleVisibility);
  const [order, setOrder] = useState(() => {
    const available = MODULES.filter((m) => initial.access[m.id]).map(
      (m) => m.id,
    );
    const rank = (id: ModuleId) => {
      const i = initial.widgetOrder.indexOf(CARD_ID[id]);
      return i < 0 ? 100 + available.indexOf(id) : i;
    };
    return available.sort((a, b) => rank(a) - rank(b));
  });
  // LP-71: what the Plus step can offer here. The free week where it can start (the web, or the
  // store's own trial for this Apple ID); else Plus itself where it can be bought; else nothing,
  // and the step is left out (an app that cannot sell, or someone who already has Plus).
  const plusPlan = useApi<MyPlan>(
    mode === 'setup' ? `/ai/plan?today=${todayLocal()}` : null,
  );
  const plusCheckout = usePlusCheckout();
  const plusOffer: PlusOffer | undefined =
    mode !== 'setup' || !plusPlan.data || !plusCheckout.settled
      ? undefined
      : plusPlan.data.tier === 'plus' && plusPlan.data.source !== 'trial'
        ? 'none'
        : plusPlan.data.trialAvailable && plusCheckout.trialOffered
          ? 'trial'
          : plusCheckout.billing?.available
            ? 'buy'
            : 'none';
  // Owner, 2026-12-03: which modules, who sees each and their order on Home are one step (the
  // first); `privacy` and `home` stay in SETUP_STEPS so accounts that completed them keep them.
  const relevantStep = (id: string) =>
    !MERGED_INTO_MODULES.includes(id) &&
    (selected.includes('nutrition') ||
      !['nutrition-profile-v2', 'apple-health-v1'].includes(id)) &&
    (ios || id !== 'apple-health-v1') &&
    (id !== 'interests-v1' || hasForYou(initial)) &&
    (id !== 'plus-trial-v1' ||
      (selected.includes('nutrition') &&
        initial.access.nutrition &&
        plusOffer !== 'none'));
  const visibleSteps = SETUP_STEPS.map((id, index) => ({ id, index })).filter(
    ({ id }) => relevantStep(id),
  );
  const [step, setStep] = useState(
    Math.max(
      0,
      SETUP_STEPS.findIndex(
        (id) =>
          !(initial.completedSetupSteps ?? []).includes(id) && relevantStep(id),
      ),
    ),
  );
  const [completed, setCompleted] = useState(initial.completedSetupSteps ?? []);
  const atReady = mode === 'setup' && step === READY_STEP && selected.includes('nutrition');
  // LP-218: the last step says goals "can wait" only to someone who has not given their numbers.
  const readyProfile = useApi<{ profile: NutritionProfile }>(
    atReady ? '/nutrition/profile' : null,
  );
  const readyWeights = useApi<WeighIn[]>(
    atReady ? '/nutrition/weigh-ins' : null,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const isSetup = mode === 'setup';
  const active = isSetup ? step : mode === 'privacy' ? 1 : 0;
  const available = MODULES.filter((m) => initial.access[m.id]);
  const visibleOrder = order.filter((id) => selected.includes(id));
  async function save(extra: PortalPreferences = {}, destination?: string) {
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      // Preserve inactive module choices when flags temporarily remove availability.
      const ids = order.map((id) => CARD_ID[id]);
      await api.put('/portal', {
        selectedModules: selected,
        moduleVisibility: visibility,
        widgetOrder: [
          ...ids,
          ...initial.widgetOrder.filter((id) => !ids.includes(id)),
        ],
        ...extra,
        ...(isSetup ? { completedSetupSteps: completed } : {}),
        ...(extra.completedSetupSteps
          ? { completedSetupSteps: extra.completedSetupSteps }
          : {}),
      });
      await revalidate('/portal');
      await revalidate('/dashboard');
      setSaved(true);
      if (extra.completedSetupSteps) setCompleted(extra.completedSetupSteps);
      if (destination) router.push(destination);
      else if (extra.setupStep !== undefined) setStep(extra.setupStep);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not save your choices.',
      );
    } finally {
      setPending(false);
    }
  }
  function next() {
    // Health setup is optional on unsupported devices; skipping it must not keep onboarding unfinished.
    const done = [
      ...new Set([
        ...completed,
        SETUP_STEPS[step],
        ...(step === 0 ? (['privacy', 'home'] as const) : []),
        ...(!ios ? ['apple-health-v1' as const] : []),
      ]),
    ];
    const nextStep = SETUP_STEPS.findIndex(
      (id, i) => i > step && !done.includes(id) && relevantStep(id),
    );
    void save(
      {
        completedSetupSteps: done,
        setupDismissed: false,
        setupStep: nextStep < 0 ? step : nextStep,
      },
      nextStep < 0 ? '/' : undefined,
    );
  }
  function move(id: ModuleId, delta: number) {
    const from = visibleOrder.indexOf(id);
    const other = visibleOrder[from + delta];
    if (!other) return;
    setOrder((current) => {
      const next = [...current];
      const a = next.indexOf(id);
      const b = next.indexOf(other);
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });
    setSaved(false);
  }
  return (
    <div className="mx-auto max-w-2xl">
      {isSetup && (
        <>
          <p className="mb-3 text-xs font-medium uppercase tracking-widest text-accent">
            Make room for what matters
          </p>
          <div
            className="mb-6 flex gap-2"
            aria-label={`Step ${visibleSteps.findIndex(({ index }) => index === step) + 1} of ${visibleSteps.length}`}
          >
            {visibleSteps.map(({ id, index }) => (
              <span
                key={id}
                className={`h-1 flex-1 rounded-full ${index <= step ? 'bg-info-solid' : 'bg-surface-raised'}`}
              />
            ))}
          </div>
        </>
      )}
      <h1 className="text-2xl font-semibold tracking-tight">
        {isSetup
          ? step === TRIAL_STEP && plusOffer === 'buy'
            ? 'LifePortal Plus'
            : STEPS[step]
          : mode === 'privacy'
            ? 'Privacy and sharing'
            : 'Manage modules'}
      </h1>
      <p className="mb-6 mt-2 text-sm text-ink-muted">
        {active === 0
          ? 'Choose what you want to keep track of, who may see each one, and its place on Home. Everything starts private, and you can change it anytime.'
          : active === 1
            ? 'Everything starts private. Choose who can see each widget on your profile and in Friends.'
            : active === 2
              ? 'Put the things you use most at the top.'
              : active === INTERESTS_STEP
                ? `Optional. Pick a few things you'd like to see more of. ${interestsCopy(initial.access.forYouRanking)} You can change or clear them in Settings.`
                : active === TRIAL_STEP
                  ? plusOffer === 'buy'
                    ? 'Optional. More of the AI every day, or skip it: Free keeps all your tracking.'
                    : 'Optional. Try everything the AI can do for a week, or skip it: Free keeps all your tracking.'
                  : active === 3
                    ? 'Optional. Your body and how much you move set your daily food targets.'
                    : active === 4
                      ? 'Optional. Your phone’s steps, activity and weight can adjust your food targets.'
                      : 'Your portal is ready. Start with one small thing.'}
      </p>
      {error && (
        <div className="mb-4" role="alert">
          <ErrorNote message={error} />
        </div>
      )}
      <fieldset disabled={pending} className="space-y-3">
        <legend className="sr-only">{STEPS[active]}</legend>
        {active === 0 && (
          <>
            {/* Chosen modules first, in their order on Home; then the rest. */}
            {[
              ...visibleOrder,
              ...available
                .map((m) => m.id)
                .filter((id) => !selected.includes(id)),
            ].map((id) => {
              const module = MODULES.find((m) => m.id === id)!;
              const on = selected.includes(id);
              const place = visibleOrder.indexOf(id);
              return (
                <div
                  key={id}
                  className={`card p-4 ${on ? 'border-info-solid/50 bg-info-solid/5' : ''}`}
                >
                  <label className="flex cursor-pointer items-center gap-4">
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0 accent-info-solid"
                      checked={on}
                      onChange={(event) => {
                        setSelected((current) =>
                          event.target.checked
                            ? [...current, id]
                            : current.filter((each) => each !== id),
                        );
                        setSaved(false);
                      }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{module.name}</span>
                      <span className="mt-0.5 block text-sm text-ink-muted">
                        {module.description}
                      </span>
                    </span>
                  </label>
                  {on && (
                    <div className="mt-3 flex items-center gap-2 pl-9">
                      <span className="min-w-0 flex-1">
                        <Select
                          aria-label={`${module.name} audience`}
                          value={visibility[id]}
                          onChange={(event) => {
                            setVisibility((current) => ({
                              ...current,
                              [id]: event.target.value as Audience,
                            }));
                            setSaved(false);
                          }}
                        >
                          <option value="private">Only me</option>
                          {isShareableModule(id) && (
                            <>
                              <option value="friends">Friends</option>
                              <option value="public">
                                Everyone in {APP_NAME}
                              </option>
                            </>
                          )}
                        </Select>
                      </span>
                      <button
                        type="button"
                        className="btn shrink-0 px-3"
                        aria-label={`Move ${module.name} up`}
                        disabled={place <= 0}
                        onClick={() => move(id, -1)}
                      >
                        <ArrowUp size={18} />
                      </button>
                      <button
                        type="button"
                        className="btn shrink-0 px-3"
                        aria-label={`Move ${module.name} down`}
                        disabled={place === visibleOrder.length - 1}
                        onClick={() => move(id, 1)}
                      >
                        <ArrowDown size={18} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <p className="pt-1 text-xs text-ink-faint">
              Who sees a module is about its live widget on your portal. Posting
              a meal or a workout is chosen each time you post. Friends see your
              first two widgets they’re allowed to.
            </p>
          </>
        )}
        {active === 1 && (
          <>
            <div className="mb-4 flex items-start gap-3 rounded-xl bg-success-solid/5 p-4 text-sm text-ink-muted">
              <ShieldCheck size={22} className="shrink-0 text-success" />
              <p>
                These choices control the live widgets on your shared profile.
                Sharing a food or posting a meal is a separate action. Food’s
                existing weight and target controls still apply.
              </p>
            </div>
            {available
              .filter((m) => selected.includes(m.id))
              .map((module) => (
                <label
                  key={module.id}
                  className="card flex flex-wrap items-center justify-between gap-3 p-4"
                >
                  <span className="font-medium">{module.name}</span>
                  <span className="w-40">
                    <Select
                      aria-label={`${module.name} audience`}
                      value={visibility[module.id]}
                      onChange={(event) => {
                        setVisibility((current) => ({
                          ...current,
                          [module.id]: event.target.value as Audience,
                        }));
                        setSaved(false);
                      }}
                    >
                      <option value="private">Only me</option>
                      {isShareableModule(module.id) && (
                        <>
                          <option value="friends">Friends</option>
                          <option value="public">Everyone in {APP_NAME}</option>
                        </>
                      )}
                    </Select>
                  </span>
                </label>
              ))}
            {selected.length === 0 && (
              <p className="card p-5 text-sm text-ink-muted">
                Your portal is private. Add a module whenever you’re ready.
              </p>
            )}
          </>
        )}
        {active === 2 && (
          <>
            {visibleOrder.map((id, index) => (
              <div
                key={id}
                className="card flex items-center justify-between gap-4 p-4"
              >
                <span>
                  <span className="mr-3 text-ink-faint">{index + 1}.</span>
                  {MODULES.find((m) => m.id === id)?.name}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Move ${MODULES.find((m) => m.id === id)?.name} up`}
                    disabled={index === 0}
                    onClick={() => move(id, -1)}
                  >
                    <ArrowUp size={18} />
                  </button>
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Move ${MODULES.find((m) => m.id === id)?.name} down`}
                    disabled={index === visibleOrder.length - 1}
                    onClick={() => move(id, 1)}
                  >
                    <ArrowDown size={18} />
                  </button>
                </div>
              </div>
            ))}
            {visibleOrder.length === 0 && (
              <p className="card p-5 text-sm text-ink-muted">
                You can add modules from Menu later.
              </p>
            )}
            <p className="pt-2 text-xs text-ink-faint">
              Friends can preview your first two widgets that they’re allowed to
              see.
            </p>
          </>
        )}
        {active === 3 && <NutritionOnboarding onSaved={next} />}
        {active === 4 && ios && <AppleHealthPanel setupGuide />}
        {active === INTERESTS_STEP && hasForYou(initial) && <InterestPicker />}
        {active === TRIAL_STEP && (
          <SetupTrial offer={plusOffer} onStarted={next} />
        )}
        {active === READY_STEP && (
          <div className="card p-6">
            <Check className="mb-4 text-success" size={28} />
            <p className="font-medium">
              A little more organised, one day at a time.
            </p>
            <p className="mt-2 text-sm text-ink-muted">
              {selected.includes('nutrition')
                ? readyProfile.data?.profile &&
                  hasSavedBodyNumbers(readyProfile.data.profile, Array.isArray(readyWeights.data) ? readyWeights.data : [])
                  ? 'Try logging your first food.'
                  : 'Try logging your first food. Nutrition goals and body measurements can wait until you want them.'
                : 'Open a module from Home whenever you’re ready.'}
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 pt-4">
          {isSetup && step > 0 && (
            <button
              className="btn"
              type="button"
              onClick={() =>
                void save({
                  setupStep:
                    visibleSteps.filter(({ index }) => index < step).at(-1)
                      ?.index ?? 0,
                })
              }
            >
              Back
            </button>
          )}
          {isSetup && step < READY_STEP ? (
            <button className="btn btn-primary" type="button" onClick={next}>
              {pending
                ? 'Saving…'
                : step === TRIAL_STEP
                  ? 'Not now'
                  : step === 3 || step === 4 || step === INTERESTS_STEP
                    ? 'Skip for now / continue'
                    : 'Continue'}
            </button>
          ) : (
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => (isSetup ? next() : void save({}))}
            >
              {pending ? 'Saving…' : isSetup ? 'Go to my Home' : 'Save changes'}
            </button>
          )}
          {isSetup && step < READY_STEP && (
            <button
              className="px-2 py-3 text-sm text-ink-muted"
              type="button"
              onClick={() =>
                void save({ setupStep: step, setupDismissed: true }, '/')
              }
            >
              Finish later
            </button>
          )}
          {!isSetup && saved && (
            <span className="text-sm text-success" role="status">
              Saved
            </span>
          )}
        </div>
      </fieldset>
      {active === 1 && (
        <div className="mt-6 space-y-3 text-sm">
          {initial.access.social && (
            <Link className="block text-accent hover:underline" href="/profile">
              Preview my shared profile →
            </Link>
          )}
          {initial.access.nutrition && (
            <p className="text-ink-muted">
              Food also keeps separate controls for meals, weight and targets.{' '}
              <Link
                className="text-accent hover:underline"
                href="/nutrition?tab=you"
              >
                Choose Food details →
              </Link>
            </p>
          )}
          {!initial.access.social && (
            <p className="text-xs text-ink-faint">
              Social sharing is not enabled for your account yet. Your audience
              choices will be ready when it is.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Spec 053: the free week, offered once during setup (owner, 2026-11-30): opt-in. "Not now" (the
 * Continue button) skips it; Menu reminds gently later. Once payments are set up it starts in the
 * checkout, with a card (owner, 2026-12-01), and setup carries on when the checkout is closed.
 */
type PlusOffer = 'trial' | 'buy' | 'none';

function SetupTrial({
  offer,
  onStarted,
}: {
  offer: PlusOffer | undefined;
  onStarted: () => void;
}) {
  const plan = useApi<MyPlan>(`/ai/plan?today=${todayLocal()}`);
  const checkout = usePlusCheckout();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (!plan.data || !checkout.settled || !offer) return <Spinner />;
  // No free week for this person here, but Plus can be bought: the same card as Menu → AI this month.
  if (offer === 'buy')
    return (
      <PlusPurchase
        plan={plan.data}
        onBought={() => void revalidate('/ai/').then(onStarted)}
      />
    );
  // In the app the store's free trial is the free week; without it setup simply carries on.
  if (!checkout.trialOffered) {
    return (
      <p className="card p-5 text-sm text-ink-muted">
        {checkout.store
          ? 'Plus is in Menu → AI this month whenever you want it.'
          : 'Carry on: Free keeps all your tracking.'}
      </p>
    );
  }
  if (!plan.data.trialAvailable) {
    return (
      <p className="card p-5 text-sm text-ink-muted">
        {plan.data.tier === 'free'
          ? 'The free week has been used on this account.'
          : 'You already have Plus.'}
      </p>
    );
  }
  const withCard = !!checkout.billing?.available;
  const price = withCard ? checkout.price : undefined;
  const error = failed ?? checkout.error;
  const started = () => revalidate('/ai/').then(onStarted);
  return (
    <div className="card space-y-3 p-5">
      <ul className="space-y-1.5 text-sm text-ink-muted">
        <li>
          Photograph a meal and the AI lists what is on the plate, with amounts
          you can correct.
        </li>
        <li>Chat with an AI that knows your day and your targets.</li>
        <li>
          {checkoutTrialTerms(checkout, plan.data.trialDays)} Free keeps all
          your tracking.
        </li>
      </ul>
      {withCard && <PlanPicker checkout={checkout} />}
      {error && <ErrorNote message={error} />}
      <button
        type="button"
        className="btn btn-primary"
        disabled={pending || checkout.pending || (withCard && !price)}
        onClick={() => {
          if (withCard) return void checkout.start(true, () => void started());
          setPending(true);
          setFailed(null);
          void api
            .post(`/ai/plan/trial?today=${todayLocal()}`)
            .then(started)
            .catch((caught: unknown) =>
              setFailed(
                caught instanceof Error
                  ? caught.message
                  : 'The free week could not start.',
              ),
            )
            .finally(() => setPending(false));
        }}
      >
        {pending || checkout.pending ? 'Starting…' : 'Start my free week'}
      </button>
      <StoreFinePrint checkout={checkout} />
    </div>
  );
}

'use client';
import { APP_NAME } from '../lib/brand';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Bell, Share, SquarePlus } from 'lucide-react';
import type {
  ActivityItem,
  ActivityPage,
  NotificationPreferences,
  NotificationType,
  NotificationsConfig,
  PeoplePage,
  PortalState,
  PushDeviceSummary,
} from '@life-portal/shared-types';
import { api, ApiError } from '../lib/api';
import { useLiveConnected } from '../lib/live';
import { revalidate, useApi } from '../lib/hooks';
import { useSocialApi } from '../lib/social-hooks';
import {
  enablePush,
  permission,
  pushSupport,
  resyncSubscription,
  setBadge,
  thisDeviceId,
  type PushSupport,
} from '../lib/push';
import { badgeEarnedText } from '@life-portal/shared-domain';
import { postTimeLabel } from '../lib/post-time';
import { EmptyState, ErrorNote, Modal, Panel, Spinner } from './ui';
import { NativeGlassButton } from './native-glass-button';
import { enableNativePush, nativePushReady, nativePushStatus, onNativePushToken, resyncNativePush } from '../lib/native-push';
import { useRouter } from 'next/navigation';

const OFFER_EVENT = 'lp:notification-offer';
const UNSEEN_KEY = '/notifications/activity/unseen';

/**
 * Asks the app shell to offer notifications, after an action that makes them useful (a friend
 * request, a first post, a comment). It shows only if notifications are available, not yet on,
 * and the member has not dismissed the offer in the last 14 days.
 */
export function requestNotificationOffer(
  reason: 'friend' | 'post' | 'comment',
) {
  window.dispatchEvent(new CustomEvent(OFFER_EVENT, { detail: reason }));
}

function pushAccess(access: PortalState['access'] | undefined): boolean {
  return !!access?.push && !!access.social;
}

/** Client-only: the browser's capabilities are unknown during server rendering. */
function useSupport(): { support: PushSupport; granted: boolean; blocked: boolean } | null {
  const [state, setState] = useState<{
    support: PushSupport;
    granted: boolean;
    blocked: boolean;
  } | null>(null);
  useEffect(() => {
    const support = pushSupport();
    if (support !== 'app') {
      setState({ support, granted: permission() === 'granted', blocked: permission() === 'denied' });
      return;
    }
    // LP-134 / LP-186: the app answers for itself; an Android build without Firebase waits for an update.
    void nativePushStatus()
      .then(({ configured, permission: answer }) =>
        setState(configured ? { support, granted: answer === 'granted', blocked: answer === 'denied' } : { support: 'native', granted: false, blocked: false }),
      )
      .catch(() => setState({ support: 'native', granted: false, blocked: false }));
  }, []);
  return state;
}

/**
 * Mounted once by the app shell: keeps this device's subscription current, keeps the icon
 * badge in step with Activity, and shows the offer when another component asks for it.
 */
export function NotificationsBridge({
  access,
}: {
  access: PortalState['access'];
}) {
  const enabled = pushAccess(access);
  const config = useApi<NotificationsConfig>(
    enabled ? '/notifications/config' : null,
  );
  const available = !!config.data?.available;
  // LP-156: new Activity arrives over the live connection (app-shell re-reads it); with that up
  // the count is only checked every 5 minutes, as a safety net.
  const liveUp = useLiveConnected();
  const unseen = useApi<{ count: number; badge?: number }>(available ? UNSEEN_KEY : null, {
    revalidateOnFocus: true,
    refreshInterval: liveUp ? 300_000 : 60_000,
  });
  // The number Messages shows; the shell keeps it current, this only reads it.
  const unread = useApi<{ count: number }>(available && access.messages ? '/messages/unread' : null);
  const publicKey = config.data?.publicKey;

  const native = nativePushReady(config.data);
  useEffect(() => {
    if (publicKey) void resyncSubscription(publicKey).catch(() => undefined);
  }, [publicKey]);
  // LP-134 / LP-186: the app re-sends its token on start and whenever Firebase or Apple replaces it.
  useEffect(() => {
    if (!native) return;
    void resyncNativePush().catch(() => undefined);
    return onNativePushToken();
  }, [native]);
  useEffect(() => {
    // The app icon counts unread messages too; the bell does not (they have their own number).
    // LP-376: a message refreshes that number, not the bell's, so the two are added here.
    if (unseen.data) setBadge(unread.data ? unseen.data.count + unread.data.count : (unseen.data.badge ?? unseen.data.count));
  }, [unseen.data, unread.data]);

  return available ? <NotificationOffer /> : null;
}

function NotificationOffer() {
  const [open, setOpen] = useState(false);
  const prefs = useApi<NotificationPreferences>('/notifications/preferences');
  const config = useApi<NotificationsConfig>('/notifications/config');
  const support = useSupport();

  useEffect(() => {
    const onOffer = () => {
      const data = prefs.data;
      if (!data || !support || support.support === 'unsupported') return;
      if (
        data.offerHiddenUntil &&
        Date.parse(data.offerHiddenUntil) > Date.now()
      )
        return;
      if (data.enabled && support.granted) return;
      if (support.blocked) return;
      setOpen(true);
    };
    window.addEventListener(OFFER_EVENT, onOffer);
    return () => window.removeEventListener(OFFER_EVENT, onOffer);
  }, [prefs.data, support]);

  const dismiss = useCallback(() => {
    setOpen(false);
    void api
      .post<NotificationPreferences>('/notifications/offer/dismiss')
      .then((next) => prefs.mutate(next, { revalidate: false }))
      .catch(() => undefined);
  }, [prefs]);

  // LP-70: an app without the push plugin waits for an update; the Android and iPhone apps ask here.
  if (!open || !support || support.support === 'native') return null;
  if (support.support === 'app' && !nativePushReady(config.data)) return null;
  return (
    <Modal open title="Get notified" onClose={dismiss}>
      {support.support === 'ios-tab' ? (
        <AddToHomeScreen />
      ) : (
        <EnableButton
          app={support.support === 'app'}
          onDone={() => {
            setOpen(false);
            void prefs.mutate();
          }}
        />
      )}
    </Modal>
  );
}

function AddToHomeScreen() {
  return (
    <div className="space-y-3 text-sm">
      <p>
        On iPhone, notifications only work from the {APP_NAME} app on your Home
        Screen.
      </p>
      <ol className="space-y-2 text-ink-muted">
        <li className="flex items-center gap-2">
          <span>1.</span> Tap <Share size={16} aria-label="Share" /> in Safari’s
          toolbar.
        </li>
        <li className="flex items-center gap-2">
          <span>2.</span> Choose <SquarePlus size={16} aria-hidden /> Add to
          Home Screen.
        </li>
        <li>
          3. Open {APP_NAME} from your Home Screen and turn notifications on
          there.
        </li>
      </ol>
    </div>
  );
}

/** The only place the permission prompt can appear, and only from this button's tap. */
function EnableButton({ onDone, app = false }: { onDone: () => void; app?: boolean }) {
  const [state, setState] = useState<'idle' | 'pending' | 'denied' | 'error'>(
    'idle',
  );
  return (
    <div className="space-y-3 text-sm">
      <p>
        Hear about friend requests, comments and likes on your posts.
        Notifications show names and what happened — never your food, weight or
        money.
      </p>
      {state === 'denied' && <BlockedHelp app={app} />}
      {state === 'error' && (
        <ErrorNote message="Notifications could not be turned on. Try again in a moment." />
      )}
      <button
        type="button"
        className="btn-primary w-full justify-center"
        disabled={state === 'pending'}
        onClick={() => {
          setState('pending');
          (app ? enableNativePush() : enablePush())
            .then((result) => {
              if (result === 'granted') onDone();
              else setState(result === 'denied' ? 'denied' : 'idle');
            })
            .catch(() => setState('error'));
        }}
      >
        <Bell size={16} aria-hidden />
        {state === 'pending' ? 'Turning on…' : 'Turn on notifications'}
      </button>
    </div>
  );
}

function BlockedHelp({ app = false }: { app?: boolean }) {
  return (
    <p className="rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-3 py-2 text-xs text-warning">
      Notifications are blocked for {APP_NAME} on this device. Allow them in
      your device’s settings (
      {app ? `Settings › Apps › ${APP_NAME} › Notifications` : `on iPhone: Settings › Notifications › ${APP_NAME}`}
      ), then come back here.
    </p>
  );
}

/** Header bell with the unseen Activity count. */
/** Whether Activity is on for the account, and how many new things it holds (the bell's number). */
export function useActivityCount(access: PortalState['access']): { available: boolean; count: number } {
  const liveUp = useLiveConnected();
  const config = useApi<NotificationsConfig>(
    pushAccess(access) ? '/notifications/config' : null,
  );
  const unseen = useApi<{ count: number; badge?: number }>(
    config.data?.available ? UNSEEN_KEY : null,
    {
      revalidateOnFocus: true,
      refreshInterval: liveUp ? 300_000 : 60_000,
    },
  );
  return { available: !!config.data?.available, count: unseen.data?.count ?? 0 };
}

export function ActivityBell({ access }: { access: PortalState['access'] }) {
  const router = useRouter();
  const { available, count } = useActivityCount(access);
  if (!available) return null;
  return (
    // LP-73: an iOS glass button in the iPhone app, the link everywhere else.
    <NativeGlassButton
      id="activity"
      symbol="bell"
      label="Activity"
      badge={count ? (count > 99 ? '99+' : String(count)) : undefined}
      onTap={() => router.push('/activity')}
    >
      <Link
        href="/activity"
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-muted hover:text-ink"
        aria-label={count ? `Activity, ${count} new` : 'Activity'}
      >
        <Bell size={20} aria-hidden />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-info-solid px-1 text-center text-[10px] font-semibold leading-[18px] text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </Link>
    </NativeGlassButton>
  );
}

// ------------------------------------------------------------------ Settings

const TYPE_LABELS: { type: NotificationType; label: string; hint: string }[] = [
  {
    type: 'friendRequest',
    label: 'Friend requests',
    hint: 'Someone wants to connect',
  },
  {
    type: 'friendAccepted',
    label: 'Accepted requests',
    hint: 'Someone accepted your request',
  },
  { type: 'postComment', label: 'Comments', hint: 'On your posts' },
  { type: 'commentReply', label: 'Replies', hint: 'To your comments' },
  { type: 'commentMention', label: 'Tags', hint: 'Someone tagged you in a comment' },
  {
    type: 'commentLike',
    label: 'Comment likes',
    hint: 'On your comments and replies, grouped',
  },
  {
    type: 'pageInvite',
    label: 'Page invitations',
    hint: 'Someone asks you to help run a page',
  },
  {
    type: 'postLike',
    label: 'Likes',
    hint: 'On your posts, grouped so bursts stay quiet',
  },
  {
    type: 'postRepost',
    label: 'Reposts',
    hint: 'Someone put your post on their wall',
  },
  {
    type: 'message',
    label: 'Messages',
    hint: 'From friends, unless you muted that conversation',
  },
  {
    type: 'messageReaction',
    label: 'Message reactions',
    hint: 'Someone reacted to your message',
  },
  { type: 'badgeEarned', label: 'Badges', hint: 'When you earn a new badge' },
  {
    type: 'restOver',
    label: 'Rest timer',
    hint: 'When your rest between sets is over',
  },
  {
    type: 'challengeNudge',
    label: 'Challenge reminders',
    hint: 'In the evening, when a survival challenge you are still in needs today',
  },
  {
    type: 'coachReview',
    label: 'Weekly look-back',
    hint: 'When the AI coach has looked back at your week (Plus)',
  },
  {
    type: 'moneyReview',
    label: 'Today’s spending',
    hint: 'At 10 in the evening, when a payment of the day still has to be sorted',
  },
  {
    type: 'aiUsage',
    label: 'AI this month',
    hint: 'When you are on pace to run out of this month’s AI',
  },
  {
    type: 'creatorProgram',
    label: 'Creator program',
    hint: 'When your creator application is answered',
  },
  {
    type: 'tournamentEnrollmentOpen',
    label: 'Tournaments open',
    hint: 'When next month’s tournaments open, if you have joined one before',
  },
  {
    type: 'tournamentGroupAssigned',
    label: 'Tournament groups',
    hint: 'When the groups you entered are set',
  },
  {
    type: 'tournamentResultsReady',
    label: 'Tournament results',
    hint: 'When results are final',
  },
  {
    type: 'wishReminder',
    label: 'Gift days',
    hint: 'The last day to let a reserved gift go, its day, and when a day passed without it',
  },
  { type: 'wishGroupRequest', label: 'Group gift requests', hint: 'When someone asks to join a group gift you organise' },
  { type: 'wishGroupInvite', label: 'Group gift invitations', hint: 'When someone invites you to chip in' },
  { type: 'wishGroupJoined', label: 'Let into a group gift', hint: 'When the organiser lets you in' },
];

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3 rounded-xl border border-border p-4">
      <input
        type="checkbox"
        className="mt-1 h-5 w-5 shrink-0 accent-info-solid"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="block font-medium">{label}</span>
        {hint && (
          <span className="mt-1 block text-xs text-ink-muted">{hint}</span>
        )}
      </span>
    </label>
  );
}

export function NotificationSettings() {
  const config = useApi<NotificationsConfig>('/notifications/config');
  const portal = useApi<PortalState>('/portal');
  const messaging = !!portal.data?.access.messages;
  const training = !!portal.data?.access.training;
  const tournaments = !!portal.data?.access.tournaments;
  const wishlist = !!portal.data?.access.wishlist;
  const available = !!config.data?.available;
  const prefs = useApi<NotificationPreferences>(
    available ? '/notifications/preferences' : null,
  );
  const devices = useApi<PushDeviceSummary[]>(
    available ? '/notifications/devices' : null,
  );
  const support = useSupport();
  const [error, setError] = useState<string | null>(null);

  if (config.isLoading || (available && prefs.isLoading) || !support)
    return <Spinner />;
  if (!available)
    return (
      <EmptyState message="Notifications aren’t available for your account yet." />
    );
  if (prefs.error || !prefs.data)
    return (
      <ErrorNote message="Your notification settings could not be loaded." />
    );
  const data = prefs.data;
  const update = async (patch: Partial<NotificationPreferences>) => {
    setError(null);
    try {
      await prefs.mutate(
        await api.put<NotificationPreferences>(
          '/notifications/preferences',
          patch,
        ),
        { revalidate: false },
      );
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save.');
    }
  };
  const blocked = support.blocked;
  const app = support.support === 'app';
  const thisDevice = thisDeviceId();
  const onThisDevice =
    !!devices.data?.some((d) => d.id === thisDevice) && support.granted;

  return (
    <div className="space-y-4">
      {error && <ErrorNote message={error} />}
      <Panel title="This device">
        {support.support === 'native' || (app && !nativePushReady(config.data)) ? (
          <p className="text-sm text-ink-muted">
            Notifications on this phone come with an update of the app. Until
            then they arrive in the browser or Home Screen app where you turned
            them on.
          </p>
        ) : support.support === 'ios-tab' ? (
          <AddToHomeScreen />
        ) : support.support === 'unsupported' ? (
          <p className="text-sm text-ink-muted">
            This browser can’t receive notifications. Try Chrome, Edge, Firefox
            or Safari, or the {APP_NAME} app on your Home Screen.
          </p>
        ) : blocked ? (
          <BlockedHelp app={app} />
        ) : onThisDevice ? (
          <p className="text-sm text-ink-muted">
            This device receives your notifications.
          </p>
        ) : (
          <EnableButton
            app={app}
            onDone={() => {
              void prefs.mutate();
              void devices.mutate();
            }}
          />
        )}
      </Panel>

      <Panel title="What to notify me about">
        <div className="space-y-3">
          <Toggle
            label="Notifications"
            hint="Turn off to pause everything. Your choices below are kept."
            checked={data.enabled}
            onChange={(enabled) => void update({ enabled })}
          />
          {TYPE_LABELS.filter(
            ({ type }) =>
              (type !== 'message' || messaging) &&
              (type !== 'restOver' || training) &&
              (!type.startsWith('tournament') || tournaments) &&
              (!type.startsWith('wish') || wishlist),
          ).map(({ type, label, hint }) => (
            <Toggle
              key={type}
              label={label}
              hint={hint}
              checked={data.types[type]}
              disabled={!data.enabled}
              onChange={(value) =>
                void update({
                  types: { [type]: value } as NotificationPreferences['types'],
                })
              }
            />
          ))}
          <Toggle
            label="Show comment previews"
            hint="Adds the start of a comment to the notification. It can appear on your lock screen."
            checked={data.showCommentPreviews}
            disabled={!data.enabled}
            onChange={(showCommentPreviews) =>
              void update({ showCommentPreviews })
            }
          />
          {messaging && (
            <Toggle
              label="Show message previews"
              hint="Adds the start of a message to the notification. It can appear on your lock screen."
              checked={data.showMessagePreviews}
              disabled={!data.enabled}
              onChange={(showMessagePreviews) =>
                void update({ showMessagePreviews })
              }
            />
          )}
        </div>
      </Panel>

      <Panel
        title="Devices"
        description="Each signed-in device you turned notifications on for."
      >
        {!devices.data?.length ? (
          <p className="text-sm text-ink-muted">No devices yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {devices.data.map((device) => (
              <li
                key={device.id}
                className="flex items-center justify-between gap-3 py-3"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {device.label}
                    {device.id === thisDevice && (
                      <span className="ml-2 text-xs text-ink-faint">
                        This device
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-ink-faint">
                    Added{' '}
                    {new Date(device.createdAt).toLocaleDateString(undefined, {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn-ghost shrink-0"
                  onClick={() =>
                    void api
                      .delete(`/notifications/devices/${device.id}`)
                      .then(() => devices.mutate())
                      .catch(() => setError('Could not remove that device.'))
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ Activity

function activityText(item: ActivityItem): string {
  const names = item.actors.map((a) => a.displayName);
  const who =
    item.othersCount > 0
      ? `${names.join(', ')} and ${item.othersCount} other${item.othersCount === 1 ? '' : 's'}`
      : names.length > 1
        ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
        : (names[0] ?? 'Someone');
  const post = item.postTitle ? `“${item.postTitle}”` : 'your post';
  switch (item.type) {
    case 'friendRequest':
      return `${who} sent you a friend request`;
    case 'friendAccepted':
      return `${who} accepted your friend request`;
    case 'postComment':
      return `${who} commented on ${post}`;
    case 'commentReply':
      return `${who} replied to your comment`;
    case 'commentMention':
      return `${who} tagged you in a comment`;
    case 'commentLike':
      return `${who} liked your comment`;
    case 'pageInvite':
      return `${who} invited you to help run a page`;
    case 'postLike':
      return `${who} liked ${post}`;
    case 'postRepost':
      return `${who} reposted ${post}`;
    case 'message':
      return `${who} sent you a message`;
    case 'messageReaction':
      return `${who} reacted to your message`;
    case 'badgeEarned':
      return badgeEarnedText(item.badgeId ?? '', item.badgeTier).body;
    case 'restOver':
      return 'Your rest is over';
    case 'aiUsage':
      return 'AI this month';
    case 'coachReview':
      return 'Your weekly look-back is ready';
    case 'moneyReview':
      return 'Today’s spending is ready to check';
    case 'challengeNudge':
      return 'Today isn’t done yet in your challenge';
    case 'creatorProgram':
      return 'Your creator application was answered';
    case 'tournamentEnrollmentOpen':
      return 'Next month’s tournaments are open';
    case 'tournamentGroupAssigned':
      return 'Your tournament groups are set';
    case 'tournamentResultsReady':
      return 'Tournament results are in';
    case 'wishReminder':
      return 'A gift you reserved has a day coming up';
    case 'wishGroupRequest':
      return `${who} asked to join your group gift`;
    case 'wishGroupInvite':
      return `${who} invited you to chip in on a group gift`;
    case 'wishGroupJoined':
      return `${who} let you into the group gift`;
  }
}

export function ActivityList() {
  const [pages, setPages] = useState<ActivityPage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const first = useApi<ActivityPage>('/notifications/activity');
  const unseen = useApi<{ count: number; badge?: number }>(UNSEEN_KEY);
  // LP-458: a friend request still waiting is answered on its row; the waiting list says which are.
  const asks = pages.some((page) => page.items.some((item) => item.type === 'friendRequest'));
  const incoming = useSocialApi<PeoplePage>(asks ? '/social/connections?kind=incoming' : null);
  const waiting = new Set(incoming.data?.people.map((person) => person.userId) ?? []);

  // Opening Activity marks everything seen and clears the badge (US5).
  useEffect(() => {
    if (!first.data) return;
    setPages([first.data]);
    setLoading(false);
    void api
      .post<{ count: number; badge?: number }>('/notifications/activity/seen')
      .then((next) => {
        setBadge(next.badge ?? next.count);
        void unseen.mutate(next, { revalidate: false });
      })
      .catch(() => undefined);
    // Runs once per loaded first page; `unseen.mutate` is stable.
  }, [first.data]);

  if (first.error) return <ErrorNote message="Activity could not be loaded." />;
  if (loading) return <Spinner />;
  const items = pages.flatMap((page, index) =>
    page.items.map((item) => ({ item, key: `${index}:${item.id}` })),
  );
  const next = pages[pages.length - 1]?.nextBefore;
  if (!items.length)
    return (
      <EmptyState message="Nothing yet. Friend requests, comments and likes show up here." />
    );
  return (
    <div className="space-y-2">
      {error && <ErrorNote message={error} />}
      <ul className="card divide-y divide-border">
        {items.map(({ item, key }) => (
          <li key={key}>
            <Link
              href={item.url}
              className="flex items-start gap-3 px-5 py-4 hover:bg-surface-raised"
            >
              <span role="img"
                className={
                  item.unseen
                    ? 'mt-2 h-2 w-2 shrink-0 rounded-full bg-info-solid'
                    : 'mt-2 h-2 w-2 shrink-0'
                }
                aria-label={item.unseen ? 'New' : undefined}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm">{activityText(item)}</span>
                <span className="text-xs text-ink-faint">
                  {postTimeLabel(item.createdAt)}
                </span>
              </span>
            </Link>
            {item.type === 'friendRequest' && item.actors.length === 1 && item.othersCount === 0 && (
              <FriendRequestAnswer actor={item.actors[0]} waiting={waiting.has(item.actors[0].userId)} />
            )}
          </li>
        ))}
      </ul>
      {next && (
        <button
          type="button"
          className="btn-ghost w-full justify-center"
          onClick={() =>
            void api
              .get<ActivityPage>(
                `/notifications/activity?before=${encodeURIComponent(next)}`,
              )
              .then((page) => setPages((current) => [...current, page]))
              .catch(() => setError('Older activity could not be loaded.'))
          }
        >
          Older activity
        </button>
      )}
    </div>
  );
}

/**
 * LP-458: accept or decline a friend request on its notification, while it is still waiting. The
 * answer stays on the row ("You're friends now") after the request leaves the waiting list.
 */
function FriendRequestAnswer({ actor, waiting }: { actor: { userId: string; displayName: string }; waiting: boolean }) {
  const [answer, setAnswer] = useState<'accept' | 'decline' | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (answer)
    return (
      <p className="-mt-2 px-5 pb-4 pl-10 text-xs text-ink-muted" role="status">
        {answer === 'accept' ? `You and ${actor.displayName} are friends now.` : 'Request declined.'}
      </p>
    );
  if (!waiting) return null;
  const send = (action: 'accept' | 'decline') => {
    setPending(true);
    setError(null);
    api
      .put(`/social/connections/${actor.userId}`, { action })
      .then(async () => {
        setAnswer(action);
        // Loaded here, not at the top: badges.ts hooks itself into every write when imported.
        if (action === 'accept') void import('../lib/badges').then(({ checkBadges }) => checkBadges());
        await revalidate('/social');
      })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'That did not work. Try again.'))
      .finally(() => setPending(false));
  };
  return (
    <div className="-mt-2 px-5 pb-4 pl-10">
      <div className="flex gap-2">
        <button type="button" className="btn-primary h-9 rounded-full px-4 py-0 text-sm" disabled={pending} onClick={() => send('accept')}>
          Accept
        </button>
        <button type="button" className="btn-ghost h-9 rounded-full px-4 py-0 text-sm" disabled={pending} onClick={() => send('decline')}>
          Decline
        </button>
      </div>
      {error && (
        <div className="mt-2" role="alert">
          <ErrorNote message={error} />
        </div>
      )}
    </div>
  );
}

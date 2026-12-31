'use client';

import { Avatar } from './avatar';
import clsx from 'clsx';
import { mutate } from '../lib/mutate';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { setScreenNav } from '../lib/screen-nav';
import { usePathname, useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ArrowLeft, Bell, BellOff, ChevronDown, Forward, ImagePlus, Loader2, MessageCircle, Reply, Send, Trophy, Users, X } from 'lucide-react';
import { type CommentMention, type ChatPerson,
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGE_MEDIA,
  MAX_VIDEO_SECONDS,
  MEDIA_LIMITS,
  type ChatMessage,
  type ChatReplyQuote,
  type PostMedia,
  type ConversationView,
  type FoodPost,
  type InboxEntry,
  type MessagesPage,
  type PortalState,
  type SharedPostCard,
  type SocialPerson,
  type SyncResult,
  DEFAULT_QUICK_REACTION,
} from '@life-portal/shared-types';
import { editTagged, hasVideo, mentionBeingTyped, mentionMatches, mentionParts, messagePreview, placeTag, seenLabel, timeSeparators, trimTagged, type PlacedTag } from '@life-portal/shared-domain';
import { TagOffer, TagTint, usernameHint, type TagChoice } from './tag-box';
import { api, ApiError } from '../lib/api';
import { prepareImage, prepareLibraryVideo, uploadMedia, type PreparedMedia } from '../lib/media';
import { keptCopyNow, loadKeptCopy, revalidate, useApi } from '../lib/hooks';
import { shownThisSession } from '../lib/chat-memory';
import { getWithOfflineCopy } from '../lib/offline/reads';
import { useIsDesktop, useWheelSideways } from '../lib/desk';
import { DropOverlay, useFileDrop } from '../lib/file-drop';
import { useLiveConnected, useLiveEvents } from '../lib/live';
import { typingIn, useIsOnline, useIsTyping } from '../lib/presence';
import { OwnWallpaper } from './portal-wallpaper';
import { useKeyboardFrame } from '../lib/keyboard-frame';
import { OlderMessages, useChatScroll } from '../lib/chat-scroll';
import { postTimeLabel } from '../lib/post-time';
import { useSocialApi } from '../lib/social-hooks';
import { actingPageId } from '../lib/identity';
import { useAuth } from '../lib/auth-context';
import { pastedImages } from '../lib/pasted-files';
import { ChatPhotoViewer } from './chat-photo-viewer';
import { MessageActions, REVEAL_PX, ReactionBadge, reactionPeople, useLongPress, useRevealTimes } from './message-actions';
import { ByPersonMark, PageMark } from './identity-switcher';
import { EmptyState, ErrorNote, Modal, Spinner } from './ui';
import { AiChatRow } from './ai-chat';
import { GroupAvatar, GroupSheet, NewGroupSheet } from './groups';
import { ChallengeCard, GroupChallenges } from './challenges';
import { ChatOptions } from './chat-options';
import { clearNativeNotification } from '../lib/native-push';
import { NativeGlassButton } from './native-glass-button';
import { CHAT_GLASS_BUTTON } from '../lib/chat-chrome';

// A post in a chat is drawn by the feed's own card. Loaded when first needed, which also keeps the
// feed's modules (which import this file) out of a cycle at load time.
const EmbeddedPost = dynamic(() => import('./posts').then((m) => ({ default: (props: { post: FoodPost }) => <m.PostCard post={props.post} embedded /> })), {
  loading: () => <div className="h-40 w-[min(22rem,80vw)] animate-pulse rounded-2xl bg-ink/5" />,
});

/** While a conversation is on screen and the app is visible (research R1). */
const SYNC_MS = 3000;
const INBOX_MS = 15000;
/** While the live socket is up (`lib/live.ts`): a slow check in case an event was missed. */
const LIVE_SAFETY_MS = 60_000;
/**
 * An open chat with the socket up: events bring new messages at once; this keeps "viewing" fresh
 * (a sync within 15 s, `isViewing`), so no notification is sent for a chat on screen.
 */
const LIVE_SYNC_MS = 10_000;
const UNREAD_KEY = '/messages/unread';
const INBOX_KEY = '/messages/conversations';

export function messagingAvailable(
  access: PortalState['access'] | undefined,
): boolean {
  return !!access?.messages && !!access.social;
}

/** Opens (or finds) the one conversation with a friend and returns its id. */
export async function openConversation(userId: string): Promise<string> {
  return (await api.post<{ id: string }>('/messages/conversations', { userId }))
    .id;
}

export function errorText(caught: unknown, fallback: string): string {
  return caught instanceof ApiError ? caught.message : fallback;
}

/** How many conversations have unread messages, for the Messages tab's badge. */
export function useUnreadMessages(access: PortalState['access']): number {
  const live = useLiveConnected();
  const unread = useApi<{ count: number }>(
    messagingAvailable(access) ? UNREAD_KEY : null,
    {
      revalidateOnFocus: true,
      // With the live socket up a new message refreshes it at once; this is only a safety net.
      refreshInterval: live ? LIVE_SAFETY_MS : INBOX_MS,
    },
  );
  return messagingAvailable(access) ? (unread.data?.count ?? 0) : 0;
}

export { Avatar };

// ------------------------------------------------------------------ Inbox

// LP-156: names and photos only; a friend's widgets cost most of the answer.
export const FRIENDS_KEY = '/social/connections?kind=friends&skip=0&widgets=none';

/**
 * The Messages tab. LP-265: at desktop width it is a column of chats down the left (beside the
 * rail), with the open chat to its right; `pane` is that column drawn beside an open chat.
 */
export function Inbox({ pane = false }: { pane?: boolean }) {
  const pathname = usePathname();
  const live = useLiveConnected();
  // LP-376: the column beside an open chat is in a phone's tree too, hidden: there it reads nothing.
  const desktop = useIsDesktop();
  const on = !pane || desktop;
  const inbox = useApi<InboxEntry[]>(on ? '/messages/conversations' : null, {
    revalidateOnFocus: true,
    refreshInterval: live ? LIVE_SAFETY_MS : INBOX_MS,
  });
  // Spec 040: a page has followers, not friends, so there is nobody to offer.
  const asPage = !!actingPageId();
  const friends = useSocialApi<{ people: SocialPerson[] }>(asPage || !on ? null : FRIENDS_KEY);
  const hasFriends = !!friends.data?.people.length;
  // Spec 057: group chats, where the groups switch is on.
  const portal = useApi<PortalState>('/portal');
  const groupsOn = !!portal.data?.access.groups && !actingPageId();
  const [newGroup, setNewGroup] = useState(false);
  return (
    <div className={clsx('mx-auto max-w-2xl', DESK_INBOX)}>
      {pane ? <h2 className="sr-only">Messages</h2> : <h1 className="sr-only">Messages</h1>}
      <p className="hidden px-2 pb-4 text-xl font-bold text-ink desk:block">Messages</p>
      {/* Your wallpaper, behind every tab (owner, 2026-12-02): one picture shared with Home, so
          moving between tabs never has to draw it again. */}
      <OwnWallpaper enabled={!pane} />
      {/* The friends row sits on the picture itself; the list starts the glass (owner, 2026-12-02). */}
      <FriendBalloons
        people={friends.data?.people}
        // LP-295: a page never fetches friends, so "no data yet" must not read as loading.
        loading={!asPage && !friends.data && !friends.error}
        onNewGroup={groupsOn && hasFriends ? () => setNewGroup(true) : undefined}
      />
      <div className="wallpaper-glass">
        {groupsOn && <NewGroupSheet open={newGroup} onClose={() => setNewGroup(false)} friends={friends.data?.people ?? []} />}
        <AiChatRow />
        {inbox.isLoading ? (
          <Spinner />
        ) : inbox.error ? (
          <ErrorNote message="Your messages could not be loaded." />
        ) : !inbox.data?.length ? (
          hasFriends ? (
            <p className="px-1 py-6 text-center text-sm text-ink-muted">
              Tap a friend above to start a conversation.
            </p>
          ) : asPage ? (
            // LP-300: a page has no friends to add; people write to it (`canMessage()`, spec 040).
            <EmptyState message="No messages yet. When someone writes to your page, the conversation shows up here." />
          ) : (
            <EmptyState
              message="No messages yet. Add a friend, then tap them here to start a conversation."
              action={
                <Link href="/search" className="btn">
                  Find people
                </Link>
              }
            />
          )
        ) : (
          <ul className="-mx-2" aria-label="Conversations">
            {inbox.data.map((entry) => (
              <li key={entry.id}>
                <Link
                  href={`/messages/${entry.id}`}
                  aria-current={pathname === `/messages/${entry.id}` ? 'page' : undefined}
                  className={clsx('flex items-center gap-3 rounded-xl px-2 py-2 active:bg-surface-raised hover:bg-surface-raised', pathname === `/messages/${entry.id}` && 'bg-surface-raised')}
                >
                  {entry.group ? (
                    <GroupAvatar emoji={entry.group.emoji} />
                  ) : (
                    <span className="relative shrink-0">
                      <Avatar name={entry.other.displayName} url={entry.other.avatarUrl} size={52} />
                      <OnlineDot userId={entry.other.userId} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span
                      className={clsx(
                        'block truncate',
                        entry.unread ? 'font-semibold' : 'font-medium',
                      )}
                    >
                      {entry.other.displayName}
                      {entry.other.isPage && <PageMark className="ml-1.5" ai={entry.other.aiManaged} />}
                    </span>
                    <span
                      className={clsx(
                        'block truncate text-sm',
                        entry.unread ? 'text-ink' : 'text-ink-muted',
                      )}
                    >
                      {entry.preview} · {postTimeLabel(entry.lastMessageAt)}
                    </span>
                  </span>
                  {entry.unread > 0 && (
                    <span role="img"
                      className="min-w-[22px] rounded-full bg-info-solid px-1.5 text-center text-xs font-semibold leading-[22px] text-white"
                      aria-label={`${entry.unread} unread`}
                    >
                      {entry.unread >= 99 ? '99+' : entry.unread}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!pane && (
        <div className={clsx('hidden flex-col items-center justify-center gap-3 text-center desk:flex', DESK_CHAT_AREA)}>
          <span className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-ink/80 text-ink">
            <MessageCircle size={36} strokeWidth={1.6} aria-hidden />
          </span>
          <p className="text-xl font-semibold text-ink">Your messages</p>
          <p className="max-w-xs text-sm text-ink-muted">Choose a chat on the left, or tap a friend at the top to start one.</p>
        </div>
      )}
    </div>
  );
}

/**
 * LP-265: the desktop's two message columns. The chats sit beside the rail (76 px, 244 px from
 * 1280 px), 360 px wide; a chat, or the empty state, takes the rest. Fixed, like the chat's own
 * frame (`lib/keyboard-frame.ts`), so neither scrolls the window.
 */
const DESK_INBOX = 'desk-glass desk:fixed desk:inset-y-0 desk:left-[248px] desk:z-30 desk:mx-0 desk:w-[320px] wide:w-[360px] desk:max-w-none desk:overflow-y-auto desk:overflow-x-hidden desk:border-r desk:border-border desk:bg-surface desk:px-3 desk:pt-7 wide:left-[300px]';
const DESK_CHAT_AREA = 'desk:fixed desk:z-10 desk:inset-y-0 desk:right-0 desk:left-[568px] wide:left-[660px]';
/** On a desktop the chat itself is see-through; its background is `DeskChatBackdrop`, beside it. */
export const DESK_CHAT_FRAME = 'desk:!left-[568px] desk:max-w-none desk:bg-transparent desk:px-8 wide:!left-[660px]';

/**
 * LP-265: an open chat's background on a desktop, its own layer under the chat (owner,
 * 2026-12-07): opening a chat fades it in while the chat slides in see-through over it, and
 * switching chats keeps it exactly as it is while only the chat changes ("Screen slides" in
 * global.css). With a wallpaper it lets the picture through a little.
 */
export function DeskChatBackdrop() {
  return <div aria-hidden className="desk-chat-backdrop pointer-events-none fixed inset-y-0 left-[568px] right-0 hidden bg-surface desk:block wide:left-[660px]" />;
}

/**
 * Friends as a row of round avatars, the way Instagram's inbox starts. Tapping one opens (or
 * creates) the conversation. Each balloon is a fixed slot, so stories can later add a ring
 * around it without changing the layout.
 *
 * The row scrolls sideways, so a swipe that starts on it belongs to it, not to the tab pager.
 */
function FriendBalloons({
  people,
  loading,
  onNewGroup,
}: {
  people?: SocialPerson[];
  loading: boolean;
  /** Spec 057: "New group" is the first balloon (owner, 2026-12-04). */
  onNewGroup?: () => void;
}) {
  const router = useRouter();
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // LP-265: no scrollbar on a desktop either; the mouse wheel moves the row sideways. Hooks
  // before the early return below: after it, an account with no friends crashed the app.
  const strip = useWheelSideways();
  if (!loading && !people?.length) return null;
  const open = async (person: SocialPerson) => {
    if (opening) return;
    setOpening(person.userId);
    setError(null);
    try {
      router.push(`/messages/${await openConversation(person.userId)}`);
    } catch (caught) {
      setError(errorText(caught, 'That conversation could not be opened.'));
      setOpening(null);
    }
  };
  return (
    <div className="-mt-1 desk:mb-2 desk:mt-0">
      <ul
        ref={strip}
        className="no-scrollbar -mx-gutter flex gap-3 overflow-x-auto px-gutter pb-3 pt-1"
        aria-label="Friends"
      >
        {loading
          ? [0, 1, 2, 3, 4].map((index) => (
              <li
                key={index}
                className="flex w-16 shrink-0 flex-col items-center gap-1.5"
                aria-hidden
              >
                <span className="h-16 w-16 animate-pulse rounded-full bg-surface-raised" />
                <span className="h-2.5 w-10 animate-pulse rounded bg-surface-raised" />
              </li>
            ))
          : [
              onNewGroup && (
                <li key="new-group" className="shrink-0">
                  <button type="button" className="flex w-16 flex-col items-center gap-1.5" onClick={onNewGroup}>
                    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-surface-raised text-accent shadow-sm ring-1 ring-border/60" aria-hidden>
                      <Users size={26} />
                    </span>
                    <span className="max-w-full truncate rounded-full bg-surface-raised/90 px-1.5 text-center text-xs font-medium text-ink">New group</span>
                  </button>
                </li>
              ),
              ...(people ?? []).map((person) => (
              <li key={person.userId} className="shrink-0">
                <button
                  type="button"
                  className={clsx(
                    'flex w-16 flex-col items-center gap-1.5',
                    opening === person.userId && 'opacity-60',
                  )}
                  aria-label={`Message ${person.displayName}`}
                  disabled={!!opening}
                  onClick={() => void open(person)}
                >
                  {/* Solid behind the initials' tint, so a balloon reads over a wallpaper too (owner,
                      2026-12-02); the name gets a solid pill for the same reason. */}
                  <span className="rounded-full bg-surface-raised shadow-sm ring-1 ring-border/60">
                    <Avatar name={person.displayName} url={person.avatarUrl} size={64} />
                  </span>
                  <span className="max-w-full truncate rounded-full bg-surface-raised/90 px-1.5 text-center text-xs font-medium text-ink">
                    {person.displayName.split(/\s+/)[0]}
                  </span>
                </button>
              </li>
              )),
            ]}
      </ul>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

// ------------------------------------------------------------------ Conversation

/** A message being sent from this device, before the server has it. */
interface Pending {
  requestId: string;
  /** `media` (LP-84): prepared on the phone; `uploaded` keeps the ids so a retry does not upload again. */
  body: { text: string } | { postId: string } | { media: PreparedMedia[]; text?: string; uploaded?: string[] };
  /** LP-488: the message it answers. */
  replyToId?: string;
  /** LP-548: where the group's members are tagged in the text. */
  tags?: PlacedTag[];
  status: 'sending' | 'failed';
  /** LP-509: how much of its photos and videos is up, 0 to 1; only while they are going up. */
  progress?: number;
  error?: string;
  createdAt: string;
}

function separatorLabel(at: string): string {
  const date = new Date(at);
  const today = new Date();
  const time = date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (date.toDateString() === today.toDateString()) return time;
  const sameYear = date.getFullYear() === today.getFullYear();
  return `${date.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })}, ${time}`;
}


/** LP-264: a message with your reaction set (or taken off), before the server answers. */
function withMyReaction(message: ChatMessage, myId: string, emoji: string | null): ChatMessage {
  const others = (message.reactions ?? []).map((r) => ({ ...r, userIds: r.userIds.filter((u) => u !== myId) })).filter((r) => r.userIds.length);
  const reactions = emoji
    ? others.some((r) => r.emoji === emoji)
      ? others.map((r) => (r.emoji === emoji ? { ...r, userIds: [...r.userIds, myId] } : r))
      : [...others, { emoji, userIds: [myId] }]
    : others;
  const { myReaction: _old, reactions: _list, ...rest } = message;
  return { ...rest, ...(reactions.length ? { reactions } : {}), ...(emoji ? { myReaction: emoji } : {}) };
}

function mergeMessages(
  current: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

/**
 * A chat's layout before its first answer: the header, an empty list and the message box where
 * they will be, so opening a chat never shows a loading screen.
 */
function ConversationSkeleton({ frame }: { frame: ReturnType<typeof useKeyboardFrame> }) {
  return (
    <div data-kb-frame className={clsx('relative mx-auto flex max-w-2xl flex-col overflow-hidden bg-surface px-gutter', DESK_CHAT_FRAME)} style={frame.style} aria-busy="true">
      <div className="chat-header pointer-events-none absolute inset-x-0 top-0 z-30">
        <div aria-hidden className="chat-header-veil absolute inset-0" />
        <div className="pointer-events-auto relative flex items-center gap-2 px-3 pb-3 pt-[var(--chat-top)]">
          <Link href="/messages" className={clsx(CHAT_GLASS_BUTTON, 'desk:hidden')} aria-label="Back to messages" data-nav="back">
            <ArrowLeft size={20} />
          </Link>
          <span className="chat-glass flex h-11 items-center gap-2.5 rounded-full py-1 pl-1 pr-4">
            <span className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-ink/10" />
            <span className="h-4 w-24 animate-pulse rounded bg-ink/10" />
          </span>
        </div>
      </div>
      <div className="min-h-0 flex-1" />
      <div className={clsx('-mx-gutter shrink-0 border-t border-border bg-surface px-gutter pt-3', frame.keyboard ? 'pb-3' : 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]')}>
        <div className="h-10 rounded-full bg-ink/10" />
      </div>
    </div>
  );
}

export function Conversation({ id }: { id: string }) {
  // LP-110: always a fixed box the size of what is visible, like the post composer; the
  // keyboard only makes it shorter (lib/keyboard-frame.ts).
  const frame = useKeyboardFrame();
  const frameList = useRef<HTMLDivElement>(null);
  // LP-107: kept as the distance from the newest message, across the keyboard and older pages.
  const { atBottom, toBottom, hold } = useChatScroll(frameList);
  const view = useApi<ConversationView>(`/messages/conversations/${id}`);
  const firstPage = `/messages/conversations/${id}/messages`;
  // Drawn at once from this session's or the phone's copy; the fresh page replaces it.
  const [early] = useState(() => shownThisSession.get(id) ?? keptCopyNow<MessagesPage>(firstPage));
  const [messages, setMessages] = useState<ChatMessage[] | null>(early?.messages ?? null);
  const [nextBefore, setNextBefore] = useState<string | undefined>(early?.nextBefore);
  const [pending, setPending] = useState<Pending[]>([]);
  const [otherLastReadAt, setOtherLastReadAt] = useState<string | undefined>();
  // LP-266: when the other phone had the chat (Delivered), and what a double tap sends.
  const [otherDeliveredAt, setOtherDeliveredAt] = useState<string | undefined>();
  const [quickReaction, setQuickReaction] = useState<string>(DEFAULT_QUICK_REACTION);
  const [options, setOptions] = useState<HTMLElement | null>(null);
  const header = useRef<HTMLDivElement>(null);
  // Spec 057: in a group, each other member's read time ("Seen by 3").
  const [otherReads, setOtherReads] = useState<string[]>([]);
  const [groupOpen, setGroupOpen] = useState(false);
  // Spec 057: duels, in a direct chat with a friend (where groups are on).
  const [duelsOpen, setDuelsOpen] = useState(false);
  const router = useRouter();
  const chatPortal = useApi<PortalState>('/portal');
  const groupFriends = useSocialApi<{ people: SocialPerson[] }>(groupOpen ? FRIENDS_KEY : null);
  const [canSend, setCanSend] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unsendId, setUnsendId] = useState<string | null>(null);
  const [forwarding, setForwarding] = useState<string | null>(null);
  // LP-264: the long-pressed message and where it was on screen.
  const [actions, setActions] = useState<{ message: ChatMessage; rect: DOMRect } | null>(null);
  const closeActions = useCallback(() => setActions(null), []);
  const { user } = useAuth();
  const myId = actingPageId() ?? user?.id;
  // LP-488: the message being answered, from its menu or by swiping it to the right.
  const [replying, setReplying] = useState<ChatMessage | null>(null);
  // LP-495: a message's photos on the whole screen, from one of them.
  const [viewing, setViewing] = useState<{ message: ChatMessage; index: number; from?: DOMRect } | null>(null);
  const shownMessages = useRef(messages);
  shownMessages.current = messages;
  const replyTo = useCallback((messageId: string) => {
    const found = shownMessages.current?.find((each) => each.id === messageId);
    if (found && found.kind !== 'unsent' && found.kind !== 'event') setReplying(found);
  }, []);
  useRevealTimes(frameList, !!view.data && messages !== null, canSend ? replyTo : undefined);
  // LP-264: your reaction, shown at once and corrected by the server's answer.
  const react = (messageId: string, emoji: string | null) => {
    setMessages((current) => (current ?? []).map((m) => (m.id === messageId && myId ? withMyReaction(m, myId, emoji) : m)));
    const path = `/messages/conversations/${id}/messages/${messageId}/reaction`;
    const request = emoji ? api.put<ChatMessage>(path, { emoji }) : api.delete(path);
    void request
      .then((stored) => {
        if (stored && typeof stored === 'object' && 'id' in stored) setMessages((current) => mergeMessages(current ?? [], [stored as ChatMessage]));
      })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'The reaction could not be sent.'));
  };
  const since = useRef<string | undefined>(undefined);
  const latest = useRef<string | undefined>(undefined);
  const stickToBottom = useRef(true);
  const unread = useApi<{ count: number }>(UNREAD_KEY);
  // Held in a ref so the polling callback (and its timer) is not rebuilt on every render.
  const synced = useRef(false);
  const refreshUnread = useRef(unread.mutate);
  refreshUnread.current = unread.mutate;

  useEffect(() => {
    if (view.data) {
      setOtherLastReadAt(view.data.otherLastReadAt);
      setOtherDeliveredAt(view.data.otherDeliveredAt);
      setQuickReaction(view.data.quickReaction ?? DEFAULT_QUICK_REACTION);
      setOtherReads(view.data.otherReads ?? []);
      setCanSend(view.data.canSend);
    }
  }, [view.data]);

  // Leaving the chat: the Messages list reads again (its last line and order may have changed).
  useEffect(() => () => void revalidate(INBOX_KEY), [id]);

  // First page, newest 30.
  useEffect(() => {
    let cancelled = false;
    let fresh = false;
    // The phone's copy, while the network answers (only if nothing is shown yet).
    if (!early)
      void loadKeptCopy<MessagesPage>(firstPage).then((page) => {
        if (cancelled || fresh || !page) return;
        setMessages((current) => current ?? page.messages);
        setNextBefore((current) => current ?? page.nextBefore);
      });
    // LP-137: through the kept copy, so a chat opened before opens offline in the app.
    getWithOfflineCopy<MessagesPage>(firstPage)
      .then((page) => {
        if (cancelled) return;
        fresh = true;
        stickToBottom.current = true;
        setMessages((current) => mergeMessages(page.messages, (current ?? []).filter((message) => message.id > (page.messages[page.messages.length - 1]?.id ?? ''))));
        setNextBefore(page.nextBefore);
      })
      .catch(
        (caught) =>
          !cancelled &&
          setError(errorText(caught, 'Messages could not be loaded.')),
      );
    return () => {
      cancelled = true;
    };
  }, [id, early, firstPage]);

  useEffect(() => {
    latest.current = messages?.[messages.length - 1]?.id ?? latest.current;
    // The newest 30 are what the next opening draws first.
    if (messages) shownThisSession.set(id, { messages: messages.slice(-30), ...(messages.length > 30 ? { nextBefore: messages[messages.length - 30].id } : nextBefore ? { nextBefore } : {}) });
  }, [messages, id, nextBefore]);

  const sync = useCallback(async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const result = await api.post<SyncResult>(
        `/messages/conversations/${id}/sync`,
        {
          ...(latest.current ? { after: latest.current } : {}),
          ...(since.current ? { since: since.current } : {}),
        },
      );
      since.current = result.serverTime;
      // LP-134: read here, so its notification on the phone goes too.
      clearNativeNotification(`message:${id}`);
      stickToBottom.current = atBottom();
      setOtherLastReadAt(result.otherLastReadAt);
      if (result.otherDeliveredAt) setOtherDeliveredAt(result.otherDeliveredAt);
      if (result.quickReaction) setQuickReaction(result.quickReaction);
      if (result.otherReads) setOtherReads(result.otherReads);
      setCanSend(result.canSend);
      if (result.messages.length || result.unsentIds.length || result.reacted?.length)
        setMessages((current) => {
          // LP-264: older messages whose reactions changed are replaced as they stand now.
          const known = new Set((current ?? []).map((m) => m.id));
          const merged = mergeMessages(current ?? [], [...result.messages, ...(result.reacted ?? []).filter((m) => known.has(m.id))]);
          const unsent = new Set(result.unsentIds);
          return merged.map((m) =>
            unsent.has(m.id)
              ? {
                  id: m.id,
                  mine: m.mine,
                  kind: 'unsent',
                  createdAt: m.createdAt,
                }
              : m,
          );
        });
      if (result.messages.some((m) => m.requestId))
        setPending((list) =>
          list.filter(
            (p) => !result.messages.some((m) => m.requestId === p.requestId),
          ),
        );
      // The header count changes only on the first sync (it marks the chat read) or when
      // something arrives, so it isn't refetched on every tick.
      if (!synced.current || result.messages.length) {
        void refreshUnread.current();
        // The Messages list stays mounted behind the chat: its copy says read at once too.
        void mutate<InboxEntry[]>(
          INBOX_KEY,
          (list) => list?.map((entry) => (entry.id === id && entry.unread ? { ...entry, unread: 0 } : entry)),
          { revalidate: false },
        );
      }
      synced.current = true;
    } catch {
      // Polling failures are silent; the next tick tries again.
    }
  }, [id, atBottom]);

  // Live: this chat changed (a message, an unsend, read by the other): sync now.
  const live = useLiveConnected();
  useLiveEvents((event) => {
    if ((event.type === 'chat' && event.conversationId === id) || event.type === 'resync') void sync();
  });

  // Poll only while visible; catch up at once on return (iOS freezes background timers).
  useEffect(() => {
    if (!messages) return;
    void sync();
    const timer = window.setInterval(() => void sync(), live ? LIVE_SYNC_MS : SYNC_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // Starts once, when the first page is in; again when the live socket comes or goes.
  }, [messages === null, sync, live]);

  useLayoutEffect(() => {
    if (stickToBottom.current) toBottom();
  }, [messages, pending]);

  /** LP-509: the uploads under way, to cancel. */
  const uploads = useRef(new Map<string, AbortController>());
  const send = useCallback(
    async (item: Pending) => {
      stickToBottom.current = true;
      setPending((list) => [
        ...list.filter((p) => p.requestId !== item.requestId),
        { ...item, status: 'sending', error: undefined },
      ]);
      try {
        let body: Record<string, unknown> = { ...item.body };
        if ('media' in item.body) {
          const media = item.body;
          const uploaded = media.uploaded ?? [];
          const abort = new AbortController();
          uploads.current.set(item.requestId, abort);
          const total = media.media.reduce((sum, file) => sum + file.blob.size, 0) || 1;
          let done = 0;
          const show = (progress: number | undefined) => setPending((list) => list.map((p) => (p.requestId === item.requestId ? { ...p, progress } : p)));
          for (const [index, file] of media.media.entries()) {
            if (!uploaded[index]) {
              show(done / total);
              uploaded[index] = await uploadMedia(file, (part) => show((done + part * file.blob.size) / total), abort.signal);
              media.uploaded = uploaded;
            }
            done += file.blob.size;
          }
          // From here it is being sent: too late to take back this way.
          show(undefined);
          uploads.current.delete(item.requestId);
          body = { mediaIds: uploaded, ...(media.text ? { text: media.text } : {}) };
        }
        const stored = await api.post<ChatMessage>(`/messages/conversations/${id}/messages`, { requestId: item.requestId, ...body, ...(item.replyToId ? { replyToId: item.replyToId } : {}), ...(item.tags ? { tags: item.tags } : {}) });
        setMessages((current) => mergeMessages(current ?? [], [stored]));
        setPending((list) =>
          list.filter((p) => p.requestId !== item.requestId),
        );
      } catch (caught) {
        const cancelled = uploads.current.get(item.requestId)?.signal.aborted;
        uploads.current.delete(item.requestId);
        if (cancelled) return setPending((list) => list.filter((p) => p.requestId !== item.requestId));
        setPending((list) =>
          list.map((p) =>
            p.requestId === item.requestId
              ? {
                  ...p,
                  progress: undefined,
                  status: 'failed',
                  error: errorText(caught, 'Not sent. Tap to retry.'),
                }
              : p,
          ),
        );
      }
    },
    [id],
  );

  async function loadOlder() {
    if (!nextBefore) return;
    try {
      const page = await api.get<MessagesPage>(
        `/messages/conversations/${id}/messages?before=${nextBefore}`,
      );
      stickToBottom.current = false;
      // Keep the message the member was reading where it was.
      hold();
      setMessages((current) => mergeMessages(current ?? [], page.messages));
      setNextBefore(page.nextBefore);
    } catch (caught) {
      setError(errorText(caught, 'Older messages could not be loaded.'));
    }
  }

  function openOptions(event: React.MouseEvent<HTMLElement>) {
    const tapped = event.currentTarget;
    setOptions((open) => (open ? null : tapped));
  }

  async function toggleMute() {
    if (!view.data) return;
    try {
      await api.put(`/messages/conversations/${id}/mute`, {
        muted: !view.data.muted,
      });
      await view.mutate();
    } catch (caught) {
      setError(errorText(caught, 'Could not change notifications.'));
    }
  }

  if (view.error)
    return (
      <ErrorNote
        message={errorText(view.error, 'This conversation isn’t available.')}
      />
    );
  if (!view.data || !messages)
    return error ? <ErrorNote message={error} /> : <ConversationSkeleton frame={frame} />;

  const other = view.data.other;
  const stored = new Set(messages.map((m) => m.requestId).filter(Boolean));
  const shownPending = pending.filter((p) => !stored.has(p.requestId));
  const separators = new Set(timeSeparators(messages.map((m) => m.createdAt)));
  // Event lines (spec 057) are not something anyone reads as a message.
  const said = messages.filter((m) => m.kind !== 'event');
  const lastMine = [...said].reverse().find((m) => m.mine);
  const lastIsMine =
    said[said.length - 1]?.mine && !shownPending.length;
  const group = view.data.group;
  // LP-264: who a reaction is from, for its list.
  const people = reactionPeople(myId, other, group?.members);
  const seenBy = group && lastMine ? otherReads.filter((at) => at >= lastMine.createdAt).length : 0;
  const seen = lastIsMine
    ? group
      ? seenBy
        ? seenBy === group.members.length - 1
          ? 'Seen by everyone'
          : `Seen by ${seenBy}`
        : null
      : seenLabel(lastMine?.createdAt, otherLastReadAt, otherDeliveredAt)
    : null;

  return (
    <div data-kb-frame className={clsx('relative mx-auto flex max-w-2xl flex-col overflow-hidden bg-surface px-gutter', DESK_CHAT_FRAME)} style={frame.style}>
      {/* Owner, 2026-12-07: no bar. Round glass buttons (drawn by iOS in the app) and the person's
          name float over the messages, which scroll under a soft veil, as in Instagram. */}
      <div className="chat-header pointer-events-none absolute inset-x-0 top-0 z-30">
        <div aria-hidden className="chat-header-veil absolute inset-0" />
        <div ref={header} className="pointer-events-auto relative flex items-center gap-2 px-3 pb-3 pt-[var(--chat-top)]">
          <NativeGlassButton id="chat-back" symbol="chevron.left" label="Back to messages" size={44} onTap={() => (setScreenNav('back'), router.push('/messages'))}>
            <Link href="/messages" className={clsx(CHAT_GLASS_BUTTON, 'desk:hidden')} aria-label="Back to messages" data-nav="back">
              <ArrowLeft size={20} />
            </Link>
          </NativeGlassButton>
          <div className="min-w-0 flex-1">
            {group ? (
              <button type="button" className="chat-glass flex max-w-full items-center gap-2.5 rounded-full py-1 pl-1 pr-3 text-left" onClick={openOptions} aria-haspopup="dialog" aria-expanded={!!options} aria-label={`${group.title}: chat options`}>
                <GroupAvatar emoji={group.emoji} size={36} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold leading-tight">{group.title}</span>
                  <span className="block truncate text-xs leading-tight text-ink-muted">{group.members.length} people</span>
                </span>
                <ChevronDown size={16} className={clsx('shrink-0 text-ink-faint transition-transform duration-200', options && 'rotate-180')} aria-hidden />
              </button>
            ) : (
              // LP-266: the name opens the chat's options (the profile is one of them).
              <button
                type="button"
                className="chat-glass inline-flex max-w-full items-center gap-2.5 rounded-full py-1 pl-1 pr-3 text-left"
                onClick={openOptions}
                aria-haspopup="dialog"
                aria-expanded={!!options}
                aria-label={`${other.displayName}: chat options`}
              >
                <Avatar name={other.displayName} url={other.avatarUrl} size={36} />
                <span className="min-w-0 leading-tight">
                  <span className="block truncate text-sm font-semibold">
                    {other.displayName}
                    {other.isPage && <PageMark className="ml-1.5" ai={other.aiManaged} />}
                  </span>
                  <ChatPresence conversationId={id} userId={other.userId} />
                </span>
                <ChevronDown size={16} className={clsx('shrink-0 text-ink-faint transition-transform duration-200', options && 'rotate-180')} aria-hidden />
              </button>
            )}
          </div>
          {!group && chatPortal.data?.access.groups && !actingPageId() && !other.isPage && (
            <NativeGlassButton id="chat-duels" symbol="trophy" label={`Challenges with ${other.displayName}`} size={44} onTap={() => setDuelsOpen(true)}>
              <button type="button" className={CHAT_GLASS_BUTTON} onClick={() => setDuelsOpen(true)} aria-label={`Challenges with ${other.displayName}`}>
                <Trophy size={19} />
              </button>
            </NativeGlassButton>
          )}
          <NativeGlassButton
            id="chat-mute"
            symbol={view.data.muted ? 'bell.slash' : 'bell'}
            label={view.data.muted ? 'Unmute notifications' : 'Mute notifications'}
            size={44}
            onTap={() => void toggleMute()}
          >
            <button
              type="button"
              className={CHAT_GLASS_BUTTON}
              onClick={() => void toggleMute()}
              aria-label={view.data.muted ? 'Unmute notifications' : 'Mute notifications'}
              aria-pressed={view.data.muted}
            >
              {view.data.muted ? <BellOff size={19} /> : <Bell size={19} />}
            </button>
          </NativeGlassButton>
        </div>
      </div>

      <div ref={frameList} data-no-tab-swipe className="chat-list min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden overscroll-contain pb-3 pt-[calc(var(--chat-top)+3.75rem)]">
        <OlderMessages hasMore={!!nextBefore} load={loadOlder} root={frameList.current} />
        {!messages.length && !shownPending.length && (
          <p className="py-10 text-center text-sm text-ink-faint">
            {group ? `Say hi to ${group.title}. Only the people in the group see its messages.` : `Say hi to ${other.displayName}. Messages are only between the two of you.`}
          </p>
        )}
        {messages.map((message, index) => (
          <div key={message.id}>
            {separators.has(index) && (
              <p className="py-3 text-center text-xs text-ink-faint">
                {separatorLabel(message.createdAt)}
              </p>
            )}
            {/* Spec 057: a group's lines ("Ana added Beka"), and who wrote each run of messages. */}
            {message.kind === 'event' ? (
              <p className="py-1.5 text-center text-xs text-ink-faint">{message.text}</p>
            ) : message.kind === 'challenge' && message.challenge ? (
              <>
                {message.sender && <p className="ml-1 mt-2 text-xs font-medium text-ink-muted">{message.sender.displayName}</p>}
                <ChallengeCard challenge={message.challenge} card={message.card ?? 'invite'} />
              </>
            ) : (
              <>
                {message.sender && messages[index - 1]?.sender?.userId !== message.sender.userId && (
                  <p className="ml-1 mt-2 text-xs font-medium text-ink-muted">{message.sender.displayName}</p>
                )}
            <Bubble
              message={message}
              onActions={message.kind !== 'unsent' ? (rect) => setActions({ message, rect }) : undefined}
              replyable={canSend && message.kind !== 'unsent'}
              quoteName={(quote) => (quote.mine ? 'You' : quote.name ?? other.displayName)}
              onOpenPhoto={(index, from) => setViewing({ message, index, from })}
              people={people}
              onRemoveReaction={() => react(message.id, null)}
              onDouble={canSend && message.kind !== 'unsent' ? () => react(message.id, message.myReaction === quickReaction ? null : quickReaction) : undefined}
              onForward={() => setForwarding(message.id)}
            />
              </>
            )}
            {/* LP-542: the receipt belongs to the last own message, above any chat lines after it. */}
            {seen && message.id === lastMine?.id && (
              <p className="pr-1 text-right text-[11px] text-ink-faint">{seen}</p>
            )}
          </div>
        ))}
        {shownPending.map((item) => (
          <div key={item.requestId} className="flex items-center justify-end gap-1">
            {item.progress !== undefined && (
              <button type="button" className="btn-ghost h-9 w-9 shrink-0 justify-center p-0" aria-label="Cancel sending" onClick={() => uploads.current.get(item.requestId)?.abort()}>
                <X size={16} />
              </button>
            )}
            <button
              type="button"
              disabled={item.status === 'sending'}
              onClick={() => void send(item)}
              className={clsx(
                'max-w-[78%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2 text-left text-[15px]',
                item.status === 'failed'
                  ? 'border border-danger-solid/50 bg-danger-solid/10 text-danger'
                  : 'bg-info-solid/60 text-white',
              )}
            >
              {'media' in item.body
                ? `${item.body.media.length === 1 ? (item.body.media[0].kind === 'video' ? 'Video' : 'Photo') : `${item.body.media.length} photos and videos`}${item.body.text ? `: ${item.body.text}` : ''}`
                : 'text' in item.body
                  ? item.body.text
                  : 'Sharing a post…'}
              <span className="mt-0.5 block text-[11px] opacity-80">
                {item.status === 'failed' ? item.error : item.progress !== undefined ? `Uploading ${Math.round(item.progress * 100)}%` : 'Sending…'}
              </span>
              {item.progress !== undefined && (
                <span role="progressbar" aria-label="Uploading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress * 100)} className="mt-1 block h-1 w-40 max-w-full overflow-hidden rounded-full bg-surface/30">
                  <span className="block h-full rounded-full bg-surface" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                </span>
              )}
            </button>
          </div>
        ))}
      </div>

      {error && <ErrorNote message={error} />}
      <div className={clsx('-mx-gutter shrink-0 border-t border-border bg-surface px-gutter pt-3', frame.keyboard ? 'pb-3' : 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]')}>
        {canSend ? (
          <>
            {replying && (
              <ReplyingTo
                name={replying.mine ? 'yourself' : replying.sender?.displayName ?? other.displayName}
                text={messagePreview({ kind: replying.kind === 'post' || replying.kind === 'media' ? replying.kind : 'text', video: hasVideo(replying.media), text: replying.text, unsent: false, fromMe: false })}
                onCancel={() => setReplying(null)}
              />
            )}
            <AttachingComposer
              focusKey={replying?.id}
              onTyping={() => typingIn(id)}
              members={group?.members.filter((member) => member.userId && member.userId !== myId)}
              onSend={(text, media, tags) => {
                void send({
                  requestId: crypto.randomUUID(),
                  body: media.length ? { media, ...(text ? { text } : {}) } : { text },
                  ...(tags.length ? { tags } : {}),
                  ...(replying ? { replyToId: replying.id } : {}),
                  status: 'sending',
                  createdAt: new Date().toISOString(),
                });
                setReplying(null);
              }}
            />
          </>
        ) : (
          <p className="py-2 text-center text-sm text-ink-muted">
            {actingPageId()
              ? 'A page can reply for 7 days after someone’s last message. Once they write again, you can answer.'
              : 'You can’t reply to this conversation.'}
          </p>
        )}
      </div>

      {options && (
        <ChatOptions
          conversationId={id}
          anchor={options}
          profileHref={!group && other.userId ? `/people/${other.userId}` : undefined}
          onPeople={group ? () => setGroupOpen(true) : undefined}
          quickReaction={quickReaction}
          onQuickReaction={
            canSend
              ? async (emoji) => {
                  const stored = await api.put<{ quickReaction: string }>(`/messages/conversations/${id}/quick-reaction`, { emoji });
                  setQuickReaction(stored.quickReaction);
                }
              : undefined
          }
          muted={view.data.muted}
          onMute={() => void toggleMute()}
          onClose={() => setOptions(null)}
        />
      )}
      {duelsOpen && (
        <Modal open onClose={() => setDuelsOpen(false)} title={`Challenges with ${other.displayName}`}>
          <GroupChallenges groupId={id} />
        </Modal>
      )}
      {group && (
        <GroupSheet id={id} view={view.data} open={groupOpen} onClose={() => setGroupOpen(false)} onChanged={() => void view.mutate()} friends={groupFriends.data?.people ?? []} />
      )}
      <ChooseChat
        open={!!forwarding}
        exclude={id}
        title="Forward to"
        onClose={() => setForwarding(null)}
        onPick={(to) => api.post(`/messages/conversations/${id}/messages/${forwarding}/forward`, { requestId: crypto.randomUUID(), to })}
      />

      {viewing && (
        <ChatPhotoViewer
          photos={(viewing.message.media ?? []).filter((item) => item.kind === 'image')}
          start={viewing.index}
          origin={viewing.from}
          title={viewing.message.mine ? 'You' : viewing.message.sender?.displayName ?? other.displayName}
          when={new Date(viewing.message.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          replyTo={viewing.message.mine ? 'yourself' : viewing.message.sender?.displayName ?? other.displayName}
          onClose={() => setViewing(null)}
          onForward={() => {
            const id = viewing.message.id;
            setViewing(null);
            setForwarding(id);
          }}
          onReply={
            canSend
              ? (text) =>
                  void send({ requestId: crypto.randomUUID(), body: { text }, replyToId: viewing.message.id, status: 'sending', createdAt: new Date().toISOString() })
              : undefined
          }
        />
      )}
      {actions && (
        <MessageActions
          message={actions.message}
          rect={actions.rect}
          bubble={<div className={clsx('flex', actions.message.mine ? 'justify-end' : 'justify-start')}><BubbleBody message={actions.message} /></div>}
          onClose={closeActions}
          onReact={canSend ? (emoji) => react(actions.message.id, emoji) : undefined}
          onForward={() => setForwarding(actions.message.id)}
          onUnsend={actions.message.mine ? () => setUnsendId(actions.message.id) : undefined}
          onReply={canSend && actions.message.kind !== 'unsent' ? () => setReplying(actions.message) : undefined}
        />
      )}
      <Modal
        open={!!unsendId}
        title="Unsend message?"
        onClose={() => setUnsendId(null)}
        submitLabel="Unsend"
        onSubmit={() => {
          const target = unsendId;
          setUnsendId(null);
          if (!target) return;
          api
            .delete(`/messages/conversations/${id}/messages/${target}`)
            .then(() =>
              setMessages((current) =>
                (current ?? []).map((m) =>
                  m.id === target
                    ? {
                        id: m.id,
                        mine: true,
                        kind: 'unsent',
                        createdAt: m.createdAt,
                      }
                    : m,
                ),
              ),
            )
            .catch((caught) =>
              setError(errorText(caught, 'Could not unsend.')),
            );
        }}
      >
        <p className="text-sm text-ink-muted">
          It will be removed for both of you. This can’t be undone.
        </p>
      </Modal>
    </div>
  );
}

/**
 * A post sent in a chat, shown whole: the same post the feed shows, read again for this person
 * every time (its audience, blocks and deletion apply), without likes or comments. Until it has
 * loaded, or if it cannot be read, the short card from the message.
 */
function SharedPost({ post, mine }: { post: SharedPostCard; mine: boolean }) {
  const full = useApi<FoodPost>('unavailable' in post ? null : `/posts/${post.id}`);
  if (full.data)
    return (
      <div className="w-[min(22rem,80vw)] text-left">
        <EmbeddedPost post={full.data} />
      </div>
    );
  return <PostCard post={post} mine={mine} />;
}

function PostCard({ post, mine }: { post: SharedPostCard; mine: boolean }) {
  if ('unavailable' in post)
    return (
      <span className="block rounded-2xl border border-border px-3.5 py-2.5 text-sm italic text-ink-faint">
        Post unavailable
      </span>
    );
  return (
    <Link
      href={`/posts/${post.id}`}
      className={clsx(
        'block w-64 max-w-full overflow-hidden rounded-2xl border',
        mine
          ? 'border-info-solid/40 bg-info-solid/10'
          : 'border-border bg-surface-raised',
      )}
    >
      {post.thumbnailUrl && (
        <img
          src={post.thumbnailUrl}
          alt=""
          loading="lazy"
          className="aspect-[4/3] w-full object-cover"
        />
      )}
      <span className="block px-3.5 pb-3 pt-2.5">
        <span className="block text-xs text-ink-faint">
          {post.authorName} · {post.totalKcal !== undefined ? 'Food post' : 'Post'}
        </span>
        <span className="mt-1 block font-medium">{post.title}</span>
        {post.totalKcal !== undefined && (
          <span className="mt-1 block text-sm text-ink-muted">
            {post.totalKcal.toLocaleString()} kcal
          </span>
        )}
      </span>
    </Link>
  );
}

/**
 * One message. LP-264: a long press (right click) opens its menu and reactions
 * (`message-actions.tsx`), its reactions sit under it, and its time waits past the right edge
 * for the conversation to be dragged left.
 */
function Bubble({
  message,
  onActions,
  replyable = false,
  quoteName,
  onOpenPhoto,
  people,
  onRemoveReaction,
  onDouble,
  onForward,
}: {
  message: ChatMessage;
  onActions?: (rect: DOMRect) => void;
  /** LP-488: swiping it to the right answers it. */
  replyable?: boolean;
  /** LP-488: who wrote the message this one answers, as the reader says it. */
  quoteName: (quote: ChatReplyQuote) => string;
  /** LP-495: opens the full-screen viewer at one of its photos (LP-497: growing out of `from`). */
  onOpenPhoto?: (index: number, from: DOMRect) => void;
  people: (userId: string) => string;
  onRemoveReaction: () => void;
  onDouble?: () => void;
  onForward?: () => void;
}) {
  const press = useLongPress((rect) => onActions?.(rect), onDouble);
  const mine = message.mine;
  // LP-266: something shared (a photo, a video, a post) can be sent on at once, as in Instagram.
  const shared = (message.kind === 'media' && !!message.media?.length) || (message.kind === 'post' && !!message.post && !('unavailable' in message.post));
  return (
    <div
      className={clsx('reveal-row relative flex flex-col', mine ? 'items-end' : 'items-start')}
      data-message-row={message.id}
      {...(replyable ? { 'data-reply-id': message.id } : {})}
    >
      {replyable && (
        <span aria-hidden className="reply-hint absolute -left-9 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-surface-raised text-ink-muted">
          <Reply size={15} />
        </span>
      )}
      {message.replyTo && <ReplyQuote quote={message.replyTo} name={quoteName(message.replyTo)} mine={mine} />}
      <div
        className={clsx('flex w-full touch-manipulation items-center gap-2', mine ? 'justify-end' : 'justify-start')}
        {...(onActions ? press : {})}
      >
        <BubbleBody message={message} onOpenPhoto={onOpenPhoto} />
        {shared && onForward && (
          <button
            type="button"
            data-no-double-tap
            className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-raised text-ink-muted active:scale-95', mine && 'order-first')}
            aria-label="Forward"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onForward}
          >
            <Forward size={17} />
          </button>
        )}
      </div>
      <ReactionBadge message={message} people={people} onRemove={onRemoveReaction} />
      <span
        aria-hidden
        className="absolute top-1/2 -translate-y-1/2 text-center text-[11px] text-ink-faint"
        style={{ right: -REVEAL_PX, width: REVEAL_PX }}
      >
        {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </span>
    </div>
  );
}

/** A person `@` offers in a group. */
function tagChoice(who: ChatPerson): TagChoice & { username: string } {
  return { id: who.userId, username: who.username, name: who.displayName, hint: usernameHint(who.username), avatar: <Avatar name={who.displayName} url={who.avatarUrl} size={28} /> };
}

/** LP-548: a message's words, each member tagged in them a link to their profile. */
function TaggedWords({ text, mentions }: { text: string; mentions?: CommentMention[] }) {
  if (!mentions?.length) return text;
  return mentionParts(text, mentions).map((part, at) =>
    part.who ? (
      <Link key={at} href={`/people/${part.who.userId}`} draggable={false} className="tag-link font-semibold [-webkit-touch-callout:none]">
        {part.text}
      </Link>
    ) : (
      part.text
    ),
  );
}

/** What a message shows: its words, photo, shared post, or that it was unsent. */
function BubbleBody({ message, onOpenPhoto }: { message: ChatMessage; onOpenPhoto?: (index: number, from: DOMRect) => void }) {
  const mine = message.mine;
  if (message.kind === 'unsent')
    return <span className="rounded-2xl border border-border px-3.5 py-2 text-sm italic text-ink-faint">Message unsent</span>;
  if (message.kind === 'post' && message.post) return <SharedPost post={message.post} mine={mine} />;
  if (message.kind === 'media' && message.media) return <MediaBubble media={message.media} text={message.text} mentions={message.mentions} mine={mine} onOpen={onOpenPhoto} />;
  return (
    <span
      className={clsx(
        'max-w-[78%] whitespace-pre-wrap break-words px-3.5 py-2 text-[15px]',
        mine ? 'rounded-2xl rounded-br-md bg-info-solid text-white' : 'rounded-2xl rounded-bl-md bg-surface-raised text-ink',
      )}
      title={new Date(message.createdAt).toLocaleString()}
    >
      <TaggedWords text={message.text ?? ''} mentions={message.mentions} />
      {message.byPerson && (
        <span className="mt-1 block">
          <ByPersonMark />
        </span>
      )}
    </span>
  );
}

/** How far a finger may move and still count as a tap on the composer (CSS px). */
const TAP_SLOP = 10;

export function Composer({
  onSend,
  initial = '',
  placeholder = 'Message…',
  maxLength = MAX_MESSAGE_LENGTH,
  disabled = false,
  canSendEmpty = false,
  onTyping,
  focusKey,
  onPasteImages,
  rewrite,
  tagging,
}: {
  onSend: (text: string, tags: PlacedTag[]) => void;
  /** LP-498: pictures pasted into the box, to attach; absent where none can be added now. */
  onPasteImages?: (images: File[]) => void;
  /** LP-516: a new `key` changes what is typed (a coach's tag put in front) and takes the focus. */
  rewrite?: { key: number; apply: (text: string) => string };
  /** LP-547: who `@` offers here, and how a tag is found in the text and put into it. */
  tagging?: {
    label: string;
    choices: (TagChoice & { username: string })[];
    /** The coach's chat: its one tag is read from the text. Without these, a tag is a name with its place. */
    tagIn?: (text: string) => { start: number; length: number } | null;
    put?: (text: string, id: string, typed: { start: number; end: number }) => { text: string; caret: number };
  };
  /** LP-488: a new value takes the focus (a reply was chosen), so the keyboard comes up. */
  focusKey?: string | null;
  /** Called as the person types (live "typing…"; throttled by the caller). */
  onTyping?: () => void;
  /** A draft to start from (LP-61: "Ask in chat" from the meal guess). */
  initial?: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  /** LP-83: sending with no text is allowed (a photo goes with it). */
  canSendEmpty?: boolean;
}) {
  const [text, setText] = useState(initial);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusKey) area.current?.focus();
  }, [focusKey]);
  useEffect(() => {
    if (!rewrite?.key) return;
    setText(rewrite.apply);
    area.current?.focus();
  }, [rewrite?.key]);
  const [caret, setCaret] = useState(0);
  const [marked, setMarked] = useState(0);
  /** Where the tag was that Escape or leaving the box closed, until another is started. */
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const [placed, setPlaced] = useState<PlacedTag[]>([]);
  const only = tagging?.tagIn?.(text);
  const tags = tagging?.tagIn ? (only ? [{ ...only, userId: '' }] : []) : placed;
  const found = tagging ? mentionBeingTyped(text, caret) : null;
  const typed = found && !tags.some((tag) => tag.start === found.start) ? found : null;
  const offered = tagging && typed && typed.start !== closedAt ? mentionMatches(tagging.choices.map((each) => ({ ...each, displayName: each.name })), typed.query) : [];
  useEffect(() => {
    if (!typed) setClosedAt(null);
    setMarked(0);
  }, [typed?.start, typed?.query]);
  // Text this box changed itself: the caret would jump to its end without being put back.
  const moveTo = useRef<number | null>(null);
  const change = (next: { text: string; caret: number; tags?: PlacedTag[] }) => {
    moveTo.current = next.caret;
    setText(next.text);
    setPlaced(next.tags ?? []);
    setCaret(next.caret);
  };
  const pick = (id: string) => {
    if (!tagging || !typed) return;
    const who = tagging.choices.find((each) => each.id === id);
    if (!who) return;
    const next = tagging.put ? tagging.put(text, id, { start: typed.start, end: caret }) : placeTag({ text, tags, caret }, typed.start, { userId: id, displayName: who.name });
    if (next.text.length > maxLength) return;
    change(next);
    area.current?.focus();
  };
  const tint = useRef<HTMLDivElement>(null);
  const tapStart = useRef<{ x: number; y: number } | null>(null);
  const trimmed = text.trim();
  const submit = () => {
    if ((!trimmed && !canSendEmpty) || trimmed.length > maxLength || disabled) return;
    onSend(trimmed, trimTagged({ text, tags }).tags);
    setText('');
    setPlaced([]);
    area.current?.focus();
  };
  // Grows with its content up to about five lines.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    // LP-328: measuring sets the box to `auto` for a moment. Without holding the form at its
    // height, that moment made the message list above taller, and iOS lays out at once: the list
    // was pushed back down to fit and the composer then covered the last line (on the first
    // letter typed on a new line). The list now never changes size mid-measure.
    const form = el.form;
    if (form) form.style.minHeight = `${form.offsetHeight}px`;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    if (form) form.style.minHeight = '';
    if (moveTo.current !== null) el.setSelectionRange(moveTo.current, moveTo.current);
    moveTo.current = null;
  }, [text]);
  return (
    <form
      className="relative flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {tagging && <TagOffer label={tagging.label} choices={offered} marked={marked} onPick={pick} />}
      <div className="relative min-w-0 flex-1">
      {tags.length > 0 && <TagTint ref={tint} text={text} tags={tags} className="py-2.5" />}
      <textarea
        ref={area}
        rows={1}
        className={clsx('field relative block max-h-36 min-h-11 resize-none py-2.5', tags.length > 0 && '!bg-transparent')}
        onScroll={(event) => {
          if (tint.current) tint.current.scrollTop = event.currentTarget.scrollTop;
        }}
        onSelect={tagging && ((event) => setCaret(event.currentTarget.selectionStart))}
        onBlur={() => typed && setClosedAt(typed.start)}
        placeholder={placeholder}
        aria-label="Message"
        maxLength={maxLength}
        value={text}
        onChange={(event) => {
          const { value, selectionStart } = event.target;
          // A backspace at the end of a tag takes its last word: "@Head coach" is then "@Head".
          const next = editTagged({ text, tags }, value, selectionStart);
          if (next.text === value) {
            setText(value);
            setPlaced(next.tags);
            setCaret(selectionStart);
          } else change(next);
          if (value.trim()) onTyping?.();
        }}
        // LP-112: a tap on the box focuses it without letting iOS scroll the page to reveal it.
        // The box sits where the keyboard will be, so iOS would scroll the page behind the chat
        // up (animated), and the header jumped with it. The post composer never jumped because
        // its text sits above the keyboard. Once focused, taps behave natively (moving the caret).
        // Only a tap: a swipe that starts here (closing the keyboard, LP-104) must not focus it
        // again when the finger lifts.
        onTouchStart={(event) => {
          const touch = event.touches[0];
          tapStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const el = area.current;
          const start = tapStart.current;
          const touch = event.changedTouches[0];
          tapStart.current = null;
          if (!el || document.activeElement === el || !start || !touch) return;
          if (Math.abs(touch.clientX - start.x) > TAP_SLOP || Math.abs(touch.clientY - start.y) > TAP_SLOP) return;
          event.preventDefault();
          el.focus({ preventScroll: true });
        }}
        onPaste={(event) => {
          const images = onPasteImages ? pastedImages(event.clipboardData) : [];
          if (!images.length) return;
          event.preventDefault();
          onPasteImages?.(images);
        }}
        onKeyDown={(event) => {
          if (offered.length && !event.nativeEvent.isComposing) {
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
            if (step) setMarked((at) => (at + step + offered.length) % offered.length);
            else if (event.key === 'Enter' || event.key === 'Tab') pick((offered[marked] ?? offered[0]).id);
            else if (event.key === 'Escape') setClosedAt(typed?.start ?? null);
            if (step || ['Enter', 'Tab', 'Escape'].includes(event.key)) {
              event.preventDefault();
              return;
            }
          }
          // Enter sends on a keyboard; Shift+Enter (and phones' return key) adds a line.
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing &&
            window.matchMedia('(pointer: fine)').matches
          ) {
            event.preventDefault();
            submit();
          }
        }}
      />
      </div>
      <button
        type="submit"
        className="btn-primary h-11 w-11 shrink-0 justify-center p-0"
        disabled={(!trimmed && !canSendEmpty) || disabled}
        aria-label="Send"
        // LP-105: pressing Send must not take focus from the message: on a phone that closes the
        // keyboard, the chat jumps, and the tap lands somewhere else instead of sending.
        // iOS moves focus before mousedown can stop it, so a tap sends from touchend, which cancels the rest.
        onMouseDown={(event) => event.preventDefault()}
        onTouchEnd={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Send size={18} />
      </button>
    </form>
  );
}

/**
 * LP-84: photos and short videos in a message, laid out like a post's (one large, or a grid of
 * up to four with "+n"), with the caption under them. A photo opens large; a video plays in place.
 */
function MediaBubble({ media, text, mentions, mine, onOpen }: { media: PostMedia[]; text?: string; mentions?: CommentMention[]; mine: boolean; onOpen?: (index: number, from: DOMRect) => void }) {
  const shown = media.slice(0, 4);
  const photos = media.filter((item) => item.kind === 'image');
  return (
    <div className={clsx('max-w-[78%] space-y-1', mine ? 'items-end' : 'items-start')}>
      <div className={clsx('grid gap-1 overflow-hidden rounded-2xl', shown.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
        {shown.map((item, index) =>
          item.kind === 'video' ? (
            <video key={item.id} src={item.url} poster={item.posterUrl} controls playsInline preload="none" className="aspect-square w-full bg-ink/10 object-cover" />
          ) : (
            // LP-495: opens the chat's full-screen viewer at this photo.
            <button key={item.id} type="button" className="relative" aria-label="Open the photo" onClick={(event) => onOpen?.(Math.max(0, photos.findIndex((photo) => photo.id === item.id)), event.currentTarget.getBoundingClientRect())}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
              <img src={item.url} alt="" className={clsx('w-full object-cover', shown.length > 1 ? 'aspect-square' : 'max-h-80')} />
              {index === 3 && media.length > 4 && (
                <span className="absolute inset-0 flex items-center justify-center bg-surface/60 text-lg font-semibold text-ink">+{media.length - 4}</span>
              )}
            </button>
          ),
        )}
      </div>
      {text && (
        <span className={clsx('block whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[15px]', mine ? 'rounded-br-md bg-info-solid text-white' : 'rounded-bl-md bg-surface-raised text-ink')}><TaggedWords text={text} mentions={mentions} /></span>
      )}
    </div>
  );
}

/** A file picked for the next message; `media` once it is ready to send. */
interface Attaching {
  id: string;
  video: boolean;
  abort: AbortController;
  media?: PreparedMedia;
}

/**
 * The composer with a button for photos and short videos (LP-84). Photos are re-drawn on the
 * phone like a post's (which drops their location); a video may be up to 30 seconds and 60 MB.
 */
function AttachingComposer({ onSend, members, onTyping, focusKey }: { onSend: (text: string, media: PreparedMedia[], tags: PlacedTag[]) => void; /** LP-548: who `@` offers, in a group. */ members?: ChatPerson[]; onTyping?: () => void; focusKey?: string | null }) {
  // LP-509: each file has its place in the row at once, with a spinner until it is ready, and can be
  // taken out at any time, so one that takes long never locks the rest.
  const [items, setItems] = useState<Attaching[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const live = useRef<Attaching[]>([]);
  live.current = items;
  useEffect(() => () => live.current.forEach((item) => item.abort.abort()), []);
  const preparing = items.find((item) => !item.media);
  // Uploads use the posts' feature switch: no button where photos cannot be sent.
  const canAttach = !!useApi<PortalState>('/portal').data?.access.postMedia;
  const pick = async (files: File[]) => {
    const room = MAX_MESSAGE_MEDIA - items.length;
    setProblem(files.length > room ? `A message can have up to ${MAX_MESSAGE_MEDIA} photos and videos.` : null);
    const added = files.slice(0, room).map((file) => ({ file, id: crypto.randomUUID(), video: file.type.startsWith('video/'), abort: new AbortController() }));
    setItems((now) => [...now, ...added.map(({ id, video, abort }) => ({ id, video, abort }))]);
    for (const { file, id, video, abort } of added) {
      if (abort.signal.aborted) continue;
      try {
        // A library video also loses the place it was filmed, as the privacy page promises.
        const media = await (video ? prepareLibraryVideo(file, abort.signal) : prepareImage(file));
        if (abort.signal.aborted) URL.revokeObjectURL(media.previewUrl);
        else setItems((now) => now.map((item) => (item.id === id ? { ...item, media } : item)));
      } catch (caught) {
        if (abort.signal.aborted) continue;
        setItems((now) => now.filter((item) => item.id !== id));
        setProblem(caught instanceof Error && caught.message ? caught.message : 'That file could not be added.');
      }
    }
  };
  const remove = (item: Attaching) => {
    item.abort.abort();
    if (item.media) URL.revokeObjectURL(item.media.previewUrl);
    setItems((now) => now.filter((each) => each.id !== item.id));
    setProblem(null);
  };
  // LP-265: photos and videos dragged in from the computer are added like picked ones.
  const dropping = useFileDrop(
    (files) => void pick(files.filter((file) => file.type.startsWith('image/') || file.type.startsWith('video/'))),
    canAttach,
  );
  return (
    <div>
      {dropping && <DropOverlay label="Drop to send photos and videos" />}
      {items.length > 0 && (
        <ul className="mb-2 flex gap-2 overflow-x-auto pr-1 pt-1" aria-label="To send" data-no-tab-swipe>
          {items.map((item) => (
            <li key={item.id} className="relative shrink-0">
              {!item.media ? (
                <span className="flex h-16 w-16 items-center justify-center rounded-xl bg-surface-raised text-ink-muted">
                  <Loader2 size={20} className="animate-spin" aria-hidden />
                </span>
              ) : item.media.kind === 'video' ? (
                <video src={item.media.previewUrl} aria-label="Video to send" muted playsInline className="h-16 w-16 rounded-xl object-cover" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- a local object URL.
                <img src={item.media.previewUrl} alt="Photo to send" className="h-16 w-16 rounded-xl object-cover" />
              )}
              <button
                type="button"
                aria-label="Remove"
                className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-surface text-ink shadow"
                onClick={() => remove(item)}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {preparing && <p role="status" className="mb-2 text-xs text-ink-muted">Preparing the {preparing.video ? 'video' : 'photo'}…</p>}
      {problem && <p className="mb-2 text-xs text-danger">{problem}</p>}
      <div className="flex items-end gap-2">
        <input
          ref={input}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (files.length) void pick(files);
          }}
        />
        {canAttach && (
          <button type="button" className="btn-ghost h-11 w-11 shrink-0 justify-center p-0" aria-label="Add photos or a video" disabled={items.length >= MAX_MESSAGE_MEDIA} onClick={() => input.current?.click()}>
            <ImagePlus size={20} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <Composer
            canSendEmpty={items.length > 0}
            disabled={!!preparing}
            focusKey={focusKey}
            onTyping={onTyping}
            onPasteImages={canAttach ? (images) => void pick(images) : undefined}
            tagging={members && { label: 'People to tag', choices: members.map(tagChoice) }}
            onSend={(text, tags) => {
              onSend(text, items.flatMap((item) => item.media ?? []), tags);
              setItems([]);
              setProblem(null);
            }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * LP-85: choose a conversation to send something to (a forwarded message, a scan). Lists the
 * inbox, newest first; tapping one sends at once and says so.
 */
export function ChooseChat({
  open,
  title,
  exclude,
  onClose,
  onPick,
}: {
  open: boolean;
  title: string;
  /** The conversation it comes from, left out of the list. */
  exclude?: string;
  onClose: () => void;
  onPick: (conversationId: string) => Promise<unknown>;
}) {
  const inbox = useApi<InboxEntry[]>(open ? '/messages/conversations' : null);
  const [sending, setSending] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setDone(null);
      setError(null);
    }
  }, [open]);
  const entries = (inbox.data ?? []).filter((entry) => entry.id !== exclude);
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {error && <ErrorNote message={error} />}
      {done ? (
        <p className="text-sm text-ink-muted" role="status">Sent to {done}.</p>
      ) : inbox.isLoading ? (
        <Spinner />
      ) : entries.length === 0 ? (
        <p className="text-sm text-ink-muted">No other conversations yet. Start one from a friend’s profile.</p>
      ) : (
        <ul className="-mx-2 max-h-96 overflow-y-auto" aria-label="Conversations">
          {entries.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                disabled={!!sending}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-surface-raised active:bg-surface-raised"
                onClick={() => {
                  setSending(entry.id);
                  setError(null);
                  onPick(entry.id)
                    .then(() => setDone(entry.other.displayName))
                    .catch((caught: unknown) => setError(errorText(caught, 'It could not be sent.')))
                    .finally(() => setSending(null));
                }}
              >
                <Avatar name={entry.other.displayName} url={entry.other.avatarUrl} size={40} />
                <span className="min-w-0 flex-1 truncate font-medium">{entry.other.displayName}</span>
                {sending === entry.id && <span className="text-xs text-ink-faint">Sending…</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/** A green dot on the avatar of someone online now (live presence). */
function OnlineDot({ userId }: { userId?: string }) {
  if (!useIsOnline(userId)) return null;
  return <span role="img" aria-label="Online" className="absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full border-2 border-surface bg-success-solid" />;
}

/** Under the name in a chat: "typing…", or "Online" (live presence). */
function ChatPresence({ conversationId, userId }: { conversationId: string; userId?: string }) {
  const typing = useIsTyping(conversationId);
  const online = useIsOnline(userId);
  if (!typing && !online) return null;
  return (
    <span role="status" className={clsx('block truncate text-xs', typing ? 'text-accent' : 'text-ink-muted')}>
      {typing ? 'typing…' : 'Online'}
    </span>
  );
}

/**
 * LP-488: above a reply, the message it answers: who and the start of it. Tapping it brings the
 * original into view, when it is loaded, and lights it for a moment.
 */
function ReplyQuote({ quote, name, mine }: { quote: ChatReplyQuote; name: string; mine: boolean }) {
  const show = () => {
    const row = document.querySelector<HTMLElement>(`[data-message-row="${quote.id}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.add('reply-flash');
    window.setTimeout(() => row.classList.remove('reply-flash'), 1200);
  };
  return (
    <button
      type="button"
      data-no-double-tap
      onClick={show}
      className={clsx(
        'mb-0.5 flex max-w-[72%] flex-col rounded-xl border-l-[3px] border-accent-solid bg-surface-raised/70 px-2.5 py-1 text-left text-xs',
        mine ? 'mr-1' : 'ml-1',
      )}
      aria-label={`Reply to ${name}: ${quote.text}`}
    >
      <span className="font-semibold text-accent">{name}</span>
      <span className={clsx('line-clamp-2 break-words text-ink-muted', quote.unsent && 'italic')}>{quote.text}</span>
    </button>
  );
}

/** LP-488: over the composer while a reply is being written: what it answers, and ✕. */
function ReplyingTo({ name, text, onCancel }: { name: string; text: string; onCancel: () => void }) {
  return (
    <div className="mb-2 flex items-center gap-2 rounded-xl border-l-[3px] border-accent-solid bg-surface-raised px-3 py-1.5" role="status">
      <Reply size={16} className="shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 flex-1 text-xs">
        <p className="font-semibold text-accent">Replying to {name}</p>
        <p className="truncate text-ink-muted">{text}</p>
      </div>
      <button type="button" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted hover:text-ink" aria-label="Cancel reply" onClick={onCancel}>
        <X size={16} />
      </button>
    </div>
  );
}

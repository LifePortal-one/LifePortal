'use client';
import { APP_NAME } from '../lib/brand';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BrandIcon } from './brand-icons';
import {
  Check,
  Download,
  Link2,
  Loader2,
  Repeat2,
  Share,
  SquarePlus,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { FoodPost, InboxEntry, SocialPerson } from '@life-portal/shared-types';
import { canShareImage, shareTargetUrl, type ShareTarget } from '@life-portal/shared-domain';
import { renderShareImage, shareImageFile } from '../lib/share-image';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { useSheetDrag } from '../lib/sheet-drag';
import { useSocialApi } from '../lib/social-hooks';
import { Avatar, errorText, FRIENDS_KEY, openConversation } from './messages';
import { actingPageId } from '../lib/identity';
import { ErrorNote } from './ui';
import { publicOrigin } from '../lib/native-build';
import { canShareLink, shareLink } from '../lib/share';

interface Head {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  /** Known when there is already a conversation. */
  conversationId?: string;
}

/**
 * Recent conversations first, then friends you have not talked to yet. `authorId` (someone else's
 * post) is left out: sending people their own post back is almost never meant (LP-463).
 */
export function shareHeads(
  inbox: InboxEntry[] = [],
  friends: SocialPerson[] = [],
  authorId?: string,
): Head[] {
  const heads: Head[] = inbox.map((entry) => ({
    userId: entry.other.userId,
    displayName: entry.other.displayName,
    ...(entry.other.avatarUrl ? { avatarUrl: entry.other.avatarUrl } : {}),
    conversationId: entry.id,
  }));
  const seen = new Set(heads.map((head) => head.userId));
  for (const friend of friends) {
    if (!seen.has(friend.userId))
      heads.push({
        userId: friend.userId,
        displayName: friend.displayName,
        ...(friend.avatarUrl ? { avatarUrl: friend.avatarUrl } : {}),
      });
  }
  return authorId ? heads.filter((head) => head.userId !== authorId) : heads;
}

/**
 * Something to share that is not a post yet (a plan, a workout, a meal): sent to a chat, or by
 * link, it becomes a link-only post made the first time it is needed (once, however many people it
 * goes to); "Post" opens the new post page for the wall instead.
 */
export interface ShareItem {
  title: string;
  /** Makes the link-only post and returns it as read back (with its link key). */
  make: () => Promise<FoodPost>;
  onPostToWall: () => void;
}

/**
 * The one Share button's sheet: send the post to a chat, copy its link, or hand it to the
 * phone's own share menu. Every route keeps the post's audience: a link or a chat card opens only
 * for people the post is shared with. With `item` instead of `post` it shares something that is not
 * a post yet (see `ShareItem`).
 */
export function PostShareSheet({
  post: given,
  item,
  canMessage,
  repost,
  onSaveFoods,
  onClose,
}: {
  post?: FoodPost;
  item?: ShareItem;
  canMessage: boolean;
  /** Absent when this post cannot be reposted (your own, or private). */
  repost?: { reposted: boolean; count: number; disabled: boolean; onToggle: () => void };
  /** Opens the import dialog. Absent for your own posts and posts without food. */
  onSaveFoods?: () => void;
  onClose: () => void;
}) {
  // An item's post exists once something needed it; the same one is used for everyone after.
  const [made, setMade] = useState<FoodPost | null>(null);
  const making = useRef<Promise<FoodPost> | null>(null);
  const post = given ?? made;
  const getPost = async (): Promise<FoodPost> => {
    if (post) return post;
    if (!item) throw new Error('Nothing to share.');
    making.current ??= item.make().then((created) => {
      setMade(created);
      return created;
    });
    try {
      return await making.current;
    } catch (caught) {
      making.current = null;
      throw caught;
    }
  };
  const title = given ? given.title || given.contentLabel || `${APP_NAME} post` : (item?.title ?? `${APP_NAME} post`);
  // A link-only post is private, so an item never has a shareable image.
  const imageAllowed = !!given && canShareImage({ own: given.isOwner, audience: given.audience });
  // Drawn as soon as the sheet opens, so the share call runs inside the tap: iOS refuses a share
  // sheet that opens after slow work.
  const [image, setImage] = useState<File | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    if (!imageAllowed) return;
    let cancelled = false;
    if (!given) return;
    void renderShareImage(given)
      .then((file) => !cancelled && setImage(file))
      .catch(() => !cancelled && setImageFailed(true));
    return () => {
      cancelled = true;
    };
    // The post is fixed while the sheet is open.
  }, [imageAllowed]);
  const touch =
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const inbox = useApi<InboxEntry[]>(canMessage ? '/messages/conversations' : null);
  const friends = useSocialApi<{ people: SocialPerson[] }>(canMessage && !actingPageId() ? FRIENDS_KEY : null);
  const [sent, setSent] = useState<Record<string, string>>({});
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showLink, setShowLink] = useState(false);
  const linkInput = useRef<HTMLInputElement>(null);
  // A link-only post's link carries its key: without it the link opens for nobody new.
  const urlOf = (shared: FoodPost) => {
    const link = new URL(`/posts/${shared.id}`, publicOrigin());
    if (shared.shareKey) link.searchParams.set('k', shared.shareKey);
    return link.href;
  };
  const url = () => (post ? urlOf(post) : '');
  const canNativeShare = canShareLink();
  const authorId = given && !given.isOwner ? given.author?.userId : undefined;
  const heads = canMessage ? shareHeads(inbox.data, friends.data?.people, authorId) : [];
  const loadingHeads = canMessage && (inbox.isLoading || friends.isLoading) && !heads.length;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function sendTo(head: Head) {
    if (sending || sent[head.userId]) return;
    setSending(head.userId);
    setError('');
    try {
      const shared = await getPost();
      const conversationId = head.conversationId ?? (await openConversation(head.userId));
      await api.post(`/messages/conversations/${conversationId}/messages`, {
        requestId: crypto.randomUUID(),
        postId: shared.id,
      });
      setSent((all) => ({ ...all, [head.userId]: conversationId }));
    } catch (caught) {
      setError(errorText(caught, 'Could not send the post.'));
    } finally {
      setSending(null);
    }
  }

  async function copyLink() {
    setError('');
    let link: string;
    try {
      link = urlOf(await getPost());
    } catch (caught) {
      setError(errorText(caught, 'Could not make the link.'));
      return;
    }
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(link);
      setNotice('Link copied. The post’s audience still applies.');
    } catch {
      setShowLink(true);
      setNotice('Select the link to copy it.');
      requestAnimationFrame(() => linkInput.current?.select());
    }
  }

  async function nativeShare() {
    let link: string;
    try {
      link = urlOf(await getPost());
    } catch (caught) {
      setError(errorText(caught, 'Could not make the link.'));
      return;
    }
    const result = await shareLink({ title, url: link });
    if (result === 'shared') onClose();
    else if (result === 'unavailable') void copyLink();
  }

  async function shareImage(app?: string) {
    if (!image) return;
    setError('');
    const result = await shareImageFile(image, title);
    if (result === 'saved')
      setNotice(
        app ? `Image saved. Open ${app} and add it to your Story or a post.` : 'Image saved.',
      );
    if (result === 'shared') onClose();
  }
  function openTarget(target: ShareTarget) {
    window.open(shareTargetUrl(target, url(), title), '_blank', 'noopener,noreferrer');
  }

  // The sheet takes its own touches: the page behind stays still, and pulling it down closes it.
  const drag = useSheetDrag(onClose);
  const sentTo = Object.entries(sent);
  const imageState = { disabled: !image, busy: !image && !imageFailed };
  // LP-462: on <body>, like every dialog: rendered inside a tab, the floating tab bar sat over it.
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div ref={drag.overlay} className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain" data-no-tab-swipe>
      <div className="absolute inset-0 bg-black/60" onClick={onClose} aria-hidden />
      <div
        ref={drag.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={given ? 'Share post' : `Share ${title}`}
        className="relative w-full max-w-md rounded-t-3xl border border-b-0 border-border bg-surface-raised pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-2xl"
      >
        {/* The grip: pull the sheet down by it, or by anywhere on the sheet, to close. */}
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-ink/20" aria-hidden />
        <div className="flex items-center justify-between px-4 pb-2">
          <h3 className="text-sm font-semibold">Share</h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-ink/5"
          >
            <X size={17} />
          </button>
        </div>

        {canMessage && (
          <div className="border-b border-border pb-3">
            {loadingHeads ? (
              <p className="px-4 py-6 text-center text-xs text-ink-muted">Loading chats…</p>
            ) : !heads.length ? (
              <p className="px-4 py-4 text-center text-xs text-ink-muted">
                {authorId && (inbox.data?.length || friends.data?.people.length)
                  ? 'No one else to send it to yet.'
                  : 'Add friends to send them posts.'}
              </p>
            ) : (
              <ul className="flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
                {heads.map((head) => {
                  const done = !!sent[head.userId];
                  return (
                    <li key={head.userId} className="w-16 shrink-0">
                      <button
                        type="button"
                        aria-label={done ? `Sent to ${head.displayName}` : `Send to ${head.displayName}`}
                        disabled={!!sending && sending !== head.userId}
                        onClick={() => void sendTo(head)}
                        className="flex w-full flex-col items-center gap-1.5 disabled:opacity-50"
                      >
                        <span className="relative">
                          <Avatar name={head.displayName} url={head.avatarUrl} size={56} />
                          {(done || sending === head.userId) && (
                            <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-surface-raised bg-accent-solid text-on-accent">
                              {done ? (
                                <Check size={13} strokeWidth={3} />
                              ) : (
                                <Loader2 size={13} className="animate-spin" />
                              )}
                            </span>
                          )}
                        </span>
                        <span className="w-full truncate text-center text-[11px] leading-tight">
                          {done ? 'Sent' : head.displayName.split(' ')[0]}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="flex gap-6 px-4 pt-3">
          {item && (
            <SheetAction
              label="Post"
              onClick={() => {
                onClose();
                item.onPostToWall();
              }}
            >
              <SquarePlus size={21} />
            </SheetAction>
          )}
          {repost && (
            <SheetAction
              label={repost.reposted ? 'Reposted' : 'Repost'}
              pressed={repost.reposted}
              disabled={repost.disabled}
              onClick={repost.onToggle}
            >
              <Repeat2 size={21} />
            </SheetAction>
          )}
          {onSaveFoods && (
            <SheetAction
              label="Save foods"
              onClick={() => {
                onClose();
                onSaveFoods();
              }}
            >
              <UtensilsCrossed size={20} />
            </SheetAction>
          )}
          <SheetAction label="Copy link" onClick={() => void copyLink()}>
            <Link2 size={21} />
          </SheetAction>
          {canNativeShare && (
            <SheetAction label="More…" onClick={() => void nativeShare()}>
              <Share size={20} />
            </SheetAction>
          )}
        </div>

        {post && (<>
        <p className="px-4 pt-4 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
          Share to
        </p>
        <div className="flex gap-4 overflow-x-auto px-4 pt-2 [scrollbar-width:none]">
          {imageAllowed && !imageFailed && (
            <>
              <AppAction
                label="Instagram"
                className="bg-gradient-to-tr from-amber-400 via-rose-500 to-fuchsia-600"
                {...imageState}
                onClick={() => void shareImage('Instagram')}
              >
                <BrandIcon name="instagram" />
              </AppAction>
              <AppAction
                label="TikTok"
                className="bg-black ring-1 ring-white/20"
                {...imageState}
                onClick={() => void shareImage('TikTok')}
              >
                <BrandIcon name="tiktok" />
              </AppAction>
            </>
          )}
          <AppAction label="WhatsApp" className="bg-[#25D366]" onClick={() => openTarget('whatsapp')}>
            <BrandIcon name="whatsapp" />
          </AppAction>
          {touch && (
            <AppAction
              label="Messenger"
              className="bg-gradient-to-tr from-sky-500 via-violet-500 to-pink-500"
              onClick={() => openTarget('messenger')}
            >
              <BrandIcon name="messenger" />
            </AppAction>
          )}
          <AppAction label="Facebook" className="bg-[#1877F2]" onClick={() => openTarget('facebook')}>
            <BrandIcon name="facebook" size={28} />
          </AppAction>
          <AppAction label="X" className="bg-black ring-1 ring-white/20" onClick={() => openTarget('x')}>
            <BrandIcon name="x" size={22} />
          </AppAction>
          {imageAllowed && !imageFailed && (
            <AppAction
              label="Save image"
              className="bg-ink/10 !text-ink"
              {...imageState}
              onClick={() => void shareImage()}
            >
              <Download size={20} />
            </AppAction>
          )}
        </div>
        </>)}

        <div className="space-y-2 px-4 pt-3">
          {showLink && (
            <input
              ref={linkInput}
              className="field"
              aria-label="Post link"
              readOnly
              value={url()}
              onFocus={(event) => event.target.select()}
            />
          )}
          {error && <ErrorNote message={error} />}
          {notice && (
            <p role="status" className="text-xs text-ink-muted">
              {notice}
            </p>
          )}
          {repost?.reposted && (
            <p role="status" className="text-xs text-ink-muted">
              On your wall
              {repost.count > 1 ? ` · reposted by ${repost.count.toLocaleString()} people` : ''}.
            </p>
          )}
          {sentTo.length === 1 && (
            <Link href={`/messages/${sentTo[0][1]}`} className="block text-xs text-accent hover:underline">
              Open the conversation
            </Link>
          )}
          <p className="text-[11px] text-ink-faint">
            {!given
              ? 'Sent or linked, it is not on your wall or in any feed: it opens for the people you send it to, and for anyone signed in who has its link. “Post” puts it on your wall instead.'
              : post?.linkOnly
                ? 'Not on any wall or feed. It opens for the people you send it to, and for anyone signed in who has its link.'
                : given.audience === 'public'
                  ? 'This post is public: its link opens for anyone signed in, and shows a preview to everyone else.'
                  : given.isOwner
                    ? 'Links open only for people this post is shared with.'
                    : `Only the people ${given.author?.displayName ?? 'its author'} shared this post with can open it: anyone else you send it to sees “Post unavailable”.`}
            {!given
              ? ''
              : imageAllowed
                ? ' An image can be shared anywhere.'
                : ' Images are for your own and public posts, so this one stays with its audience.'}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SheetAction({
  label,
  onClick,
  pressed,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className="flex w-16 flex-col items-center gap-1.5 disabled:opacity-50"
    >
      <span
        className={`flex h-14 w-14 items-center justify-center rounded-full ${pressed ? 'bg-success-solid/15 text-success' : 'bg-ink/5 text-ink'}`}
      >
        {children}
      </span>
      <span className="text-[11px]">{label}</span>
    </button>
  );
}

function AppAction({
  label,
  className,
  onClick,
  disabled,
  busy,
  children,
}: {
  label: string;
  className: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={busy ? `${label} (preparing image)` : label}
      className="flex w-16 shrink-0 flex-col items-center gap-1.5 disabled:opacity-60"
    >
      <span
        className={`flex h-14 w-14 items-center justify-center rounded-2xl text-white ${className}`}
      >
        {busy ? <Loader2 size={20} className="animate-spin" /> : children}
      </span>
      <span className="text-[11px]">{label}</span>
    </button>
  );
}

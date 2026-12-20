'use client';

import { useState } from 'react';
import { Lock, Send } from 'lucide-react';
import type { FoodPost, PortalState } from '@life-portal/shared-types';
import { useApi } from '../lib/hooks';
import { messagingAvailable } from './messages';
import { PostShareSheet } from './post-share-sheet';

/**
 * LP-478: a link-only post is what someone sent in a message (`share-item.tsx`), and it opens as
 * that: this line on top, the content, and none of a post's like, comment, repost or share (the
 * server refuses them too). Without it people took it for a public post. LP-481: the line says what
 * `readable()` allows (anyone signed in with the link, as the Share sheet says), and not "in a
 * message", since the viewer may have been given the link elsewhere.
 */
export function SentInMessageNote({ post }: { post: FoodPost }) {
  return (
    <p className="-mt-1 mb-3 flex items-start gap-2 rounded-xl bg-surface px-3 py-2 text-xs text-ink-muted">
      <Lock size={14} className="mt-px shrink-0" aria-hidden="true" />
      <span>
        {post.isOwner
          ? 'You sent this privately. It is not on any wall or feed: only the people you sent it to, or anyone signed in who has its link, can open it.'
          : `${post.author.displayName} sent this privately. It is not on any wall or feed: only the people ${post.author.displayName} sent it to, or anyone signed in who has its link, can open it.`}
      </span>
    </p>
  );
}

/**
 * In place of the like, comment and share bar: Save foods for a reader (as the bar has it), and
 * for the author Send again, the share sheet without repost.
 */
export function SentInMessageFooter({ post, onSaveFoods, openShare = false }: { post: FoodPost; onSaveFoods?: () => void; openShare?: boolean }) {
  const access = useApi<PortalState>('/portal').data?.access;
  const [sharing, setSharing] = useState(openShare && post.isOwner);
  if (!onSaveFoods && !post.isOwner) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {onSaveFoods && (
        <button type="button" className="btn-ghost" onClick={onSaveFoods}>
          Save foods
        </button>
      )}
      {post.isOwner && (
        <button type="button" className="btn-ghost" onClick={() => setSharing(true)}>
          <Send size={15} aria-hidden="true" />
          Send again
        </button>
      )}
      {sharing && <PostShareSheet post={post} canMessage={messagingAvailable(access)} onClose={() => setSharing(false)} />}
    </div>
  );
}

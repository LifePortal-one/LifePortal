'use client';
import clsx from 'clsx';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Check } from 'lucide-react';
import { GROUP_LIMITS, type ConversationView, type SocialPerson } from '@life-portal/shared-types';
import { api } from '../lib/api';
import { revalidate } from '../lib/hooks';
import { useAuth } from '../lib/auth-context';
import { Avatar } from './avatar';
import { ErrorNote, Input, Modal } from './ui';
import { GroupChallenges } from './challenges';

/**
 * Spec 057, slice 1: group chats. A group is you and some of your friends (up to 100), with a
 * name and an emoji; open (anyone adds and removes) or closed (the admin does), anyone leaves.
 */

const EMOJIS = ['👥', '💪', '🏋️', '🏃', '🥗', '🔥', '🏆', '⛷️', '🚴', '❤️'];

/** A group's round mark: its emoji on a tinted circle, where a person would have a photo. */
export function GroupAvatar({ emoji, size = 52 }: { emoji: string; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full bg-accent-solid/15"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}
      aria-hidden
    >
      {emoji}
    </span>
  );
}

/** Friends to tick, for a new group or to add to one. */
function FriendPicker({ friends, chosen, onToggle, exclude = [] }: { friends: SocialPerson[]; chosen: string[]; onToggle: (id: string) => void; exclude?: string[] }) {
  const shown = friends.filter((person) => !exclude.includes(person.userId) && !person.isPage);
  if (!shown.length) return <p className="text-sm text-ink-muted">No friends left to add.</p>;
  return (
    <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto">
      {shown.map((person) => {
        const on = chosen.includes(person.userId);
        return (
          <li key={person.userId}>
            <button type="button" className="press flex w-full items-center gap-3 py-2 text-left" aria-pressed={on} onClick={() => onToggle(person.userId)}>
              <Avatar name={person.displayName} url={person.avatarUrl} size={36} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{person.displayName}</span>
              <span className={clsx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border', on ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border')}>
                {on && <Check size={14} aria-hidden />}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** "New group": a name, an emoji, and friends. */
export function NewGroupSheet({ open, onClose, friends }: { open: boolean; onClose: () => void; friends: SocialPerson[] }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [emoji, setEmoji] = useState(EMOJIS[0]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [openGroup, setOpenGroup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => setChosen((now) => (now.includes(id) ? now.filter((each) => each !== id) : now.length + 1 >= GROUP_LIMITS.members ? now : [...now, id]));
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = await api.post<{ id: string }>('/messages/groups', { title, emoji, memberIds: chosen, open: openGroup });
      void revalidate('/messages/conversations');
      onClose();
      setTitle('');
      setChosen([]);
      router.push(`/messages/${made.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The group could not be made.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="New group" submitLabel={busy ? 'Making…' : 'Make the group'} onSubmit={title.trim() && chosen.length && !busy ? () => void create() : undefined}>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <GroupAvatar emoji={emoji} size={44} />
          <Input aria-label="Group name" placeholder="Group name" maxLength={GROUP_LIMITS.title} value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1 py-1" data-no-tab-swipe>
          {EMOJIS.map((each) => (
            <button key={each} type="button" aria-pressed={each === emoji} className={clsx('press h-10 w-10 shrink-0 rounded-full text-xl', each === emoji ? 'bg-accent-solid/20 ring-2 ring-accent-solid' : 'bg-surface-raised')} onClick={() => setEmoji(each)}>
              {each}
            </button>
          ))}
        </div>
        <OpenSwitch open={openGroup} onChange={setOpenGroup} />
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Friends · {chosen.length} chosen</p>
        <FriendPicker friends={friends} chosen={chosen} onToggle={toggle} />
        {error && <ErrorNote message={error} />}
      </div>
    </Modal>
  );
}

/** Open: anyone in the group adds their friends and removes people. Closed: only the admin. */
function OpenSwitch({ open, onChange, disabled }: { open: boolean; onChange: (open: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-sm font-medium">Anyone can add or remove people</span>
        <span className="block text-xs text-ink-muted">{open ? 'Everyone in the group can add their friends and remove people (never the admin).' : 'Only the admin adds and removes people.'} Anyone can always leave.</span>
      </span>
      <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent" checked={open} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

/** Tapping a group's header: its people, add friends, rename (admin), remove, leave. */
export function GroupSheet({ id, view, open, onClose, onChanged, friends }: { id: string; view: ConversationView; open: boolean; onClose: () => void; onChanged: () => void; friends: SocialPerson[] }) {
  const router = useRouter();
  const { user } = useAuth();
  const group = view.group!;
  const admin = group.adminId === user?.id;
  // LP-468: a group gift's chat follows the gift; people join and leave the gift, not the chat.
  const gift = !!group.giftWishId;
  // Spec 057: who may add and remove here.
  const manages = !gift && (admin || group.open);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [title, setTitle] = useState(group.title);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
      onChanged();
      void revalidate('/messages/conversations');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work. Try again.');
    }
  };
  return (
    <>
      <Modal open={open && !leaving} onClose={onClose} title={`${group.emoji} ${group.title}`}>
        <div className="space-y-4">
          {admin && (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (title.trim() && title.trim() !== group.title) void run(() => api.patch(`/messages/groups/${id}`, { title }));
              }}
            >
              <Input aria-label="Group name" maxLength={GROUP_LIMITS.title} value={title} onChange={(event) => setTitle(event.target.value)} />
              <button type="submit" className="btn-ghost shrink-0" disabled={!title.trim() || title.trim() === group.title}>
                Rename
              </button>
            </form>
          )}
          {admin && !gift && <OpenSwitch open={group.open} onChange={(open) => void run(() => api.patch(`/messages/groups/${id}`, { open }))} />}
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">{group.members.length} people</p>
            <ul className="divide-y divide-border/60">
              {group.members.map((member) => (
                <li key={member.userId} className="flex items-center gap-3 py-2">
                  <Avatar name={member.displayName} url={member.avatarUrl} size={36} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {member.userId === user?.id ? 'You' : member.displayName}
                    {member.userId === group.adminId && <span className="ml-1.5 text-xs font-normal text-ink-faint">Admin</span>}
                  </span>
                  {manages && member.userId !== user?.id && member.userId !== group.adminId && (
                    <button type="button" className="btn-ghost px-3 text-xs text-danger" onClick={() => void run(() => api.delete(`/messages/groups/${id}/members/${member.userId}`))}>
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
          {adding ? (
            <div className="space-y-2">
              <FriendPicker friends={friends} chosen={chosen} exclude={group.members.map((member) => member.userId)} onToggle={(memberId) => setChosen((now) => (now.includes(memberId) ? now.filter((each) => each !== memberId) : [...now, memberId]))} />
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!chosen.length}
                  onClick={() =>
                    void run(async () => {
                      await api.post(`/messages/groups/${id}/members`, { userIds: chosen });
                      setChosen([]);
                      setAdding(false);
                    })
                  }
                >
                  Add {chosen.length || ''}
                </button>
                <button type="button" className="btn-ghost" onClick={() => setAdding(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            manages && group.members.length < GROUP_LIMITS.members && (
              <button type="button" className="btn-ghost text-accent" onClick={() => setAdding(true)}>
                + Add friends
              </button>
            )
          )}
          {/* Spec 057, slice 2. */}
          <GroupChallenges groupId={id} />
          {error && <ErrorNote message={error} />}
          {gift ? (
            <Link href={`/wishlist?wish=${group.giftWishId}`} className="block text-sm font-medium text-accent hover:underline">
              This chat follows its group gift: join or leave the gift there
            </Link>
          ) : (
            <button type="button" className="btn-ghost text-danger" onClick={() => setLeaving(true)}>
              Leave the group
            </button>
          )}
        </div>
      </Modal>
      <Modal
        open={leaving}
        onClose={() => setLeaving(false)}
        title="Leave the group?"
        submitLabel="Leave"
        onSubmit={() =>
          void api
            .delete(`/messages/groups/${id}/members/${user?.id}`)
            .then(() => {
              setLeaving(false);
              onClose();
              void revalidate('/messages/conversations');
              router.push('/messages');
            })
            .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'You could not leave just now.'))
        }
      >
        <p className="text-sm text-ink-muted">You stop getting its messages. {admin ? 'Someone else becomes its admin.' : ''} Your messages stay for the others until you delete your account.</p>
      </Modal>
    </>
  );
}

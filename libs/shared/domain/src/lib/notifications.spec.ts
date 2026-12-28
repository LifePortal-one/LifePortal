import { FEATURE_IDS, type FeatureAccess } from '@life-portal/shared-types';
import {
  badgeEarnedText,
  collapseCutoff,
  groupActivity,
  isPushServiceEndpoint,
  notificationTag,
  notificationText,
  pageNotification,
  shouldNotify,
  shouldRemind,
  type ActivityRow,
} from './notifications';

const all = Object.fromEntries(FEATURE_IDS.map((id) => [id, true])) as FeatureAccess;
const event = {
  type: 'postLike' as const,
  recipientId: 'owner',
  actorId: 'fan',
};
const base = {
  event,
  prefs: { enabled: true },
  requires: ['social', 'foodPosts'] as const,
  recipientAccess: all,
  actorAccess: all,
  connection: { blockedBy: [], mutedBy: [] },
};

describe('shouldNotify', () => {
  it('sends when every rule passes, treating untouched types as on', () => {
    expect(shouldNotify({ ...base, requires: [...base.requires] })).toBeNull();
    expect(
      shouldNotify({ ...base, requires: [...base.requires], connection: null }),
    ).toBeNull();
  });
  it('never notifies about your own action', () => {
    expect(
      shouldNotify({
        ...base,
        requires: [],
        event: { ...event, actorId: 'owner' },
      }),
    ).toBe('self');
  });
  it('lets a self-allowed type (a badge) through, and still applies its turn-off switch', () => {
    const own = {
      ...base,
      requires: ['social' as const],
      event: {
        type: 'badgeEarned' as const,
        recipientId: 'owner',
        actorId: 'owner',
      },
      connection: null,
    };
    expect(shouldNotify({ ...own, selfAllowed: true })).toBeNull();
    expect(shouldNotify(own)).toBe('self');
    expect(
      shouldNotify({
        ...own,
        selfAllowed: true,
        prefs: { enabled: true, types: { badgeEarned: false } },
      }),
    ).not.toBeNull();
  });
  it('needs the main switch on and the type not turned off', () => {
    expect(shouldNotify({ ...base, requires: [], prefs: undefined })).toBe(
      'not-enabled',
    );
    expect(
      shouldNotify({ ...base, requires: [], prefs: { enabled: false } }),
    ).toBe('not-enabled');
    expect(
      shouldNotify({
        ...base,
        requires: [],
        prefs: { enabled: true, types: { postLike: false, postComment: true } },
      }),
    ).toBe('type-off');
  });
  it('needs push and every required feature for the recipient, and social for the actor', () => {
    expect(
      shouldNotify({
        ...base,
        requires: [...base.requires],
        recipientAccess: { ...all, push: false },
      }),
    ).toBe('recipient-feature');
    expect(
      shouldNotify({
        ...base,
        requires: [...base.requires],
        recipientAccess: { ...all, foodPosts: false },
      }),
    ).toBe('recipient-feature');
    expect(
      shouldNotify({
        ...base,
        requires: [],
        actorAccess: { ...all, social: false },
      }),
    ).toBe('actor-feature');
  });
  it('skips blocks in either direction and actors the recipient muted', () => {
    for (const blocker of ['owner', 'fan'])
      expect(
        shouldNotify({
          ...base,
          requires: [],
          connection: { blockedBy: [blocker], mutedBy: [] },
        }),
      ).toBe('blocked');
    expect(
      shouldNotify({
        ...base,
        requires: [],
        connection: { blockedBy: [], mutedBy: ['owner'] },
      }),
    ).toBe('muted');
    // The actor muting the recipient does not silence the recipient's notifications.
    expect(
      shouldNotify({
        ...base,
        requires: [],
        connection: { blockedBy: [], mutedBy: ['fan'] },
      }),
    ).toBeNull();
  });
});

describe('a reply to a comment', () => {
  it('says so, with the reply only when previews are on', () => {
    const event = { type: 'commentReply' as const, actorName: 'Ana', commentText: 'Agreed, thanks' };
    expect(notificationText(event, { showCommentPreviews: false })).toEqual({ title: 'Ana', body: 'replied to your comment' });
    expect(notificationText(event, { showCommentPreviews: true })).toEqual({ title: 'Ana', body: 'replied to your comment: Agreed, thanks' });
  });
});

describe('a like on a comment', () => {
  it('says so, names the others in a burst, and quotes the comment only with previews on', () => {
    const event = { type: 'commentLike' as const, actorName: 'Ana', commentText: 'Great tip' };
    expect(notificationText(event, { showCommentPreviews: false })).toEqual({ title: 'Ana', body: 'liked your comment' });
    expect(notificationText(event, { showCommentPreviews: true })).toEqual({ title: 'Ana', body: 'liked your comment: Great tip' });
    expect(notificationText(event, { showCommentPreviews: false, others: 2 })).toEqual({ title: 'Ana', body: 'and 2 others liked your comment' });
  });
  it('groups likes per comment in Activity', () => {
    const row = (actor: string, comment: string): ActivityRow => ({ type: 'commentLike', actorId: actor, actorName: actor, targetId: comment, url: `/posts/p1?comment=${comment}`, createdAt: new Date('2026-12-01T10:00:00Z') });
    const items = groupActivity([row('a', 'c1'), row('b', 'c1'), row('c', 'c2')]);
    expect(items.map((item) => [item.id, item.actors.length])).toEqual([['commentLike:c1', 2], ['commentLike:c2', 1]]);
  });
});

describe('pageNotification (spec 040)', () => {
  it('is titled with the page, names the actor in the body and opens as the page', () => {
    expect(pageNotification({ title: 'Ana', body: 'commented on your post' }, '/posts/p1', { id: 'pg1', name: 'Kitchen' })).toEqual({
      title: 'Kitchen (page)',
      body: 'Ana: commented on your post',
      url: '/posts/p1?as=pg1',
    });
    expect(pageNotification({ title: 'Ana', body: 'x' }, '/posts/p1?c=2', { id: 'pg1', name: '' })).toMatchObject({ title: 'Your page (page)', url: '/posts/p1?c=2&as=pg1' });
  });
});

describe('collapse helpers', () => {
  it('computes the window cutoff from an explicit now', () => {
    expect(
      collapseCutoff(new Date('2026-11-03T10:15:00Z'), 15 * 60_000).toISOString(),
    ).toBe('2026-11-03T10:00:00.000Z');
  });
  it('builds a tag per type and target', () => {
    expect(notificationTag('postLike', 'p1')).toBe('postLike:p1');
  });
});

describe('notificationText', () => {
  const off = { showCommentPreviews: false };
  it('words each type with only names, the action and the own post title', () => {
    expect(
      notificationText({ type: 'friendRequest', actorName: 'Ana' }, off),
    ).toEqual({ title: 'Ana', body: 'sent you a friend request' });
    expect(
      notificationText({ type: 'friendAccepted', actorName: 'Ana' }, off),
    ).toEqual({ title: 'Ana', body: 'accepted your friend request' });
    expect(
      notificationText(
        { type: 'postLike', actorName: 'Ana', postTitle: 'Tuesday lunch' },
        off,
      ).body,
    ).toBe('liked “Tuesday lunch”');
  });
  it('LP-279: says only the creator decision, never a reason', () => {
    expect(notificationText({ type: 'creatorProgram', actorName: '', targetId: 'approved' }, off)).toEqual({ title: 'LifePortal creator', body: 'You’re a LifePortal creator: Plus is on. Next: join our program on Trybe.' });
    expect(notificationText({ type: 'creatorProgram', actorName: '', targetId: 'declined' }, off).body).toBe('We have answered your creator application.');
    expect(notificationText({ type: 'creatorProgram', actorName: '', targetId: 'revoked' }, off).body).toContain('Plus has ended');
  });
  it('LP-468: keeps whose gift it is off the lock screen', () => {
    const lines = ['letGo', 'today', 'lapsed'].map((kind) => notificationText({ type: 'wishReminder', actorName: '', targetId: `w1:${kind}` }, off));
    expect(lines[0].body).toContain('last day you can let it go');
    expect(lines[1].body).toContain('Today is the day');
    expect(lines[2].body).toContain('open again');
    expect(notificationText({ type: 'wishGroupInvite', actorName: 'Ana', targetId: 'w1' }, off)).toEqual({ title: 'Ana', body: 'invited you to chip in on a group gift' });
  });
  it('counts collapsed likes', () => {
    const like = { type: 'postLike' as const, actorName: 'Ana', postTitle: 'Lunch' };
    expect(notificationText(like, { ...off, others: 1 }).body).toBe(
      'and 1 other liked “Lunch”',
    );
    expect(notificationText(like, { ...off, others: 4 }).body).toBe(
      'and 4 others liked “Lunch”',
    );
  });
  it('shows comment text only when previews are on, clipped', () => {
    const comment = {
      type: 'postComment' as const,
      actorName: 'Ana',
      postTitle: 'Lunch',
      commentText: 'x'.repeat(200),
    };
    expect(notificationText(comment, off).body).toBe('commented on “Lunch”');
    const shown = notificationText(comment, { showCommentPreviews: true }).body;
    expect(shown.startsWith('commented on “Lunch”: x')).toBe(true);
    expect(shown.length).toBeLessThanOrEqual('commented on “Lunch”: '.length + 80);
  });
  it('clips long titles and falls back when names or titles are empty', () => {
    const text = notificationText(
      { type: 'postLike', actorName: '  ', postTitle: 'y'.repeat(100) },
      off,
    );
    expect(text.title).toBe('Someone');
    expect(text.body.length).toBeLessThan(80);
    expect(
      notificationText({ type: 'postLike', actorName: 'Ana' }, off).body,
    ).toBe('liked your post');
  });
  it('ignores any extra fields a caller might pass', () => {
    const leaky = {
      type: 'postLike' as const,
      actorName: 'Ana',
      postTitle: 'Lunch',
      calories: 812,
    } as Parameters<typeof notificationText>[0];
    expect(JSON.stringify(notificationText(leaky, off))).not.toContain('812');
  });
});

describe('groupActivity', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 3, 10, minute));
  const like = (actor: string, minute: number, post = 'p1'): ActivityRow => ({
    type: 'postLike',
    actorId: actor,
    actorName: actor.toUpperCase(),
    targetId: post,
    url: `/posts/${post}`,
    postTitle: 'Lunch',
    createdAt: at(minute),
  });
  it('groups likes per post, newest actors first, and counts the rest', () => {
    const items = groupActivity([
      like('a', 1),
      like('b', 2),
      like('c', 3),
      like('d', 4),
      like('e', 5),
      like('z', 6, 'p2'),
    ]);
    expect(items.map((i) => i.id)).toEqual(['postLike:p2', 'postLike:p1']);
    expect(items[1].actors.map((a) => a.userId)).toEqual(['e', 'd', 'c']);
    expect(items[1].othersCount).toBe(2);
    expect(items[1].createdAt).toBe(at(5).toISOString());
  });
  it('keeps every comment and friend event separate', () => {
    const comment = (minute: number): ActivityRow => ({
      ...like('a', minute),
      type: 'postComment',
    });
    expect(groupActivity([comment(1), comment(2)])).toHaveLength(2);
  });
  it('marks items newer than the last visit unseen', () => {
    const items = groupActivity([like('a', 1, 'p1'), like('b', 9, 'p2')], at(5));
    expect(items.map((i) => i.unseen)).toEqual([true, false]);
    expect(groupActivity([like('a', 1)])[0].unseen).toBe(true);
  });
});

describe('isPushServiceEndpoint', () => {
  it('accepts the major push services over HTTPS only', () => {
    for (const url of [
      'https://web.push.apple.com/QGx',
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=1',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
    ])
      expect(isPushServiceEndpoint(url)).toBe(true);
  });
  it('refuses anything that could point the server elsewhere', () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://evil.example.com/push.apple.com',
      'https://push.apple.com.evil.example/x',
      'https://user:pw@fcm.googleapis.com/x',
      'https://127.0.0.1/',
      'not a url',
    ])
      expect(isPushServiceEndpoint(url)).toBe(false);
  });
});

describe('notificationText for messages', () => {
  const message = {
    type: 'message' as const,
    actorName: 'Ana',
    messageText: 'Lunch at 1?',
  };
  it('hides the text unless message previews are on', () => {
    expect(notificationText({ ...message, messageKind: 'text' }, { showCommentPreviews: true })).toEqual({
      title: 'Ana',
      body: 'sent you a message',
    });
    expect(
      notificationText(
        { ...message, messageKind: 'text' },
        { showCommentPreviews: false, showMessagePreviews: true },
      ).body,
    ).toBe('Lunch at 1?');
  });
  it('says a post was shared, never its content', () => {
    expect(
      notificationText(
        { ...message, messageKind: 'post' },
        { showCommentPreviews: false, showMessagePreviews: true },
      ).body,
    ).toBe('shared a post');
    expect(notificationText({ ...message, messageKind: 'media', messageVideo: true }, { showCommentPreviews: false, showMessagePreviews: false }).body).toBe('sent you a video');
    // LP-84: a photo says so; its caption is never previewed.
    expect(notificationText({ ...message, messageKind: 'media', messageText: 'caption' }, { showCommentPreviews: false, showMessagePreviews: false }).body).toBe('sent you a photo');
  });
});

describe('notificationText for several unread messages (owner, 2026-12-06)', () => {
  const base = { type: 'message' as const, actorName: 'Ana', messageKind: 'text' as const, messageText: 'and you?' };
  it('lists the newest unread lines with previews on, oldest first', () => {
    const lines = ['one', 'two', 'three', 'four', 'and you?'];
    expect(notificationText({ ...base, unreadLines: lines, unreadCount: 5 }, { showCommentPreviews: false, showMessagePreviews: true }).body).toBe('two\nthree\nfour\nand you?');
  });
  it('counts them, never shows them, with previews off', () => {
    expect(notificationText({ ...base, unreadLines: ['hi', 'and you?'], unreadCount: 2 }, { showCommentPreviews: false }).body).toBe('sent you 2 messages');
    expect(notificationText({ ...base, groupTitle: 'Gym crew', unreadCount: 3 }, { showCommentPreviews: false }).body).toBe('3 new messages');
    // LP-548: a tag says so, whatever else is unread; the words only with previews on.
    const tagged = { ...base, groupTitle: 'Gym crew', tagged: true, messageText: '@Beka come', unreadCount: 3, unreadLines: ['a', 'b', 'c'] };
    expect(notificationText(tagged, { showCommentPreviews: false }).body).toBe('tagged you in a message');
    expect(notificationText(tagged, { showCommentPreviews: false, showMessagePreviews: true }).body).toBe('tagged you: @Beka come');
  });
  it('is the single message as before when only one is unread', () => {
    expect(notificationText({ ...base, unreadLines: ['and you?'], unreadCount: 1 }, { showCommentPreviews: false, showMessagePreviews: true }).body).toBe('and you?');
  });
});

describe('badgeEarnedText', () => {
  it('names one badge at its tier, and counts several', () => {
    expect(badgeEarnedText('loggingStreak', 30).body).toMatch(/30/);
    expect(badgeEarnedText('loggingStreak', 30, 3)).toEqual({
      title: 'New badges',
      body: 'You earned 3 badges',
    });
    expect(badgeEarnedText('retired', 1).body).toBe('You earned a badge');
  });

  it('is what notificationText returns for the type', () => {
    expect(
      notificationText(
        {
          type: 'badgeEarned',
          actorName: 'You',
          targetId: 'firstWorkout',
          badgeTier: 1,
          count: 1,
        },
        { showCommentPreviews: false, showMessagePreviews: false, others: 0 },
      ),
    ).toEqual(badgeEarnedText('firstWorkout', 1, 1));
  });
});

describe('shouldRemind (spec 025)', () => {
  const remind = { type: 'restOver' as const, prefs: { enabled: true }, requires: ['training' as const], recipientAccess: all };
  it('sends with notifications on, the type on and the features present', () => {
    expect(shouldRemind(remind)).toBeNull();
  });
  it('honours the recipient’s own switches and features', () => {
    expect(shouldRemind({ ...remind, prefs: undefined })).toBe('not-enabled');
    expect(shouldRemind({ ...remind, prefs: { enabled: true, types: { restOver: false } } })).toBe('type-off');
    expect(shouldRemind({ ...remind, recipientAccess: { ...all, push: false } })).toBe('recipient-feature');
    expect(shouldRemind({ ...remind, recipientAccess: { ...all, training: false } })).toBe('recipient-feature');
  });
  it('keeps lock-screen text generic', () => {
    expect(notificationText({ type: 'restOver', actorName: '' }, { showCommentPreviews: false })).toEqual({
      title: 'Rest over',
      body: 'Time for your next set.',
    });
  });
});

describe('tournament reminders (#12)', () => {
  it('keep lock-screen text generic: no exercise, rank, group or member', () => {
    for (const type of ['tournamentEnrollmentOpen', 'tournamentGroupAssigned', 'tournamentResultsReady'] as const) {
      const text = notificationText({ type, actorName: '' }, { showCommentPreviews: false });
      expect(text.title).toBe('Tournaments');
      expect(text.body).not.toMatch(/kg|rank|bench|squat/i);
    }
  });
});

describe('an invitation to run a page (spec 045)', () => {
  it('names the page', () => {
    expect(notificationText({ type: 'pageInvite', actorName: 'Ana', pageName: 'Georgian Table' }, { showCommentPreviews: false })).toEqual({
      title: 'Ana',
      body: 'invited you to help run Georgian Table',
    });
  });
});

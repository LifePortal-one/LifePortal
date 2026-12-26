# Messages (direct messages between friends)

One-to-one conversations between accepted friends, Instagram-style but small. It is a platform
module, so it has no Home card. It is reached from the **Messages** bottom tab (after Home, with
the unread count), a friend's profile (**Message**) and a post's **Send** button.

Spec, research and contracts: [specs/013-direct-messages](../../specs/013-direct-messages/spec.md).

## Gates

- **Feature flag `messages`.** On for internal and developer accounts, off in production by
  default.
- **Sending** needs both members to have `messages` and `social`, to be accepted friends, and
  to have no block in either direction (`canMessage` in `libs/shared/domain/src/lib/messages.ts`).
- **History stays readable** after unfriending or blocking. Only sending stops.

## Collections

Schemas are in `apps/api/src/messages/messages.schemas.ts`. Nothing derived is stored
(principle III): inbox order, last message, unread counts and "Seen" are all worked out on read.

- **`conversations`**:
  - Fields: `kind: 'direct'`, `pair` (sorted member IDs; partial unique index, so one per
    pair), `memberIds` (indexed) and per-member `members[{userId, lastReadAt?, deliveredAt?,
    viewingAt?, muted?}]`, and `quickReaction?` (LP-266: what a double tap sends, one emoji;
    absent means ❤️; either member changes it for both).
  - `deliveredAt` (LP-266) is when that member's phone last had the chat's newest message:
    set by `markDelivered()` when their app fetches the inbox or the unread count (at most
    once per 10 seconds per person), when a push of a message is accepted for one of their
    devices (the notification type's `onDelivered`), and by every `sync`. It only moves when
    something from someone else arrived after it, and each move tells the others live.
    Counting unread messages for the app icon's number (`countUnread()`, the badge source) never
    sets it: the server does that for every push, whether or not the phone gets it (LP-367).
  - A future group conversation keeps the members shape and has no `pair`.
- **`messages`**:
  - Fields: `conversationId`, `senderId`, `requestId` (client UUID; unique per conversation and
    sender), `kind: 'text' | 'post'`, `text?` (at most 2,000 characters), `postId?`, `unsentAt?`,
    `createdAt`.
  - Indexes: `(conversationId, _id desc)` for pages, last message and unread counts;
    `(senderId, createdAt desc)` for the rate limit.

Why these two collections: conversations hold the pair and each member's own state; messages
are the event rows. There are no new dependencies.

**Privacy.** Messages are encrypted at rest by the database provider. They are **not**
end-to-end encrypted, which matters for a health app and is stated here so nobody assumes
otherwise. Every response is `private, no-store`, and the service worker never caches `/api`.

## API (`/api/messages`, `@RequireModule('messages')`)

| Route | Notes |
|---|---|
| `GET /conversations` | Inbox, at most 50: newest last message first; only conversations with messages |
| `GET /unread` | `{count}`: conversations with unread messages (the Messages tab count) |
| `POST /conversations {userId}` | Get-or-create with a friend. 403 otherwise, and nothing is created |
| `GET /conversations/:id` | The other person, `canSend` (and why not), `muted`, `otherLastReadAt`, `otherDeliveredAt` (direct), `quickReaction` |
| `PUT /conversations/:id/quick-reaction {emoji}` | LP-266: what a double tap sends, for both members; one emoji (400 otherwise), by someone who may write here. A change leaves an event line (LP-539) and tells the others live |
| `GET /conversations/:id/shared?before=` | LP-266: photos, videos and posts shared in the chat, newest first, 30 a page; read like the chat itself (links signed per read, posts re-checked) |
| `GET /conversations/:id/messages?before=` | 30 per page, oldest first within the page |
| `POST /conversations/:id/sync {after?, since?}` | The poll: messages after `after`, IDs unsent since `since`, the other member's read time, `canSend`, `serverTime`. **Records that the caller has read and is viewing the conversation** |
| `POST /conversations/:id/messages {requestId, text \| postId}` | A retried `requestId` returns the original. 403 when they can't message, 400 for a post the sender can't see, 429 above 30 per minute |
| `DELETE /conversations/:id/messages/:messageId` | Unsend, sender only. Erases the text or post reference and keeps a tombstone |
| `PUT /conversations/:id/mute {muted}` | Only the caller's own notifications |

A conversation the caller isn't in answers 404, exactly like a missing one.

## Shared posts

A post message stores only `postId`. Each time it is shown, `PostsService.detail(viewer, id)`
runs, which is the same audience, friendship, block and deletion check as opening the post. The
result is a card (title, author, calories) or `{unavailable: true}`; a Training post with no
title is named by its plan, workout or exercise. Sending requires that the sender can see the
post. Nothing is copied, so deleting a post or narrowing its audience updates every card
(principle IV).

**Shown whole** (owner, 2026-12-07): the web reads the post itself (`GET /posts/:id`, the same
check) and draws it with the feed's `PostCard` in its `embedded` form: the plan or workout with
Copy, the foods with Save, photos and caption, without likes, comments, sharing or the post's
menu, and "Open post →". The short card shows while it loads, or when it cannot be read.

**The header** has no bar: the back, challenges and mute buttons are round glass (drawn by iOS in
the app through `NativeGlassButton`, web glass elsewhere), the name floats in a glass pill, and
the messages scroll under a fading, blurred veil (`.chat-header-veil`).

## Live updates and presence

- **While a conversation is on screen and the page is visible**, the web calls `sync` every 3
  seconds and once more when the app returns from the background. The inbox and the tab's
  count refresh every 15 seconds while visible. Nothing polls in the background.
- **Viewing means** a sync within the last 15 seconds (`isViewing`). This is the presence
  signal the notification `suppress` hook reads, and it works across devices because it is
  stored per member.
- **Live updates are in** (`docs/modules/live.md`): a websocket tells the app the moment a chat changes, so an open chat syncs at once and polls only every 10 s, the inbox every 60 s. Without it, as before. Redis fan-out only when there is a second server.
- **Former upgrade path**: a WebSocket gateway with Redis fan-out at Tier 1. The `sync` payload stays
  the contract, so the UI won't need to change.

## Notifications

`MessagesService.onModuleInit` registers the `message` type with the shared system
([notifications](notifications.md)):

| Field | Value |
|---|---|
| `requires` | `['messages']` |
| Window | none |
| Collapse key | the conversation, so a newer message replaces the older notification and `renotify` makes it alert again |
| `url` | `/messages/:id` |
| `suppress` | the recipient muted it, or is viewing it |

- **Text**: "Ana · sent you a message" or "shared a post". With **Show message previews** on (off
  by default) it shows up to 80 characters of the message.
- **Badge**: a badge source adds the number of unread conversations to the app icon.

## Web

`apps/web/src/components/messages.tsx`:

- `useUnreadMessages`: the unread conversation count shown on the Messages tab.
- `Inbox`: friends as a sideways row of round avatars (tap to open the conversation; each is a
  fixed slot so stories can add a ring later), then conversations as flat rows with no title or
  card.
- `Conversation`:
  - bubbles and time labels for gaps over 15 minutes;
  - optimistic sending (a failed bubble retries on tap with the same `requestId`);
  - "Sent" / "Delivered" / "Seen" under your last message (`seenLabel()`, LP-266);
  - a double tap on a message reacts with the chat's `quickReaction`; a tap on a photo or a
    shared post waits a moment for a second tap before opening it (`useLongPress`'s `onDouble`);
  - a forward button beside every photo, video or post, as in Instagram;
  - no text selection anywhere in the list (`.chat-list` in `global.css`), so a long press only
    opens the message's menu; copying is in that menu;
  - tapping the name in the header drops the chat's options down from it
    (`components/chat-options.tsx`, like the AI coach's): the profile or the group's people,
    shared photos and posts, the double tap's reaction, notifications. New options are new rows;
  - unsend from the "…" menu;
  - older pages load by themselves when the reader scrolls near the top (`OlderMessages`, LP-107), with the place kept by `useChatScroll()` (the distance from the newest message, also kept when the keyboard opens or closes);
  - a mute toggle.
- `SendPostDialog`: the friend picker for posts.

`/messages/:id` hides the app header, the bottom tabs and pull-to-refresh; the chat's own
header (back, the person, mute) is the only header.

## Limits and open questions

- The number of unread chats and "new since delivered" are one query for all of a person's conversations
  (`newestFor()`, LP-397: when others last wrote in each, and last wrote something not unsent). The inbox
  counts each chat's messages (`newFor()`, LP-376), shown as at most 99. The inbox asks only about chats whose last message is
  newer than what was read. A read
  model at Tier 1 replaces it, which needs a constitution amendment.
- "Seen" can't be turned off yet.
- Out of scope for now: groups, message requests from non-friends, reactions, photos and voice,
  typing indicators, editing, search.
- No account deletion exists yet. When it is added, it must remove the member's messages, or
  turn them into "Former member" tombstones, and their conversation state.

## Pages (spec 040)

With a page on either side, `canMessage()` takes a `page` argument and friendship plays no part:
anyone may write to a page; a page only replies, within 7 days of the person's last message to it
(`PAGE_REPLY_WINDOW_MS`, `pageMayReply()`; following the page does not count; otherwise
`cannotSendReason: 'page-first'`); a block stops both. The conversation is the page's own
(`memberIds` holds the page's id), so its manager reads it only while acting as the page. See
[pages](pages.md).

## Photos and short videos (LP-84)

`kind: 'media'`: `SendMessageDto.mediaIds` (1–10, `MAX_MESSAGE_MEDIA`) with `text` as an optional
caption; never with `postId`. The uploads go through the posts' pipeline: `POST /media` (needs
the `postMedia` feature; the web hides the button without it), the browser PUTs to storage, and
`MediaService.reserve(userId, requestId, ids)` checks each is finished with its declared size and
type before the message is stored; `claim()` then marks them `postId: "msg:<messageId>"`, so the
hourly clean-up leaves them alone. Read links are signed per read in `dto()`, which only the two
members reach. Unsend deletes the files (`removeForPost("msg:<id>")`). Deleting either account
deletes the conversation's photos, whoever sent them (`AccountService`). Photos are re-drawn on
the phone (no location); a video from the library is up to `MAX_VIDEO_SECONDS` (30) and 60 MB,
sent as recorded (transcoding waits for the video service, LP-41). Not sent to any AI and not
checked by the photo check (a chat is private to two people). Inbox preview "Photo: caption",
notification "sent you a photo".

**Videos** (LP-509, owner 2026-12-23) are prepared by the posts' `prepareLibraryVideo()`, which also takes
out the place it was filmed; before, a chat's video kept it. Every file has its tile at once, with a
spinner until it is ready, and ✕ takes it out at any time. `prepareVideo()` plays the video silently when
iOS gives no frame by itself, and gives up with a message after 15 s a step. While it goes up the
message shows the percentage, a bar and "Cancel sending"; cancelled files are cleared by the hourly
clean-up.

**Pasted** (LP-498, owner 2026-12-22): a picture pasted into the message box is attached like a
picked one, in chats (where photos can be sent) and with the coach (one photo). `pastedImages()`
leaves a paste that has both plain text and HTML as text: Word and Excel add a picture of the words.

**Opened** (LP-495, owner 2026-12-22): a photo in a chat opens on the whole screen
(`ChatPhotoViewer`), not in a dialog card: the theme's surface edge to edge, ✕ with who sent it and
when, Forward, the message's other photos by swiping sideways (dots underneath), a swipe down to
close, and a reply box that answers that message (`replyToId`, quoted above the reply). It is
portalled to `<body>`, its drag listener is non-passive and attached at mount, and it uses the
chat's `useKeyboardFrame()` so the reply box rides the keyboard. LP-496: a tap shows the photo alone
(no bar, dots or reply box) and another brings them back, at its whole size; two fingers zoom it up to
4× and show it alone, one finger then moves it, and pinching back to its size puts it in the middle.
LP-497: it opens by growing out of the photo tapped in the chat and closes by shrinking back into it
(CSS `translate`/`scale` on the image, apart from the zoom's `transform`; 280 ms) while the background
and the bars fade; between the two views the bars fade and the photo's area takes their room back
(animated padding), so it grows and shrinks instead of jumping; shown alone, the native app's status
bar hides too (`setNativeStatusBarHidden`, back when the bars return or the viewer closes).

## Forwarding and sending a scan (LP-85)

- `POST /messages/conversations/:id/messages/:messageId/forward { requestId, to }`: from a
  conversation the person is in, never an unsent message, only where they may write (checked
  before anything is copied). Text is sent again; a post is sent by id (its card is re-checked for
  the new reader, as always); photos and videos are copied (`MediaService.copyForMessage()`: new
  files under `media/<forwarder>/`, ledger rows reserved under the request and claimed by the new
  message), so unsending either message never touches the other's files. A retry with the same
  `requestId` returns the same message.
- `POST /messages/conversations/:id/scans { requestId, scanId }`: one of the person's own meal
  scans (`MealScansService.forSharing()`): a copy of its photo while kept, with what the AI saw as
  the caption ("Khinkali 400 g · about 800 kcal"). It becomes an ordinary photo message, so it
  can be forwarded and unsent like any other; the scan stays the person's own.
- Web: "Forward" in a message's options and "Send to a friend" on a scan (AI coach → Scans) open
  `ChooseChat`, the inbox as a list; tapping a conversation sends at once.

## The chat screen and the keyboard (LP-110 to LP-113)

A chat (and the AI coach) is laid out like the post composer, and every rule below fixed a
visible jump on an iPhone. Read `docs/DECISIONS.md` (2026-12-02) before changing any of them.

- **Always a fixed box** the size of the visible area (`useKeyboardFrame()`): header at the top,
  the message list scrolling inside, the composer at the bottom. It follows `visualViewport`
  resize/scroll events only and is placed by a transform. Never re-measure during the keyboard's
  animation, and never switch the chat between page scroll and a pinned frame.
- **The page never scrolls** under a chat (a screen test checks). `useChatScroll()` keeps the
  list's distance from the newest message across resizes and older pages. A resize fires a scroll
  event before the ResizeObserver runs, so a scroll is recorded only at the height the distance
  was kept for (LP-328); otherwise the composer growing a line, or the keyboard, moved the anchor.
  The composer measures itself with its form held at its height, so the list never grows for a
  moment while it does: WebKit lays out at once and pushed the list back down (LP-328).
- **The first tap on the message box focuses it with `preventScroll`**, so iOS does not scroll
  the page to reveal a box that sits where the keyboard appears. Only a tap (under 10 px of
  movement) does this; a swipe down on the composer closes the keyboard (`SWIPE_TO_CLOSE`).
  LP-491: whenever a text field has the focus (not only when the frame has seen the keyboard), and
  on the message list too, which still scrolls. A box counts as scrolling only past 4 px of slack
  (`SCROLL_SLACK`): the one-line composer holds 2 px more than its height, which had quietly turned
  the swipe off. Screen test: `e2e/tests/12c-chat-replies.spec.ts` ("dragging down…").
- **Send keeps the focus** (`touchend` sends and is cancelled), so the keyboard stays up.
- The composer's bottom padding follows the box's height (keyboard up or not), never focus.
- **The back swipe is the system's** (LP-250). The box cancels a drag where nothing scrolls, so
  the page cannot pan under it, but only once the drag is clearly vertical (6 px): never a touch
  from the screen's edge (28 px) and never a sideways one. iOS's web view drops its back swipe
  when one of its moves is cancelled, which is why going back by swiping failed so often.
- **No header bar**, in people's chats and the AI coach alike: round glass buttons
  (`NativeGlassButton`, `CHAT_GLASS_BUTTON` from `lib/chat-chrome.ts`), the name or the coach in a
  glass pill, and the list starting below them (`pt-[calc(var(--chat-top)+3.75rem)]`), scrolling
  under `.chat-header-veil`.

## Group chats (spec 057, slice 1)

Behind the **`groups`** feature switch (on for the developer, team and internal accounts). A
group is a conversation of `kind: 'group'` with `title` (40), `emoji` and `adminId`; no `pair`.

- **Who**: the creator and their accepted friends (no block, `messages` and `groups` on, never a
  page), 2 to 100 people (`GROUP_LIMITS`). The admin sets the group **open** (any member adds
  their own friends and removes anyone but the admin) or **closed** (only the admin adds and
  removes); only the admin renames; anyone leaves. An admin who leaves hands it to the longest-standing member; the last
  one out deletes it with its messages and photos.
- **Tags** (LP-548): `@` offers the other members, by name, exactly as in comments
  ([posts](posts.md), "Tags in comments": the same `resolveTags`, box and list). `messages.mentions
  [{userId, username, start?, length?}]` holds them, checked by the server against the group's members;
  `ChatMessage.mentions` adds each one's name now, without anyone blocked either way. Only in a group:
  in a direct chat, and in a forwarded copy, the words are only words. The tagged person's `message`
  notification says "tagged you: …" (`tagged`), even with several unread; a muted chat stays quiet.
  Unsending removes the tags, and so does deleting the tagged account.
- **Routes**: `POST /messages/groups {title, emoji?, memberIds}`, `PATCH /messages/groups/:id
  {title?, emoji?, open?}` (admin), `POST /messages/groups/:id/members {userIds}` (admin, or
  anyone in an open group), `DELETE /messages/groups/:id/members/:userId` (admin, anyone in an
  open group except for the admin, or yourself to leave). Everything else is the
  conversation routes as for a direct chat.
- **Writing** needs only membership and the switches (`cannotSendIn`); friendship was checked when
  someone was added.
- **A changed double-tap emoji** (`quickReaction`, with `emoji`; LP-539) is the one event line a direct chat
  has: "Ana changed the double-tap emoji to 🔥". It sends no notification, choosing the same emoji again
  writes nothing, and it never counts as a person having written to a page (the 7-day reply window).
- **Event lines** (`kind: 'event'`, `event: {type, targetIds?, title?}`) record created, added,
  removed, left and renamed. Stored like messages (upserted, so ids keep their order) and worded
  for each reader on read (`eventText`: "You added Beka").
- **Reads**: each message carries `sender` (in a group, not on your own); `view` and `sync` carry
  `otherReads` for "Seen by 3" / "Seen by everyone". Unread counts and the inbox work as for
  direct chats; the inbox shows the group's emoji and "Ana: …".
- **Blocks** inside a group hide each person's messages from the other (and their notifications);
  nobody is removed by it. Typing goes to members who show typing; online presence stays for
  direct chats only.
- **Notifications**: each other member gets `message` with `groupTitle` ("Ana in Gym crew"); being
  added notifies the people added.
- **A group gift's chat** (LP-468, `giftWishId`): made by the wishlist when a gift's member presses
  "Start a chat", with the 🎁 emoji and the wish's title, and its people are the gift's members,
  **friends or not** (they found each other through the gift, which already checked who may see
  the wish and blocks). The wishlist alone changes them (`syncGiftChat()`: a joined line, all the
  history for someone new; a left line, and out); adding, removing, leaving and opening are a 403
  here, and the sheet links back to the wish. Empty, it is deleted like any group. Event type
  `joined` exists for it.
- **Account deletion**: the account leaves each group, its own messages and photos go, and an
  empty group is deleted. Direct chats go with their messages, as before.

## Several unread messages in one notification (LP-215, owner 2026-12-06)

The `message` notification of a chat (one per chat, a newer one replaces the older) lists the
recipient's unread messages there: `unreadForNotification()` reads those newer than their
`lastReadAt`, newest `UNREAD_LINES` (4), oldest first, as short lines: the text, "Photo"/"Video"
for media (never a caption; "Video" when any of it is one, `hasVideo()`, as in the list of chats, LP-538),
"Shared a post"; in a group `Name: text`, without people the recipient
blocked. `notificationText()` shows the lines only with message previews on; without them it says
"sent you N messages" ("N new messages" in a group). One unread message reads as before.
On Android the folded notification shows one line, the newest (`LpMessagingService.newestLine`),
and the opened one all of them in order; the stack's summary lists each chat's newest line.

## Replies (LP-488, owner 2026-12-20)

A message may answer another of the same conversation: `messages.replyToId`, sent as `replyToId`
with a text or photo message (`POST …/messages`). The server checks it is in that conversation
(400 `REPLY_GONE` otherwise) and stores the id only; each read adds `replyTo` (`ChatReplyQuote`):
the original's start as `messagePreview()` writes it, whether the reader wrote it (`mine`), and in
a group who did (`name`). It is read again every time, so an unsent original reads "Message
unsent" (`unsent`) and shows nothing of it; one gone altogether has no quote; an unsent reply shows
none.

In the app a reply starts from the long-press menu's **Reply** or by **swiping a message to the
right** (`useRevealTimes`, which already took the swipe left for the times: the same non-passive
`touchmove` at mount decides the direction; past 56 px letting go answers, with a tick, and the row
follows the finger with an arrow fading in, transformed only while dragged). "Replying to Beka"
sits over the composer with ✕ and the keyboard comes up; the sent bubble carries the quote above
it, and tapping the quote scrolls to the original and lights it. The page assistant's
`reply_in_conversation` takes `replyToId` too.

## Long press, reactions and times (LP-264, owner 2026-12-07)

Like Instagram's chat:

- **Long press** a message (a right click with a mouse) opens its menu over a blurred chat
  (`components/message-actions.tsx`, `MessageActions`, portalled to `<body>`): the message stays
  where it was, the reactions above it (`QUICK_REACTIONS`, `+` for `MORE_REACTIONS`), and below it
  the time it was sent, Copy (words only), Forward, and Unsend on your own. The click that ends a
  long press is swallowed, so a photo or a shared post does not open too. The old "…" button is
  gone. Bubbles are `select-none` with no iOS callout; Copy is the way to copy.
- **Reactions**: `messages.reactions` is `{ userId, emoji }[]`, one per person (a new one replaces
  it), and `reactedAt` the last change. `PUT …/messages/:messageId/reaction { emoji }` and `DELETE`
  (taking one that is not there succeeds); members only, only on a text, post or photo message
  still there, and only one emoji (`isReactionEmoji`: one pictograph with its skin tone,
  variation and joined parts, or a flag). A message's `reactions` are grouped by emoji with who
  gave each (`userIds`) and `myReaction`; an unsent message shows none. The open chat's `sync`
  returns `reacted`: older messages whose reactions changed since `since`, as they stand now. The
  writer gets a `messageReaction` notification ("reacted ❤️ to your message", the words only
  with previews on), quiet when muted or open like a message, taken back when the reaction is.
  Under a bubble the badge shows up to three emoji and a count; tapping it lists who, and your
  own row takes yours back. Deleting an account takes its reactions out of a group that goes on
  (`ACCOUNT_PLAN`); a direct chat goes whole, as before.
- **Times**: dragging the conversation left (`useRevealTimes`, a non-passive `touchmove` from the
  list's mount) moves every message left up to `REVEAL_PX` and shows its time at the right edge;
  letting go slides back. Rows are transformed only while `data-revealing` is set on the list
  (`global.css`), never at rest.
- Tests: `integration/message-reactions.integration.ts`, `integration/groups.integration.ts`
  (deletion), `e2e/tests/12a-chat-reactions.spec.ts`.

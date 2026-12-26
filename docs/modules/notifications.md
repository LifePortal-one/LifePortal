# Notifications (push and Activity)

One shared system that any module sends through: Web Push to installed devices, an Activity
list, and the app icon badge. It is a platform module like Access or SocialGraph, not a widget,
so it has no Home card. Activity is reached from the header bell, and choices are under
Menu › Notifications.

A friend request in Activity carries **Accept** and **Decline** while it is still waiting (LP-458):
the page reads `GET /social/connections?kind=incoming` (only when a request is listed) and answers
with the same `PUT /social/connections/:id` as the Friends screen; nothing new on the server.

Spec, research and contracts: [specs/012-web-push-notifications](../../specs/012-web-push-notifications/spec.md).

## Gates

- **Feature flag `push`.** It is on for internal and developer accounts and off in
  production by default, and can be changed per cohort or user in Feature access. Every type
  also needs the recipient's `social`, plus whatever its definition `requires`.
- **VAPID keys.** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, all three or
  none. With none, `GET /api/notifications/config` answers `{available:false}` and the web hides
  everything. With only some, the API refuses to boot.
  - Generate the keys once with `npx web-push generate-vapid-keys`.
  - **Changing the keys invalidates every subscription.** Each app re-registers on its next
    start (`resyncSubscription`), so it recovers, but only after each device opens the app.

## The iPhone app (LP-186)

- **Apple's push service, from our server.** `ApnsConfig`: the Apple .p8 key with Apple Push
  Notifications enabled, by default the Sign in with Apple one (`APPLE_TEAM_ID`, `APPLE_KEY_ID`,
  `APPLE_PRIVATE_KEY`), or its own (`APNS_KEY_ID`, `APNS_PRIVATE_KEY`, optional `APNS_TEAM_ID`);
  `APNS_TOPIC` defaults to the bundle id. `GET /config` then says `ios: true`. No Firebase.
- `POST /devices/native` `{platform: 'apns', token, sandbox?, ...}`: the hex token, lowercased,
  stored as `endpoint: "apns:<token>"`, `platform: 'apns'`, `sandbox: true` for a build from Xcode
  (cleared by a registration without it). Everything about devices below applies unchanged.
- `PushSender.sendApns()`: HTTP/2 to `api.push.apple.com` (or `api.sandbox.push.apple.com`), one
  kept-open connection per host, an ES256 provider token renewed every 40 minutes, `apns-push-type:
  alert`, priority 10, 24 h to live, `apns-collapse-id` = the tag (`apnsCollapseId()`).
  `apnsPayload()`: `aps.alert` (title, body), sound, `badge`, `thread-id` = the channel, and the
  `message` category (Reply) when `replyTo` is set; `url`, `tag`, `replyTo` beside it. A 410 or
  `Unregistered` removes the device; `BadDeviceToken` is tried once at the other host, then removes
  it. Never logged: the token.
- `restOver` is never sent (the app rings its own). Taking back (LP-196) stays Android only.
- Reply works as on Android: the same background key, the same one allowed path.

## The Android app (LP-134)

- **Firebase Cloud Messaging.** `FCM_SERVICE_ACCOUNT_JSON` (the service account JSON, one
  variable) turns it on; `GET /config` then says `native: true`. Web Push and FCM are
  independent: either, both or neither. Setup: `docs/runbooks/android-push.md`.
- The app registers with `POST /devices/native` `{platform: 'fcm', token, label, enable?, actingAs?}`.
  The device is stored as `endpoint: "fcm:<token>"`, `platform: 'fcm'`, so everything below
  (one row per address, 10 per member, `unregister`, removal when the service says it is gone)
  applies unchanged. The token is never returned or logged.
- `push-sender.ts` sends a **data-only** message (`fcmMessage()`): title, body, url, tag, badge
  and `channel` (`notificationChannel()`: `messages`, `social`, `training`, `reminders`), high
  priority, 24 h to live. The app's `LpMessagingService` draws it in that channel, replacing an
  older one with the same tag; a tap opens `url`. A 404 or `UNREGISTERED` answer removes the
  device. Why data-only, and what Google can read: `docs/DECISIONS.md` (2026-12-04).
- `restOver` is never sent to an Android phone: the app rings its own rest alarm (LP-136).
- **Reply from the notification.** A person's own `message` notification carries `replyTo` (the
  conversation); a page's does not. The app's Reply action sends the typed text with the phone's
  background key (LP-138), whose token may `POST /messages/conversations/:id/messages` and nothing
  else in Messages (`NOTIFICATION_REPLY_PATH` in `auth/outbox-sync.ts`). The text is never stored
  on the phone; a failed send brings the notification back saying so.
- **Taken back (LP-196).** `retract()`, never awaited, after an unlike (post or comment), an
  un-repost, a removed comment or reply, or the newest message unsent. It sends a data-only
  `{retract: tag}` to the recipient's Android phones, which remove that notification, but only when
  the notification last shown for it named that person alone (`notification_deliveries.shownActorId`,
  `shownOthers: 0`, within a day): "Ana and 2 others liked" stays. Browsers keep what they showed
  (Web Push must show something for every push), and Activity never lists what was undone, since
  it is built from the rows that still exist.
- **Grouping.** Notifications share a group per channel; with two or more showing, a summary
  ("3 new", the latest lines) sits above them and never rings itself. Opening a chat clears its
  notification (`LpPush.clear`, from the chat's sync).
- The web side is `lib/native-push.ts`: permission only from a tap (`enableNativePush`), the token
  re-sent on every start and when Firebase replaces it, the token forgotten at sign-out.

## Collections

The schemas are in `apps/api/src/notifications/notifications.schemas.ts`. Every collection
holds only facts. Activity and unread counts are derived on read (principle III).

- **`push_devices`**: one browser subscription.
  - Fields: `userId`, `endpoint` (unique), `keys`, `label`, `lastUsedAt`, `lastSuccessAt`.
  - **Registering is an upsert by `endpoint`,** so a shared device moves to whoever signed in
    last.
  - Each member keeps at most 10 devices, evicting the least recently used.
  - **Removed** on a 404/410 from the push service (after the first one), on removal in
    Settings, and on sign-out. Never removed on a 429 or 5xx.
  - **The endpoint is a capability URL.** It is never returned in a response and never logged.
- **`notification_preferences`**: per member.
  - Fields: `enabled` (main switch), `types` (a missing key means on), `showCommentPreviews`
    and `showMessagePreviews` (missing means off), `activitySeenAt`, `offerDismissedAt`.
  - No Mongo defaults are used.
- **`notification_deliveries`**: collapse state per (recipient, type, collapse key):
  `lastSentAt` and `suppressed`. It has a 1-day TTL, and losing it at worst sends one extra
  notification.

Why each collection exists, as the constitution asks: devices are the delivery addresses,
preferences are the member's own choices, and deliveries make collapsing possible without a
timer or worker.

**Dependency: `web-push`.** It does VAPID signing and payload encryption (RFC 8030/8291/8292).
Only `push-sender.ts` imports it.

## API (`/api/notifications`, all `Cache-Control: private, no-store`)

| Route | Notes |
|---|---|
| `GET /config` | No feature check, so the web knows whether to show anything |
| `GET`/`PUT /preferences` | `PUT` merges the fields given. Unknown type keys get a 400. Only `userId` is seeded on insert |
| `POST /offer/dismiss` | Hides the in-app offer for 14 days |
| `POST /devices` | `{subscription, label, enable?}`. The endpoint must be HTTPS on a known push service host (`PUSH_SERVICE_HOSTS`), so it cannot be used to make the server request arbitrary URLs. `enable:true` (from a tap) turns notifications on; a background re-sync never does |
| `GET /devices` | Labels and dates only |
| `DELETE /devices/:id` | Owner only, otherwise 404 |
| `POST /devices/unregister` | `{endpoint}`, used at sign-out. No feature check |
| `GET /activity?before=` | 20 grouped items, newest first, from the last 30 days |
| `GET /activity/unseen` | `{count, badge}`: `count` is the bell's number, unseen Activity only; `badge` is the app icon's, which adds unread messages (badge sources). Messages has its own number on its tab (owner, 2026-12-04: a message counted on the bell led to an Activity with nothing new). This route always counts now; a push reuses the Activity part for up to a minute, and `notify()` forgets it for whoever it tells (LP-376). What people did to your posts and comments is one query over likes, comments, replies, reposts and comment likes, and the count reads no names (LP-397). While open, the app adds the bell's number and the unread one itself |
| `POST /activity/seen` | Sets `activitySeenAt`; answers the same `{count, badge}` |

## Sending: `NotificationsService.notify(event)`

Callers fire it **without awaiting**. It never rejects, so a failing push service cannot fail
the like, comment or request. It runs inside the request process with a hard 5-second limit
per device, and needs no worker or queue (constitution: free-tier deployable).

The decision order (`shouldNotify` in `libs/shared/domain/src/lib/notifications.ts` covers
steps 2–5):

1. A registered type exists, and keys are configured.
2. The actor is not the recipient, unless the type is registered with `selfAllowed` (only
   `badgeEarned`, which is about the recipient's own doing).
3. The main switch is on and the type is not off.
4. The recipient has `push` plus the type's `requires`, and the actor has `social`.
5. The pair is not blocked in either direction, and the recipient has not muted the actor.
6. The type's `canStillSee` and `suppress` hooks allow it.
7. The atomic collapse step:
   - If the window has passed (or this is the first), send and report how many were skipped.
   - Otherwise, count this one as skipped and stop.
   - A duplicate-key race between two simultaneous likes is decided again.
8. Send the payload `{title, body, url, tag, badge}` to every device of the recipient.

**Lock-screen text** comes from `notificationText()`. It can only ever receive names, the
action, the recipient's own post title and (if previews are on) up to 80 characters of a
comment. Food, nutrition, weight, activity and money never reach it.

## Adding a type

Messages ([messages](messages.md)) was added exactly this way and is the worked example.

1. Add the type to `NOTIFICATION_TYPES` in `libs/shared/types/src/lib/notifications.ts`, and
   add a `notificationText` case with a test.
2. In the owning module's `onModuleInit`, call `notifications.register({type, requires,
   windowMs, collapseKey, url, canStillSee?, suppress?, onDelivered?})`. `onDelivered(event)` (LP-266)
   runs, never awaited and never throwing, once a push of the event was accepted for at least one of
   the recipient's devices: messages use it for "Delivered".
   - For chat, `collapseKey` is the conversation.
   - `suppress` returns true when the recipient is viewing that conversation. **This must be
     decided on the server.** iOS revokes subscriptions that receive pushes which show nothing,
     so `sw.js` always shows what it receives.
3. Call `notify()` after the write, without awaiting it.
4. If the unread state is not Activity, for example unread messages, register a
   `registerBadgeSource({unseen})` so it is added to the icon badge. It runs for every push, so it
   must only count, never change anything.
5. Add an Activity source with `registerActivitySource({rows})` if the events belong in
   Activity. Rows come from the module's own collections. The service removes the member's own
   actions (except for a `selfAllowed` type) and anyone blocked.

Current types:

| Type | Registered by | Window | Collapse key | Opens |
|---|---|---|---|---|
| `friendRequest` | SocialService | none | actor | `/friends` |
| `friendAccepted` | SocialService | none | actor | `/people/:actor` |
| `postComment` | PostEngagementService | 2 min | post | `/posts/:id` |
| `commentReply` | PostEngagementService | 2 min | post | `/posts/:id` |
| `commentMention` | PostEngagementService | 2 min | post | `/posts/:id?comment=:commentId` |
| `commentLike` | PostEngagementService | 15 min | comment | `/posts/:id?comment=:commentId` |
| `postLike` | PostEngagementService | 15 min | post | `/posts/:id` |
| `postRepost` | PostEngagementService | 15 min | post | `/posts/:id` |
| `message` | MessagesService | none (replaces per conversation) | conversation | `/messages/:id` |
| `messageReaction` | MessagesService (LP-264; quiet when muted or open) | none | `react:` + conversation | `/messages/:id` |
| `badgeEarned` | BadgesService (`selfAllowed`) | none (one per evaluation) | recipient | `/profile?badge=:id` |
| `restOver` | RestAlarmService (`personal`, sent with `remind()`) | none | session | `/training` |
| `tournamentEnrollmentOpen` | TournamentsService (`personal`, `remind()`) | none | season | `/training` |
| `tournamentGroupAssigned` | TournamentsService (`personal`, `remind()`) | none | group | `/training` |
| `tournamentResultsReady` | TournamentsService (`personal`, `remind()`), once per group when results freeze | none | group | `/training` |
| `creatorProgram` | CreatorsService (`personal`, `remind()`; LP-279), when the developer approves, declines or revokes a creator | none | `creatorProgram` | `/settings/ai-usage` on approval, else `/creators` |
| `wishReminder` | WishRemindersJob (`personal`, `remind()`; LP-468), the last day to let a dated gift go, its day, the day after it passed | none | `<wishId>:letGo\|today\|lapsed` | `/wishlist?wish=:id` |
| `wishGroupRequest` | WishlistViewsService (LP-468), to a group gift's organiser | none | wish | `/wishlist?wish=:id` |
| `wishGroupInvite` | WishlistViewsService (LP-468) | none | wish | `/wishlist?wish=:id` |
| `wishGroupJoined` | WishlistViewsService (LP-468), when the organiser lets someone in | none | wish | `/wishlist?wish=:id` |

## Personal reminders: `remind()` (spec 025)

A reminder from the app itself, not something another member did: `restOver`, the
end of a rest between sets, and the tournament reminders ([tournaments](tournaments.md)). Its type is registered with `personal: true` and sent only with
`remind({type, recipientId, targetId})`; `notify()` refuses a personal type and `remind()`
refuses any other. There is no actor, so the self, block, mute and actor-feature rules do not
apply (`shouldRemind`): only the recipient's main switch, the type's switch, `push` and the
type's `requires`. No collapse row is written and no Activity source exists, so a reminder never
shows in Activity. This is not a second `selfAllowed`: no member action is being reported back
to its actor. The lock-screen text is generic ("Rest over · Time for your next set.") and never
names an exercise or a weight.

## Web

- **`apps/web/public/sw.js`**:
  - `push` always calls `showNotification`, and sets the badge when the browser supports it.
  - `notificationclick` focuses an open app window and posts `{type:'navigate', url}`, or calls
    `openWindow(url)`, which opens the installed app rather than a browser tab.
  - Only same-origin paths are honoured.
  - **The worker still never caches `/api`.**
  - Development registers `/sw.js?mode=push`, which handles pushes but caches nothing.
- **`lib/push.ts`**:
  - `enablePush()` is the only caller of `Notification.requestPermission()`, and runs only from
    a button tap. iOS refuses a prompt without a gesture, and a refusal cannot be re-asked from
    the page.
  - `pushSupport()` tells an iPhone Safari tab (show "Add to Home Screen") from an unsupported
    browser.
  - Sign-out calls `unregisterThisDevice()` first, limited to 2 seconds.
- **`components/notifications.tsx`**:
  - `NotificationsBridge` (in AppShell) re-syncs the subscription, keeps the badge current and
    hosts the offer.
  - `requestNotificationOffer()` runs after sending a friend request, publishing and
    commenting.
  - Also provides the header bell, the Settings page and the Activity list.

## Open questions and limits

- A push in flight during a process restart is lost. The item still shows in Activity and the
  badge.
- Likes inside a window with no later like never produce a second push. They still appear in
  Activity.
- There is no account deletion feature yet. When one is added, it must delete the member's rows
  in all three collections.
- The posts Activity source reads the owner's 500 most recent posts. Moving to a per-recipient
  query is the obvious change at larger scale. The source interface stays the same.

## Notifications for a page (spec 040)

A page has no devices or preferences. `NotificationsService.registerPageResolver()` (called by
the pages module) says who manages a page; `deliver()` then sends to those managers' devices,
skipping the manager who caused it, with `pageNotification()`'s text ("<page> (page)" as the
title, the actor in the body) and `?as=<pageId>` on the link. The tag is prefixed with the page
id, and each device's badge stays its owner's count. Every push still shows a notification.
A page marked "run with AI" gets no push for what **another page** does to it (the owner's
decision: with many such pages reacting to each other it would be hundreds a day); what a
person does still arrives, and the page's Activity lists everything.
See [pages](pages.md).

## A page's managers (spec 045)

- **A page has no switches of its own.** Its notification passes the page's checks with
  everything on (no previews), then reaches each manager whose own notifications are on with
  that type on. Before 2026-11-26 the page's missing preferences row read as "off", so no page
  notification was ever pushed.
- **Always, or only while using the app as the page.** `PUT /notifications/pages/:pageId
  {onlyWhileActing}` (person; 404 `NOT_A_MANAGER`) adds or removes the page in
  `notification_preferences.pagesWhileActing`; the preferences answer lists it. A device says
  which identity it is using in its registration (`actingAs`, sent on every start, and switching
  reloads the app), stored on `push_devices.actingAs` only if its person manages that page. For a
  manager who chose "only while", only devices with `actingAs` equal to the page get it.
- **Your own notification opens as you.** Its link carries `as=me`, so a tap while acting as a
  page switches back (`ActAsLinks`). A page's link carries `as=<pageId>` as before.
- Web: Menu → Manage pages → the page (`/settings/pages/:id`), "Notifications".
- Tested in `integration/page-notifications.integration.ts`.


## What became of a notification (LP-214)

`deliver()` logs one line per notification: `Push <type>: <outcome>`. The outcome is a reason it
was not sent (`no access`, `skipped (<shouldNotify reason>)`, `skipped (cannot see)`,
`skipped (suppressed, e.g. chat open)`, `no devices`, `collapsed into a recent one`) or, per
device, the platform and the push service's answer (`fcm ok`, `apns gone`, `web failed`). It never
holds an account, a device or any text, like the error log.

## Signing out (LP-242)

Sign-out (`forget()` in `auth-context.tsx`) sets the app icon badge to 0, since it was the
account's unread count. The native `LpPush.unregister()` also removes every delivered
notification and the badge on iOS, and cancels all notifications on Android, so nothing of the
account stays on the phone for whoever signs in next.


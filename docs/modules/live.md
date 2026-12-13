# Live updates (websockets)

One websocket per open app tells it, the moment something happens, that it should read again.
Server: `apps/api/src/live/live.ts` (`LiveHub`, `LiveGateway`, `LiveModule`). Web: `lib/live.ts`.

## What travels

Only "this changed", never content:

| Event | Sent to | When |
|---|---|---|
| `{type: 'chat', conversationId}` | the other member, and the sender's other devices | a message sent, a message unsent, a chat read by the other member (only when something of theirs was unread) |
| `{type: 'activity', kind?}` | the recipient | every `notify()` except a message's (LP-376; a message has its `chat` event), whether or not a push is sent. `kind` is `friend`, `post` or `other`: the app reads the bell again, and friend requests or the posts on screen only when it says so; without it, all of them |
| `{type: 'training', by?}` | the person's own open apps | their workout changed: any write under `/training/sessions` or `/training/sets`, the lock screen's included (LP-374). `by` is the write's `Idempotency-Key`: the page that sent it already has the answer and reads nothing (`sentFromHere()`, LP-403) |
| `{type: 'ready', changedAt}` | the socket itself | after it proved itself. `changedAt` is when this account last had an event (typing and the coach's steps apart), or when the server started if it had none since (LP-397) |

The app then reads through the normal routes (`sync`, the inbox, the bell), so every access rule
still applies and nothing private is on the socket. A page's events reach its managers.

## Online and typing

- **Who sees it:** only people who have a conversation together, and only when both show it
  (`social_profiles.hideOnline` unset; Settings → Privacy → "Show when I'm online", on by
  default). Hiding it means showing neither online nor typing, and seeing neither of anyone
  (owner, 2026-12-03). Never pages, never on a portal, no "last seen", nothing stored.
- **Online** = at least one live socket (the app open and visible). The hub reports an account's
  first socket opening and last one closing; `MessagesService.announce()` sends
  `{type: 'presence', userId, online}` to the partners who are online and show it.
  `GET /messages/presence` answers `{show, online: [ids]}` for the person (as the person, never as a
  page); `PUT /messages/online {show}` changes the setting and announces it at once.
- **Typing** is its own setting (`social_profiles.hideTyping`, "Show when I'm typing", owner
  2026-12-03), with the same both-ways rule; `PUT /messages/typing {show}`, and `presence` answers
  `showTyping` too. The app sends `{type: 'typing', conversationId}` on the socket as the person
  types (at most every 2.5 s; the server passes on one in 2 s), only for a conversation they are in,
  to the other member, when both show typing. The app shows "typing…" for 5 s, or until their message arrives.
- The web keeps it in memory only (`lib/presence.ts`); sign-out clears it.

## Connection

- `wss://<API host>/api/live`, in the apps and on the website alike: the website reaches the API
  through Vercel's `/api` rewrite, which cannot carry a websocket, so the socket goes to the API's
  own address (`externalApiUrl()`; `NEXT_PUBLIC_API_PUBLIC_URL`, allowed in `connect-src`).
- The first message is `{type: 'auth', token}` with an access token (never in the address, which
  reaches logs), within 5 s. It is checked as a request is: an access token, its sign-in live, never
  the phone's background-sync token (`scope: 'outbox'`). Origins: the web app's and the apps', or
  none. At most 10 sockets an account.
- Ping every 30 s (a socket that does not answer is dropped); sign-ins re-checked every 5 minutes
  (a signed-out one is closed with 4001).
- The app connects while visible and signed in, closes when hidden (push covers that), reconnects
  after 1, 2, 4 … 30 s, and on reconnecting asks every screen to read again once (`resync`).
- **Not when the app has just opened and nothing happened since** (LP-397, `missedSomething()`): the first
  connection compares `ready.changedAt` with the `at` of the frame the app opened with (`GET /shell`).
  The hub notes every event's time per account, connected or not (`LiveHub.note()`), in memory only, so
  an event that is not published because nobody is connected must be noted too (presence does). Any
  doubt reads again: a reconnect, acting as a page, an older server, a server started since.

## What it replaced

Nothing depends on the socket being up. While it is: an open chat syncs on its event and every
10 s (that sync is also the "viewing" signal, which must be under 15 s old to hold back a
notification), the inbox and the unread badge every 60 s. While it is down: as before (3 s and
15 s).

## Several servers

The fan-out is in memory, which is right for one API instance. A second instance needs a shared
channel (Redis pub/sub, or MongoDB change streams on a paid Atlas tier) so an event raised on one
reaches sockets on the other.

## Polling that the connection replaces (LP-173)

With the live connection up, the app polls less:

- a post's counts (`/posts/:id/engagement`) only while the post is on screen (`useInView`), every
  60 s; an `activity` event re-reads the counts and comments of posts on screen at once;
- friend requests (`/social/requests/count`) every 5 minutes, re-read on an `activity` event about friends;
  every 30 s when the connection is down;
- the open workout (`/training/sessions/current`) not at all: it is read on a `training` event, when the
  connection dropped while the app was in front (LP-403), and
  once a minute only when the connection is down (LP-374; it was every 10 s);
- `/portal` (what the account may use) every 5 minutes and on returning to the app.

Production, 3 December: about 26 requests a minute from open apps at rest, against about one a
minute before; most of it was every loaded post's counts every 30 s, off screen included.

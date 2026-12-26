# Offline (spec 027, issue #16)

The foundation for using parts of the app without a connection: a durable outbox for writes, an
allowlisted per-account cache for reads, server-side idempotency, and the controls around them
(sync pill, guarded logout, Settings → "Offline data on this device"). Training's set logging is
the first consumer; #17 and #18 extend it to training and nutrition.

## What may be stored on a device

| Allowed | Never |
|---|---|
| `training`, `nutrition`, `social` (outbox kinds `<module>.<what>`, cache keys `<module>:<what>`) | loans, cash flow, stocks, items, spending, banking, boards (work), personal, settings |
| the exact cache key `shell:portal` (portal state: module access, widget order, setup progress — no records) | any `/api` response in the service worker cache |

`OFFLINE_MODULES` and `CACHE_SHELL_KEYS` (`apps/web/src/lib/offline/types.ts`) enforce it: an
enqueue or `put` for anything else **throws**. `outbox.spec.ts` asserts money keys are refused.
Adding a module to the list is a privacy decision; record it in `docs/DECISIONS.md`.

**Versions (spec 034).** The IndexedDB version (`idb-store.ts`, still 1) covers stores and
indexes. Each record also carries `schema` (`offline/schema.ts`; missing means 1), which covers
its shape.
- **Outbox items are read through `readOutboxRecord()`.**
  - The current version is used as it is.
  - An older one is migrated step by step (`MIGRATIONS[n]` turns n into n+1) and saved migrated
    when next updated.
  - Anything else becomes `incompatible`: a newer app wrote it, it fails the shape check, or a
    migration throws.
- **What happens to an incompatible item.** It is never sent, retried or rewritten. The stored
  record stays byte-for-byte as it was, so a later version can still send it. Writes waiting on
  it keep waiting. The sync sheet explains this and offers Discard behind a confirmation.
- **Cached reads.** One in another shape is simply dropped and fetched again: it is only a copy.

Storage is the browser's IndexedDB, database `lp-offline:<userId>` (stores `outbox`, keyPath
`id`; `cache`, keyPath `key`, index `touchedAt`). It is **not encrypted at rest** by the app.
Settings says so, and says iOS may evict it. Inside the iPhone and Android apps the database
lives in the app's own storage, which the phone encrypts and does not evict (LP-137).

## Outbox (`lib/offline/outbox.ts`)

An item: `id` (also the `Idempotency-Key`), `seq`, `kind`, `method`, `path`, `body`, `meta` (what
the UI draws while pending), `dependsOn?`, `label?`, `state`, `attempts`, `nextAttemptAt`,
`lastError?`, `createdAt`.

- Sent in `seq` order. A transient failure — no answer (`NetworkError`), 5xx, 408, 429, or 409
  `IDEMPOTENCY_IN_PROGRESS` — stops the run; the item retries after
  `min(60 s, 1 s × 2^(attempts−1)) × (0.5–1.0 random)`. An earlier waiting item holds back every
  later one: order is never broken.
- Other 4xx → `error`; other 409 → `conflict`. Kept, never dropped; the run carries on with items
  that do not depend on them. The person retries or discards (discard cascades to dependents).
- 401 → `auth`; everything pauses until `resumeAuth()`, which `AuthProvider` calls only after the
  server confirmed the same account.
- An item leaves the store only after a 2xx. "Saved" in the UI means acknowledged.
- **Spec 034, held writes.** A write queued more than 30 days ago (`HOLD_AFTER_MS`) is moved to
  `held` when a run starts, along with every item still waiting on it. "Sync now" does not send it.
  It goes only when the person taps **Send anyway** in the sync sheet (`confirm()`, which sets
  `sendConfirmed`), or it is discarded.
- Cross-tab: the run holds the Web Lock `lp-outbox:<userId>` and reloads the store under it;
  changes are announced on a `BroadcastChannel` of the same name.
- Sync triggers (`runtime.ts`): enqueue, `online`, `focus`, `visibilitychange` to visible, and a
  30 s interval while something is pending and the page is visible. **No Background Sync API**
  (iOS has none); on the website nothing is sent while it is closed. The apps send in the
  background (LP-138, below).
- `navigator.storage.persist()` is asked once, on the first stored write.

## Cache (`lib/offline/cache.ts`, `use-offline-copy.ts`)

`get` / `put` / `remove` / `prune`. Writing refreshes `touchedAt`, reading once a day; entries untouched for
30 days (`CACHE_TTL_MS`) are pruned when the account's store opens. Unsynced writes are never
pruned. `useOfflineCopy(key, swrResult)` keeps every successful answer and, only when the request
got **no answer at all**, returns the kept copy with `offlineCopy: true` (a server refusal is never
hidden behind an old copy). It never returns another account's copy.

**Instant start (LP-147).** With `{ startup: true }` the kept copy is also returned while the first
answer is on its way (`startupCopy: true`), so a screen draws at once and is replaced when the
answer arrives; `keep` cuts down what is stored (`lib/offline/startup.ts`, tested). Used for the
portal state (`shell:portal`), Home's widgets (`shell:dashboard`: Food and Training cards and
summaries only, no money, no nudges), the own profile with its wallpaper (`social:me:startup`) and
Home's two feeds' first page (`social:feed:forYou`, `social:feed:wall`: eight posts, no next page,
other people's posts included by the owner's decision of 2026-12-03, in the privacy policy).
Profiles' post lists are not kept this way. Home shows skeletons (`components/skeletons.tsx`) where
nothing is kept yet.

## Everything seen, in the app (LP-137)

Inside the iPhone and Android apps (`nativePlatform()`), more is kept than on the website, by the
owner's decision of 2026-12-03 (`docs/DECISIONS.md`):

- **Every read of Training, Food and Social** that goes through `useApi` / `getWithOfflineCopy`
  is kept under `<module>:read:<path>` (`offline/seen-reads.ts`, pure and tested): other people's
  posts, profiles, comments, notifications and chats included. Searches are never kept; money,
  banking, investments, work, settings, admin, `/portal` and `/dashboard` match nothing there. A
  kept answer loses a top-level `widgets` (a shared widget can show money). Without an answer the
  copy is returned and `device-copies.ts` notes when it was fetched (`CacheEntry.savedAt`).
- **Drawn at once, online too.** `useApi` in the app returns the kept copy while the fresh answer
  is on its way (`useKeptCopy` in `lib/hooks.ts`, also kept in memory for the session), so a
  screen seen before opens with its content instead of a spinner, and is replaced when the answer
  arrives. Sign-out clears the memory copy too. An empty answer (the 204 of
  `/training/sessions/current` when no workout is open) is stored as `null`, never `undefined`,
  which reads as "not answered yet" and drew the kept open workout after it was finished; and
  every fresh answer replaces the memory copy (LP-324).
- **"Offline · last updated …"** (`components/offline-copy-bar.tsx`) shows above the screen
  while anything on it came from the phone, with the oldest copy's time.
- **Feeds** (Home's For You and Wall) keep every post loaded since the last refresh, written by
  `components/posts.tsx`; a refresh (pull, or Home double-tapped: `REQUEST_REFRESH_EVENT`) starts
  again from the first page and the copy shrinks to it. The website still keeps eight posts.
- **Chats:** the list, and a conversation's first page (newest 30) as last opened.
- **Photos** seen on screen are kept as files in the app's data folder (`lib/media-cache.ts`),
  known by their address without the signature. A photo that is kept is drawn from its file first,
  online too (LP-380): its link changes every hour but its file never does, so the phone does not
  download it again. The network is used when the file is missing or broken, before the "no photo"
  tile (`image-fallback.ts`) hears of it. The list of kept photos is in memory, written every 5 s at
  most and on leaving. At most 500 per account, least recently shown first. Videos are never kept.
- **Written only when something changed** (LP-380, `cache.ts`): an answer equal to the one written
  last is skipped for ten minutes (the time it was confirmed is kept in memory), and a read moves
  `touchedAt` only when it is a day old. The food day's `nutrition:day:latest` is a pointer to the
  day, not a second copy, and the feed is written two seconds after scrolling rests.
- **A request is given up after 30 s without an answer** (`lib/api.ts`, LP-380), as `NetworkError`
  with `notSent` false: it may have arrived, so the outbox sends it again with the same key. A write
  without a key, a photo guess and the admin's slow reports get three minutes. Sign-in renewals have
  the same limit, so a dead connection no longer holds up everything behind it.
- **Limits:** at most 800 kept reads per account (`CACHE_MAX_ENTRIES`, least recently used go
  first) besides the 30-day expiry.
- **Encryption at rest** is the phone's: iOS data protection and Android's file-based encryption
  cover the app's own storage, which no other app can read.
- Signing out and "Delete offline data" remove the database and the photos (`forgetMedia`).

## Writes in the app (LP-138)

- **Sent with the app closed.** In the iPhone and Android apps the page keeps a copy of the
  outbox on the phone (`lib/native-outbox.ts`, `mirrorable()`: the pending writes in order, up to
  the first one the phone may not send: a post draft, whose photos have their own sender, or one
  refused, held or signed out). The phone holds a key from `POST /sync/device-key`, an HMAC over
  the person and the sign-in session, asked for once per sign-in and again after a week (LP-380). When the connection returns,
  Android's WorkManager (`LpOutboxWorker`, network constraint) or iOS's BGTaskScheduler (a
  processing task with a connection and a refresh task; iOS decides when) trades the key at
  `POST /sync/token` for a ten-minute access token with `scope: 'outbox'`, which `JwtStrategy`
  lets through only for POST/PUT/PATCH/DELETE under `/api/training`, `/api/nutrition`,
  `/api/posts` and `/api/social`, never as a page. Each write keeps its `Idempotency-Key`, so the
  app resending it later gets the server's replay. A refusal stops the run and posts "A change
  needs you"; the sync sheet has it. The key ends with its session (sign-out, sign out
  everywhere, a new password) and is removed on sign-out (`clearNativeOutbox`). Nothing is stored
  on the server for it.
- **Workout and progress photos** from the finish sheet are outbox writes (`training.photo.put`,
  `training.progress.put`, waiting for every write of their workout) when the workout is not on
  the server yet, so closing the summary or the app loses nothing.
- **A meal photo taken offline** is kept (`lib/meal-photo-queue.ts`, `nutrition:photo-wait`, at
  most 5) and read when the connection returns, with an `Idempotency-Key` so a lost answer is
  replayed rather than read twice. It then waits on Food (`WaitingMealPhotos`) to be checked;
  nothing is logged until the person does.

## Accounts and sign-in (`lib/auth-context.tsx`, `lib/offline/account.ts`)

- `localStorage['lp.offline.user']` remembers the last confirmed `User` (id, name, email — what
  `/auth/me` returns). LP-147: on start the app opens as that user at once when the stored tokens
  belong to them, and `/auth/me` checks in the background; a refusal signs out. When `/auth/me`
  gets no answer, the app stays open as that user with `offlineSession: true`. The same happens on a 5xx or 429 (issue #34): only a refusal (401, 403,
  `endsSession()` in `lib/load-error.ts`) signs out, so an API outage never sends anyone to the
  sign-in page.
- `lib/api.ts`: a token refresh that gets no answer (network error or 5xx) keeps the tokens and
  throws `NetworkError`; only a refusal clears them.
- One store per account. Switching accounts closes the old store without deleting it, so A's
  paused writes wait for A; B never sees them.
- **Logout** with anything in the outbox opens `PendingLogout`: the count, "Sync now" (continues
  by itself once empty), "Stay signed in", and "Discard pending changes and log out" behind a
  second confirmation. Logging out deletes the account's database and the remembered user.
- Settings → "Clear offline data" uses the same dialog when something is pending.

## Idempotency (API, `apps/api/src/idempotency/`)

A global interceptor. A request carrying `Idempotency-Key` that is an authenticated
POST/PUT/PATCH/DELETE is run at most once per `(userId, key)`:

| Situation | Answer |
|---|---|
| first time | runs; a 2xx body or a 4xx refusal (other than 409) is stored |
| same key, same method + path + body | the stored answer, header `Idempotent-Replayed: true` |
| same key, different write | 422 `IDEMPOTENCY_KEY_REUSED` |
| same key while the first still runs | 409 `IDEMPOTENCY_IN_PROGRESS` (the outbox retries) |
| running for over 2 minutes | taken over (the first attempt died) |
| a 5xx | the key is deleted, so a retry runs again |
| a 409 conflict | the key is deleted too (spec 028): a conflict depends on the state at the time, and Retry after resolving it must run the write, not replay the refusal |
| key not matching `^[A-Za-z0-9_:-]{8,100}$` | 422 `IDEMPOTENCY_KEY_INVALID` |

Collection `idempotency_keys`: `userId`, `key`, `fingerprint` (sha256 of method, path, body),
`state` (`running` / `done`), `errorStatus?`, `body?` (JSON, ≤ 512 KB; larger answers are not
replayable and the key is released), `startedAt`, `expiresAt`. Indexes: unique `{userId, key}`,
TTL on `expiresAt` (7 days). There is no account-erasure route today; when one is added it must
`deleteMany({ userId })` here too. Writes without the header behave exactly as before.

Module-level request ids (training's `requestId`) remain; the header is the general mechanism.

## Training on top of the outbox (spec 028, issue #17)

- **Client ids.** Every create carries the id it will have (`newObjectId()`, or for a plan start's
  rows `plannedRowId(requestId, planExerciseId)`, the same derivation as the API). The API checks
  the format and that no user has the id (409 `ID_TAKEN`). That is what makes later writes able to
  name a row before the server has answered (`dependsOn` the write that creates it).
- **Shown = cached copy + writes.** `lib/offline/training-overlay.ts` applies the outbox's
  training writes (`meta.op`) to the cached server copy, in order; each op is idempotent, so an
  acknowledged write stays applied ("settling") until its answer is in the copy on screen
  (training, LP-374: `training-after-write.ts`) or the refetch lands (food). Refused writes (`error`)
  are not applied; `conflict` ones are, until the person resolves them.
- **Cached reads.** `lib/offline/reads.ts` maps the reads a workout needs to `training:*` /
  `nutrition:profile` cache keys; `useApi` goes through `getWithOfflineCopy()`, which answers from
  the device copy only on `NetworkError`.
- **Refusal details.** An item keeps `lastErrorCode` and the string fields of the error body
  (`lastErrorData`, e.g. `openSessionId`), so the sync sheet can offer a fix, not only Discard.
- **Never computed on the device:** records, ranks, levels, 1RM, tournaments.
- **The finish sheet's weigh-in (issue #25)** is a training write, `weighin.put`. It changes
  nothing in the workout, and it does not make the workout count as unsynced for records. It is
  the same row as Food's `weighin.put`: the conflict kind is `weighin` for both, and they wait for
  each other (`weighin:<day>`). Only the weight is compared, and putting it back goes through
  Training. `/training/weigh-ins/recent` is cached as `training:weigh-ins`. The workout recap is
  never cached: offline it is the device's own totals, with records and ranks pending.

## Food on top of the outbox (spec 029, issue #18)

- Same pattern as training: client ids on creates (`id`, `ids`, and in `entry.batch` the new foods' too), `dependsOn` the write that
  creates a meal, a pure overlay (`nutrition-overlay.ts`), and `settling.ts` (shared by both) to
  keep acknowledged writes applied until the refetch lands.
- The Food day `GET /nutrition?today=&day=` is the one read kept with a query string: one copy per
  day within 14 days of today, plus `nutrition:day:latest` (which day was opened last) for a day never opened. The
  foods, recipes and weigh-ins are kept once, as `nutrition:library` (LP-378), with at most 2,000
  foods; waiting meals carry their own provisional facts, so the cap never drops
  one they need.
- Withdrawing a meal (or weigh-in) that was never sent discards its queued create instead of
  sending a delete.
- `useAction` reports a `NetworkError` as "This needs a connection" for every online-only action.

## Social on top of the outbox (spec 031, issue #20 S1)

- Likes, reposts and comments on a post already on screen are writes kept on the device
  (`social.like`, `social.repost`, `social.comment`, `social.comment.remove`); the post shows the
  server's figures with them applied, and quiet words while they are on their way ("Liking…", "Posting…";
  with no connection "Sends when you're back online", LP-540). A comment, or a like on one, marks itself, never
  the post. The header's pill waits 4 seconds (`QUIET_MS`) before it mentions a write on its way; with no
  connection, or anything needing attention, it shows at once. Comments carry a device-chosen id.
- A like/unlike (or repost/undo) pair with no connection cancels out, but only for a write that
  never left the device: `api.ts` throws `NetworkError(notSent)` without fetching when the
  browser is offline, and the outbox sets `maybeSent` on any other transient failure.
- `POST_GONE` (the post is gone or no longer readable) drops a like, repost or comment removal
  quietly; a comment stays in the sync sheet with its text. No For You metrics are recorded
  offline. No post is kept for reading: S3 waits for the owner's privacy decision.

## Post drafts (spec 032, issue #20 S2)

- **One outbox item per draft.** A post written with no connection is one outbox item, kind
  `social.post`, holding its photos as blobs. Photos only (already re-encoded, so no GPS): at most
  4 and 50 MB per draft. A video, or a new food typed in the composer, needs a connection.
- **Its own sender.** The runtime sends a `social.post` item with `offline/post-draft-send.ts`
  instead of one request. That sender:
  1. asks for upload links now (they are never stored);
  2. uploads each photo, saving its `mediaId` onto the item through `send(item, save)`;
  3. previews the food;
  4. creates the post with the draft's `requestId`, so a repeat returns the same post.
  If the server no longer has a photo (`MEDIA_GONE`), the sender uploads it again, once.
- **The button follows the connection** (LP-411). `useOffline()` listens to the browser's `online`
  and `offline` events (`lib/browser-offline.ts`), so "Share" and "Post later" change without
  typing. Never read `navigator.onLine` while drawing: it shows the old answer until a redraw.
- **Meals first.** A draft of something eaten waits for every meal write still on the device.
  Discarding that meal discards the draft too, since it could not be published.
- **Visible states.** `components/post-drafts.tsx` shows each draft above the feed: a draft,
  being posted (with progress), not accepted (Retry, Discard), or posted (with a link). A draft
  is the person's own content, which is the only thing S3's interim rule allows on the device.

### A draft with a Training attachment (spec 036)

A draft may carry `training` (the selection), `trainingHash` (the hash of the preview the author
saw) and `allowCopy`. The snapshot is the server's, so **there is no preview without a
connection**: a Training post can be kept as a draft only after its preview has loaded, for
example when the connection drops between previewing and posting. When the draft is sent, the
selection is previewed again; if its hash is not the one stored, the send fails with 409
`TRAINING_CHANGED` (an `ApiError`, so a refusal, never "offline") and the draft is held for the
author to open and review. It is never published as something they did not see.

## Your own posts, readable offline (spec 033, issue #20 S3)

- **Owner's choice (a) on #20:** only the signed-in person's own posts are kept for reading, and
  never anyone else's posts or photos.
- **What is kept.** `offline/reads.ts` keeps filtered copies (`offline/own-posts.ts`) of three
  reads:
  - an own post (`/posts/<id>`, kept only when `isOwner` and not a repost);
  - the first page of the person's profile, with own posts only;
  - the own profile header with its wallpaper (LP-392), without its widgets, since a shared widget can
    show money. The startup copy (`social:me:startup`) holds the same. That copy
    never replaces a full profile already on screen (LP-389, `useShownProfile`): when a later read gets
    no answer the screen keeps the last full answer, in memory only and for the same account, view and
    day. With nothing to keep, it says "Your widgets need a connection."; the placeholder cards are
    only for an answer that is on its way.
- **How copies go away.** An answer with nothing to keep, or a refusal from the server, removes the
  copy. No photo is copied: the kept signed links expire within 2 hours. The one exception is in the
  native app: your own uploaded wallpaper is kept as a file for the first frame (LP-78,
  `lib/wallpaper-cache.ts`; see `docs/DECISIONS.md`). Logout and "Delete
  offline data" delete it all with the account's database.

## Edits from two devices (spec 030, issue #19)

- **Row versions.** Sets, workout exercises, workouts, meals and weigh-ins carry `version` (missing
  = 0), bumped by every edit (`apps/api/src/common/row-version.ts`). Every edit from the web sends
  `baseVersion`, the version of the row as shown; the overlays advance it for queued edits
  (`max(version, base + 1)`), so a second edit of a row is made against what the first produces.
  A later edit of a row also `dependsOn` the earlier one, so it never overtakes it.
- **Refusals.** A stale edit is 409 `STALE_EDIT` with `current`, the row as it is now, kept as the
  item's `lastErrorCurrent`. An edit of a row deleted elsewhere is 409 `ROW_DELETED`. Deleting a
  row already gone succeeds. An edit without `baseVersion` is not checked (MCP, Shortcuts).
- **Choices** (`lib/offline/conflicts.ts`, pure; `lib/sync-conflicts.ts`): Keep mine (the same
  edit against `current.version`, edits stacked on it rebased after it), Keep theirs (discard; the
  stacked edits go too), Combine notes (a preview of both, edited and confirmed), and for a
  deleted set, meal or weigh-in Add it again (a new row with the change). A weigh-in choice can be
  undone while the sheet is open. Nothing is merged on its own.
- **`Outbox.replace(id, …)`** sends a resolved write in the old one's place with a new id: an
  `Idempotency-Key` belongs to one body (`IDEMPOTENCY_KEY_REUSED` otherwise). Its dependents move
  onto the new id.

## Lost writes and other accounts (spec 034, issue #21)

`lib/offline/device-meta.ts` keeps, in localStorage under `lp.offline.meta:<userId>`, a count of
that account's unsent writes and when it was written. Counts and times only, never content. The
outbox reports its new count through `track` *before* a write leaves the store, so the count can
lag low but never runs high by mistake.

- **Eviction warning, best effort.** If an account's durable database opens with fewer writes
  than its count says, the browser deleted them: the sync sheet says how many were lost, with
  "I understand". The memory fallback (IndexedDB unavailable) is not durable and is never
  compared. **Limits:** a browser that clears localStorage together with IndexedDB leaves nothing
  to compare. iOS Safari does exactly that when it evicts a site's data (after about seven days
  without a visit in a browser tab, or under storage pressure), so on iOS the warning will
  usually *not* appear. The installed home-screen app is exempt from the seven-day rule but not
  from storage pressure. Losses there are silent; the only protection is to sync soon.
- **Other accounts on this device.** The sync sheet shows how many writes other accounts left
  here, a total only: never whose, never what, and nothing can be sent or deleted from this
  account. They wait for their own sign-in. The total updates when another tab changes it.
- **Identity guard.** A write is sent only with a token whose `sub` is the account that queued it
  (`mayReplayAs`); a token for someone else is treated as signed out (`auth` state), so signing
  in as B without signing A out never replays A's work as B.
- "Delete offline data" also removes the account's count.

## Integration tests and sync health (spec 035, issue #22)

- **`npm run test:integration`** (`integration/`) boots the real API in-process with
  `configureApp()` (shared with `main.ts`) against `INTEGRATION_MONGODB_URI`. Each file creates
  and drops `lp-int-<random>`; the harness refuses any other database name.
  - Server scenarios: `sync-server.integration.ts`.
  - The web app's own `Outbox` and `sendAs` (`offline/send.ts`) against the live API:
    `sync-client.integration.ts`.
  - It is not part of `npm run check`. CI runs it in `.github/workflows/integration.yml`.
- **Sync health.** `IdempotencyInterceptor` counts every write that carries an
  `Idempotency-Key` into `sync_health_daily`: `{day, metric, key, count, expiresAt}`, with a
  90-day TTL. The count is never awaited and never throws.
  - **Metrics:**
    - `writes`;
    - `replays` (a replayed refusal counts only as a replay);
    - `refusals`, keyed by `syncRefusalKey()`: an allowlisted code, else `http_<status>`;
    - `age`, a `syncAgeBucket()` of the `X-Queued-Age` header the outbox sends. The raw value is
      never stored;
    - `storage` (LP-359), keyed by `STORAGE_EVENTS`: what devices' own storage did, reported by
      the device to `POST /sync-health/device` (`{ storage: { stall?, direct?, reload?,
      stuckAfterReload? } }`, each a whole number 1–50; anything else is a 400). Any signed-in
      account may send it, and the account is not kept.
  - **Never stored:** no account, hash, path, body or value.
  - **Reading it:** `GET /sync-health?range=7|30|90` and `/settings/sync-health`, developer only.
  - **Troubleshooting:** `docs/runbooks/offline-sync.md`.
- **Counts wait in memory** (LP-379) and are saved together every 30 seconds, at shutdown and before
  the report is read, so a write no longer pays for being counted. A crash can lose half a minute of
  counts, never a write.
- **The kept answer is saved after it is sent** (LP-379). A repeat that arrives in between waits for
  that save; a shutdown waits for all of them.

## Service worker

`public/sw.js` (v3) still caches only HTML navigations and hashed assets, never `/api`. A
navigation offline falls back to the same page with any query, then to `/`.

## UI
- `components/sync-status.tsx`: the header pill (left of the title). Nothing when the outbox is
  empty; otherwise "N waiting", "Offline · N waiting", "Syncing N", "N need attention" or "Sign in
  to sync"; "N changes lost" or "Other account" when only a notice remains. Always on one line: beside a
  back arrow, or with Plus in the title, it uses fewer words ("N waiting", "N to fix", "Sign in", "N lost",
  "Other") and is still read aloud in full (LP-396). Tapping opens the list with Retry and Discard (confirmed) per item and "Sync now". A
  workout refused with `SESSION_CONFLICT` also offers "Finish the other, send this" (spec 028).
  An edit refused with `STALE_EDIT` or `ROW_DELETED` shows yours against theirs and the choices
  above instead of Retry (spec 030).
- `components/pending-logout.tsx`, `components/offline-data-settings.tsx`.
- **Failed reads on Home and the shell (issue #34)**, `components/load-problem.tsx` and
  `lib/load-error.ts`:
  - Each failure is named for what it was: offline (the request never left), can't reach the
    server, a server error (5xx), or an ended session. "No connection" is no longer the label for
    every failure.
  - A failed refresh keeps what was loaded and shows `LoadProblemBar` ("Showing what was last
    loaded", Try again).
  - `RECOVERS` (`lib/hooks.ts`) reads again when the app becomes visible or the network returns,
    and retries dropped requests and 5xx with backoff (2, 4, 8, 16, 30 s) while visible. A 4xx
    is never retried.
  - The feeds (`PostsList`: Home's two and a profile's) do the same (LP-386). For You otherwise
    never reads again on its own; it does only while it has never been read.
  - A feed that was read stays on screen when a later read fails (LP-387), with the bar above it and
    the reader's place kept. Only a refusal (401, 403, 404: `takesAwayLoaded`) replaces it.
  - A portal (`ProfileView`) does the same (LP-390): a server error leaves it on screen with the bar
    above it. With nothing to show it says what went wrong and tries again by itself; in "View my
    profile as" the way back to your own view stays. "This profile isn't available" is only for
    someone else's profile that the server refused (`refusedForGood`).
  - **Home is intentionally not available offline.** `/dashboard` mixes money, stocks, loans and
    work with training and food, and only the last two may be kept on a device. Offline with
    nothing loaded, Home says so and links to Training and Food, which work offline.

## Dependencies

None added. `idb` and `fake-indexeddb` were approved in principle, but installing either rewrote
about 1,400 unrelated lockfile entries; the adapter is four operations on two stores
(`idb-store.ts`), and the queue is tested against `memory-store.ts` behind the same interface.

## Storage that stops answering (LP-166)

iOS's web view can leave IndexedDB without an answer after the app returns from the background:
no result and no error, ever. `openIdb()` (`lib/offline/idb-store.ts`) therefore runs every
operation with a time limit (4 s; 8 s to open). Past it, or on a lost connection
(`InvalidStateError`/`UnknownError`), the connection is replaced once and the operation tried
again; a second silence is `StorageNotAnswering`. Every store operation is a put, get, delete,
count or a cache sweep, so trying one again is safe.

What follows a second silence (LP-359):

- **Stuck.** The store counts as stuck: each later operation gets 1.5 s without waiting for a
  reconnect, which is tried behind it; the first operation that answers ends it.
- **Saves go straight to the server.** `Outbox.enqueue()` cannot keep a write it cannot store, so
  when the store stalls (`stalled`, which is `lostConnection`) it sends the write once, now, with
  its id as `Idempotency-Key`, and calls `onDone` as for a queued write, so modules refetch. It
  does not when an earlier write is `pending` (it would overtake it) or the write `dependsOn` one
  still held. No answer at all, or a write that must wait, throws the storage's error, which is
  what the person sees (now only when offline too); a refusal is thrown as the server gave it.
- **The first save does not wait for that second silence (LP-361).** Finding out that the store is
  stuck takes about twelve seconds (4 s, then 8 s for a new connection). `enqueue()` waits
  `PATIENCE_MS` (3 s) for the store and then sends the write directly under the rules above, while
  the store goes on being asked behind it. If the server answered, a copy the store keeps late is
  removed. If nothing answered, a store that recovers still keeps the write (`maybeSent` when it
  may have arrived); one that does not gives the storage's error.
- **The page recovers itself.** On coming back to the app (`visibilitychange`) the runtime calls
  `db.probe()`, a count with the usual reconnect. If it does not answer, and `reloadIsSafe()` (no
  dialog, no focused field, no text box with anything in it, not on `/new` or `/log`), the page
  reloads, at most once every five minutes per tab (`sessionStorage`), since only a fresh page has
  been seen to get a working store.
- **`durable`** is now whether the database really opened. Before, a failed open fell back to the
  memory store and still called itself durable.
- **Counted.** `lib/offline/storage-health.ts` keeps device-wide counts in `localStorage`
  (`lp.storage-events`): `stall`, `direct`, `reload` and `stuckAfterReload` (still stuck within
  five minutes of reloading for it, which would mean a reload does not help and a native restart
  is needed). They are sent to `POST /sync-health/device` when the store opens and on each
  return to the app, and forgotten once taken. Counts only; never an account or a path.

## The offline bar (LP-137, LP-171)

`OfflineCopyBar` shows "Offline · last updated …" while a read on screen was answered from the
device (`device-copies.ts`). A read falls back only when its request got no answer at all, which
on iOS also happens when the app is backgrounded mid-request. So `api.ts` calls
`serverAnswered()` on every answer of any status: the marks are cleared and those reads are
fetched again (each at most every 30 s, so a read that keeps failing on its own does not loop).
The bar sits above every screen and Safari has no scroll anchoring, so it is wrapped in `KeepsPlace`
(`components/keeps-place.tsx`, shared with `LoadProblemBarAbove`): below the top of the page, the
scroll moves by the bar's height as it comes and goes (LP-388).

While this bar is on screen, `LoadProblemBar` and `LoadProblemBarAbove` show nothing when their own
reason is also "offline" (LP-412), so one screen says it once. They still say "can't reach" and server
errors, and come back as soon as the offline bar goes while their read still fails. Their
"Try again" is not missed: the first answer from the server takes the offline bar away and reads those
screens again (`serverAnswered()`), and pull-to-refresh works.

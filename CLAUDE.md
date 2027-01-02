# Life Portal — agent guide

A private-by-default dashboard for each account's financial and personal state: debts, cash flow,
sellable assets, share holdings, work obligations, side projects, personal plans, food and
training.

**Read these before changing anything:**

1. `.specify/memory/constitution.md` — the six principles this codebase is built on. They
   are not aspirational; the code follows them and reviews enforce them.
2. `docs/modules/<module>.md` — one doc per module: schema, endpoints, formulas, cross-links.
3. `docs/DECISIONS.md` — why things are the way they are, including the non-obvious ones.
4. `docs/ROADMAP.md` — what's built, what's next and in what order, the infrastructure tiers
   and the business model. The admin sees it in the app (Menu → Roadmap), from
   `apps/api/src/roadmap/roadmap.data.ts`: change that file with the document.
5. `docs/PLATFORMS.md` — every outside service and account the app depends on, and why. Add a
   service there in the same change that starts using it.

## The six principles, in one line each

1. **Widget = bounded module.** One concern → one Nest module → one Mongo collection family →
   one Next route. A widget renders twice: summary card, detail page. A card may carry **one**
   quick action and nothing more (amended in 1.1.0 for logging food).
2. **Money is integer cents**, in fields named `*Cents`. Never floats. Nutrition follows the
   same rule: whole kcal, macros as whole milligrams in `*Mg`, body weight in grams.
3. **Derived never persisted.** Balances and projections are computed on read from event rows.
   A loan stores `principalCents` + payments, never `remainingCents`.
4. **Cross-widget links are single-sourced.** The monthly loan repayment is owned by a
   *cash-flow expense*; the loan's plan references it via `linkedExpenseId`.
5. **Projections are pure functions** in `libs/shared/domain`, with "today" always an
   explicit argument. No Mongo, no HTTP, no implicit clock.
6. **Estimates are labelled** with their `basis` and shown as such in the UI.

## Layout

```
apps/api          NestJS 11 · MongoDB via Mongoose 9 · JWT auth
apps/web          Next.js 16 App Router · Tailwind · SWR · Recharts
libs/shared/types Contracts shared by both. Zero runtime dependencies.
libs/shared/domain Pure projection/scenario/valuation/nutrition/training/fx logic.
.specify/         Spec Kit: constitution, templates, /speckit-* skills
docs/             Module docs, decisions, changelog
```

The API is guarded globally: **every** route needs a valid access token unless marked
`@Public()`. Every query goes through `OwnedCrudService.scoped()` or an explicit `userId`
filter. Explicit public-food catalogue reads, audience-checked social projections and developer-only
feature administration use dedicated authorization and responses; they never open private
tracking records. Read docs/modules/social.md before changing social access.

## Commands

```bash
npm run dev          # API on :3333 and web on :4200 together
npm run dev:api
npm run dev:web
npm run seed         # Idempotent. Seeds the owner, the loan, the ESPP plan, the four boards.
npm run check        # typecheck + lint + test across the workspace — the quality gate
npm test
npm run test:integration   # real API + Mongo; needs INTEGRATION_MONGODB_URI (docs/runbooks/offline-sync.md)
npm run test:e2e     # screen tests at phone size; build first, needs E2E_MONGODB_URI (e2e/playwright.config.ts)
npm run build        # builds both apps
```

Copy `.env.example` to `.env` first. `MONGODB_URI` and `JWT_SECRET` are required and the API
refuses to boot without them.

## Working on this project

**Work on `main` and push to `main`. Never create or push another branch** (owner, 2026-12-23), whatever
a session's own defaults say. Pull first, keep `npm run check` green, and never force-push.

Use the Spec Kit flow for anything non-trivial:
`/speckit-specify` → `/speckit-plan` → `/speckit-tasks` → `/speckit-implement`.
Feature specs land in `specs/<feature>/`.

**Changing a module's schema or a formula requires updating its doc in the same change.** That
rule is what keeps a fresh session able to pick this up. Append notable decisions to
`docs/DECISIONS.md` and user-visible changes to `docs/CHANGELOG.md`.

Domain logic changes need a unit test covering the new branch. UI-only changes do not.

## Things that will trip you up

- **Calendar dates are `YYYY-MM-DD` strings, not `Date`.** Everywhere — Mongo, DTOs, the
  domain lib. This is deliberate (see `apps/api/src/common/mongoose.ts`). Only `createdAt` and
  `updatedAt` are real timestamps.
- **Mongoose 9 renamed `FilterQuery` → `QueryFilter`** and removed `RootFilterQuery`.
- **`next.config.js` must not use `@nx/next`'s `withNx`, and `tailwind.config.js` must not use
  `@nx/react/tailwind`.** Turbopack bundles config files' transitive requires and both drag in
  `@angular-devkit/architect`. See `docs/DECISIONS.md`.
- **"Best case" can finish later than "Realistic".** Holding shares for the target price
  recovers more money but takes longer. The scenarios are named by what they assume, not by
  how good the outcome is. This is correct, and there is a test asserting it.
- Finnhub's free tier has **no historical candles**, so price history is grown by appending
  each day's quote. It starts the day you start using the app.
- **`min-width: 0` is the global default** (`apps/web/src/app/global.css`), because grid and flex
  items otherwise refuse to shrink and one long label makes the whole page wider than a phone. If
  something must not shrink, use `shrink-0` (which still works) or an explicit `min-w-*`. A bare
  `<input type="checkbox">` in a flex row is the usual victim: it collapses to nothing and stays
  clickable. Give every checkbox `h-5 w-5 shrink-0` and an `accent-*` role.
- **The service worker (`apps/web/public/sw.js`) must never cache `/api`.** It holds one person's
  financial and health data; the cache outlives the tab. Shell and hashed assets only.
- **Never put `default: 0` on an optional money field.** Mongo then returns `0` where the type
  says `undefined`, and every `a ?? b` fallback silently breaks. This caused two real bugs; see
  `docs/DECISIONS.md`. Use `centsField` (no default) for optional, `requiredCentsField` for
  required.
- **A logged workout exercise freezes the exercise too.** `workout_exercises.snapshot` follows the
  meal rule below: built by the server, never accepted from a request, never refreshed, and
  `exerciseId` is not editable. A workout started from a plan follows the same rule for
  `workout_exercises.planned` and `workout_sessions.plan`: copied from the plan at start, never
  from a request, never refreshed; a swap is a new row (spec 023). Training stores whole grams, metres and seconds; kg/lb is display
  only. Its shared catalogue rows have no `userId`, so `CatalogueService` cannot use
  `OwnedCrudService` (see `docs/modules/training.md`).
- **A logged meal freezes the food's numbers.** `meal_entries.facts` is a snapshot taken at log
  time — the one place in this codebase where a value is copied rather than referenced, so that
  correcting a food never rewrites past days. Never refresh it on a `PATCH`, never accept it from a
  request, and never make `foodId` editable. See `docs/modules/nutrition.md`.
- **Which day a meal belongs to is decided in the browser**, from the local clock and the profile's
  `dayStartHour` (default 4, so a 01:00 snack lands on the previous day), and sent explicitly as
  `?today=` / `day`. The server's day is not the eater's day.
- **Grams and millilitres are never converted.** A food is measured in one unit, its facts are per
  100 of that unit, and there are no densities in this app.
- **A field may not appear in `$set` and `$setOnInsert` in the same update.** Mongo answers the
  whole thing with `ConflictingUpdateOperators` — a 500, not a merge. Both upsert-with-defaults
  services (`settings`, `nutrition`) now seed only the fields the caller did not send. This was a
  live 500 on saving settings until the food widget's boot check hit it.
- **Removing an index takes two changes** (LP-379): out of the schema, and its name into
  `DROPPED_INDEXES` (`apps/api/src/app/schema-sync.ts`), or production keeps it. Never declare one
  that is only the beginning of another; a test refuses it.
- **Write `users` and `food_posts` through their Mongoose models** (LP-397). What an account may use and
  the posts For You ranks are kept in memory for a moment and dropped by the schemas' own hooks after
  every write; a raw `collection('users')` write must call `keptAccounts.forget()` or a suspension waits
  15 seconds. Rows from `perRequest()` (connections, conversations, profiles) are shared: never change one.
- **Write workouts, their exercises and sets, and weigh-ins through their Mongoose models, with `userId` in
  the filter** (LP-441). The records Home and a portal show are kept in memory for hours and dropped by those
  schemas' hooks (`training/kept-records.ts`); a raw collection write must call `keptRecords.forget(userId)`.
- **Config lives in a `@Global()` `ConfigModule`.** A provider declared in `AppModule` is not
  visible to modules `AppModule` imports, so declaring `CONFIG` there broke DI at boot.
- **Zoom is locked off, and form controls are 16px on coarse pointers.** `maximumScale`/
  `user-scalable=no` are ignored by iOS Safari in a browser tab; the `@media (pointer: coarse)`
  rule making `.field` 16px is what actually stops iOS zooming in when an input takes focus. If you
  add a text control, route it through `Input`/`Select`/`Textarea` so it inherits that. The same
  applies to decimal fields for a second reason: on Georgian (and many other) keyboard locales the
  iOS decimal pad offers a **comma**, not a dot, and `Number(',5')` is `NaN` — `Input` (when
  `inputMode="decimal"`) and `MoneyInput` convert it, so fractions are typeable at all.
- **Don't set the `animation` shorthand where an `[animation-delay:*]` utility is used.** The
  shorthand resets the delay to zero — it is why the loader's bars use animation longhands
  (`components/portal-loader.tsx`, `global.css`).
- **Two things keep long-press-to-drag alive on a touch screen**, and both look like tidying-up:
  the grid's non-passive `touchmove` listener is registered when it *mounts* (a browser that finds
  no cancellable listener at `touchstart` hands the gesture to the compositor and answers the first
  move with `pointercancel`), and a card stays an `<a>` in edit mode with its click cancelled —
  replacing the node the finger is touching cancels the touch. Either mistake gives the same
  symptom: the card lifts and the drag dies immediately. `npm run check` passed through both.
- **The shell is mounted once, by the root layout (`PortalShell`), and the five tab roots never
  unmount** (`components/tab-host.tsx`). A page's own `<AppShell>` is a pass-through. Keep the
  shell's tree identical on every route (toggle with props, like `PullToRefresh enabled`, never
  by wrapping or unwrapping), or a navigation remounts every tab and loses its scroll. Swiping
  follows the pull-to-refresh rules: non-passive `touchmove` at mount, and a `defaultPrevented`
  gesture is never a swipe. At rest no tab may have a transform, because modals are
  `position: fixed` inside it. A swipe that starts in anything that scrolls sideways belongs to
  that element while it can still scroll that way; at its end (the last photo of a post) the
  tabs take it. Mark other sideways gestures with `data-no-tab-swipe`.
- **Refetch with `mutate` from `lib/mutate.ts` (or `revalidate()`), never SWR's own** (LP-364). Tabs
  out of sight are mounted but paused; ours remembers what was asked of them, so they read it when
  opened. SWR calls `isPaused` on every render: keep it free of side effects. A read that should not
  run again just because its tab opened (a feed, a card's counts) says so with `useApi`'s `onReturn`.
- **Every piece of work goes on the team board** (owner, 2026-11-28; spec 049,
  `docs/modules/team.md`). Create or pick up its task (`LP-<n>`) when you start, name `LP-<n>` in
  every commit message so the commit, its CI and its deploys link to it, and when it is pushed move
  it to **To be tested by AI** (`aiTest`, never straight to To test; LP-217, owner, 2026-12-06) with
  a short description of what to check. An assistant testing that column sets `aiVerdict`: `tested`
  or `cannot` and moves the task to To test, `blocked` and leaves it with a comment saying what it
  needs; a task that fails goes back to To do with a comment. Through the connector's
  `create_team_task` / `update_team_task` / `comment_on_team_task` when it is connected; otherwise
  say in the reply which tasks to create or move.
- **Every dialog opens like a folder, on `<body>`** (owner, 2026-11-28). Use `Modal` (a dialog
  with a title) or `FolderSheet` (a panel grown from a rect): both grow out of what was tapped
  (`lib/tap-origin.ts`) over a blurred screen, and both are portalled to `<body>`. Never render a
  `fixed` dialog in place: a glass card (`backdrop-filter`) or a transformed tab becomes its box
  and traps it inside (the badge dialog opened inside the portal's header card).
- **The app's header is glass and follows the scroll, on every page** (owner, 2026-11-28/29). It
  slides with the finger between shown and hidden and, when the finger lifts, finishes the way it
  was going (half shown or more comes in). `--header-offset` is how much of it shows, updated every
  frame; anything sticky sits at `max(var(--header-offset), var(--top-chrome))` and must never
  change its own size with it (see the rest timer). Never assume the header is there or opaque.
- **The desktop layout is `desk:` / `wide:`, never `lg:`** (LP-265, `tailwind.config.js`). They
  apply only in a browser 1024 px (1280 px) and wider: never in the native apps (`<html data-app>`
  from the build, `data-native` at run time), so an iPad keeps the phone layout. The phone layout
  must not change when you style the desktop; put desktop-only pieces (the rail, the chats
  column) in the tree always, hidden below `desk:`, after the phone's own.
- **The side margin of every page is `--page-gutter`** (LP-572, `global.css`), set once. Use `px-gutter`, and
  `-mx-gutter px-gutter` for what runs to the screen's edges; never `-mx-4` against the page.
- **Screens slide with view transitions, never by transforming a screen** (LP-263,
  `lib/screen-nav.ts`, `global.css` "Screen slides"). A screen that is not a tab is wrapped in
  `<ViewTransition>`; direction is `html[data-nav]`, set from the pressed element's `data-nav`
  (`none` on the tab bar, `back` on "Back to messages") or `setScreenNav()` for native buttons.
  A back arrow must call `goBack()`, not `router.back()`: React finishes a `popstate`
  synchronously and never animates it.
- **Cards on a phone have no backdrop blur** (LP-275, owner, 2026-12-08): a dense surface at 88%,
  as on Android; only the header and the tab bar are glass there, and the desktop browser keeps its
  glass. iOS's WebKit kept dropping the cards' blur and they flickered see-through. Don't add a
  `backdrop-filter` to anything that scrolls on a phone.
- **Never put a transform, opacity below 1 or a filter on an ancestor of a glass card** (LP-271).
  iOS looks for what a `backdrop-filter` blurs only up to the nearest such ancestor, so the card
  turns see-through over the wallpaper. Pull-to-refresh moves the page with `top`, and a widget's
  press scales the card itself (`.portal-press`), for this reason. A tab swipe is the accepted
  exception: it lasts only the swipe. A screen coming back (tab switch, slide, app foreground)
  also loses the blur in WebKit until redrawn, so `resetGlass()` (`lib/glass-reset.ts`) takes
  every blur away for two frames then: keep calling it there.
- **Top chrome starts at `var(--top-chrome)` (or `var(--chat-top)`), not `env(safe-area-inset-top)`.** In the installed
  iOS app it adds room for the blur iOS 26 draws over the top of web apps; content placed in that
  band looks out of focus and nothing turns the blur off. See `docs/DECISIONS.md`.
- **A payment's `day` is stored, and the *server* applies `dayStartHour`** — both deliberate, both
  the opposite of how meals work. Deriving the day later would move historic payments when the
  setting changed; a Shortcut cannot read the profile, so only the server can apply the rule. See
  `docs/DECISIONS.md`.
- **A duplicate bank message is matched on text *and* arrival time.** BOG messages carry no time, so
  two identical coffees on one day are byte-identical — a content hash alone silently deletes the
  second and under-reports spending. 120-second window.
- **`POST /api/spending/ingest` must answer 2xx even when it cannot parse.** A Shortcut has no error
  handling, so any 4xx loses the message for good. Unreadable ones are stored raw and queued.
- **`@TokenAuth()` is not `@Public()`.** The ingest route is authenticated, just not by a session.
  Keeping the markers separate means grepping for unauthenticated routes never turns up the one
  that writes every payment.
- **Money is stored in the currency it was recorded in and converted only on read.** A row's
  `currency` is a fact about the amount (EPAM shares trade in USD); `settings.displayCurrency` is
  only what it is *rendered* as. Never persist a converted amount, and never convert at today's
  rate — `fx_rate_history` archives a rate per day so a past figure does not move when the lari
  does. Pass `fx` into the summary functions; without it they add dollars to lari. See `docs/modules/fx.md`.
- **A movement is a `move` or a `decision`, never both** (spec 065). Write `move` only through
  `SpendingService.setMove()`; what an answer did elsewhere (pot moves, a loan payment) carries the
  payment's id and is undone with it. Balances, pot totals and the payday split are derived: never store one.
  The Money coach never gets card numbers, bank texts or the other side of a transfer, and changes
  nothing without a tap. See `docs/modules/money.md`.
- **A payment's category is derived** (LP-615): its own answer, else its shop's, else the AI's guess. Never store one on
  a payment from a guess. The AI is asked about shops, never payments or transfers, and everyday spending is never
  budgeted by category. Who or what it was for (`project` in the code, one at most; the app says a name, or Me; LP-618, LP-622) and whether it is a subscription are derived the same way, and
  the AI never renames or takes apart a category without a yes. See `docs/modules/spending.md`.
- **What friends pay back is `move.to: 'repaid'` on the money in** (spec 068); the payment's `repaid` is derived. Spending
  figures use `spentCents()` (the person's own part), a split `chargedCents()`. Never write it on the payment.
- **A receipt goes to the AI only on a tap, after its own yes, and without the amount paid** (spec 067): the app compares
  the two. Delete a payment or a receipt through `SpendingService`, or its photos stay behind.
- **A phone may run an older copy of the web app than the server** (LP-594). A server response that links to a
  new page reaches copies without it: they fetch the newest copy and open it (`components/missing-page.tsx`,
  `updateNow()`). Never reload into a new copy before `LiveUpdate.ready()`, or the healthy one is blocked for good.
- **Every push must show a notification; never decide to drop one in `sw.js`.** iOS revokes a
  subscription that receives pushes which show nothing, so "don't notify" is decided on the
  server (`NotificationTypeDef.suppress`). `notify()` is never awaited by the action that caused
  it, and it never throws. A new notification type is registered by its own module; see
  `docs/modules/notifications.md`.
- **The messages `sync` call is also the presence signal.** It marks the conversation read and
  sets `viewingAt`, which is what stops a notification while someone has the chat open. Don't
  make polling call something else, and don't poll while the page is hidden. A shared post in a
  chat is a `postId` re-checked with `PostsService.detail()` every time it is shown; never copy
  post content into a message. See `docs/modules/messages.md`.
- **Post media never passes through the API, and a bucket is never public.** The browser PUTs
  to R2 with a link whose type and size are signed; reads are signed after the audience check,
  per read. Never return a storage `key`, never make the bucket or a URL permanent, and never
  accept a media id that `PostMediaService.reserve()` has not checked. A photo is re-encoded in
  the browser (that is what strips GPS), so don't add a path that uploads the original file. The
  one exception is an assistant's upload (spec 041, `viaAssistant`): the server reads that file
  once, requires a real JPEG and strips its metadata with `cleanJpeg()` before `checkedAt` is set;
  never attach one without `checkedAt`. The smaller copies of a post's photo (LP-380,
  `feedKey`/`tileKey`) are separate uploads, so anything that checks or deletes a photo goes through
  `pictureUrls()` and `mediaFileKeys()`, never `key` alone. See `docs/modules/posts.md`.
- **`GET /api/public/portals/:username` (spec 046) is the one other open read**: a visitor's view
  of a portal, only for a person who is `discoverable` (or a page), with the modules set to
  public and the two newest public posts in the preview's narrow form. Don't add fields to it or
  a sibling; the join popup on the web is a nudge, never the protection.
- **`GET /api/public/creators/bio/:name` (LP-355) is the third open read**, for the creator bio
  link `lifeportal.one/c/<name>`: it answers only `{ code? }`, the Trybe video code that is already
  public in every creator link. Never add an account, id, name or count to it.
- **`GET /api/public/posts/:id/preview` is the only `@Public()` posts route**, for link-preview
  crawlers. It answers for public, live, original posts only and returns a narrow projection;
  don't widen it or add a sibling. Share images are only for own or public posts
  (`canShareImage()`), and the canvas must load the photo with `fetch` (CORS, no-store), never
  an `<img>`, or the cached copy taints it. See `docs/modules/posts.md`.
- **A link-only post is a private post with `linkKey` and `linkViewers`, not a new audience.**
  Lists, feeds, reposts and the public preview must keep treating it as private; only
  `readable()` lets a listed viewer in, and never past a block. The key is checked in the query,
  is 128 random bits (post ids are guessable), and a viewer is added only by presenting it or by
  being sent the post in a message. Choosing an audience removes both fields. Don't add the key
  to any list response. See `docs/modules/posts.md`.
- **A post may have no food.** `publication`, `previewHash` and `kind` are optional; check
  `post.kind` (web) or `row.publication` (API) before touching food fields.
- **Badge awards are written once and never edited or deleted** (`$setOnInsert`, unique per
  user/badge/tier), so erasing history never revokes one; progress is always derived. Badges
  read other modules only through their exported reads, and evaluation runs when the browser
  calls `POST /badges/check` — there is no event bus. `badgeEarned` is the only `selfAllowed`
  notification; don't use that flag to let any other type notify its own actor. A reminder from
  the app with no actor (`restOver`) is a `personal` type sent with `remind()`, not `notify()`. See
  `docs/modules/badges.md`.
- **Only training, nutrition and social may keep data on the device** (spec 027). The outbox and
  the IndexedDB cache throw for any other module; money, banking, investments and work stay
  online-only. Adding a module there is a privacy decision for `docs/DECISIONS.md`, not a code
  tweak. Offline writes go through `enqueueWrite()` with a client id that is sent as
  `Idempotency-Key`; the API's global interceptor replays the stored answer, so a write that can
  be retried must carry one. A failed send is never dropped silently, and only "no answer at all"
  (`NetworkError`) counts as offline: an `ApiError` is the server's verdict. See
  `docs/modules/offline.md`.
- **Training creates carry the client's id** (spec 028). Start, add, swap and log-set accept an
  `id` the device chose; the API must keep checking that no user has it (`ID_TAKEN`), and plan
  rows keep their `plannedRowId(requestId, planExerciseId)` ids, which the web derives the same
  way. A start with an `id` while one is open is `SESSION_CONFLICT`, never a resume. Client times
  are clamped (`clientTime`). The workout on screen is the cached copy plus the outbox's writes
  (`training-overlay.ts`): keep every op idempotent, and never compute records or ranks there.
- **A post's Training attachment is a snapshot built by Training, never by posts and never from a
  request** (spec 036). `TrainingPublicationService` alone builds it, hashes it and copies it into
  a viewer's plans and exercises; posts stores `training`, `trainingHash` and `allowCopy` beside
  the food fields and reads them independently (a later post will carry both). Weights and reps
  only with `includeSets`, records only with `showRecords`, never body weight, a weigh-in-based
  record, rank or level. A copy never starts or logs anything and never takes a weight from a
  workout. Don't add a field to the snapshot without the test that proves it is not private. See
  `docs/modules/training.md` ("Sharing and copying").
- **Food logged offline still never sends facts** (spec 029). `POST /nutrition/entries` takes a
  device `id` and `meal/:id/log` takes `ids`; the server snapshots at sync. The Food day
  (`/nutrition?today=&day=`) is the one cached read with a query string (14 days, 2,000 foods).
- **Edits carry `baseVersion`; nothing is merged on its own** (spec 030). Sets, workout
  exercises, workouts, meals and weigh-ins have `version` (missing = 0), bumped by `$inc` on each
  edit and never by bookkeeping (reorder, finish). A stale edit is 409 `STALE_EDIT` with `current`;
  the person picks in the sync sheet. A resolved write is `Outbox.replace()`d with a new id, since
  an idempotency key belongs to one body. Deleting what is already gone succeeds.
- **Social writes are queued too; only your own posts are kept for reading** (specs 031, 033).
  Likes, reposts and comments go through `lib/social-offline.ts`. `offline/own-posts.ts` filters
  what `reads.ts` keeps: own posts and your own profile header without widgets. Never keep
  another person's post, a repost, or a photo: the owner chose that on #20, so changing it is a
  privacy decision. A like/unlike pair cancels only when `!maybeSent`.
- **A post draft is one `social.post` outbox item holding its photo blobs** (spec 032). The runtime
  sends it with `post-draft-send.ts`, not as one request. Never store an upload link in it; never
  put a video in it. Uploaded ids are saved with `send(item, save)` so a retry neither uploads
  again nor doubles the post (`requestId`).
- **Offline writes have limits** (spec 034). A workout start more than 14 days old is 422
  `CLIENT_TIME_TOO_OLD`; moving it to today is the person's confirmed choice, never automatic. A
  write queued 30+ days ago is `held`. Outbox records carry `schema`: one this version cannot read
  is `incompatible` and must stay byte-for-byte in storage (never `put` it). A write is never sent
  with another account's token (`mayReplayAs`). `lp.offline.meta:*` holds counts only.
- **Sync-health counters hold no person** (spec 035). `sync_health_daily` is day, metric,
  bounded key, count: refusal keys come from `SYNC_REFUSAL_CODES` or `http_<status>`, ages are
  buckets. Never add an account, path, body or value to it. `npm run test:integration` creates and
  drops `lp-int-*` databases: never point `INTEGRATION_MONGODB_URI` at real data.
- **A food is joined to its brand by name, never by an id.** `foods.brand` is text holding the
  brand's exact name and `brandKey()` is the join, so foods from barcodes, imports and before
  brands existed all match. Save a food's brand through `BrandsService.resolve()` (it turns any
  spelling into the existing brand or creates the person's own); never refuse a food for its
  brand. Public brands have no `userId`, so every `food_brands` query says public, own or both;
  a logo's storage key never leaves the API; logos are uploaded by the admin, not shipped. See
  `docs/modules/nutrition.md` ("Brands").
- **No title bar on a screen people use** (owner, 2026-11-26). Tabs, posts, profiles, search,
  Activity and friends carry no `PageHeader`, no subtitle explaining the screen and no button
  that the tab bar already offers; a post opens edge to edge on a phone, without a card around
  it, like in the feed. The way back is the shell's back arrow, shown on every screen that is
  not a tab. `PageHeader` stays for tool screens reached from Menu (settings, money, admin),
  where the title is the only thing saying where you are; even there, a subtitle only when it
  says something the screen does not.
- **Everything is built for light and dark mode alike** (owner, 2026-11-28). Check a new screen
  in both (a screen test can `page.emulateMedia({ colorScheme: 'dark' })`); anything drawn over a
  picture uses the theme's own surface for its veil, never a fixed black or white.
- **Android's status bar is `theme-color`, never the page.** It cannot draw under the bar.
  `ThemeSync` sets every `theme-color` tag (one per scheme in `layout.tsx`) to the theme's surface
  as hex, or to a portal wallpaper's top colour while one is on screen.
- **Never write a palette colour or a literal in the web app** (spec 037). Every colour is a
  role from `THEME_ROLES` (`text-ink`, `bg-danger-solid/10`, `rgb(var(--macro-kcal))`), because
  the active theme is data: `text-emerald-400` would ignore it. A plain role is text; its
  `-solid` twin is a fill, border or tint. A role exists in three places kept in step by
  `theme-roles.spec.ts`, which also holds the allowlist of fixed colours. Theme values are only
  ever `r g b` and are re-checked wherever they are written into a stylesheet; v0 is code, never
  a row; there is no public themes route. See `docs/modules/themes.md`.
- **The error log holds no person.** `error_events` is a scrubbed message, a route or page
  *pattern* and a count: never an account, a body, a query string or an address with ids.
  `ErrorsService.record()` scrubs everything it is given, is never awaited and never throws.
  `RecordingExceptionFilter` must keep delegating to Nest's own filter (it changes no response)
  and records only crashes and 5xx. See `docs/modules/errors.md`.
- **A held post is its author's alone** (spec 039). `food_posts.heldAt` is honoured by
  `canReadFoodPost({held})`; a new query that reads posts without `readable()` must filter
  `heldAt` itself (the public preview and For You candidates do). Never tell anyone but the
  author that a post is held. Photos go to the checking service only as expiring links, only
  for posts other people can reach, and never with an account or text; a failed check leaves
  the post held (fail closed). The email to the reviewer names no post and no person. See
  `docs/modules/moderation.md`.
- **Assistants can do what pages can** (owner, 2026-11-23). A feature a page can use in the app
  gets its page-assistant tool in the same change (`apps/api/src/mcp/page-assistant.ts`, with an
  integration test), and `docs/playbooks/pages-assistant.md` says how workers should use it; then
  run `python3 docs/playbooks/build-workers.py`. That regenerates `apps/api/src/mcp/worker-instructions.ts`,
  which the workers load every run (`get_worker_instructions`), so a push updates them: nothing to
  paste.
- **Screen tests (`e2e/`) run on every push** (`.github/workflows/e2e.yml`) and keep phone
  screenshots as an artifact. A flow people use every day gets a test there; tests make their own
  data through the API, and setup is skipped in `e2e/support.ts`.
- **A route is closed to pages unless it says otherwise** (spec 040). A person acts as a page
  with the `x-lp-act-as` header; `ActingGuard` then needs a marker from `auth/acting.ts`:
  `@AsPerson()` (ignore the header: sign-in, account, admin), `@ForPages()` (run as the page) or
  nothing, which is a 403. Never open a route that logs food, a workout, weight or anything that
  compares people. In a `@ForPages()` route `userId` is the page and `actorId` the person: never
  show `actorId` to anyone but the page's managers. A page is a `users` row of kind `page`, so
  anything that counts or lists *people* must leave `kind: 'page'` out. A person never
  follows a person (a page may), and there is no follower list anywhere: a page shows a count, a
  person shows nothing. A page's notifications go to its
  managers' devices labelled as the page's (`pageNotification()`); who a page may message is
  `canMessage()`'s `page` rule. See `docs/modules/pages.md`.
- **The privacy policy describes what the code does** (`apps/web/src/app/privacy`, `/terms`,
  `/rules`). Adding an outside service that receives personal data, changing what is sent to one,
  what deletion removes or how long something is kept means editing the page and bumping
  `LEGAL_VERSION` in the same change. Health information is stored on an explicit tick at
  sign-up; don't fold that box into the sentence under the button.
- **Every collection is listed in `ACCOUNT_PLAN`** (`apps/api/src/account/account-plan.ts`, spec
  038): owned, custom or kept. A test fails when one is missing, so add a new collection there in
  the same change, and if its rows hold a stored file add it to `FILE_COLLECTIONS`. Deleting an
  account removes files first and the account row last; it keeps nothing, badge awards included.
  `AccountService` is the only code allowed to reach other modules' collections by name, with
  one read-only exception: `UsageService` (Menu → Numbers) reads who and which day from the
  collections in `USAGE_SOURCES` and returns counts, never an id or any content. See
  `docs/modules/account.md` and `docs/modules/usage.md`.
- **The production server is always awake.** It is a paid Render instance (Starter, Virginia,
  since 2026-12-14), which never sleeps, so scheduled work (`@Cron`, the assistant's scheduled
  actions) runs on time. Do not plan around a sleeping server. Only one service may run the
  schedules: any other copy pointed at the same database has `DISABLE_SCHEDULES=true`. It still restarts on every push to
  `main`, so anything in flight must survive that.
- **Never resolve a promise with a Capacitor plugin** (`return Purchases` from an `async`
  function, `Promise.resolve(plugin)`). The plugin is a proxy that answers every property, `then`
  included, so the promise calls a native "then" that never answers and hangs forever, outside any
  timeout. Keep it in an object (`{ rc: Purchases }`), as `lib/store-purchases.ts` does (LP-71: it
  hung the Plus card and sign-out).
- **Answer iOS's completion handlers on the main thread.** A notification response's
  `completionHandler()` called from a Swift `Task` runs on a background thread, and UIKit aborts the
  app (`_performBlockAfterCATransactionCommitSynchronizes`): the Reply action crashed this way.
  Hop back with `DispatchQueue.main.async` after any `await`.
- **Trybe attribution never touches a payment's handling** (LP-287, spec 062). Webhooks only queue
  `trybe_orders`; a schedule sends. `users.attribution` is `select: false`, set at creation only and
  never in a response. The pixel loads only through `onMarketingConsent()`, signed out, on the
  public pages, never in the apps; never report a top-up, the sandbox or an email. See
  `docs/modules/billing.md`.
- **The API's port is `API_PORT`, not `PORT`.** `next dev` and `next start` also read `PORT`, so
  a shared value makes whichever app starts second die with `EADDRINUSE`. The web ports are
  pinned to 4200 in `apps/web/project.json` for the same reason. `PORT` remains a fallback for
  the API alone, because managed hosts inject it.

## Verifying a change

`npm run check` is necessary but **not sufficient** — it passed while the app could not boot and
while two silent zeroing bugs were live. Both were only caught by running the thing:

```bash
docker run -d --name lp-mongo -p 27019:27017 mongo:7
MONGODB_URI=mongodb://127.0.0.1:27019/lp-dev JWT_SECRET=$(openssl rand -hex 32) \
  npm run seed && npm run dev
```

`apps/api/src/app/app.module.spec.ts` builds every provider without a database, so a provider a
module cannot see now fails `npm run check`. It runs no query: schemas and numbers still need the
real thing.

Then log in and look at the numbers. If you touched projections, cross-links or schemas, check
that a figure you expect to be non-zero actually is.

- **Food publishing is explicit, snapshot-based and separate from live widget sharing.** Read
  `docs/modules/posts.md` and `specs/007-food-posts/` before changing it. All post access needs
  social + nutrition + foodPosts, current graph/audience checks and no-store responses.
  NutritionPublicationService alone projects owned nutrition facts and creates attributed
  private imports. Preserve idempotency keys and deletion tombstones; never log meals on import.
- **The centre button is the Food camera (`/log`, spec 051); Post is its other mode.** Like `/new`
  it is not a tab. Barcodes are read on the device; the zxing WebAssembly is served from
  `apps/web/public/zxing/` at the pinned package version (a test checks), which is why CSP has
  `'wasm-unsafe-eval'`, and never `'unsafe-eval'` in production.
- **The meal guess's model names foods; the database supplies the numbers** (spec 052). The
  model's own figures are used only where nothing matches, and say so. The photo is never stored
  and goes to the provider only with the person's consent for that provider; prices sit in
  `MEAL_GUESS_MODELS` beside the date they were read: update both together.
- **Every AI call goes through `AiCoreService.grant()` and `record()`** (spec 053). A feature
  never picks a model or counts its own allowance; the tier is derived from `entitlements`, never
  stored; people see photos and percentages, never tokens or model names. The AI coach (spec 054)
  writes to the diary only what the person clearly asked for (`decided`, LP-519): a log, a weigh-in, a
  change to a logged meal or a correction to a food's numbers (LP-551), through the card's own claim and always with Undo; anything else, and
  anything they are still considering, waits for a tap. Its
  tools must keep answering errors as text, never throwing. It looks at progress photos only when asked and
  only with the permission kept per company (LP-521). See `docs/modules/ai.md`.
- **Plus is turned on only by the payment provider's signed webhook** (Paddle now, Stripe off;
  `docs/modules/billing.md`), which re-reads the subscription from the provider; never from the
  browser's return from checkout. The account id goes to the provider from the server only.
  Deleting an account cancels its subscription first. `@TokenAuth()`, like the GitHub webhook.
  `/pricing` and `/terms` section 7 must match the prices and AI settings.
- **`/new` (the new post page) is not a tab.** It is a normal route the shell renders without
  header or nav, like a chat. Don't add it to the tab roots or it would stay mounted with a live
  camera. A food posted without "Save to my foods" is created `archived`; never list archived
  foods in the picker, and don't drop the archived exception from the single-food publication.
  A food's `image.key` never leaves the API: responses carry a signed `url` instead.

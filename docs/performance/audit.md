# Performance audit (LP-357)

**Status: the audit is finished; the fixes are in section 6.** Parts 1 to 5 of the playbook (`docs/playbooks/performance-audit.md`)
are done: the hot endpoints and the three complaints (pull-to-refresh, workout start, saving a meal);
what every request pays before its own code, with the database under it; the web and phone
clients; every route of every module; and the jobs that run without a request. What each part did is in [`progress.md`](progress.md). The route matrix is [`routes.md`](routes.md) (549
routes, all with a verdict); the collections are in [`collections.md`](collections.md);
every place the client asks for something is in [`client-sources.md`](client-sources.md).

Every number below is marked **measured (where)** or **estimated (how)**. Nothing in the product
code was changed.

## 1. Summary

What the measurements say, in one paragraph: **the API does five to ten times more database work
per screen than it needs, and on the free tier that work is paid for twice.** Each Mongo operation
costs CPU in the API process (about 0.5–1 ms on a fast laptop core, measured; about 5–9 ms on the
production server, estimated in PERF-031), and Render's free plan lets the process run 15 ms in
every 100. So the 223 operations of one cold start of Home queue for seconds. Part 2 found that the
database itself is close, 3–7 ms away: the "45 ms per query" everybody measured is the wait for the
next slice of CPU. Second, the free database allows 100 operations a second, so one refresh of Home
(346) could not finish in under 3.5 s even on a fast server.

| User action | Requests | Mongo operations | Source |
|---|---|---|---|
| Cold start on Home | 19 | 223 | measured (local browser + tracer) |
| Pull-to-refresh on Home | 26 | 346 | measured (local browser + tracer) |
| Home left open for one minute, workout open | 10 | 173 | measured (local browser + tracer) |
| Start a workout from a plan (5 exercises) | 1 | 41, about 21 round trips in a row | measured (local tracer; 45 ms emulation) |
| Log one set (through the outbox) | 1, then every `/training*` key refetched | 16, about 15 in a row | measured (local tracer) |
| Log one food (through the outbox) | 1, then the food day refetched | 9 | measured (local tracer) |

Part 3 found that **the client asks for much more than the screen needs, and sometimes shows the old
answer anyway**. Four results matter most:

- Opening the app anywhere but on a tab (a notification, a widget, a link) loads all five tabs and
  keeps them polling: 38 requests and 488 operations instead of 19 and 222 (PERF-046, one moved block).
- Coming back to Home after reading the feed asks once per loaded post, 59 requests and 902
  operations, and loses the reader's place (PERF-047).
- A like on a post opened from Home, and the calories on Home after logging a meal, stay wrong on
  screen: the refresh goes to a hidden tab that ignores it (PERF-045). This is a bug, not only a cost.
- One logged set is followed by 12 reads, and one logged food reads the 48 KB day twice (PERF-011,
  PERF-049).

| User action (part 3) | Requests | Mongo operations |
|---|---|---|
| Return to Home with 50 posts loaded | 59 | 902 |
| Cold start on Training / on Food | 38 / 32 | 488 / 456 |
| Log one set / three sets | 14 / 36 | 107 / 297 |
| Start / finish a workout | 21 / 21 | 170 / 193 |
| Log one food, then open Home | 7, then 28 | 77, then 480 |

All measured (local browser and tracer).

Part 4 looked at the 253 other routes people reach. **Most of them are fine** (under 10 operations, or
rare). The expensive ones repeat three mistakes: one query per person in a list, the whole answer
built to read one number or one name, and one save at a time in a batch. What stands out:

- **Part 1 counted messages, likes and comments too low.** With push switched on each costs 25 to 32
  more operations after the answer, because the number on the app icon rebuilds the receiver's whole
  Activity. The same code marks their messages "Delivered" when nothing was delivered (PERF-060; that bug is fixed, LP-367).
- Every message also makes the receiver's open app ask for the bell and friend requests again: about
  50 operations (PERF-061).
- A visitor without an account can make the server build somebody's whole Home, with no limit
  (PERF-072).
- The badge check grows from 14 to 79 operations after ten finished challenges, on every app open
  (PERF-062); open comments cost 70 every 15 seconds (PERF-063); a workout's summary 52 (PERF-065).

Part 5 looked at money, the AI coach, accounts, admin and the work nobody asks for. **Again most of the 255
routes are fine.** What stands out:

- **One sign-in stops the server for everybody** for about 0.3 s of CPU, 2.2 to 2.7 s in production
  (PERF-074). It is one library, and no hardware removes it.
- **Two jobs repeated for ever** (both fixed, LP-370 and LP-371). The everyday foods run every hour without an end and put the admin's
  corrections back to the old text (PERF-077, a bug); the exchange rates of every weekend are asked for again
  at each start (PERF-078).
- **The website sends its first 17 requests twice**, because it asks before it has a token (PERF-076).
- **The admin's Numbers page needs 1.3 GB of memory at 10,000 accounts**; the server has 512 MB (PERF-075).
- The money page costs about 5 s of CPU in production with a year of payments (PERF-081). Only the owner
  and the team see it today.

**What to do about it: section 6.** Nine packages of code changes. The first six take opening Home from 222
database operations to about 70 and a pull-to-refresh from 346 to about 80, on the server and the free database
as they are (owner, 2026-12-12: the plan does not wait for upgrades). The database is not what makes the app
slow today; the number of questions is.

**For later: what a bigger server would add** (estimated from production figures; PERF-031,
PERF-032):

| | Today: free + M0 | 0.5 CPU ($7) | 1 CPU ($25) |
|---|---|---|---|
| `GET /social/me` (95 operations), alone | 5.8 s (measured) | about 1.75 s | about 0.9 s |
| One refresh of Home (346 operations), CPU alone | about 11–21 s | about 3–6 s | about 1.6–3.2 s |
| The same on M0 whatever the CPU | at least 3.5 s | at least 3.5 s | at least 3.5 s |
| API start | 28 s (measured) | about 9 s | about 4 s |

- *Render:* take 1 CPU. Below one whole CPU the process is still frozen part of every 100 ms.
- *Atlas:* M0's 100 operations a second is hidden behind the CPU today and becomes the limit as soon
  as the CPU grows. Flex allows 500; M10 states no limit.
- *The region needs no change:* Atlas is next to Render already (measured).
- After the upgrade a refresh still costs about 1.6–3.2 s of CPU. Reaching "instant" needs the
  code changes: at 80 operations the same refresh is about 0.4–0.7 s of CPU.
- The upgrade does not remove the growth: several reads load an account's whole history
  (PERF-004, PERF-014, PERF-027), so they get slower every week on any hardware.

## 2. How it was measured

**Environment.** Apple Silicon Mac, Node 24.5, MongoDB 7 in Docker on the same machine (`lp-mongo-perf`,
port 27041), the production build of the API (`npx nx build api`, commit `2d614aff`) with
`SLOW_REQUEST_MS=0`, schedules off, and the production build of the web app (`next start`) for the
browser run. Production evidence is from Render.

**Data** (`scripts/perf/seed.mjs`, everything created through the API so snapshots and counters
are the server's own): one person with 120 days of history: 40 own foods, 1,078 meal entries,
60 weigh-ins, 8 lifts, a three-day plan, 60 plan-based workouts with 892 sets (one workout open),
12 friends, 2 pending requests, 24 other accounts, 170 public posts, 96 likes and 32 comments on
their own posts, 3 pages (2 followed), 8 chats of 20 messages. The existing
`e2e/store/seed-local.mjs` could not be used: it fails with `ADULT_REQUIRED` (sign-up now needs
`adult: true`) and makes only two weeks of history.

**Tools** (all under `scripts/perf/`, none touches app code; see its `README.md`):

| Tool | What it does |
|---|---|
| `trace-preload.cjs` | Preloaded into the API process. One line per request: every Mongo operation (collection, method, filter *shape*, the app code that asked, when), the count exactly as `request-timing.ts` counts it, operations that ran after the response, CPU, bytes. |
| `measure.mjs` | Sends the hot reads and writes one at a time, each tagged, so CPU and counts are not mixed. |
| `ui-requests.mjs` | Drives the built web app in a phone-sized Chromium and records every API request per step (cold start, pull-to-refresh, idle minute). |
| `lag-proxy.mjs` | A TCP proxy that adds a fixed round-trip time between the API and Mongo. |
| `trace-report.mjs` | Tables and per-request operation lists from a trace. |
| `list-routes.mjs`, `route-matrix.mjs` | Every route from the source; the coverage matrix. |
| `timing-stats.mjs` | Statistics from production `[Timing]` lines. |

Part 2 added `mongo-plans.mjs` (every command's plan, from the database's own log), `db-distance.mjs`
(the production round trip, from outside), `cpu-report.mjs` (CPU by function) and `preflights.mjs`.

**What was measured, and where**

- *Operation counts, operation lists, bytes*: measured, local stack, 5 runs each (writes once).
  The local counts match production where both exist: `/dashboard` 21 local against 18–38 in
  production, the open workout 24 against 28, workout start 41 against 47, For You 80–96 against
  80–115, `activity/unseen` 38 against 18–47. Production accounts differ in modules and data, so
  the code paths are the same and the numbers are close, not equal.
- *CPU per request*: measured, local, the process's CPU between a request's start and end while no
  other request ran. It includes the tracer's own cost and varies by about ±50% between runs; read
  it as an order of magnitude.
- *Time with a distant database*: measured, local, with `lag-proxy.mjs` adding 45 ms per round
  trip (the figure the owner gave for Atlas; not verified, see below). Dividing a request's time
  by about 50 ms gives how many round trips it makes one after another.
- *Requests per user action*: measured, local browser run at 390×844. Times from that run are not
  used: the browser, the web server and the API competed for the same machine.
- *Production*: `[Timing] slow` lines read from Render logs for 2026-12-12 05:12–05:49 UTC, and
  CPU/memory metrics for 2026-12-11/12. Limits are 0.15 CPU and 512 MB (measured). Memory was
  170–386 MB of 512 over 24 hours (measured). The service ran as 16 different instances in those
  24 hours, that is about 15 restarts a day, one per push to `main` (measured).

- *Part 2, the database:* the whole integration suite (77 suites, 308 tests, all passing) ran against
  a Mongo that logs every command with its plan: 107,380 commands in 858 shapes, touching 126 of the
  133 collections (measured, local). Indexes were compared with those shapes and with the source.
- *Part 2, production (2026-12-12 06:12–07:15 UTC):* 83 `[Timing]` lines, 30-second CPU metrics, three
  starts, and about 120 harmless public requests for the round trip. No secret was read.
- *Transport (measured, production):* both hosts answer HTTP/2 with brotli. `/health` takes 73 ms at
  the median directly and 133 ms through Vercel, which the website uses.

- *Part 3, the clients (commit `227d72ec`):* `ui-journey.mjs` drives the built web app through 32
  steps of an evening (cold start, every tab, a chat, the feed, food, a whole workout, four idle
  minutes) at 390 × 844, and records each request and each write to IndexedDB; the tracer adds the
  operations. It ran as the website, as the phone app (the native build's behaviour switched on in
  the browser, so reads are kept on the device) and with the live connection refused. **Only counts
  and bytes are used, no times:** other programs kept the machine very busy.
- *Part 3, the bundle:* `bundle-size.mjs` (what the root layout pulls in, by file, and what is left
  without a file), and the real build's files as a browser loads them. *Photos:* nine photos of the
  repository re-encoded the way the app does it.
- *Part 3, production:* 12 requests each to three public pages, a static file and `/api/health`, on one
  open connection, and the sizes of the files `/login` loads.

- *Part 4, the other modules:* `sweep.mjs` asks for every read of these modules and `sweep-writes.mjs`
  makes every everyday save, once each, on the seeded account; the integration suite (77 files,
  309 tests, all passing, 4,346 requests), under the same tracer, gives the rest on accounts a second old, so those counts are the least a route costs
  (`routes.md` marks them "suite"). Routes marked "from the code" were read, not run. The 45 ms column is
  empty for part 4: it was not emulated again.
- *Part 4, push:* a second local API with a throwaway push key and one device whose address refuses the
  connection. Parts 1 and 3 ran without a push key, so their counts for messages, likes and comments
  leave out the work after the answer (PERF-060).

**What was estimated, and how**

- *Seconds on the free tier* (part 1; **too low**, PERF-031 replaces it: 5–9 ms of CPU per operation): local CPU ms × 2 (assumed: Render's shared core is half as fast as an
  M-series core) ÷ 0.15. Not measured: running the API under a CPU limit needs a Linux build of the
  native modules, which was left for a later part.
- *Targets in section 3*: counted from each fix design, not measured.

**What could not be measured in part 1**

- *The real distance to Atlas* (answered by part 2: 3–7 ms, PERF-031). The boot line `database round trip Xms` is not a distance: it
  printed 303.6 ms and 315.7 ms against a Mongo on the same machine (measured, local), because it
  runs while the process is still starting (PERF-028). Production shows 700–1,807 ms for the same
  reason. To check the region: Atlas → the cluster's overview shows provider and region; or
  resolve the cluster's SRV record (`dig +short SRV _mongodb._tcp.<cluster host>`) and reverse-look
  up a member's address. Render Frankfurt is AWS `eu-central-1`. Render's environment variables
  were deliberately not read (they hold secrets).
- *CORS preflights* (answered by part 2: PERF-041). The tracer and `request-timing.ts` both skip `OPTIONS`, and the browser
  automation hides them. Part 2 owns this.
- *CPU pinned at the limit during a refresh* (owner's observation; confirmed by part 2 from the timing of the answers, PERF-031): the metrics at 30-minute
  resolution show no saturation; it needs a 30-second window around a refresh.
- *The native app's IndexedDB writes*: counted by part 3 in a browser (PERF-051). *Its own startup, the
  plugins (widgets, Health, photos kept on disk, the lock-screen outbox) and how long iOS takes to write*
  still need a real phone. PERF-054, PERF-058 and PERF-059 rest on the code alone.
- *Real photos (part 3)*: the local stack has no file storage, so photo sizes are estimated (PERF-057).

## 3. Budgets

### Today and target, per hot request

The 45 ms column shows how much of a request waits in a row; it is not production time (PERF-031).
Operations are Mongo operations per request. "45 ms" is the request's time with 45 ms added per
database round trip on an idle server (measured, local emulation). Targets are estimated from the
fix designs in section 4; the floor for any authenticated route with a module check is 1–3
operations until PERF-001 and PERF-002 land, 1 after.

| Request | Called | Operations today | 45 ms today | Bytes | Target operations | Findings |
|---|---|---|---|---|---|---|
| `GET /posts/for-you` (first page) | cold start, every refresh | 80–96 (prod 80–115) | 1,238 ms | 5.9 KB | ≤ 30 | PERF-017, PERF-018 |
| `GET /social/me` (full) | own portal, profile | 51 (prod 66–95) | 1,208 ms | 7.1 KB | ≤ 20 | PERF-012, PERF-010 |
| `GET /social/me?widgets=none` | Home; every 30 s | 5 | 272 ms | 0.2 KB | ≤ 3 | PERF-001, PERF-002 |
| `GET /posts/explore` | Search tab | 53 (prod 101–109) | 511 ms | 5.1 KB | ≤ 16 | PERF-017 |
| `GET /posts` (friends feed) | feed, profile lists | 31 | 480 ms | 5.2 KB | ≤ 14 | PERF-017, PERF-019 |
| `GET /posts/:id/engagement` | per post, refresh and 60 s | 14 each | 360 ms | 0.1 KB | 0 extra requests; ≤ 8 for a batch | PERF-020 |
| `GET /notifications/activity/unseen` | cold start, focus, 60 s | 38 (prod 18–47) | 481 ms | 23 B | ≤ 12 | PERF-022, PERF-023 |
| `GET /dashboard` | Home, after writes | 21 (prod 18–38) | 522 ms | 4.4 KB | ≤ 12 | PERF-015, PERF-010, PERF-004 |
| `GET /widgets/today` | native widgets | 25 (prod 32) | 492 ms | 2.3 KB | ≤ 14 | PERF-016 |
| `GET /training/sessions/current` (open) | cold start; every 10 s | 24 (prod 28) | 422 ms | 9.4 KB | ≤ 8, and not polled | PERF-006, PERF-005, PERF-004 |
| `POST /training/sessions` (plan, 5 lifts) | start a workout | 41 (prod 47) | 1,050 ms | 7.7 KB | ≤ 16 | PERF-007 |
| `POST …/sets` (keyed) | every set | 16 | 765 ms | 0.2 KB | ≤ 8 | PERF-008 |
| `POST …/finish` | finish a workout | 27 | 821 ms | 6.9 KB | ≤ 12 | PERF-009 |
| `POST /nutrition/entries` (keyed) | log food offline-capable | 9 | 449 ms | 0.5 KB | ≤ 6 | PERF-003 |
| `GET /nutrition?today=&day=` | Food tab, after food writes | 21 | 427 ms | 48 KB | ≤ 12, ≤ 15 KB | PERF-026 |
| `GET /nutrition/profile` | cold start | 7 | 257 ms | 4.9 KB | ≤ 4 | PERF-013, PERF-014 |
| `GET /messages/unread` | cold start; every 15 s | 12–15 (+6–22 after the response) | 269 ms | 11 B | ≤ 5 | PERF-023 |
| `GET /social/requests/count` | cold start; every 30 s | 11 | 432 ms | 24 B | ≤ 4 | PERF-024 |
| `GET /social/connections` (12 friends) | friends list | 65 | 494 ms | 2.1 KB | ≤ 9 | PERF-024 |
| `PUT /posts/:id/like` (keyed) | like | 24 | 676 ms | 78 B | ≤ 10 | PERF-021 |
| `POST /badges/check` | every cold start and focus | 14 (29 the first time) | 349 ms | 18 B | ≤ 6, once a day | PERF-027 |
| `GET /pages` | cold start, refresh | 8 | 213 ms | 44 B | ≤ 3 | PERF-029 |
| `GET /training/sessions/:id/recap` (5 lifts) | after every workout | 52 | — | 0.5 KB | ≤ 14 | PERF-065 |
| `POST …/pause`, `…/resume` | a pause | 29 each | — | 8.4 KB | ≤ 6 | PERF-066 |
| `POST /training/live-workout/sets` | a set on the lock screen | about 37 (from the code) | — | — | ≤ 10 | PERF-073 |
| `GET /posts/:id/comments` (10, each with a reply) | an open post, every 15 s | 70 | — | 5.3 KB | ≤ 14 | PERF-063 |
| `GET /posts/:id/likes` (12 people) | the likes list | 22 | — | 1.3 KB | ≤ 10 | PERF-069 |
| `GET /posts/search` | each search | 53–81 | — | 5.1 KB | ≤ 16 | PERF-064 |
| `GET /social/profiles/:id` (a friend who shares everything) | a friend's portal, every 30 s | 53 | — | 6.7 KB | ≤ 20 | PERF-012, PERF-053 |
| `GET /public/portals/:username` (modules public) | a visitor | 65–89 (suite) | — | 1.7 KB | ≤ 20, once a minute | PERF-072 |
| After a message, push on | each receiver | 32 more | — | — | ≤ 12 | PERF-060 |
| After a like / a comment, push on | the author | 25 / 29 more | — | — | ≤ 12 | PERF-060 |
| `POST /badges/check`, 10 finished challenges | app open | 79 | — | 18 B | ≤ 15 | PERF-062 |
| `POST /notifications/activity/seen` | opening Activity | 49 | — | 21 B | ≤ 12 | PERF-022 |
| `POST /nutrition/meal-plans` | a new meal plan | 15, four diary scans | — | 0.8 KB | ≤ 8, none | PERF-067 |
| `POST /auth/login` | a sign-in | 7, the server stopped 0.3 s (prod 2.2–2.7 s) | — | 1.1 KB | 7, never stopped over 10 ms | PERF-074 |
| `POST /ai/chat/messages` | a message to the coach | 42, at most 99, and 3 per 0.9 s of waiting | — | — | ≤ 25, at most 45, 0 | PERF-080 |
| `GET /cashflow` | the money page | 35, 160 ms of CPU | — | 90 KB | ≤ 15 | PERF-081 |
| `GET /loans` | three loans | 50 | — | 44 KB | ≤ 12 | PERF-081 |
| `GET /usage`, 10,000 accounts | admin | 12, 5–7.5 s, 1.3 GB | — | — | ≤ 1 s, +100 MB | PERF-075 |

### Today and target, per user action

Measured (local browser and tracer), except the targets, which are estimated from the fix designs.

| Action | Requests, operations today | Target | Findings |
|---|---|---|---|
| Open the app on Home | 19, 222 | ≤ 8, ≤ 80 | PERF-025 and the per-request findings |
| Open the website on Home (session in a cookie) | 36, of which 17 refused | 0 refused | PERF-076 |
| Open the coach | 5, 97 | ≤ 3, ≤ 30 | PERF-048, PERF-023 |
| Open the food camera | 3, 38, 59 KB | 1, ≤ 8 | PERF-071 |
| Open the app on Training | 38, 488 | ≤ 9, ≤ 70 | PERF-046, PERF-050 |
| Open the app on Food | 32, 456 | ≤ 8, ≤ 60 | PERF-046 |
| Pull-to-refresh on Home | 25–26, 334–346 | ≤ 8, ≤ 80 | PERF-020, PERF-025 |
| Scroll five pages of the feed | 8, 340 | ≤ 5, ≤ 150 | PERF-017, PERF-052 |
| Return to Home, 50 posts loaded | 59, 902 | ≤ 8, ≤ 60 | PERF-047 |
| Open Messages | 4, 64 | ≤ 2, ≤ 15 | PERF-024, PERF-023 |
| Open a chat | 6, 95 | ≤ 4, ≤ 30 | PERF-048, PERF-023 |
| Send a message | 5, 66 | ≤ 2, ≤ 25 | PERF-023 |
| Open Search | 3, 143 | 1, ≤ 16 | PERF-017, PERF-053 |
| Open your portal | 6, 92 | ≤ 4, ≤ 45 | PERF-012, PERF-052 |
| Open a post / a friend's portal | 3, 27 / 4, 41 | ≤ 2, ≤ 15 / ≤ 3, ≤ 25 | PERF-020, PERF-052 |
| Like a post | 1, 26, and the screen stays wrong | 1, ≤ 10, right at once | PERF-045, PERF-021 |
| Log a food | 7, 77, 107 KB | ≤ 2, ≤ 18, ≤ 15 KB | PERF-049, PERF-026 |
| Then open Home | 28, 480 | ≤ 2, ≤ 15 | PERF-045, PERF-047 |
| Open the workout | 14, 102 | ≤ 6, ≤ 30 | PERF-050, PERF-052 |
| Start a workout | 21, 170 | ≤ 2, ≤ 20 | PERF-007, PERF-011, PERF-050 |
| Log a set | 14, 107 | ≤ 3, ≤ 20 | PERF-008, PERF-011, PERF-050 |
| Log three sets quickly | 36, 297 | ≤ 7, ≤ 45 | PERF-011 |
| Finish a workout | 21, 193 | ≤ 6, ≤ 50 | PERF-009, PERF-011 |
| One idle minute, workout open (Home) | 10–11, 173–197 | ≤ 2, ≤ 15 | PERF-006, PERF-053 |
| One idle minute in a chat | 12, 218 | ≤ 7, ≤ 60 | PERF-048, PERF-023 |
| One idle minute on your portal | 14, 300 | ≤ 2, ≤ 15 | PERF-006, PERF-053 |

**Budgets on the device (part 3)**

| | Today | Target | Findings |
|---|---|---|---|
| JavaScript every page loads, compressed | 576–611 KB | ≤ 430 KB | PERF-055 |
| Of which the root layout's own | 355 KB | ≤ 220 KB | PERF-055 |
| Written to the phone's storage for one food | 211 KB | ≤ 55 KB | PERF-049, PERF-051 |
| Written in an idle minute | 47 KB | 0 | PERF-051, PERF-006 |
| A photo in the feed | about 500–900 KB (estimated) | ≤ 300 KB | PERF-057 |

### Enforcing budgets in CI (the first slice)

The integration suite already boots the real API in-process against a real Mongo
(`integration/harness.ts`, `startApi()`), and `request-timing.ts` already counts operations per
request. The harness only needs to be handed that count.

1. **`apps/api/src/app/request-timing.ts`**: export a listener hook beside the logger, fed from the
   same `Timing` object the log line uses, so the budget and the production log can never disagree:

   ```ts
   export interface RequestTimed { method: string; route: string; status: number; ms: number; queries: number; probe?: string }
   const listeners = new Set<(record: RequestTimed) => void>();
   /** Tests only: called for every request, slow or not, when it finishes. */
   export function onRequestTimed(listener: (record: RequestTimed) => void): () => void {
     listeners.add(listener);
     return () => listeners.delete(listener);
   }
   ```

   In `res.on('finish')`, before the `ms < SLOW_MS` return, call each listener with
   `{ method, route: routePattern(req), status, ms, queries: timing.queries, probe: req.headers['x-lp-probe'] }`
   (only when `listeners.size > 0`, so production pays nothing). No response header: the count is
   final only after the headers are sent.
2. **`integration/harness.ts`**: in `startApi()`, import `onRequestTimed` from the same module
   (the app runs in-process, so it is the same instance) and keep a `Map<probe, RequestTimed>`.
   `call()` sends `x-lp-probe: <uuid>` and, after reading the body, waits for its record (resolve
   from the listener; give up after 1 s and return `queries: -1`). `Answer` gains
   `queries: number` and `ms: number`. Existing tests are unaffected.
3. **`integration/budgets.ts`**: the table, one line per budgeted request, generated from section 3:
   `{ 'GET /dashboard': 21, 'GET /training/sessions/current': 24, … }`. A fix lowers its line in
   the same change.
4. **`integration/perf-budgets.int-spec.ts`**: one file that seeds a fixed small account through
   the API (reuse the calls in `scripts/perf/seed.mjs` at `--days 14 --people 6 --posts 3`: a
   plan with 5 lifts, 7 workouts, one open, 6 friends, 18 posts, 2 chats), then for every line of
   the table sends the request and asserts `answer.queries <= budget`. It prints the actual count
   beside the budget, and fails with "budget can be lowered" when the actual is more than 20%
   under it, so budgets ratchet down and never drift.
5. **Growth checks** in the same file, for the reads that must not grow with history or list
   length: send the request, add data (10 more workouts; 5 more friends; 10 more posts), send it
   again and assert the count is unchanged. These are the tests for PERF-004, PERF-005, PERF-017,
   PERF-019, PERF-023 and PERF-024.
6. It runs in the existing `integration` workflow; no new service. Counts are deterministic (no
   timing), so the test is not flaky. Time budgets are not asserted in CI: they are checked on
   production through the `[Timing]` lines after each slice.

## 4. Findings registry

Each finding says whether it matters on **any hardware** or mostly on the **free tier**.
Priority: P0 first, P3 last. Effort: S under a day, M one to two days, L more. "Queries" and
"operations" mean Mongo operations as `request-timing.ts` counts them. Line numbers are at commit
`2d614aff` (part 3's at `227d72ec`).

### Every request

#### PERF-001 The session check is a database read on every authenticated request

**Fixed (LP-372, 2026-12-12).** As proposed. A check already on its way when a session ends is not kept either. The decision and what it costs with a second instance are in `docs/DECISIONS.md`.

- **Where:** `apps/api/src/auth/jwt.strategy.ts:46`; `apps/api/src/auth/sessions.service.ts:70-74` (`isLive`).
- **Evidence:** first operation of every traced request: `auth_sessions.findOne {_id,userId,revokedAt,expiresAt}`. It runs before anything else, so it is always one full round trip in sequence (measured, local: `GET /auth/me` is 2 operations and 101 ms at 45 ms per round trip).
- **Impact:** 1 operation and 1 round trip on each of the 19 requests of a cold start and every poll. **Any hardware** when the database is not next door; CPU cost matters on the free tier.
- **Fix:** an in-process map in `SessionsService`: `liveUntil: Map<sessionId, checkedAtMs>`, bounded (drop the oldest past 5,000). `isLive` answers `true` from the map when the entry is younger than 30 s, else reads and stores. Every path that ends a session in this process (`revoke`, "sign out everywhere", password change, account deletion, suspension) deletes the entry or clears the user's entries, so on one instance sign-out stays immediate. A negative answer is never cached.
- **Invariants:** issue #27, "logout, sign out everywhere and a password change take effect at once". With one instance they still do; with more than one, another instance may accept the token for up to 30 s. That trade-off is a **`docs/DECISIONS.md` entry and needs a human security review**. Nothing is persisted, so principle 3 is not involved.
- **Test:** unit: revoke then `isLive` is false without waiting; integration budget: `GET /auth/me` ≤ 1 on the second call.
- **Part 2:** agreed, with the weight moved: the gain is one operation and its CPU (about 5–9 ms in production, estimated), not a distant round trip. The paths that end a session are `revoke`, `revokeOwn`, `revokeAll` and the reuse branch of `rotate` in `auth/sessions.service.ts`; clear the map in those four. **Account deletion goes around them**: `account/account.service.ts:161` and `:222` write to `auth_sessions` through the store, so they must call a new `SessionsService.forget(userId)` as well, or a deleted account's token would work for up to 30 s more. The live socket asks `isLive` too, when it opens and every 5 minutes (`live/live.ts:86`, `:203`): it must use the same method, so a sign-out still closes sockets.
- **Effort / priority:** S / P1.

#### PERF-002 The access check is two reads in sequence, repeated for every other account and on every write

**Fixed (LP-372, 2026-12-12).** (a) and (b). (c), asking for many accounts at once, comes with the places that need it (PERF-017, PERF-024).

- **Where:** `apps/api/src/access/access.module.ts:119-123` (`forUser`), `:125-153` (`readAccess`: `users.findById` then `feature_policies.findOne`), `:185` (`require`); `apps/api/src/common/request-memo.ts:17-23` (memo only for GET and HEAD); `apps/api/src/posts/posts.service.ts:157-160` (`enabled` calls `forUser` per author).
- **Evidence (measured, local):** every module-guarded request starts with `users.findOne` then `feature_policies.findOne`, one after the other. For You reads the pair 13 times (26 of its 84 operations, once per distinct author), `/social/connections` 13 times, a like 5 times (10 of its 24 operations: writes share nothing).
- **Impact:** 2 operations and 2 round trips on almost every request; 10–26 on feed and social reads. **Any hardware.**
- **Fix:** (a) keep `feature_policies` in memory in `AccessService`: one `find()` of the whole collection (it has one row per cohort), refreshed at most every 60 s, and dropped by the method that saves a policy (`AccessController`'s policy write). `readAccess` and `forUsers` then read only `users`. (b) Let writes share the access answer too: in `requestMemo()` open the store for every method, but keep `perRequest` GET-only by default and add `perRequestAlways(key, read)` used only by `AccessService.forUser`; a request never changes its own caller's cohort mid-request, and the admin route that does can call `forgetRequest('access:<id>')`. (c) Batch other accounts with `forUsers` (see PERF-017, PERF-024).
- **Invariants:** a suspended or disabled account must lose access at once (spec 039, spec 041): the `users` read stays per request; only the policy is cached, and only for 60 s. The developer's feature switches then take up to a minute to apply on another instance: note it in `docs/DECISIONS.md`.
- **Test:** unit: saving a policy clears the cache; integration budgets on `GET /training/profile` (4 → 2) and `PUT /posts/:id/like`.
- **Part 2:** agreed. `forUsers` also reads the whole policy collection each time (`access/access.module.ts:164`), so the cache serves both. `ActingGuard` (`pages/pages.module.ts:625`) was checked: it reads nothing unless `x-lp-act-as` is sent. With PERF-001 and this, a guarded read costs one operation before its own work (the `users` row) instead of three.
- **Effort / priority:** S / P0.

#### PERF-003 A keyed write pays three more operations, two of them in sequence

**Fixed (LP-379, 2026-12-12).** the answer goes out first and is kept behind it; a repeat waits for that, and a shutdown waits for all.

- **Where:** `apps/api/src/idempotency/idempotency.interceptor.ts:118` (`claim`, an insert before the handler), `:126` and `:186` (`finish`, an update awaited before the response), `:98-110` (`counted` → `sync-health` `bulkWrite`).
- **Evidence (measured, local):** `POST /nutrition/entries` is 5 operations without a key and 9 with one; at 45 ms per round trip 271 ms against 449 ms. A logged set is 11 against 16.
- **Impact:** every write the native app and the offline outbox send (they always carry a key): +2 round trips. **Any hardware** with a distant database.
- **Fix (designed in part 2):** keep the claim, awaited, before the handler: it is the guarantee. Then, in `run()`:
  1. Return the result as soon as the handler finishes and store the answer behind it. Keep the pending `finish` promises in a `Set`, and wait for them in `beforeApplicationShutdown` (the app already enables shutdown hooks, and every push restarts it). A repeat that arrives before the answer is stored gets 409 `IDEMPOTENCY_IN_PROGRESS`, which the outbox already retries.
  2. Separate the two failures. Today `finish` runs inside the `try` around the handler, so when the write succeeds but storing its answer fails, the `catch` deletes the key and answers 500; the phone sends the write again and it can be done twice (read from the code, not reproduced). A failed `finish` must be retried once, then logged, and must leave the key `running`.
  3. Count sync health in memory (`Map<day|metric|key, count>`), written with one `bulkWrite` every 30 s and at shutdown.

  Result: 3 more operations become 2, and one wait instead of two.
- **Invariants:** spec 027 (a retried write replays the stored answer), spec 035 (counters hold no person). A crash in the moment between the write and its stored answer can repeat a write after 2 minutes (`STALE_RUNNING_MS`); that window exists today and step 1 makes it one database call longer, for a client that also lost the answer. Writes that carry their own id (spec 028, 029, 032) are safe regardless. Note it in `docs/DECISIONS.md`. Counters lose at most 30 s in a crash, which spec 035 allows for a health figure.
- **Test:** the existing idempotency integration tests, plus the budget for `POST /nutrition/entries` keyed. New: a `finish` that throws once leaves one row written and the second send answered, not run; shutdown waits for a pending `finish`.
- **Effort / priority:** M / P2.

### Training

#### PERF-004 Every training read and write loads the whole set history of the exercises involved

**Fixed (LP-374, 2026-12-12).** steps 1 and 2: narrow reads, and no history for an exercise without a set here. Step 3 (a cache) was not needed; see DECISIONS.

- **Where:** `apps/api/src/training/progress.service.ts:87-95` (`load`), `:97-166` (`read`: `workout_exercises.find`, `workout_sets.find` with no projection and no limit, then `workout_sessions.find` for every session those sets belong to). Callers on hot paths: `sessions.service.ts:909` (`detailOf`: the open workout, start, finish, every session read), `progress.service.ts:173` (`figuresForSet`: every logged or edited set), `summary.service.ts` (`recentRecords`, used by `/dashboard`, `/widgets/today`, `/training/summary` and the portal).
- **Evidence (measured, local, 120-day account):** in each of those requests: `workout_sets.find {userId, exerciseId: {$in: [5–8 ids]}}` returning every set ever logged for those lifts (up to all 892), full documents, then `workout_sessions.find {_id: {$in: [60]}}` (all 60 workouts). It runs twice in a full `GET /social/me`.
- **Impact:** payload from Mongo and CPU grow with the account's age on the most frequent training requests (the open workout is polled every 10 s). **Any hardware**: it gets slower every week.
- **Fix:** three steps, in order. (1) *Projection* (S): in `read`, select only `sessionId workoutExerciseId exerciseId order type reps weightGrams assistGrams durationSeconds distanceMeters loggedAt` and for sessions `day startedAt` (already). (2) *Do not load history where no mark can exist* (S): `detailOf` skips `progress.load` when the session has no sets (a workout just started), and asks only for exercises that have at least one set in this session; `recentRecords` already limits itself to exercises done in the window. (3) *A per-process cache of the computed progress* (M): `Map<userId, Map<'exerciseId:measure', ExerciseProgress>>`, filled by `read`, dropped for the user by every write in `SessionsService` that creates, edits or deletes a set, a workout exercise or a session, by the workout import, and by a weigh-in write when the measure needs body weight; bounded to a few hundred users. Records are still computed from the event rows by the same pure function, never stored.
- **Invariants:** principle 3: step 3 is an in-memory cache of a derived value, not a stored one, but it is the first of its kind here and **needs a `docs/DECISIONS.md` entry** (trade-off: a missed invalidation shows a stale record mark until the next write or restart; with more than one instance each keeps its own). "A corrected or deleted set moves every record at once" must stay true: invalidate on every set write. Imported workouts are never compared (LP-291).
- **Test:** growth check: the open workout's operation count and response are the same before and after adding 10 finished workouts; unit test for the invalidation list (one per write method).
- **Effort / priority:** S + S + M / P0 for steps 1–2, P2 for step 3.

#### PERF-005 "Last time" is three queries per exercise

**Fixed (LP-374, 2026-12-12).** one aggregation and two finds for all exercises together.

- **Where:** `apps/api/src/training/sessions.service.ts:959-985` (`previousSets`), called from `detailOf` at `:909`.
- **Evidence (measured, local):** for a 5-exercise workout: 5 × `workout_sets.findOne` (latest earlier set), then 5 × `workout_sessions.findOne` and 5 × `workout_sets.find`: 15 of the 24 operations of `GET /training/sessions/current`, in two rounds.
- **Impact:** 15 operations on every poll of an open workout, on start and on finish. **Any hardware.**
- **Fix:** one aggregation on `workout_sets` instead of the loop: `$match {userId, exerciseId: {$in}, sessionId: {$ne: id}, loggedAt: {$lt: before}}`, `$sort {exerciseId: 1, loggedAt: -1}`, `$group {_id: '$exerciseId', sessionId: {$first: '$sessionId'}}` (served by the index `{userId, exerciseId, loggedAt: -1}`); then one `workout_sets.find {userId, $or: [{exerciseId, sessionId} …]}` sorted by `order, loggedAt`, and one `workout_sessions.find {_id: {$in}}` for the days. 15 → 3. Run it in the same `Promise.all` as today.
- **Invariants:** "last time" is the most recent session *that started before this one* and excludes this session; imported sessions count as today.
- **Test:** the existing `sessions.service.spec.ts` cases for `previous`; growth check: the count does not change between a 3-exercise and an 8-exercise workout.
- **Effort / priority:** S / P0.

#### PERF-006 The open workout is polled every 10 seconds with the full detail

**Fixed (LP-374, 2026-12-12).** the live event `training`; a 60 s poll only while the connection is down.

- **Where:** `apps/web/src/lib/training-offline.ts:161` (`refreshInterval` 10 s while `status === 'open'`); `apps/api/src/training/sessions.service.ts:221` (`current`) → `detailOf`.
- **Evidence (measured, local browser):** 5 of the 10 requests of an idle minute on Home; each is 24 operations, 9.4 KB and about 24 ms of CPU (laptop core). That is 144 operations a minute for one person who is resting between sets.
- **Impact:** estimated from the CPU figure: about 5 ms of CPU per second per open workout on Render's core, 3% of the free plan's whole allowance per person training. With PERF-004 it also re-reads the lift history each time. **Any hardware** for the database load; the CPU share is a free-tier problem.
- **Fix:** the workout only changes when this person writes to it, on this device (already shown from the outbox overlay) or another. (1) Publish a live event from every `SessionsService` write (`this.live?.publish([userId], { type: 'training' })`, as messages do) and let the client refetch `CURRENT_KEY` on it; (2) keep a safety poll of 60 s only while the live socket is down, as `notifications.tsx:94` does; (3) until then, a cheaper poll: `GET /training/sessions/current?since=<updatedAt>` answering 204 when neither the session nor its newest set changed (2 operations). Part 3 confirms the client side and the offline overlay.
- **Invariants:** spec 028: the workout on screen is the cached copy plus the outbox's writes; never compute records in the overlay. The poll must stay off while the page is hidden.
- **Test:** screen test: an idle minute with a workout open makes at most one `sessions/current` request; integration budget for the `since` form.
- **Part 3:** the final client design is in "Part 3 notes on earlier findings".
- **Effort / priority:** M / P0.

#### PERF-007 Starting a workout makes about 21 round trips one after another

**Fixed (LP-374, 2026-12-12).** checks in one round, plan rows in one `insertMany`: 9 commands for 2 or 9 exercises.

- **Where:** `apps/api/src/training/sessions.service.ts:153` (retry lookup), `:161` (open lookup), `:164` (`assertFreeId`), `:166` → `:747` (`planWorkout`), `:169` (insert), `:190` → `:780-830` (`addPlanned`: `lastDoneOptions`, the exercise reads, then `this.exercises.create` inside a `for` loop at `:807`), then `detailOf` (`:903-952`).
- **Evidence (measured, local):** 41 operations for a 5-exercise plan day (47 in production for the owner's plan). The five `workout_exercises.insertOne` run at t = 16, 18, 20, 21, 23 ms, one after another. With 45 ms per round trip the request takes 1,050 ms on an idle server. Production logged 9.6 s (owner, 2026-12-11), which is this sequence on a CPU-starved server.
- **Impact:** the "Starting…" wait. **Any hardware** with a distant database: the time is the number of sequential steps.
- **Fix:** (1) run the three independent checks together: `Promise.all([retried, open, assertFreeId, planWorkout])` (4 rounds → 1; keep the order of the *decisions* the same). (2) Build all planned rows first and insert them with one `insertMany(rows, { ordered: true })`; on a duplicate key fall back to the existing per-row path so a retried start still completes (`finishPlanStart`). (3) The response for a new workout: skip `progress.load` (no sets, so no marks: PERF-004 step 2) and use the batched `previousSets` (PERF-005). Expected: 41 → about 16 operations, about 21 → 7 sequential rounds.
- **Invariants:** spec 028: the session `id` and the plan rows' `plannedRowId(requestId, planExerciseId)` ids are the client's and must stay exactly as derived; `ID_TAKEN` and `SESSION_CONFLICT` must still be raised before anything is inserted; `planned` and `plan` are copied from the plan at start and never from the request (spec 023).
- **Test:** the existing start tests in `sessions.service.spec.ts` and the offline-sync integration tests; budget `POST /training/sessions` ≤ 16; a test that a start interrupted after the session insert still finishes on retry.
- **Effort / priority:** M / P0.

#### PERF-008 Logging one set reads the session twice and the lift's whole history

**Fixed (LP-374, 2026-12-12).** one round of checks, the session read once: 9 commands.

- **Where:** `apps/api/src/training/sessions.service.ts:640` (`ownedExercise`), `:641` (retry lookup), `:643` (`assertFreeId`), `:646` (last order), `:654` (`ownedSession`, only when `loggedAt` is sent), `:656` (insert), `:671` (the session again, to close a pause), then `progress.service.ts:173` (`figuresForSet` → PERF-004).
- **Evidence (measured, local):** 16 operations with a key (11 without), all in sequence: 765 ms at 45 ms per round trip.
- **Impact:** every set of every workout. **Any hardware.**
- **Fix:** read the session once at the top together with the other lookups: `Promise.all([ownedExercise, retried, assertFreeId, lastOrder, session])`, and pass that session to both the clock clamp and `closePause`. `figuresForSet` needs the earlier sets of this one exercise only: with PERF-004 step 1 it is a narrow read; with step 3 it is free. Expected: 16 → 8.
- **Invariants:** client times are clamped to the session's start (`clientTime`); `requestId` retries return the first answer; `ID_TAKEN`.
- **Test:** existing set tests; budget `POST …/sets` keyed ≤ 8.
- **Effort / priority:** S / P1.

#### PERF-009 Finishing a workout rebuilds the whole detail

**Fixed (LP-374, 2026-12-12).** reuses the row in hand: 15 commands, whatever the number of exercises.

- **Where:** `apps/api/src/training/sessions.service.ts:354-376` (`finish`: session, last set, `dropUnloggedPlanned` at `:846-855`, update), then `:226` (`detail` → the session again → `detailOf`).
- **Evidence (measured, local):** 27 operations, 821 ms at 45 ms per round trip.
- **Impact:** once per workout, but it is the moment the person watches the screen. **Any hardware.**
- **Fix:** reuse the session row `finish` already holds (apply the update's fields to it instead of reading it again), and let `detailOf` benefit from PERF-004 and PERF-005. Expected: 27 → about 12.
- **Invariants:** finishing drops not-done plan rows (issue #15) before the detail is built; `version` is not bumped by finish (spec 030).
- **Test:** existing finish tests; budget ≤ 12.
- **Effort / priority:** S / P2.

#### PERF-010 The training summary is rebuilt up to three times in one request

**Fixed (LP-374, 2026-12-12).** `figures()` once per request, both readers derived from it.

- **Where:** `apps/api/src/training/summary.service.ts:93-146` (`summary`, not memoized; five to six rounds: sessions ×3 + profile, then sets + exercises, then records + next plan workout, then other workouts + streak). Callers: `dashboard.service.ts:128` (`build`), `dashboard.service.ts:82` (`portalCards`, with `withoutImports`), `training/portal.service.ts:94`, `widgets/widgets.module.ts:70`.
- **Evidence (measured, local):** in a full `GET /social/me` the same seven-query block appears three times (via the portal, via `build`, via `portalCards`). `/dashboard`, `/widgets/today` and `/training/summary` each pay 12–15 operations for it.
- **Impact:** about 30 operations of the 51 in the portal read. **Any hardware.**
- **Fix:** (1) wrap it like `ownStreak` is already wrapped: `perRequest('training-summary:<userId>:<today>:<withoutImports>')` with `copyOf`. (2) Make the plain summary derive the `withoutImports` variant in memory: read the recent sessions once without the import filter and compute both shapes from the rows (the filter only drops rows where `imported` exists). (3) Put the three rounds that do not depend on each other into one `Promise.all` (`otherThisWeek` and `ownStreak` do not need `records`).
- **Invariants:** LP-291/LP-303: other people never see imported workouts in the count, minutes, last workout or streak; the portal's card carries the record only when records are shared.
- **Test:** `summary.service.spec.ts` for both variants from one read; budget on `GET /social/me`.
- **Effort / priority:** S / P1.

#### PERF-011 Every acknowledged training write refetches every training read, and "Syncing" waits for it

**Fixed (LP-374, 2026-12-12).** `training-after-write.ts`: the answer goes on screen, one read 1.5 s after the last write.

- **Where:** `apps/web/src/lib/training-offline.ts:60` (`moduleWrites('training.', () => revalidateTraining())`), `apps/web/src/lib/training.ts:35-37` (`mutate` of every key starting `/training`), `apps/web/src/lib/offline/settling.ts:30-40` (an item stays "settling" until that refetch ends).
- **Evidence:** code path (verified by reading); server cost per refetch measured locally: `sessions/current` 24 + `summary` 15 + `profile` 4 operations, plus whatever else under `/training` is mounted (plans, history, the exercise list).
- **Impact:** a logged set costs its own 16 operations and then 43 or more for the refetch; the pill reads "Syncing 1" until the slowest of those reads returns. This is the second half of the owner's workout-start complaint. **Any hardware**; worst on the free tier.
- **Fix:** the overlay already shows the write; the acknowledgement's response body is the truth for that row. On `onWriteDone`, write the response into the cache for the keys it concerns (`CURRENT_KEY`, `sessionKey(id)`) with `mutate(key, data, { revalidate: false })`, release "settling" at once, and refetch only what the write can change that the response does not carry: nothing for a set, `/training/summary` for start and finish. Batch: when several items settle within 300 ms, refetch once. Part 3 measures the client side and writes the final list of keys per write kind.
- **Invariants:** spec 028 (the overlay's ops are idempotent; never compute records or ranks in it); a failed send is never dropped silently.
- **Test:** screen test: logging three sets in a row makes three writes and at most one `/training/summary` read.
- **Part 3:** measured per action, with the table of what each write must do, in "Part 3 notes on earlier findings".
- **Effort / priority:** M / P0.

### Home, portal and widgets

#### PERF-012 The portal builds its owner's whole Home dashboard to pick the cards it may show

**Fixed (LP-375, 2026-12-12).** A portal builds only the cards it shows (`build(…, only)`), and Training's figures come from one read of the workouts. Measured with every module on and Food and Training shared: your own portal 23 commands, a stranger's view 13, and nothing of a module the viewer may not see is read.

- **Where:** `apps/api/src/dashboard/dashboard.service.ts:71-96` (`portalCards` → `build(ownerId, today)` at `:74`, then `training.summary(…, { withoutImports: true })` at `:82`); `apps/api/src/social/shared-widgets.service.ts:45-75` (`forViewer`), `:79-100` (`widget`).
- **Evidence (measured, local):** `GET /social/me` (full) is 51 operations, 7.1 KB, 79–103 ms of CPU, 1,208 ms at 45 ms per round trip; production 66–95 operations and once 12.3 s. The trace shows `DashboardService.build` running inside it (settings upsert, food summary, weigh-ins, the training summary), beside the portal's own training and food reads of the same data.
- **Impact:** the most expensive read of the profile tab, and the same path runs for every friend's portal (their dashboard is built for the viewer). **Any hardware.**
- **Fix:** `portalCards` needs only the cards of the modules passed in. Add `DashboardService.cardsFor(userId, today, modules)` that builds just those summaries (for `training`: the one summary, shared through PERF-010's memo; money and the rest only when asked) and have both `build` and `portalCards` use it. Expected: 51 → about 20.
- **Invariants:** spec 046: a portal card shows what Home's card shows minus what the owner does not share: never a quick action or alert; training needs workouts shared and carries the record only with records shared; food has no card here. A viewer must never trigger a read of a module the owner did not select and share.
- **Test:** integration: the portal's cards are unchanged for owner, friend and stranger; budget `GET /social/me` ≤ 20.
- **Effort / priority:** M / P1.

#### PERF-013 Reading settings or the food profile is a write

**Fixed (LP-372, 2026-12-12).** Settings also share one read per GET request. Both are still mapped by Mongoose, so old rows keep their defaults.

- **Where:** `apps/api/src/settings/settings.module.ts:166-173` (`get`: `findOneAndUpdate` with `upsert`, a hydrated document and `toJSON`, not memoized); `apps/api/src/nutrition/nutrition.service.ts:716-728` (`profile`: the same, memoized per GET).
- **Evidence (measured, local):** `user_settings.findOneAndUpdate … upsert` in `/dashboard`, `/portal`, `/badges/check` and twice in `/social/me`; in `/social/connections` it runs 12 times, once per friend, on the *friends'* settings rows. `nutrition_profiles.findOneAndUpdate … upsert` in `/dashboard`, `/nutrition`, `/nutrition/profile`, `/widgets/today`, `/badges/check`, `/social/me`.
- **Impact:** a write lock and a journal write where a read would do, on the hottest reads; hydration plus `toJSON` on each. **Any hardware**; on Atlas M0 writes are the throttled kind.
- **Fix:** read first: `findOne({ userId }).lean()`; only when it is missing run the existing upsert. Map the lean row through the same shape `toJSON` gives (`id`, no `_id`): add a small `toDto(lean)` beside each. Wrap `SettingsService.get` in `perRequest('settings:<userId>')` with `copyOf`.
- **Invariants:** "a field may not appear in `$set` and `$setOnInsert`" stays as is (the upsert path is unchanged); defaults must still appear for a user seeded straight into Mongo; never `default: 0` on optional money fields (the lean read returns what is stored, which is the point).
- **Test:** unit: first read creates, second read performs no write (spy on `findOneAndUpdate`); integration: `GET /settings` after a `PUT` returns the same body as before the change.
- **Effort / priority:** S / P1.

#### PERF-014 Every weigh-in ever is loaded, as hydrated documents, for Home and the profile

**Fixed (LP-372, 2026-12-12).** The targets read the one weigh-in in effect. The list itself is read only where it is shown or where past days are worked out.

- **Where:** `apps/api/src/nutrition/nutrition.service.ts:961-969` (`listWeighIns`: `find({ userId }).sort({ day: 1 })`, no `lean`, `toJSON` per row). Callers: `:880`, `:924`, `:1111`, `:1749`, `:1814`, `:1889`.
- **Evidence (measured, local):** `weigh_ins.find {userId} sort{day}` in `/dashboard`, `/nutrition/profile`, `/nutrition`, `/widgets/today`, `/badges/check`, `/social/me`. 60 rows for the test account; a daily weigher has 365 a year.
- **Impact:** grows with the account; hydration is the expensive part on a small CPU. **Any hardware** for the growth.
- **Fix:** (1) `lean()` plus a `toWeighIn(row)` mapper (same fields as `toJSON`). (2) Give callers what they need: the profile, Home card and widgets need the latest weigh-in and a short trend: `weighInsSince(userId, fromDay)` and `latestWeighIn(userId)` (index `{userId, day}`); only the weight chart and the badge inputs need the full list.
- **Invariants:** body weight is whole grams; the day is the eater's day; `version` on weigh-ins (spec 030) must survive the mapper.
- **Test:** unit for the mapper against `toJSON`; growth check on `GET /nutrition/profile`.
- **Effort / priority:** S / P1.

#### PERF-015 The dashboard starts with three reads in a row and repeats shared work

**Fixed (LP-375, 2026-12-12).** Settings and access are read together, and incomes, expenses, the balance, lots, items, payments and exchange rates once per request each. Measured: Home with all nine modules 49 commands before, 33 after. More than the 12 aimed for, which was for fewer modules; no collection is now read twice for the same question.

- **Where:** `apps/api/src/dashboard/dashboard.service.ts:98-100` (`settings.get`, then `access.forUser`, then `fx.displayFor`), `:110-135` (the summaries in one `Promise.all`).
- **Evidence (measured, local):** 21 operations, about 10 round trips in sequence (522 ms at 45 ms), 35–41 ms of CPU; production 18–38 operations and up to 18 s (owner, 2026-12-11).
- **Impact:** Home's main read, and `revalidateLinked()` refetches it after every write in the money, food and board modules. **Any hardware.**
- **Fix:** `Promise.all([settings.get, access.forUser])`; the rest comes from the shared fixes (PERF-004, PERF-010, PERF-013, PERF-014). Expected: 21 → about 12 operations and about 5 rounds.
- **Invariants:** only the selected and available modules are built; money stays online-only.
- **Test:** budget `GET /dashboard` ≤ 12 for the seeded account (training + nutrition selected).
- **Effort / priority:** S / P1.

#### PERF-016 The native widgets' read repeats Home's work and scans the food history

**Fixed (LP-375, 2026-12-12).** Quick-log buttons are counted in the database, and the workouts are read once. Measured: 26 commands before this change, 18 after, with Food and Training both on (the target was 14).

- **Where:** `apps/api/src/widgets/widgets.module.ts:37` (`today`), `:46` (`food` → `nutrition/nutrition.service.ts:822-831` `quickLog`: up to 2,000 entries with their `facts`; `nutrition/nutrition.service.ts:902` `loggedDays`: `distinct('day')`), `:70` (`training` → `summary` and `training/portal.service.ts:66-76` `weekStreak`, a second streak read beside `ownStreak`).
- **Evidence (measured, local):** 25 operations (32 in production), 34 ms of CPU, 492 ms at 45 ms per round trip.
- **Impact:** runs when the app comes to the foreground and after writes that change a widget. **Any hardware.**
- **Fix:** share `ownStreak` instead of the second streak read; `quickLog` selects `slot foodId amount unit` and the food names only (drop `facts` unless the widget shows calories: check `WidgetQuickFood`), over 30 days not 2,000 rows; the shared fixes cover the rest.
- **Invariants:** the widget shows no private module the person did not select.
- **Test:** budget ≤ 14.
- **Effort / priority:** S / P2.

### Feeds and social

#### PERF-017 Feed cards check each author with four single reads

**Fixed (LP-373, 2026-12-12).** Wall is 13–14 database operations whatever the number of authors (27 before); Explore 14 (41).

- **Where:** `apps/api/src/posts/posts.service.ts:404-436` (`readableAuthor`: `graph.between`, `enabled` → `access.forUser`, `social.postAuthor` at `social/social.module.ts:434`); `posts/posts.service.ts:377-402` (`readable`), `posts/posts.service.ts:893` (`forYouCard`), `posts/posts.service.ts:757-790` (`scanPublic`); `posts/post-engagement.service.ts:383-385` (comment authors).
- **Evidence (measured, local):** per distinct author: `social_connections.findOne {pair}`, `users.findOne`, `feature_policies.findOne`, `social_profiles.findOne`. For You: 12 authors → 48 of 84 operations. Explore: 10 authors → 40 of 53. The LP-156 cache shares them per author within a request but still reads one author at a time. `forYouEligible` has already read the same accounts in batch (`access.forUsers` at `posts/posts.service.ts:878`) a few lines earlier.
- **Impact:** the largest single block in every feed. **Any hardware.**
- **Fix:** fill the `AuthorFactsCache` for the whole page before building cards: `authorFacts(viewerId, authorIds)` = `Promise.all([graph.betweenMany(viewerId, ids)` (one `find {pair: {$in}}`), `access.forUsers(ids)`, `social.authors(ids)` (exists, `social/social.module.ts:241`)`])`, then set one resolved promise per author in the map. `readableAuthor` is unchanged: it finds every author already there. 4 × N → 3 (2 with PERF-002).
- **Invariants:** each post's own audience, hold (`heldAt`, spec 039), link grant and block are still decided post by post by `canReadFoodPost`; a blocked pair must never see each other; an author without `social`, `nutrition` and `foodPosts` shows nothing. `forUsers` must keep giving the same answer as `forUser` (the code comment promises it; add the test).
- **Test:** the feed integration tests (blocked, private, held, link-only); a test that `forUsers` equals `forUser` for every cohort and for suspended and page accounts; growth check: For You's count is the same with 6 and 12 authors on the page.
- **Effort / priority:** M / P0. **Privacy-sensitive: audience checks.**

#### PERF-018 Every first page of For You rebuilds the whole candidate pool

**Fixed (LP-373, 2026-12-12).** For You's first page is 28 operations (73–91 before). The pool is read with the ranking's fields only and engaged members are counted in the database.

- **Where:** `apps/api/src/posts/for-you.service.ts:73-85` (`page`: no cursor → `build`), `:130-203` (`build`: filter, 400 newest public posts as full documents, every page id via `social.allPageIds` at `social/social.module.ts:322` with `limit(5000)`, 100 people's posts, eligibility, preferences, interactions, likes/comments/reposts of every candidate, the previous session, `replaceOne`); `posts/for-you.service.ts:277-314` (`serve`: the filter, preferences and eligibility again).
- **Evidence (measured, local):** 80–96 operations, about 25 rounds in sequence, 1,238 ms at 45 ms per round trip, 37–56 ms of CPU, with only 170 posts in the database. `post_likes.find {postId: {$in: [162]}}` returns every like on every candidate. Production: 80–115 operations, 3–25 s.
- **Impact:** runs on every cold start and every pull-to-refresh of Home. CPU and memory grow with the number of public posts and their likes (up to 400 posts × all their likes). **Any hardware.**
- **Fix:** (1) pass `filter` and `preferences` from `build` into `serve` (saves 5 operations and 3 rounds). (2) Project the pool scan to what ranking reads: `userId createdAt caption publication.title publication.kind` (check `postTopics`), and read the 10 full documents only for the page served (already done at `posts/for-you.service.ts:291`). (3) `engagedMembers`: replace the three `find`s with `$group` counts of distinct `userId` per post, excluding hidden authors in the `$match`. (4) Run the independent steps together: `[filter, pageIds, preferences, previous]`, then `[rows, peopleRows]`, then eligibility, then `[interactions, engaged]`. (5) Cache `allPageIds` in memory for 60 s (it holds no private data: page ids are public). Expected: about 96 → 30 operations with PERF-017, about 25 → 8 rounds.
- **Invariants:** a refresh still leads with posts not yet shown (`unseenFirst`); the session row is replaced in one step (the comment above `posts/for-you.service.ts:190` explains the production 500 this avoids); held posts and blocked or muted authors never enter the pool; ranking stays a pure function with `now` and `seed` passed in (principle 5).
- **Test:** `for-you.service.spec.ts` unchanged; budget ≤ 30; growth check with twice the posts.
- **Effort / priority:** M / P1.

#### PERF-019 The friends feed asks "did I report this post" once per post

**Fixed (LP-373, 2026-12-12).** the viewer's reports among a page's posts and its reposts' originals are one read.

- **Where:** `apps/api/src/posts/posts.service.ts:908` (`card` calls `readable(viewerId, row, cache)` without `reportedIds`), `:388-399` (the per-post `reports.exists`), `:660-676` (`list`).
- **Evidence (measured, local):** 12 × `post_reports.findOne {userId, postId}` in one `GET /posts` (31 operations).
- **Impact:** 12–25 operations per feed page. **Any hardware.**
- **Fix:** in `list`, read the viewer's reports for the page once (`reports.find({ userId, postId: { $in: ids } }).select('postId')`, as `forYouEligible` does at `posts/posts.service.ts:867`) and pass the set to `card` → `readable`. For a repost, include the originals' ids.
- **Invariants:** a post the viewer reported stays hidden from them, reposts of it included.
- **Test:** existing report tests; growth check on `GET /posts`.
- **Effort / priority:** S / P1.

#### PERF-020 Each post on screen fetches its own engagement, on refresh and every minute

**Fixed (LP-373, 2026-12-12).** `GET /posts/engagement?ids=`; a feed page corrects the cards, a pull leaves them alone, and the cards in view share one request a minute.

- **Where:** `apps/web/src/components/post-engagement.tsx:56` (`refreshInterval: inView ? 60_000 : 0` on `/posts/:id/engagement`); `apps/api/src/posts/post-engagement.service.ts:233` (`counts`: 5 operations) behind `posts.service.ts:441-449` (the readable check: 4) and the guards.
- **Evidence (measured, local browser):** a pull-to-refresh on Home sent 10 `GET /posts/:id/engagement` requests, 14 operations each (140 of the refresh's 346), although the feed response it refetched in the same refresh already carries each card's counts (`PostEngagementService.attach` at `posts/post-engagement.service.ts:249`: 5 operations for all 10 posts).
- **Impact:** 10 extra requests per refresh, and one per visible post per minute. **Any hardware.**
- **Fix:** client: when a feed page arrives, write each card's counts into the engagement key's cache (`mutate(key, data, { revalidate: false })`) and leave engagement keys out of `refreshAll()` when their feed is refetched in the same pass. For the minute poll, one batched read: `GET /posts/engagement?ids=a,b,c` (new route, `@ForPages()` as the single one is) answering through `attach` after one page-level readable check (PERF-017's batch). Part 3 confirms the client design.
- **Invariants:** counts are only for posts the viewer can read now (audience, block, hold): the batch must run the same check; `no-store`.
- **Test:** screen test: refresh of a 10-post feed makes no `/engagement` request; integration test for the batch route's audience check.
- **Part 3:** the final design is in "Part 3 notes on earlier findings".
- **Effort / priority:** M / P1.

#### PERF-021 A like is 24 operations

**Fixed (LP-373, 2026-12-12).** a like, a comment and the likers list read the post's row (`assertReadable`), not the whole post with its signed photos.

- **Where:** `apps/api/src/posts/post-engagement.service.ts:315` (`setLike` → `posts.detail` at `posts.service.ts:466` → `read` `:446` → `readable`), `:318` (the upsert), `:233` (`counts`: 5 operations), plus the access pair five times (PERF-002) and the idempotency three (PERF-003).
- **Evidence (measured, local):** 24 operations, 676 ms at 45 ms per round trip, for one upsert and a 78-byte answer.
- **Impact:** the most common social write. **Any hardware.**
- **Fix:** PERF-002 removes 8; `setLike` needs the readable check but not the full `detail` DTO: call `assertReadable` (`posts.service.ts:441`); return the counts from two reads run together. Expected: 24 → about 10.
- **Invariants:** a like on a post the person cannot read is refused; a like/unlike pair in the outbox cancels only when `!maybeSent` (spec 031); the notification is never awaited.
- **Test:** existing like tests; budget ≤ 10.
- **Effort / priority:** S / P2.

#### PERF-022 The bell's number builds the whole Activity feed, twice

**Fixed (LP-376, 2026-12-12).** The Activity count is made once. Measured: 10 commands with the sign-in check and the unread number (38 before).

- **Where:** `apps/api/src/notifications/notifications.service.ts:594-597` (`unseen` → `activityCount` and `badgeCount`), `:585-591` (`badgeCount` → `activityCount` again), `:572-582` (`activityCount` → `rows`), `:538-553` (`rows`: every activity source, 100 rows each).
- **Evidence (measured, local):** 38 operations for a 23-byte answer: every source query appears twice (`2x` in the trace), plus the unread-messages count (PERF-023). Production 18–47 operations, up to 1.8 s.
- **Impact:** on every cold start, on focus and every 60 s (5 min while the live socket is up). **Any hardware.**
- **Fix:** (1) compute `activityCount` once in `unseen` and pass it to `badgeCount` (or memoize with `perRequest`): 38 → 21. (2) Later, cheaper sources: each source gets an optional `count(userId, since)` that uses `countDocuments`/`exists` with the same filter instead of loading and grouping rows; `groupActivity` is only needed for the list. Mark (2) as part 4's to design per source.
- **Invariants:** blocked people's actions and the member's own actions do not count (except `selfAllowed` types); the count is of *grouped* unseen items, so step 2 must group the same way or the number changes: keep step 1 exact and treat step 2 as a product decision.
- **Test:** unit: `unseen` calls `rows` once; budget ≤ 21 after step 1.
- **Effort / priority:** S / P0 (step 1).

#### PERF-023 Unread messages are counted with one query per conversation, and a read triggers writes

**Fixed (LP-376, 2026-12-12).** One query for all conversations, for the unread number, the list and "Delivered". Measured: 6 and 5 commands, the same with 2 and 8 chats.

- **Where:** `apps/api/src/messages/messages.service.ts:1128-1139` (`unreadCount`: `conversations.find … limit(500)` then one `messages.exists` per conversation), `:1067-1090` (`inbox`: one `countDocuments` per conversation; `$sort` + `$group` over every message of every conversation), `:692-712` (`markDelivered`, started by both reads: per conversation `exists` then `updateOne` then a live publish that reads `users`, one after another).
- **Evidence (measured, local, 8 chats):** `GET /messages/unread` 12–15 operations, plus 6–22 more after the response (24 on the first call: 8 × three steps); `GET /messages/conversations` 14.
- **Impact:** polled every 15 s; grows with the number of conversations (up to 500 → 500 queries). **Any hardware.**
- **Fix:** one aggregation for all conversations: `$match {conversationId: {$in: ids}, senderId: {$ne: userId}, unsentAt: {$exists: false}}`, `$lookup`-free: because each conversation has its own `lastReadAt`, send `$or: [{conversationId: a, createdAt: {$gt: readA}}, …]` and `$group {_id: '$conversationId', n: {$sum: 1}}` (cap n at `UNREAD_CAP` in code). Use it in `unreadCount` (count groups), `inbox` (the per-row number) and `markDelivered` (which conversations have something new: then one `bulkWrite` and one publish). `markDelivered` keeps its 10-second throttle.
- **Invariants:** `docs/modules/messages.md`: sync is the presence signal and is not touched here; unsent messages and the member's own never count; a page's inbox follows the same rule.
- **Test:** `messages.service.spec.ts` for the three callers; growth check: the count is the same with 2 and 8 conversations.
- **Effort / priority:** M / P1.

#### PERF-024 The friend-request badge and the friends list build full people cards

**Fixed (LP-376, 2026-12-12).** The count builds no cards, and the list reads its people together. Measured: the friends list 6 commands with 2 or 8 friends who share nothing; a preview of two widgets builds two.

- **Where:** `apps/api/src/social/social.module.ts:871-880` (`requests/count` calls `connections(…, { kind: 'incoming' })` and counts the page), `:732-775` (`connections`: per row `profiles.findOne`, `enabled` → `access.forUser`, and through the shared-widgets path `settings.get` and `training_profiles.findOne`).
- **Evidence (measured, local):** `GET /social/requests/count` 11 operations for 2 pending requests and a 24-byte answer; `GET /social/connections` 65 operations for 12 friends: five per friend, one of them an upsert on the friend's settings (PERF-013).
- **Impact:** the count runs on every cold start, refresh and every 30 s. **Any hardware.**
- **Fix:** `requests/count`: `graph.countIncoming(userId)` = one `countDocuments` on `social_connections` with the filter `graph.list` uses for `incoming` (blocked pairs excluded), after the page check; do not build cards. If requests from accounts without the social feature must not count, filter with one `access.forUsers(ids)`. `connections`: read the page's profiles with one `find({ userId: { $in } })`, access with `forUsers`, and whatever the card needs from settings and training profiles with one `find` each: 65 → about 9.
- **Invariants:** spec 040: a page has no friends or requests; a blocked account is listed only under `blocked`; someone blocked before they made a profile is still listed by account name.
- **Test:** existing social integration tests; growth checks on both routes.
- **Effort / priority:** S (count) + M (list) / P0 for the count, P2 for the list.

#### PERF-025 A cold start of Home is 19 requests; a refresh is 26

**Fixed (LP-377, 2026-12-12).** One `GET /shell` for the frame. Measured in the built app: 8 requests on the day's first start (19 before), 4 on a pull (26 before).

- **Where:** the shell (`apps/web/src/components/app-shell.tsx`, `portal-shell.tsx`, `notifications.tsx`, `messages.tsx`), Home (`home-dashboard.tsx`, `posts.tsx`), `lib/badges.ts:43`, `lib/hooks.ts:156-162` (`refreshAll`).
- **Evidence (measured, local browser):** cold start: `/auth/me`, `/themes/active`, `/portal` ×2, `/notifications/config`, `/ai/plan`, `/pages`, `/nutrition/profile`, `/social/requests/count`, `/social/me?widgets=none`, `/training/sessions/current`, `/dashboard`, `/messages/unread`, `/messages/presence`, `/posts/for-you/metrics`, `/training/profile`, `POST /badges/check`, `/follows/suggested`, `/posts/for-you`: 223 operations. A refresh repeats 16 of them and adds 10 engagement reads: 346 operations. Seven of the cold-start requests return under 150 bytes.
- **Impact:** on 0.15 CPU the 19 requests queue behind each other: estimated 2.3–3.6 s of CPU for the batch. Browsers also allow only six HTTP/1.1 connections per host, so some wait for a slot if the API is not served over HTTP/2 (part 2 checks). **Any hardware** for the round trips; severe on the free tier.
- **Fix (direction; part 3 owns the design):** drop the duplicate `/portal`; do not refetch static reads on refresh (`/themes/active`, `/notifications/config`, `/posts/for-you/metrics`); one `GET /shell` for the small counters and flags the shell needs (`requests/count`, `messages/unread`, `activity/unseen`, `pages` yes/no, `ai/plan`), built from the cheap count queries of PERF-022–024; run the badge check at most once a day per device (PERF-027).
- **Invariants:** a route is closed to pages unless marked (spec 040): the merged read needs the same markers as its parts; the service worker never caches `/api`; private responses stay `no-store`.
- **Test:** screen test asserting the number of API requests on cold start (≤ 8) and refresh (≤ 8).
- **Part 3:** the final design is in "Part 3 notes on earlier findings".
- **Effort / priority:** M / P1.

#### PERF-026 The food day is 48 KB and reads the food list three times

**Fixed (LP-378, 2026-12-12).** The day without its lists is 10 operations and 16 KB (21 and 48 KB); the lists are `GET /nutrition/library`, 5 operations, read once and kept five minutes. Entries are read in one range, foods and use counts once, use counts from an index alone (not bounded to 180 days: nothing shown had to change). The 10 KB aimed for was not reached: the rest is the meals themselves, the targets' explanations and the suggestions.

- **Where:** `apps/api/src/nutrition/nutrition.service.ts:1747-1762` (`overview`), `:239` (`listFoods`, called from `overview`, from `listSavedMeals` at `:1319` and from `cheatInfo` at `:1539`, without a projection), `:268-284` (`usageByFood`: a `$group` over every meal entry of the person, three times per request), `:1145` (`readEntries` four times with overlapping ranges: `:1762`, `:1712`, `:1692`), `:645` (`hasPublicFoodsToImport`).
- **Evidence (measured, local):** 21 operations, 47,989 bytes, 28 ms of CPU. The response carries all 40 foods and the saved meals inline; the aggregate scans all 1,080 entries each time.
- **Impact:** the Food tab's read, the log sheet's read, and the refetch after every food write (`revalidateLinked`). The aggregate grows with the diary. **Any hardware.**
- **Fix:** memoize `listFoods` and `usageByFood` per request (`perRequest`, `copyOf`); read the widest entry range once and slice it in memory for the day, the week and the recents; bound `usageByFood` to the last 180 days (`day: {$gte}` uses `{userId, day}`); part 4 decides whether the food list moves out of the day response into its own cached key (the offline cache keeps 2,000 foods, spec 029, so the shape matters there).
- **Invariants:** a logged meal's `facts` are a snapshot, never refreshed; archived foods are never listed in the picker; the Food day is the one cached read with a query string (spec 029).
- **Test:** budget ≤ 12; growth check with twice the entries.
- **Part 3:** what the screen asks for after a meal is PERF-049.
- **Effort / priority:** M / P2.

#### PERF-027 The badge check reads the whole diary and every workout on each app open

**Fixed (LP-378, 2026-12-12).** The client part came with LP-377 (once a day). The database now adds up the days: one row a day instead of every meal.

- **Where:** `apps/web/src/lib/badges.ts:43` (`POST /badges/check?today=`, after `/nutrition/profile` on every cold start; it ran again within the idle minute); `apps/api/src/badges/badges.service.ts:264` (`check`) → `:140-162` (`evaluate`), `apps/api/src/nutrition/nutrition.service.ts:906-913` (`badgeInputs`: `meal_entries.find {userId, day: {$lte}}` selecting `day amount facts` for every entry ever), `training/sessions.service.ts:122` (`finishedDays`: every finished workout).
- **Evidence (measured, local):** 14 operations (29 the first time), 15–19 ms of CPU for an 18-byte answer, with 1,080 entries; all of them are loaded and summed in Node.
- **Impact:** grows with the diary (a year is about 3,300 rows per check). **Any hardware.**
- **Fix:** (1) client: check at most once per local day per device, and after a write that can earn a badge (a logged meal, a finished workout), not on every open. (2) server: sum energy per day in Mongo (`$group` by `day` of `amount × facts.energyKcal / 100`: confirm against `entryTotals` first; if the formula is not expressible, select only the numeric fields it needs), and bound streak inputs to the days since the last award where the badge definition allows.
- **Invariants:** awards are written once and never edited (`$setOnInsert`); progress is always derived; evaluation runs only when the browser asks (no event bus); badges read other modules only through their exported reads.
- **Test:** `badges.service.spec.ts`; screen test: two cold starts on one day send one check.
- **Part 3:** why the check repeats is in "Part 3 notes on earlier findings".
- **Effort / priority:** S (client) + M (server) / P1 for the client step.

### Smaller

#### PERF-028 The boot line "database round trip" does not measure the database

**Fixed (LP-379, 2026-12-12).** measured 10 s after the start; the line has the quickest and the middle of the pings.

- **Where:** `apps/api/src/app/request-timing.ts:58` (`logDatabaseDistance`), started from `apps/api/src/app/configure-app.ts:24` while the app is still starting.
- **Evidence (measured, local):** 303.6 ms and 315.7 ms against a Mongo on the same machine, where a query takes about 1 ms; production prints 700–1,807 ms. The pings share the event loop with module start-up, index creation for 159 models and the catalogue seeders.
- **Impact:** a misleading number in every deploy's log; the "45 ms per query" figure cannot be confirmed from it. No runtime cost.
- **Fix:** run it 10 s after `listen` (a `setTimeout(...).unref()`), take the minimum of 5 pings as well as the median, and log both.
- **Invariants:** none.
- **Test:** none needed (a measurement).
- **Part 2:** confirmed: 13–22 ms on this machine in other starts, 700–1,500 ms in production, where the true figure is 3–7 ms (`db-distance.mjs`).
- **Effort / priority:** S / P1 (it decides how the infrastructure question is answered).

#### PERF-029 `GET /pages` is eight operations for a person with no pages

**Fixed (LP-375, 2026-12-12).** The person and their pages are one read. Measured: 5 commands including the sign-in check. The answer keeps its shape, so no `?detail=1`.

- **Where:** `apps/api/src/pages/pages.module.ts:187-196` (`mine`: `access.forUser`, then together `users.find {kind, managers}`, `users.findById` for the limit, `users.countDocuments {kind, createdBy}`, `social.summaries`, and `onPlus` at `:147` → `ai/ai-core.ts:571-575`, an `entitlements` read).
- **Evidence (measured, local):** 8 operations, 44 bytes, on every cold start and refresh; production once 10.4 s with 9 operations (a CPU burst).
- **Impact:** small per call, on every app open. Mostly **free tier**.
- **Fix:** the five reads already run together, so the cost is their number, not their order. The shell only needs "does this person manage a page": answer that from the first read and fetch the limit, the created count, the person's photo and the Plus tier only on the pages screen (`GET /pages?detail=1`), or fold the yes/no into the shell read (PERF-025).
- **Invariants:** spec 040/041: page limits and Plus rules unchanged.
- **Test:** budget ≤ 3 for a person with no pages.
- **Effort / priority:** S / P3.

#### PERF-030 Page suggestions load up to 500 page accounts on every Home open

**Fixed (LP-375, 2026-12-12).** The open pages are kept in memory for a minute, followers are counted once, and blocks are read in one query. Measured: 6 commands however many pages there are; one of them checks that the chosen pages are still open. Home's hidden desktop copy no longer asks on a phone.

- **Where:** `apps/api/src/follows/follows.module.ts:103-125` (`suggested`), `pages/pages.module.ts:788-793`.
- **Evidence (measured, local):** 9 operations, 421 ms at 45 ms per round trip; `users.find {kind: 'page', …} limit(500)` each time, then a follower count per result.
- **Impact:** on every cold start and refresh of Home. **Any hardware** as pages grow.
- **Fix:** fetch on Home only while the suggestion card is shown, and not on refresh; keep the page list in memory for 60 s (public data); count followers with the one `$group` it already has.
- **Invariants:** blocked pages and pages the person manages are never suggested; no follower list anywhere, only a count.
- **Test:** budget ≤ 5.
- **Effort / priority:** S / P3.

### The server and the database (part 2)

Line numbers in PERF-031 and later are at commit `e69dab68`.

#### PERF-031 The API waits for its CPU allowance, not for the database

- **Where:** `render.yaml` (`plan: free`); every request.
- **Evidence:**
  - The database is close. `GET /health` (no query) and `GET /public/creators/bio/<nobody>` (exactly one query) differ by 2.5–3.4 ms at the median and 7.0–7.4 ms at the minimum, two runs of 30 (measured, production, `db-distance.mjs`, idle server). The "45 ms per query" is not distance.
  - The server runs in slices. Of 83 `[Timing]` lines from 06:12–06:22 UTC, 96% finish within 10 ms of a multiple of 100 ms; 20% would by chance (measured, Render logs). That is how Linux enforces a 0.15 CPU limit: 15 ms of work, then frozen until the next 100 ms period. A request that needs a little more than one slice waits about 45 ms for the next, which is where the figure comes from (estimated: half of 85 ms).
  - One operation, with the code around it, costs about 5–9 ms of CPU there against 0.5–1 ms locally (estimated two ways: `GET /social/me`, 95 operations, median 5,845 ms × 0.15 ÷ 95 = 9.2 ms, and the burst below, 29 s × 0.15 ÷ 934 = 4.7 ms). That is far more than the twice part 1 assumed. A likely reason, not proved: the process restarts about 15 times a day, so much of the code runs before V8 has optimised it.
  - In the burst of 06:12:28–06:12:57 the server ran 934 operations for 53 requests, 32 a second: `/dashboard` 12.3 s, `/posts/explore` 13.8 s, `/social/me` 17.8 s, and `/auth/me` 1.8 s for 2 operations (measured).
- **Impact:** every second of waiting in the owner's three complaints that is not the phone's storage. **Free tier** in this severity; the work itself is **any hardware**.
- **Fix:** (1) Upgrade Render: $7 a month buys 0.5 CPU, $25 buys 1 CPU and 2 GB (render.com/pricing, read 2026-12-12). `GET /social/me` would go from 5.8 s to about 1.75 s, or 0.9 s (estimated: same CPU, larger share). Recommended: the 1 CPU plan, because below one whole CPU the freezing stays, only shorter. (2) Treat **operations and CPU per request** as the two budgets; round trips in sequence matter much less than part 1 said, because each costs 3–7 ms, not 45 (the 45 ms wait comes with CPU used, not with each round trip). Findings that only run reads in parallel (PERF-015, half of PERF-007) drop in value; findings that remove operations keep theirs.
- **Invariants:** none.
- **Test:** repeat `db-distance.mjs` and the 100 ms check after the upgrade: the finish times should stop clustering.
- **Effort / priority:** S / P0 (the owner's decision; it costs money).

#### PERF-032 The free database allows 100 operations a second: the next wall

- **Where:** Atlas M0; no setting in the code.
- **Evidence:** MongoDB's documentation (read 2026-12-12): M0 allows 100 operations a second and pauses a connection for a second above it, 500 connections, 10 GB in and 10 GB out per 7 days, 0.5 GB of storage, no Performance Advisor. Flex allows 500 a second. M10 states no such limit. One refresh of Home is 346 operations (measured, local).
- **Impact:** hidden today, because the API's CPU cannot pass about 16–32 operations a second (estimated: 150 ms ÷ 5–9 ms; the worst burst reached 32). With 1 CPU it could reach 110–210, and then one refresh needs at least 3.5 s on M0 whatever the CPU (estimated: 346 ÷ 100), and two people refreshing share that. **Free tier** as a limit; **any hardware** as the reason to cut operations.
- **Fix:** upgrade both together, Flex at least; M10 if the owner wants the Performance Advisor and no limit. Set an Atlas alert on the Opcounters metric at 70 a second. The counts in section 3 are the real cure: at ≤ 80 operations a refresh fits inside one second even on M0.
- **Invariants:** none.
- **Test:** none; watch the Opcounters chart.
- **Effort / priority:** S / P0 (the owner's decision).

#### PERF-033 A quarter of the API's CPU copies training history

**Fixed (LP-372, 2026-12-12).** As proposed.

- **Where:** `apps/api/src/training/progress.service.ts:94` (`load`: `copyOf(await perRequest(…))`); `apps/api/src/common/request-memo.ts:46` (`copyOf`).
- **Evidence (measured, local CPU profile, the five hottest GETs × 150):** `copyOf` is about 24% of all busy time, and 2,938 ms of its samples come from `load`. The result holds every set three times (`sets`, `byId`, `rows`) and the shared `sessions` map once per exercise, and all of it is copied, also on writes, where nothing is shared. One copy costs 3.3 ms of CPU at 60 workouts, 15.5 ms at one year, 38.3 ms at two years (measured, synthetic data of that size).
- **Impact:** `/dashboard`, `/social/me`, the open workout and every logged set. 24% of the CPU of those reads now, and it grows with the account's age. **Any hardware.**
- **Fix:** return the shared answer without copying. Type the return as `Promise<ReadonlyMap<string, DeepReadonly<ExerciseProgress>>>` so a caller that changes it does not compile. All callers were read and none changes it: `training/sessions.service.ts:911`, `training/summary.service.ts:168`, `training/progress.service.ts:179`, `:207`, `:260`. Keep `copyOf` where the answer is small (`training/summary.service.ts:57`, `training/profile.service.ts:25`, the four in `nutrition/nutrition.service.ts`). PERF-004 later makes the read itself small; this does not need to wait for it.
- **Invariants:** LP-325 (an answer shared within a request must not be changed by one of its readers): now enforced by the type.
- **Test:** unit: two `load` calls inside `withRequestMemo` return the same object; a spec that freezes the result deeply and runs the dashboard, portal and open workout on it.
- **Effort / priority:** S / P0.

#### PERF-034 Every start sends 426 index commands that do nothing

**Fixed (LP-379, 2026-12-12).** one read at a normal start (`app/schema-sync.ts`), tested in `integration/schema-sync.integration.ts`.

- **Where:** `apps/api/src/app/app.module.ts:59-65` (Mongoose options: `autoIndex` and `autoCreate` left on).
- **Evidence (measured, local, the server's own log):** a start against a complete database runs 133 `create` and 293 `createIndexes` in about 0.5 s. Turning both off saves 0.20–0.24 s of the 1.8 s of start-up CPU.
- **Impact:** about 15 starts a day. On M0, 426 commands are over 4 s of the whole database allowance (estimated: ÷ 100 a second) at the moment the first requests arrive. **Free tier** mostly; on a larger database it is tidiness.
- **Fix:** set `autoIndex: false, autoCreate: false` when `NODE_ENV === 'production'`, and add a `SchemaSync` provider that runs once after the connection opens: hash every registered model's `schema.indexes()` (sorted, with options), read one row of a new `schema_state` collection, and when the hash is the same, stop. When it differs, run `createIndexes()` for each model one after another, then store the hash. `FORCE_INDEXES=true` skips the comparison (for an index dropped by hand in Atlas). A normal start is then 1 operation instead of 426, and a release that adds an index still builds it by itself. The same provider drops the indexes listed in PERF-038, by name.
- **Invariants:** unique indexes are guarantees (idempotency keys, badge awards, `workout_sets {userId, requestId}`), so on a failed build do not store the hash, and log an error. `schema_state` goes into `ACCOUNT_PLAN` as `kept` (spec 038; a test fails otherwise). A fresh database (integration, e2e) has no row, so it builds everything as today.
- **Test:** integration: the first start builds, the second sends no `createIndexes`; adding an index to a schema changes the hash.
- **Effort / priority:** M / P1.

#### PERF-035 The API takes 28 seconds to start in production

**Fixed (LP-379, 2026-12-12).** (b), (c) and (d). Render already had a build filter that leaves the website, the docs and the tests out.

- **Where:** `apps/api/src/main.ts:15`; imports at `apps/api/src/billing/billing.ts:6` (Stripe, switched off), `ai/chat-providers.ts:2` and `nutrition/meal-guess.ts:3` (Anthropic), `notifications/push-sender.ts:4-5`, `auth/google/google-oidc.ts:2`.
- **Evidence:** 28–29 s from "Running node" to "listening" on three starts (measured, Render logs), 16 s of it before Nest logs anything, spent loading 2,723 files. Locally the same start is 1.8 s of CPU (measured). Loading costs, local: Anthropic 60 ms, Stripe 42 ms, the MCP SDK 42 ms, `libphonenumber-js` 21 ms, Google 11 ms, web push 9 ms. A start writes 727 log lines.
- **Impact:** 15 times a day the new instance competes for CPU and then answers with unoptimised code: the first call of each hot read takes 1.5–2.4 times its later ones (measured, local). **Free tier** for the 28 s (about 4 s at 1 CPU, estimated); cold code is **any hardware**.
- **Fix:** (a) the upgrade; (b) load Stripe, Anthropic and Google with `await import()` inside the method that first needs them, as a plain object (about 110 ms of 1,800, so about 1.7 s in production, estimated); (c) set Nest's log levels to `['error', 'warn', 'log']` and silence `RoutesResolver`, `RouterExplorer` and `InstanceLoader` in production; (d) restart less: a push that changes only `apps/web`, `apps/mobile`, `docs` or `e2e` should not redeploy the API (Render's `buildFilter.paths` in `render.yaml`). (d) is worth the most.
- **Invariants:** `app.module.spec.ts` must still build every provider. `buildFilter` must include `libs/shared/**`, `package*.json` and `render.yaml`, or a shared formula ships to the web alone.
- **Test:** a docs-only push creates no Render deploy.
- **Effort / priority:** S / P1.

#### PERF-036 A read of more than 101 rows costs a second command nobody counts

**Fixed (LP-379, 2026-12-12).** the four reads, and the tests now count `getMore`.

- **Where:** `training/progress.service.ts:104-109` (sets, workout exercises), `nutrition/nutrition.service.ts:1146` (`readEntries`), `posts/for-you.service.ts` (the pool of 400).
- **Evidence (measured, local, the server's log):** MongoDB's first batch is 101 documents; the rest comes with `getMore`. 918 commands of the hot requests included 39 `getMore`s (21 for sets, 14 for workout exercises), which neither `request-timing.ts` nor part 1's tracer counts.
- **Impact:** one more round trip and one more operation against M0's limit per large read. **Any hardware**, small.
- **Fix:** bounding the reads is PERF-004, PERF-014 and PERF-018. Until then add `.batchSize(1000)` to those four reads. In the budget harness count `getMore` too (driver command monitoring, test only), so a budget cannot be met by one enormous read.
- **Invariants:** none.
- **Test:** the harness reports no `getMore` on a budgeted request.
- **Effort / priority:** S / P2.

#### PERF-037 Seven queries have no index that fits them

**Fixed (LP-373, 2026-12-12).** the seven indexes are in the schemas. The old `{audience, deleted, createdAt, _id}` index stays in production until it is dropped by hand or by PERF-034.

- **Where, and the index to add:**

  | Query | Runs | Index |
  |---|---|---|
  | `users {kind: 'page', …}`, `follows/follows.module.ts:107` | every open and refresh of Home | `{kind: 1}`, partial `{kind: 'page'}`, in `auth/schemas/user.schema.ts` |
  | `social_profiles {kind: 'page'}`, `social/social.module.ts:322` | every For You build | `{kind: 1, userId: 1}`, partial `{kind: 'page'}` |
  | `food_posts {audience, deleted: {$ne: true}, userId: {$nin}}` sorted by `createdAt`, `posts/posts.service.ts:762` and `:840`, and the For You pool | Search tab, For You | `{audience: 1, createdAt: -1, _id: -1}`, replacing `{audience, deleted, createdAt, _id}` |
  | `billing_customers {subscriptionId}`, `billing/billing.ts:535`, `:560`, `:567`, `:669` | every payment webhook | `{subscriptionId: 1}` sparse |
  | `nutrition_health {deviceKeys.hash}`, `nutrition/health.service.ts:168` | every phone health sync | `{'deviceKeys.hash': 1}` sparse |
  | `foods {sourceRef: {$in}}` across all accounts, `nutrition/nutrition-publication.service.ts:518` | a page's insights; deleting an account | `{sourceRef: 1}` sparse |
  | `team_tasks {foundInId}`, `team/team.module.ts:291` | opening a task | `{foundInId: 1}` sparse |

- **Evidence (measured, local, `explain` with and without the index, then removed):** suggested pages 28 → 3 documents read, page ids 28 → 3 (both were whole-collection scans), Explore 170 → 25 with no sort in memory. `deleted: {$ne: true}` is a range, so the present index cannot deliver the order and Mongo sorts every public post.
- **Impact:** small today (28 accounts, 170 posts in the test data); the first three and `foods` grow with every sign-up and every public post. **Any hardware.**
- **Fix:** add the seven; they are built by PERF-034, or by today's `autoIndex`.
- **Invariants:** none: the same rows come back.
- **Test:** integration: `explain()` on the first three has no `COLLSCAN` and no `SORT`.
- **Effort / priority:** S / P1.

#### PERF-038 Thirty-one indexes only cost

**Fixed (LP-379, 2026-12-12).** removed from the schemas and dropped by name at the next start.

- **Where:** the collections and indexes are listed in section 5. Most come from `@Prop({ index: true }) userId` on a schema that also declares `{userId, …}`.
- **Evidence (measured, local):** 24 indexes are the beginning of another index of the same collection, so Mongo can use the longer one. Seven more serve no query in the code: `meal_entries {foodId}`, `{savedMealId}`, `{cheatMealId}`, `{mealLogId}`, `foods {archived}`, `food_posts {deleted}`, `social_profiles {discoverable}` (each query on those fields also names `userId`). `meal_entries` carries 455 KB of indexes for 352 KB of data, and logging one food updates nine of them.
- **Impact:** less work per write, less of M0's 0.5 GB, faster builds. Too small to feel. **Any hardware.**
- **Fix:** remove `index: true` (or the `.index()` line) from the schemas, and drop the old ones by name in PERF-034's provider, ignoring "index not found". Mongoose never drops an index by itself, so without that step nothing changes in production. `{userId, day: -1}` on `meal_entries` goes too: `{userId, day, slot}` read backwards serves the same sort (checked with `explain`).
- **Invariants:** never drop a unique, TTL, partial or sparse index here; none is on the list. The export and deletion of an account filter by `userId`, which the longer indexes serve.
- **Test:** integration: the suite passes and `mongo-plans.mjs --bad` shows no new scan.
- **Effort / priority:** S / P2, after PERF-034.

#### PERF-039 Hot reads build whole Mongoose documents to send a few fields

**Fixed (LP-379, 2026-12-12).** foods, the diary, recipes, weigh-ins and the rates. `GET /auth/me` is one small row and stays as it was.

- **Where:** `nutrition/nutrition.service.ts:240` (every food), `:965` (every weigh-in), `:1146` (diary rows), `:1285`, `:1320` (recipes); `auth/auth.service.ts` `findById` behind `GET /auth/me`; `badges/badges.service.ts:87`; `fx/fx.module.ts:47`, `:126`; `common/owned-crud.service.ts:32` (money lists).
- **Evidence (measured, local):** 500 rows: 6.66 ms as documents turned into JSON, 2.30 ms with `lean()`, 1.51 ms with `lean()` and three fields. Reading the source: 508 reads are already lean (188 with a projection) and 161 are not.
- **Impact:** about 4 ms of local CPU per 500 rows, so roughly a quarter of a second on the free tier (estimated: 4 ms × 9 ÷ 0.15); the Food day reads that much. **Any hardware**, modest.
- **Fix:** add `.lean()` and a `.select()` of what the mapper uses to the nutrition, auth, badges and rates reads, with one shared `plain(row)` that does what `baseSchemaOptions.toJSON` does (`_id` → `id`, no `__v`). Leave `OwnedCrudService` as it is: subclasses override `serialize()`, and the money lists are short.
- **Invariants:** `lean()` skips schema defaults, so a field that relies on a default (`archived`, `active`) must be filled in by the mapper; never invent 0 for an optional money field (CLAUDE.md).
- **Test:** the existing nutrition and auth integration tests compare the same JSON.
- **Effort / priority:** M / P2.

#### PERF-040 The connection pool is left at 100 and starts empty

**Fixed (LP-379, 2026-12-12).** 5 to 20 connections.

- **Where:** `apps/api/src/app/app.module.ts:59-65`.
- **Evidence (measured, local):** defaults: at most 100, at least 0. A start opens 29, mostly for the index commands. M0 and Flex allow 500 in all, and during a deploy two instances are connected.
- **Impact:** each new connection is a TLS handshake on 0.15 CPU, paid by whichever request needed it. A request storm can open up to 100. Small; **free tier** mostly.
- **Fix:** `maxPoolSize: 20, minPoolSize: 5`, and after PERF-034 measure again. Twenty is above what one process can keep busy (estimated from 32 operations a second in the worst burst); raise it with the hardware. Leave compression off: it would spend the CPU that is short to save bytes that are not.
- **Invariants:** none.
- **Test:** none; watch Atlas's connection chart after the change.
- **Effort / priority:** S / P2.

#### PERF-041 In the phone apps every new address costs an extra request first

**Fixed (LP-377, 2026-12-12).** Through PERF-025: the phone apps ask for 7 or 8 addresses on opening, so as many permissions.

- **Where:** `apps/api/src/app/configure-app.ts:51`; the apps call `life-portal.onrender.com` from `capacitor://localhost` (iOS) or `https://localhost` (Android) with an `Authorization` header, so the browser engine asks permission first (a preflight). The website does not: Vercel forwards `/api` on the same address.
- **Evidence (measured, local, `preflights.mjs` in Chromium, and a `WKWebView` on macOS for the iPhone's engine):** both engines send one preflight per distinct address, query string included, and none for the same address again; another header (`x-lp-act-as`) asks again. After 11 minutes WebKit asked for all of them again although the API allows 2 hours, so on an iPhone the permission lasts about 10 minutes (measured, macOS). A new browser profile asks for everything again, so a restarted app should too (estimated: not tried on a phone). An `OPTIONS` costs the API 0.10 ms of CPU against 1.33 ms for `GET /auth/me` (measured, local). One round trip to Render from Tbilisi is about 73 ms (measured).
- **Impact:** a cold start, and on an iPhone any return after 10 minutes, with 19 different addresses is about 19 extra requests and one more round trip before each answer; ten posts' engagement is ten more. On the free tier each also waits for a CPU slice. **Any hardware** for the round trip.
- **Fix:** fewer, stable addresses: PERF-025 and PERF-020 remove most of them; put volatile values in headers only when they are already allowed, never as a fresh query string per call. Part 3 decides whether the apps should send their reads through Capacitor's native HTTP, which has no preflights at all; that needs care with uploads, cancelling and the outbox.
- **Invariants:** CORS stays limited to `NATIVE_APP_ORIGINS` and the configured origins, with `credentials`.
- **Test:** `preflights.mjs` against the list of addresses the app opens with.
- **Part 3:** the decision on native HTTP is in "Part 3 notes on earlier findings".
- **Effort / priority:** S / P1 (through PERF-025).

#### PERF-042 Private answers leave without a cache rule, and every answer is hashed

**Fixed (LP-379, 2026-12-12).** a default `private, no-store`, no ETag.

- **Where:** `apps/api/src/app/configure-app.ts` (no default); 23 API files set `no-store` themselves.
- **Evidence:** `/dashboard`, `/nutrition` and `/loans` answer with an `ETag` and no `Cache-Control` (measured, local). Through the website, Vercel then adds `public, max-age=0, must-revalidate` (measured, production, on `/health`, which has no rule of its own either). The browser may keep those answers on disk and must ask each time; Vercel's own cache did not keep it (`x-vercel-cache: MISS`).
- **Impact:** a privacy gap rather than a speed one: money and food answers may lie in a browser's disk cache, which this project forbids for the service worker. The hash is spent on every body, and a 304 saves bytes but none of the database work. **Any hardware.**
- **Fix:** in `configureApp`, before the routes, a middleware that sets `Cache-Control: private, no-store` on every `/api` answer; the routes that set their own value still win, because they set it later. Then `app.set('etag', false)`.
- **Invariants:** CLAUDE.md, "the service worker must never cache `/api`", in spirit. `GET /public/posts/:id/preview` and other public reads keep their own rule, if they have one: check each `@Public()` route for a header it relied on.
- **Test:** integration: a route with no header of its own answers `private, no-store`; a public one keeps its own.
- **Effort / priority:** S / P1.

#### PERF-043 Opening your own portal asks for all of it every 30 seconds

**Fixed (LP-375, 2026-12-12).** No social read has a timer any more; they run on opening, on coming back, on a pull and after what you do.

- **Where:** `apps/web/src/components/social.tsx:425-428` (`useSocialApi('/social/me?preview=…')`), also `apps/web/src/app/settings/profile/page.tsx:27`; `apps/web/src/lib/social-hooks.ts:8` (`refreshInterval: 30000`).
- **Evidence (measured, Render logs, 2026-12-12 06:12–06:22 UTC):** the full read repeats about every 35 s: 95 operations, median 5,845 ms.
- **Impact:** one person looking at their own portal uses the whole server for about 6 of every 35 seconds, and everybody else waits. 160 operations a minute. **Any hardware** for the waste; the waiting is **free tier**.
- **Fix:** no timer on the full read: refresh it when the portal comes into view, on pull-to-refresh and after the person's own changes. Part 3 confirms that nothing on the portal needs the timer (online dots come from the live socket) and does the same for `/social/profiles/:id`. PERF-012 makes the read itself smaller.
- **Invariants:** a blocked or private profile must disappear: it does at the next open, and the API checks on every read.
- **Test:** `ui-requests.mjs`: an idle minute on the portal sends no `/social/me` without `widgets=none`.
- **Part 3:** confirmed; the fix for every screen with this timer is PERF-053.
- **Effort / priority:** S / P0.

#### PERF-044 Small costs on every request

**Fixed (LP-379, 2026-12-12).** the key object is made once, the sync counters wait in memory.

- **Where and fix:**
  - `auth/jwt.strategy.ts:32`: the secret is a string, so `jsonwebtoken` first tries to read it as a public key on every request: 24.6 µs against 5.1 µs with `createSecretKey(Buffer.from(secret))` (measured, local). Pass the key object there and at `live/live.ts:84`.
  - `live/live.ts:165-176`: each live event reads `users` to find out whether a receiver is a page. Keep "page id → managers" in memory for 60 s, dropped when managers change; or skip the read when no receiver and no page manager is connected.
  - `main.ts:15`: `rawBody: true` keeps a second copy of every body for three webhook routes. Harmless at today's sizes; leave it.
- **Impact:** well under 1 ms a request. **Any hardware**, very small.
- **Invariants:** live events never go to someone who is no longer a manager: drop the entry in the code that changes managers.
- **Test:** existing auth and live tests.
- **Effort / priority:** S / P3.

### Clients (part 3)

Part 3 also has the final client designs for PERF-006, 011, 020, 025, 026, 027, 041 and 043: see
"Part 3 notes on earlier findings" at the end of this section. Line numbers in PERF-045 and later
are at commit `227d72ec`.

#### PERF-045 A hidden tab swallows the refresh after a like or a meal (a bug people see)

> **Fixed 2026-12-12 (LP-364)**, another way than below: a paused reader answers while the key is on
> screen anywhere, and `lib/mutate.ts` remembers what was asked of a hidden tab (`docs/DECISIONS.md`).
> Measured after: the like stays; Home straight after a meal sends 1 request, 21 operations.

- **Where:** `apps/web/src/lib/hooks.ts:178-182` (`revalidate`), `:191-206` (`revalidateLinked`), `apps/web/src/lib/training.ts:35-37` (`revalidateTraining`); `apps/web/src/lib/hooks.ts:32` (`isPaused` for a hidden tab); `apps/web/src/lib/refresh-scope.ts:63` (a reader outside the tabs is not counted) and `:78-87` (`onScreen`). In SWR 2.4.2, `mutate(filter)` without data asks **only the first component that mounted for a key** to read again, and a paused component answers without reading (`node_modules/swr/dist/_internal/config-context-*.mjs:262-275`, `dist/index/index.mjs:338`).
- **Evidence (measured, local browser):**
  - Open a post from Home's feed and like it: `PUT /posts/:id/like` is sent, `GET …/engagement` is not, and the heart goes back to how it was. Three seconds later it is still wrong. The same post opened by its address works. The difference: Home's card asked for that key first, and Home is now hidden.
  - Leave Home, log a food and come back within 30 seconds: Food said 2,899 kcal and Home still 2,841. `/dashboard` was never read again, and nothing marked it as old.
- **Impact:** wrong numbers on screen after the two most common actions. The same rule drops pull-to-refresh and live updates for a post in front of you that Home also shows: `onScreen()` sees only Home's hidden reader and answers "not on screen". **Any hardware**: it is a correctness bug, and it hides behind the waste of PERF-047, which repairs the page after 30 seconds.
- **Fix:** one function that every refetch goes through, in `lib/hooks.ts`:
  1. `registerRefreshKey(null, key)` must register too (use a scope name such as `'shell'` that is always active), so `onScreen(key)` is true when the shell or a page outside the tabs reads the key.
  2. `refetch(match)`: for every key in the SWR cache that matches, call `markStale(key)` when `!onScreen(key)`; otherwise read it **ourselves** and put the answer in the cache: `globalMutate(key, getWithOfflineCopy(key).then(answerOf), { revalidate: false, throwOnError: false, rollbackOnError: false, populateCache: true })`. That reaches every reader, paused or not, and does not depend on who mounted first. Keep a `Map<key, Promise>` so two calls within one request share it. Cached keys come from `useSWRConfig().cache.keys()`; or collect them with a `globalMutate` filter that records each key and returns `false`.
  3. `revalidate`, `revalidateLinked`, `revalidateTraining`, `revalidateLive` and `refreshAll` all call `refetch` (with their own filter).
- **Invariants:** the offline copy is still written (the read goes through `getWithOfflineCopy`); an `ApiError` keeps the old data on screen, as today; an unread answer (204) is stored as `null` (LP-324).
- **Test:** unit test in `refresh-scope.spec.ts` for an unscoped reader; screen tests: like a post opened from Home and expect the heart to stay; log a food, open Home at once and expect the new total. `ui-journey.mjs --only open-food,log-food,home-after-food` prints both figures.
- **Effort / priority:** M / P0. Do this before PERF-047 and PERF-049, which rely on it.

#### PERF-046 Opening the app on anything but a tab loads and polls all five tabs

> **Fixed 2026-12-12 (LP-364).** Measured after: a cold start on Training 26 requests, 186 operations;
> on Food 21 and 161. What is left is the shell's own reads (PERF-050, 052).

- **Where:** `apps/web/src/lib/refresh-scope.ts:35-43`: `setActiveRefreshScope(null)` returns at `if (scope === active) return []` (both are `null` at the start) before it sets `started = true`, so `isRefreshScopeActive()` (`:27`) says yes for every tab. `apps/web/src/components/app-shell.tsx:285` passes `null` for every screen that is not a tab; `tab-host.tsx:104-112` mounts all the tabs 0–1.5 s later.
- **Evidence (measured, local browser and tracer):** a cold start on `/training` sends 38 requests and 488 operations, on `/nutrition` 32 and 456, against 19 and 222 on Home. Then it continues: one idle minute on `/nutrition` sent 17 requests (about 400 operations), among them the whole own portal, the friends list and the own posts, twice each, for tabs nobody can see. `/settings` does the same: 30 requests in the first 8 seconds.
- **Impact:** every start from a notification, a home-screen widget, a shared link or a reload on Food, Training, a chat or Settings. It is twice the work of the worst measured start, and it undoes LP-156 until a tab is opened. Production's "the full portal every 35 seconds" (PERF-043) may be partly this. **Any hardware.**
- **Fix:** move the `if (!started)` block above the equality check, so the first call always counts:

  ```ts
  if (!started) {
    started = true;
    active = scope;
    if (scope) leftAt.set(scope, now);
    return [];
  }
  if (scope === active) return [];
  ```

  A tab opened later for the first time has no `leftAt`, so all its keys are read then (`:50`), which is what should happen.
- **Invariants:** the tabs stay mounted (CLAUDE.md, the shell rule); only their reads wait.
- **Test:** `refresh-scope.spec.ts`: after `setActiveRefreshScope(null)`, `isRefreshScopeActive('/messages')` is false and opening `/messages` returns its keys. Screen test: a start on `/nutrition` never asks for `/messages/conversations`.
- **Effort / priority:** S (one moved block) / P0. The best value in part 3.

#### PERF-047 Coming back to Home asks once per loaded post and loses your place

> **Fixed 2026-12-12 (LP-364)** with `useApi`'s `onReturn`, for For You, Explore and a post's counts;
> Following keeps its 30 seconds. Measured after: 6 requests, 60 operations, and the same posts in place.

- **Where:** `apps/web/src/lib/refresh-scope.ts:50-51` (away over 30 s: every key of the tab is due), `apps/web/src/components/tab-host.tsx:99-102` (reads them all); `apps/web/src/components/post-engagement.tsx:55` (one key per card); `apps/web/src/components/posts.tsx:199-205` (a new first page empties the pages below it).
- **Evidence (measured, local browser and tracer):** scroll the feed to 50 posts, look at Messages and a portal, come back: 59 requests and 902 operations, 50 of the requests being `/posts/:id/engagement` (700 operations). Because `/posts/for-you` is read again and a first page starts a new session, the 40 posts below it are thrown away and the reader is somewhere else in the feed (seen in the screenshots: other posts at the same scroll position).
- **Impact:** the heaviest single action measured in this audit, from the most ordinary behaviour. On M0's 100 operations a second it cannot finish in under 9 s. The lost place breaks the feed's own rule ("Nothing loaded is ever taken away", `posts.tsx:119-121`; "a feed, which stays still until pulled", `app-shell.tsx:164-165`). **Any hardware.**
- **Fix:** let a read say it stays still on return. Add `refreshOnReturn?: boolean` to `useApi`'s options (strip it before SWR), pass it to `registerRefreshKey(scope, key, { still: true })`, and leave those keys out of `due` unless `markStale()` named them. Set it on `/posts/for-you`, `/posts/for-you/metrics`, the feed form of `/posts`, `/posts/explore` and `/posts/:id/engagement`. After 15 minutes away, refresh the feed as a pull does (from the top, on purpose). Counts of cards in view come from PERF-020's batch.
- **Invariants:** a post that was deleted, held or blocked meanwhile must not be actionable: the API checks every read and write, and the batch read drops it.
- **Test:** screen test: load three pages, open Messages, wait 31 s, come back: at most 8 requests, none for `/posts/for-you`, and the same post at the top of the screen.
- **Effort / priority:** S / P0.

#### PERF-048 Phones load and poll the desktop's hidden columns

**Fixed (LP-376, 2026-12-12).** The hidden column of chats and the rail's list of pages read nothing on a phone.

- **Where:** `apps/web/src/app/messages/[id]/page.tsx:11-13` and `apps/web/src/app/messages/ai/page.tsx:21-23` (`<div className="hidden desk:block"><Inbox pane /></div>`), whose reads are `messages.tsx:126`, `:132`; `apps/web/src/components/desktop-rail.tsx:180` (`/pages` for the rail's profile row).
- **Evidence (measured, local browser and tracer):** on a 390 px screen, opening a chat reads the friends list (41 operations of the 95), and an idle minute in it reads the list twice and the conversations once: 102 of the 218 operations. Every cold start and refresh reads `/pages` (8 operations, 44 bytes) only for the rail.
- **Impact:** almost half of an open chat's database work is for a column `display: none` hides. **Any hardware.**
- **Fix:** keep the elements in the tree (the CLAUDE.md rule) and give the reads a `null` address when the desktop layout is off: in `Inbox`, `const on = !pane || useIsDesktop()` and `on ? '/messages/conversations' : null`, `on && !asPage ? FRIENDS_KEY : null`; in `ProfileRow`, `useIsDesktop() ? '/pages' : null` (`lib/desk.ts:36` has the hook). Check the rail's other reads the same way; they share keys with the shell, so they cost nothing today.
- **Invariants:** the phone layout and the tree's shape do not change.
- **Test:** screen test at phone size: opening a chat never asks for `/social/connections`.
- **Effort / priority:** S / P0.

#### PERF-049 Logging one food reads the whole food day twice

**Fixed (LP-378, 2026-12-12).** One food is one `POST`, and one read of the day 1.5 s after the last one. The saved meal goes into the kept day as the server answered it.

- **Where:** `apps/web/src/app/nutrition/page.tsx:406-407` (`onLogged` calls `refresh()` at `:209`, as soon as the meal is on the device, before it is sent), then `apps/web/src/lib/nutrition-offline.ts:37-41` (after the server has it: every `/nutrition*` key, and `/dashboard`); `lib/brands.ts` (`/nutrition/brands` again for each).
- **Evidence (measured, local browser and tracer):** one food is 7 requests, 77 operations, 107 KB received and the day written to the device four times, 200 KB in all. The write itself is 9 operations and 0.5 KB. The first of the two day reads starts about 15 ms *before* the `POST`, so its answer cannot contain the meal. With half a second added to every request it is three reads: 160 KB received and 315 KB written.
- **Impact:** the other half of the meal complaint: the screen is busy with 100 KB while the save is on its way. **Any hardware**; on a phone the two 50 KB answers are also parsed and written down four times (PERF-051).
- **Fix:** (1) drop `refresh()` from `onLogged` for a logged entry: the overlay already shows it. Keep it for the actions that are not outbox writes. (2) In `nutritionWrites$`, put the acknowledged entry into the kept day (`mutate(dayKey, (day) => withEntry(day, saved), { revalidate: false })`: replace the entry with the same id, or add it; then the overlay's own totals code gives the figures), release "settling", and read the day once, 1.5 s after the **last** acknowledged write. Read `/nutrition/brands` and `/nutrition/meal-plans/following` only when the write was a new food or a planned meal. (3) `/dashboard` is only marked stale when Home is hidden (PERF-045).
- **Invariants:** `facts` come from the server's answer, never from the device (spec 029); `noteServerFacts` still runs on the answer.
- **Test:** screen test: one food is one `POST` and at most one `GET /nutrition?`; three foods in a row are three and one.
- **Effort / priority:** M / P0.

#### PERF-050 The workout screen asks for each exercise, for a hint it mostly does not have

**Fixed (LP-374, 2026-12-12).** `loadNote` comes with the workout.

- **Where:** `apps/web/src/components/training/workout-session.tsx:817-821` (`LoadHint`: `GET /training/exercises/:id` per exercise, only for `loadNote`); `apps/api/src/training/catalogue.service.ts:414-421` (`loadNote` is a lookup in code, no database).
- **Evidence (measured, local browser and tracer):** 5 of the 14 requests that open a workout, 5 of the 14 that follow one set, 12 of the 36 that follow three sets, 10 of the 21 that follow a start: 40 of the 446 requests of the whole journey (the rest after a finish and on a cold start), 4 operations each. These addresses are under `/training`, so `revalidateTraining()` repeats them.
- **Impact:** one request per exercise per write, and in the apps one preflight each (PERF-041). **Any hardware.**
- **Fix:** send `loadNote` with the workout: in `detailOf` (`apps/api/src/training/sessions.service.ts`) add it to each exercise beside `snapshot`, derived on read with the same function, and delete the read in `LoadHint`. A workout started offline has none until it syncs; it can take it from the exercise list already on the phone (`/training/exercises/offline` returns the same rows).
- **Invariants:** it must **not** go into `snapshot` (frozen, spec 020): it is derived at read time.
- **Test:** integration: an open workout's exercise carries `loadNote`; screen test: opening a workout never asks for `/training/exercises/<id>`.
- **Effort / priority:** S / P1.

#### PERF-051 The phone's storage is written far more than the app saves

**Fixed (LP-380, 2026-12-12).** An equal answer is not written again for ten minutes, reading writes nothing, the food day is kept once, the startup copy is written in one place and the feed two seconds after scrolling rests. Not done: gathering writes into one transaction, which could write after a sign-out.

- **Where:** `apps/web/src/lib/offline/cache.ts:42` (a *read* writes the whole value back to move `touchedAt`) and `:46-50`; `lib/offline/reads.ts:73-79` (the food day is written twice, as its day and as `latest`), `:105-125` (every answer, polled or unchanged); `lib/offline/use-offline-copy.ts:34-39` (each component that uses a copy writes it again: `shell:portal` from `app-shell.tsx:111`, `home-dashboard.tsx:57` and `social.tsx:424`; `social:me:startup` from four); `components/posts.tsx:184-189` (the whole loaded feed, again for every page added).
- **Evidence (measured, local browser):**

  | Step, as in the phone app | Writes | Written |
  |---|---|---|
  | Cold start on Home | 20 writes, 34 KB |
  | Home idle for one minute, workout open | 10 writes, 47 KB |
  | Scroll five pages of the feed | 7 writes, 97 KB (the feed alone 91 KB in six writes) |
  | Return to Home after a while (PERF-047) | 59 writes, 71 KB |
  | Cold start on Training (all five tabs, PERF-046) | 108 writes, 182 KB |
  | Log one food | 9 writes, 211 KB |
  | Log three sets | 36 writes, 66 KB |

  The answers were text only; real posts are larger. The same 8 KB workout is written every ten seconds while nobody touches it.
- **Impact:** each write is a transaction on the store the outbox also uses, so a save can wait behind a 50 KB write of something nobody asked to keep. It also makes it likelier that the app goes to the background in the middle of a write, which is when iOS stops answering (LP-166, not measured: estimated from how the two meet). **Any hardware**; worst on old phones.
- **Fix:** (1) in `getEntry`, write `touchedAt` back only when it is over a day old. (2) In `put`, keep the last JSON (or a hash) written per key in memory and skip an equal one; when it is over a day old, write anyway so `savedAt` stays honest. (3) Keep `nutrition:day:latest` as a pointer (`{ day }`), and read through it. (4) Write each copy in one place: drop the `write` from every `useOfflineCopy` except the shell's for `shell:portal` and `social:me:startup`. (5) Store the feed as its list of pages (`social:feed:forYou:<n>`), or write it once, 2 s after scrolling stops. (6) Collect cache writes for 500 ms and put them in **one** transaction, after the outbox's own.
- **Invariants:** only training, nutrition and social are kept (spec 027; `OfflineCache.check` stays); "last updated" must not show an older time than the answer; a sign-out still clears the memory of what was written.
- **Test:** `cache` unit tests with the memory store: the same value twice is one write; reading does not write. Budget: an idle minute writes nothing.
- **Effort / priority:** M / P1.

#### PERF-052 Answers that hardly change are read again on every screen

**Fixed (LP-377, 2026-12-12).** `lib/fresh-for.ts`: 5 minutes, an hour for the theme and the two configs.

- **Where:** `apps/web/src/lib/hooks.ts:26-33` (`useApi` leaves SWR's defaults: every component that mounts reads its key again when the last answer is over 2 s old). The keys: `/portal`, `/training/profile`, `/nutrition/profile`, `/training/plans`, `/training/exercises/offline`, `/nutrition/brands`, `/notifications/config`, `/themes/active`, `/posts/for-you/metrics`, `/ai/plan`, `/pages`, `/media/config`, `/follows/suggested`.
- **Evidence (measured, local browser and tracer):** in one evening of 32 steps these were 104 of 446 requests and 528 operations. `/portal` alone 18 times; scrolling the feed reads it again for each new page, because every card mounts with it (`post-engagement.tsx:70`). Two reads of each, a second apart, are identical, except `/nutrition/profile`, whose `updatedAt` moves because reading it writes (PERF-013).
- **Impact:** small requests, but each is two or more database operations of checks (PERF-001, PERF-002), a preflight in the apps after ten minutes, and it delays the one that matters. **Any hardware.**
- **Fix:** a table in `lib/hooks.ts`, `FRESH_FOR: [pattern, ms][]`, with 5 minutes for these keys (1 hour for `/themes/active`, `/notifications/config` and `/media/config`), and a `Map<key, answeredAt>` set in the fetcher. `useApi` passes `revalidateIfStale: Date.now() - answeredAt > freshFor` (SWR still reads a key it has no data for). Explicit refetches after a write (PERF-045's `refetch`) ignore it and clear `answeredAt`. Pull-to-refresh leaves keys with an hour alone.
- **Invariants:** a switch of account or identity empties the map with the SWR cache (`auth-context.tsx`, `identity.ts`); a module turned off for an account is still refused by the API at once.
- **Test:** screen test: scrolling three pages of the feed sends no `/portal`.
- **Effort / priority:** S / P1.

#### PERF-053 Timers that the live connection makes unnecessary

**Fixed (LP-375, 2026-12-12).** Social reads have no timer (LP-375); comments ask once a minute while the live connection is up, every 15 s without it.

- **Where and verdicts:** the table of timers in section 5. The ones to change: comments every 15 s whatever the connection (`post-engagement.tsx:298`); an open post every 30 s (`app/posts/[id]/page.tsx:28`); the friends feed and a portal's posts every 30 s (`posts.tsx:153`); `/social/me?widgets=none` every 30 s on every screen (`app-shell.tsx:133`); friends, people search, someone's food diary every 30 s (`social-hooks.ts:8`).
- **Evidence (measured, local browser and tracer, live connection up):** one idle minute costs 11 requests and 197 operations on Home, 12 and 218 in a chat, 12 and 201 on a post, 14 and 300 on your own portal. The workout's own poll is 144 of each, except in the chat. With the live connection refused: 16 and 263 on Home, 34 requests in a chat (the live connection is worth a lot).
- **Impact:** with the 10 s workout poll (PERF-006) an app that nobody touches asks for about 200 operations a minute. A hundred people with the app open and a workout running would need 330 operations a second, three times M0's limit. **Any hardware.**
- **Fix:** `SOCIAL_REFRESH` loses `refreshInterval`: focus, opening and pull are enough for a profile, friends, a diary and a post. Comments: 60 s with the live connection up, 15 s without (`useLiveConnected()`, as `notifications.tsx:94` does). The timer is still needed there: the live event goes only to the people a comment notifies, not to everybody reading the post (`notifications.service.ts:314`). Nothing on your own portal needs a timer: online dots and typing come over the live connection (`lib/presence.ts`), the badge counts have their own reads.
- **Invariants:** a blocked person's content disappears at the next read, as now; the chat's sync stays as it is, because it is the presence signal (CLAUDE.md).
- **Test:** `ui-journey.mjs --only cold-home,idle-home`: at most 2 requests in an idle minute without a workout.
- **Effort / priority:** S / P1.

#### PERF-054 A request that gets no answer holds up everything behind it

**Fixed (LP-380, 2026-12-12).** 30 s for reads, keyed writes and the session renewal, 60 s more for the body; three minutes for a write without a key and the known slow ones. No answer is `NetworkError` with `notSent` false.

- **Where:** `apps/web/src/lib/api.ts:290` (every request), `:178` and `:217` (the session refresh): no `AbortSignal`, no time limit. The outbox sends one write at a time under a lock shared by tabs (`lib/offline/outbox.ts:207`, `:216-270`).
- **Evidence:** code path (verified by reading). Not measured on a phone. A browser gives up on its own after about a minute on iOS and up to five in Chromium (estimated from their defaults).
- **Impact:** on a bad connection (a lift, the gym) the first write that hangs keeps every later set and meal on "Syncing", and a hung session refresh holds every request of the app, since they share its promise (`:302`). **Any hardware.**
- **Fix:** `signal: AbortSignal.timeout(ms)` in `request()`: 20 s for a `GET`, 30 s for a write and for the refresh; none for uploads (they use `XMLHttpRequest`) and for the coach's stream. A timeout throws `NetworkError` with `notSent` false, so the outbox marks the write `maybeSent` and sends it again with the same key. Keep it above the slowest real answers: on today's free plan a workout start took 9.6 s, so do this after the upgrade (PERF-031) or start at 30 s.
- **Invariants:** only "no answer at all" counts as offline (spec 027); a write that may have arrived is retried with its own `Idempotency-Key`. PERF-003's fix must land first, because a retry while the first is still running can be done twice.
- **Test:** `send.spec.ts`: a fetch that never settles becomes `NetworkError`, and the next write goes out.
- **Effort / priority:** S / P1, after PERF-003.

#### PERF-055 Every page downloads the page manager's library, with the charts

**Fixed (LP-377, 2026-12-12).** The page manager's library and the charts load when opened. The root layout is 226 KB compressed by `bundle-size.mjs` (355 before).

- **Where:** `apps/web/src/components/app-shell.tsx:12` (`import { PageLibrary }`), used only for a tab that people acting as a page have (`:938`). Through it come `training/exercise-library.tsx` → `exercise-detail.tsx` → `exercise-history.tsx` (recharts), `meal-plans.tsx`, `programmes.tsx`, `plans.tsx` and their editors.
- **Evidence:** the real build (measured, local): every page, `/login` included, loads about 1.9 MB of JavaScript in 16–18 files, 576–611 KB compressed, and runs 23–29% of it. Production's `/login` is 631 KB with brotli (measured). What the root layout asks for, without React and Next.js, is 1,117 KB, 355 KB compressed; without `page-library.tsx` it is 613 KB, **207 KB compressed** (measured, `bundle-size.mjs`).
- **Impact:** a first visit on a phone downloads and reads 148 KB (compressed; about 500 KB of code) that only a page's manager ever uses. In the apps there is no download, but every start still reads it. **Any hardware.**
- **Fix:** `const PageLibrary = dynamic(() => import('./page-library').then((m) => m.PageLibrary), { ssr: false })` in `app-shell.tsx`. Then load the charts when a chart is opened: `dynamic()` for `HistoryView` in `exercise-detail.tsx` and `WeightTrend` in `app/nutrition/page.tsx:83`. A second step, worth about 45 KB more: the other tabs' content, which mounts later anyway (`tab-host.tsx:104`).
- **Invariants:** the tree stays the same on every route (a `dynamic()` component keeps its place); offline, the website must already have the file: the service worker keeps hashed assets only once loaded, so a page manager offline may miss the Library (say so or preload it when acting as a page); the apps carry every file.
- **Test:** `bundle-size.mjs` in CI with a limit (220 KB compressed for the layout); the pages' screen tests.
- **Effort / priority:** S / P1.

#### PERF-056 The website's pages are made in Washington for readers in Europe

**Fixed (LP-377, 2026-12-12).** `regions: ["fra1"]`. Since 2026-12-14 `["iad1", "fra1"]` (LP-441): readers in the
US get theirs from Washington, readers in Europe still from Frankfurt.

- **Where:** `apps/web/vercel.json` has no `regions`, so Vercel runs the page function in its default, `iad1`. Every page needs the function, because the layout reads the request's nonce (`apps/web/src/app/layout.tsx:71-73`).
- **Evidence (measured, production, 12 requests each on one open connection):** `x-vercel-id: fra1::iad1::…` on pages: the request enters in Frankfurt and is answered in Washington. Median wait: `/login` 225 ms, `/pricing` 221 ms; a static file from the same entry point 68–80 ms; `/api/health`, which goes to Render in Frankfurt, 120 ms.
- **Impact:** about 145 ms on every page opened by its address and on every screen change that asks the server for the next one; more before the first paint of the public pages. Website only: the apps carry their pages. **Any hardware.**
- **Fix:** `"regions": ["fra1"]` in `apps/web/vercel.json` (one region is allowed on every plan; check the project's setting does not override it). Nothing the pages read is in Washington.
- **Invariants:** the nonce stays per request (issue #33).
- **Test:** `curl -sI https://lifeportal.one/login | grep x-vercel-id` shows `fra1::fra1`.
- **Effort / priority:** S (one line) / P0.

#### PERF-057 Photos are sent at full size wherever they are shown

**Fixed (LP-380, 2026-12-12).** 1,200 px and 480 px copies for posts' new photos, all checked by moderation; only the first two posts load theirs at once; profile photos are 320 px (the largest shown is 96 points). Older posts and chats keep the full photo. Not done: `Cache-Control` (needs the bucket's CORS settings).

- **Where:** `apps/web/src/lib/media.ts:81-88` with `MAX_IMAGE_EDGE = 2048` (`libs/shared/types/src/lib/posts.ts:405`) is the only size stored; it is drawn in the feed (`post-media.tsx:60`), the Search wall (`explore.tsx:174`), a chat's shared post (`messages.tsx:1013`, where `thumbnailUrl` is the full photo: `messages.service.ts:375`) and a chat's photo grid (`chat-options.tsx:235`). `post-media.tsx:63` marks the first photo of **every** post `eager`. A profile photo is 512 px for a 44 px circle (`media.ts:91`, `avatar.tsx`). Links are signed for the hour (`storage.module.ts:67-80`) and files are stored without `Cache-Control` (`:48-62`).
- **Evidence:** the seeded posts have no photos, so this is **estimated** from re-encoding the nine food photos in `apps/web/public/meal-tests` the way the app does (measured: 1.3–2.3 bits per pixel at 1,024 px): a 2048 × 1536 photo is about 500–900 KB. A phone needs 1,170 px in the feed (about 150–300 KB) and 570 px on the Search wall (about 50–100 KB). A profile photo is 35–81 KB where 4–8 KB would do (measured).
- **Impact:** a first page of ten photo posts is about 5–9 MB, all started at once and competing with the requests for data; the Search wall is similar. After an hour the address changes, so the browser downloads them all again. **Any hardware**; a matter of the person's network.
- **Fix:** (1) at upload, make two more files with the code that is there (`drawJpeg`): 1,200 px for the feed and 480 px for tiles; `MediaUploadTicket` gains optional `feed` and `tile` uploads, like `poster`; `PostMedia` gains `feedUrl?` and `tileUrl?`. The viewer opens `url`. Old posts keep working without them; a background job can be decided later. (2) `eager` only for the first two posts of a list, `lazy` after. (3) Avatars at 192 px. (4) `Cache-Control: private, max-age=7200, immutable` as a signed upload header, so a photo is not asked about again within its link's life.
- **Invariants:** every file is made by re-encoding on the device (that strips the location); the assistant's upload goes through `cleanJpeg()`, so it gets the smaller sizes only if the server makes them; `MediaUploadRecord` and the deletion plan must list the new keys (`FILE_COLLECTIONS`), and the photo check (spec 039) must see the file people see; a storage key never leaves the API.
- **Test:** `media.service.spec.ts` (the extra files are reserved, checked, deleted); screen test that a tile asks for `tileUrl`.
- **Effort / priority:** M / P1.

#### PERF-058 The apps download each photo twice, and again although they have it

**Fixed (LP-380, 2026-12-12).** A kept photo is drawn from its file first, so it is not downloaded again when its link changes, and the list is written every 5 s at most. Not done: the first save is still a second download; a native one needs a new app version and a real phone.

- **Where:** `apps/web/src/lib/media-cache.ts:71-107` (after a photo has loaded on screen, `CapacitorHttp.get` fetches the same file again and passes it to the page as base64, then back to be written), `:109-141` (the kept file is used only after an error or offline); `:55-69` (the index of up to 500 photos is read and written as one JSON string in `localStorage` for every photo shown).
- **Evidence:** code path (verified by reading); not measured on a phone.
- **Impact:** twice the data for every new photo, and the whole photo again each hour when its link changes, although the phone has the file. The base64 trip through the bridge is work on the page's own thread while the feed scrolls. **Any hardware.**
- **Fix:** (1) when the photo is in the index, draw the file first: a small `<Media>` component that starts with the kept address (`keptSrc`) and falls back to the signed one; use it in `Avatar`, `post-media.tsx`, `explore.tsx` and the message photos. (2) Save with the Filesystem plugin's native download (`Filesystem.downloadFile`, or the file-transfer plugin), which never passes through the page. (3) Keep the index in memory and write it at most every 5 s and when the app is hidden. With PERF-057 (4) the second download can come from the web view's own cache.
- **Invariants:** owner's decision of 2026-12-03 (other people's photos only inside the app, 500 per account, deleted on sign-out); a photo of a post that became unreadable must not be shown by a screen that no longer gets the post.
- **Test:** `media-cache.spec.ts`: a kept photo is drawn without a request; on a real phone, the network inspector shows one download per photo.
- **Effort / priority:** M / P2.

#### PERF-059 The widgets' numbers are read when the app closes, opens, and after every save

**Fixed (LP-380, 2026-12-12).** Read on opening when over 15 minutes old or on another day, 4 s after a save, and on leaving only after a save; sets wait for the finish or for leaving. The key is asked for once per sign-in and after a week.

- **Where:** `apps/web/src/lib/native-widgets.ts:72` (start), `:82-83` (every `visibilitychange`, hidden **and** visible), `:84-87` (4 s after a food or training write); `apps/web/src/lib/auth-context.tsx:85` (again when the session is confirmed). `apps/web/src/lib/native-outbox.ts:68-69` (`POST /sync/device-key` on every start).
- **Evidence:** code path (verified by reading); the read is 25 operations (part 1), 32 in production. The browser run has no widgets, so it is **not** in any count above.
- **Impact:** a glance at the app is three reads of 25 operations (start or show, confirmed, hide) and a new key; a workout adds one read per pause between sets. On an iPhone every count in this part is therefore too low. **Any hardware.**
- **Fix:** read on hide only when something was saved since the last read, or the day changed; on show, only when the last read is over 15 minutes old; drop the call in `auth-context.tsx:85` unless the account changed. During a workout, wait for the finish: the sets do not change the widget (check `apps/api/src/widgets/` for the training streak before doing this). Better, when PERF-049 and PERF-011 are in: build the snapshot from the food day and training summary the app already has, and do not ask at all. For the key: keep its expiry with it and ask only when it has under a week left or the session changed (`/sync/device-key` answers it).
- **Invariants:** signing out clears the widgets at once; the key belongs to one sign-in (LP-138), so a new session always gets a new one.
- **Test:** a new `native-widgets.spec.ts`: hiding without a write asks nothing.
- **Effort / priority:** S / P1.

#### Part 3 notes on earlier findings

- **PERF-006 (workout poll), confirmed everywhere.** The poll runs on every screen except a chat while a workout is open (the bar is in the shell, `app-shell.tsx:231`): 6 of the 11–14 requests of every such idle minute, 144 of the 197–300 operations. It is the largest steady cost in the app. *Final client design:* on the live event `training`, `refetch(CURRENT_KEY)`; `refreshInterval` becomes `liveUp ? 0 : 60_000` for an open workout; `revalidateOnFocus` stays. The sender needs no event: its own writes are in the overlay. The lock-screen action writes as the same account, so it publishes too.
- **PERF-011 (refetch per set), final design.** One set is 14 requests and 107 operations, three sets 36 and 297, of which the writes are 48. Finishing is 21 requests and 193 operations, starting 21 and 170. What each write must do:

  | Write | Put the answer in the cache | Read again, once, 1.5 s after the last write |
  |---|---|---|
  | Set added, changed, removed; note; order; swap; skip | `applyWrite(session, meta)` on `CURRENT_KEY` and `sessionKey(id)`, with the server's row and `version` | `CURRENT_KEY` (records are the server's) |
  | Start | the response is the whole workout: store it | nothing |
  | Finish | `null` in `CURRENT_KEY`, the response in `sessionKey(id)` | `/training/summary`, `/training/level`, `/training/sessions`; `/dashboard` is marked stale |
  | Plan or exercise edited | the response in `planKey(id)` | `/training/plans`, `/training/exercises/offline` |

  `moduleWrites` releases "settling" as soon as the cache holds the answer, so "Syncing" ends with the write. `applyWrite` is already idempotent (`offline/training-overlay.ts:219`). The same batching helper serves food (PERF-049) and social.
- **PERF-020 (engagement per post), final design.** (1) When a feed page arrives, `mutate('/posts/<id>/engagement', post.engagement, { revalidate: false })` for each post: today a fresh page cannot correct a count, because `fallbackData` loses to what is in the cache. (2) Leave these keys out of pull-to-refresh and of a tab's return (PERF-047). (3) The minute poll becomes one `GET /posts/engagement?ids=` for the cards in view. 85 of the journey's 446 requests and 1,186 of its 6,146 operations are this one read: the largest line.
- **PERF-025 (cold start), final design.** Today four steps wait for each other: `/auth/me` and the remembered account → `/portal` → the shell's and Home's reads → the badge check, the training profile and the feed. With half a second added to every request, the feed is asked for 1.8 s after the first request, as the fourth wait in a row (measured, local browser as the phone app). From the second start on, the remembered account and the kept portal let steps one and two overlap. Target: **8 requests in two steps.** Step one, at once, without waiting for `/portal` (the server answers `null` for a part the account may not use): `GET /shell` (auth, portal, theme id, notification config, pages yes/no, plan, request count, unread, presence), `/dashboard`, `/posts/for-you`, `/training/sessions/current`. Step two: the theme when its id changed, suggestions when that card is in view, metrics status in the feed's answer, the badge check once a day. `/pages` goes with PERF-048 and the second `/portal` with PERF-052.
- **PERF-026 (food day), client side:** PERF-049. The day is 48 KB, of which the food list is most; moving the list to its own key with an hour's freshness makes the day's answer about 10 KB (estimated from the shape) and the double copy on the phone cheap.
- **PERF-027 (badge check), the cause of the repeats.** The effect in `lib/badges.ts:61-66` depends on the whole answer of `/nutrition/profile`. Reading that profile writes it (PERF-013), so `updatedAt` differs each time (measured: two reads a second apart differ only there), SWR sees new data, and the check runs again: 8 checks in the journey, 112 operations, in screens that have nothing to do with badges. *Fix:* depend on `data?.profile.dayStartHour`, and remember the day of the last check per account in `localStorage`.
- **PERF-041 (preflights), decision.** A cold start asks for 18 different addresses, opening a tab 1–6 new ones. **Keep `fetch`; do not move reads to Capacitor's native HTTP now.** It would save one round trip (about 73 ms) per new address, all in parallel, but passes every answer through the bridge as text, cannot be cancelled (PERF-054 needs that) and gives the app a second network path to test. With 8 requests (PERF-025), no per-post and per-exercise addresses (PERF-020, PERF-050), what is left is one round trip per step. Look again if it still shows after that.
- **PERF-043 (own portal every 30 s), confirmed.** Nothing on it needs the timer (PERF-053). An idle minute on the portal: 14 requests, 300 operations, of which the portal's own reads are 122. `/social/profiles/:id` and the diary use the same hook and get the same change. Their first cause may be PERF-046.
- **The website through Vercel (133 ms against 73 ms), decision: keep it.** A direct call would need an API address under `lifeportal.one` for the session cookie, and each new address a preflight of its own, about what it saves. PERF-056 is the part worth fixing.

### Remaining modules (part 4: training, food, posts, messages, social, pages and what hangs on them)

Measured on the seeded account with `sweep.mjs` (reads) and `sweep-writes.mjs` (saves), and on small
accounts through the traced integration suite. The cause behind many of the counts below is an earlier finding
(PERF-002 on every save, PERF-017 on every author); only what is new is listed.

#### PERF-060 Every notification rebuilds the receiver's whole Activity, and marks their messages "Delivered" (a bug people see)

**Fixed (LP-376, 2026-12-12).** The cost too: a push reuses the receiver's Activity count for up to a minute, and `notify()` drops it when something new is in it.

**The "Delivered" bug is fixed (LP-367, 2026-12-12): the first step of the fix below. The cost, step 2, is still open.**

- **Where:** `apps/api/src/notifications/notifications.service.ts:455` (`sendToDevices` → `badgeCount`), `:585-591` (`badgeCount` → `activityCount` and every badge source), `apps/api/src/messages/messages.service.ts:210` (the badge source is `unreadCount`), `:1128-1129` (`unreadCount` → `markDelivered`).
- **Evidence (measured, local, push switched on with a test key and a device that refuses the connection):** after the answer, a message costs 32 more operations, a comment 29, a like 25. About 20 of them compute the number on the app icon. The earlier counts (17 for a message, 24 for a like) were taken with push off, so production pays about twice what part 1 says. In the same trace the push **failed**, and `conversations.updateOne` from `markDelivered` still ran.
- **Impact:** (1) cost: one per receiver, so a message in a group of 10 with push on is about 9 × 30 operations (estimated from the direct chat), nearly 3 seconds of M0's whole allowance. (2) **Bug:** any notification sent to someone (a like is enough) makes the server set `deliveredAt` on their chats, so the sender sees "Delivered" while the phone is off. `docs/modules/messages.md` says it means the phone has the message. **Any hardware.**
- **Fix:** (1) the badge source asks a quiet count: split `unreadCount` into `countUnread(userId)`, with no side effect, used by the badge source, and the route's `unreadCount`, which also calls `markDelivered`. `onDelivered` keeps marking after a push is accepted. (2) Keep each receiver's Activity count in memory for 60 s (`Map<userId, {count, at}>`, at most 5,000), cleared for the receiver by `notify()` for every type except `message`, and by `markSeen`. A message does not change Activity, so a conversation computes it once a minute and not per message. (3) With PERF-022 step 1 and PERF-002's policy cache, a message's push is about 12 operations (estimated).
- **Invariants:** the icon's number may be up to 60 s old when something other than a notification changes it (a block, a deleted post); the app corrects it on opening. `notify()` is never awaited and never throws. "Delivered" moves only on the three events the module doc names.
- **Test:** integration (`android-push`): a like sent to B leaves `deliveredAt` unset on A's chat with B; a failed push leaves it unset; an accepted one sets it. Unit: two messages in a row call the Activity sources once.
- **Effort / priority:** S / P0 (the bug), P1 (the count).

#### PERF-061 Each message received also refetches the bell and the friend requests

**Fixed (LP-376, 2026-12-12).** A message publishes only `chat`; an `activity` event says whether it is about friends, a post or neither, and the app adds up the icon's number itself.

- **Where:** `apps/api/src/notifications/notifications.service.ts:314` (`notify` publishes `{type: 'activity'}` for every type, `message` included); `apps/web/src/components/app-shell.tsx:161-167` (on `activity`: every `/notifications*` read, `/social/requests*`, and the counts and comments of posts on screen).
- **Evidence:** code path (verified by reading both ends); the reads it starts are measured: `activity/unseen` 38, `requests/count` 11, `notifications/config` 1. The chat itself is refreshed by the separate `chat` event.
- **Impact:** 3 requests and about 50 operations for each message that arrives while the app is open, for a bell that does not count messages. A conversation of 20 messages is 1,000 operations on the receiver's side. It also undoes part of what the live connection saves (PERF-053). **Any hardware.**
- **Fix:** in `notify()`, publish `activity` only when the type is shown in Activity, that is not for `message`. The one thing on that answer a message does change is the app icon's number: let the client set it as the bell's count plus `/messages/unread`, which the `chat` event already refreshes, instead of the server's `badge`. On the client, split the branch: `activity` re-reads `/notifications/activity*` only (not `config`, which never changes while the app runs), and `/social/requests` only for a friend event: add `kind?: 'friend' | 'post'` to the live event, absent means both.
- **Invariants:** a new like, comment or request still moves the bell at once (LP-156); an old client that gets the event without `kind` behaves as today.
- **Test:** `live.integration.ts`: a message publishes `chat` and no `activity` to the receiver; a like publishes `activity`.
- **Effort / priority:** S / P1.

#### PERF-062 The badge check scores every finished challenge of everybody in it, again, on each app open

**Fixed (LP-378, 2026-12-12).** Nothing is scored while too few challenges have ended for the next badge; a challenge is scored with one read of each kind for everybody; settled outcomes are kept in memory for an hour.

- **Where:** `apps/api/src/challenges/challenges.module.ts:307-322` (`badgeDays`: up to 200 challenges, one after another, each with one `facts()` per participant), `:329-339` (`facts`), `apps/api/src/nutrition/nutrition.service.ts:865-898` (`challengeDays`: entries, then profile, weigh-ins and plans), called from `apps/api/src/badges/badges.service.ts:168`.
- **Evidence (measured, local):** `POST /badges/check` is 14 operations with no finished challenge and 79 with ten finished ones of five people. Four of the five had logged nothing; each person who logs food adds 3 more operations per food challenge. The same work runs for `GET /badges/me`.
- **Impact:** on every cold start and, until PERF-027's client fix, several times in a session. It stops only when somebody has finished 25 challenges and won 10. A person in a lively group has that cost for ever: 50 challenges of 10 people is over 500 operations per app open (estimated). **Any hardware.**
- **Fix:** (1) `check` needs only new awards: if the number of ended challenges is below the next tier not yet earned, for both badges, skip the scoring (somebody with 6 finished challenges has nothing to win before the tenth). `mine` still scores, for the progress shown. (2) Score a challenge with one query for all participants: `challengeDays(userIds, from, to)` with `userId: {$in}`, and the same for `workoutsPerDay`. (3) Keep the outcome of a challenge that ended more than two days ago in memory for an hour (`Map<challengeId, outcome>`, like the `cards` map already there). Ten challenges: 79 → 15 when skipped, about 25 when something must be scored (estimated).
- **Invariants:** principle 3: nothing is stored, a memory copy that expires is not persistence; a day corrected after the end may take an hour to count; awards are never revoked (CLAUDE.md), so a late correction can only add one.
- **Test:** `challenges` unit: with 3 ended challenges and tier 1 earned, `facts` is not called; growth check: the same count with 2 and 10 participants.
- **Effort / priority:** M / P1, after PERF-027 step 1.

#### PERF-063 The comments of a post ask about each person separately, every 15 seconds

**Fixed (LP-373, 2026-12-12).** 13 operations for a page of comments (70 before), the same with 3 people or 8.

- **Where:** `apps/api/src/posts/post-engagement.service.ts:399-427` (`list`: the newest replies of each comment are their own query, `:417`; then `visibleTo` is awaited once per comment, in order, `:424`), `:373-390` (`visibleTo`: `graph.between` per row, `:385`), `:352-371` (`commentDto`: `postAuthor` per row, `:357`); the same in `replies` (`:441`) and `thread` (`:515`, `:527`).
- **Evidence (measured, local):** 70 operations and 30 ms of CPU for 10 comments with one reply each, all by two people; 22 for 4 comments. One comment's page (`GET …/comments/:commentId`) is 13.
- **Impact:** polled every 15 s while a post is open (PERF-053): 280 operations a minute for one reader, nearly three seconds of M0's allowance. Grows with the comments shown, up to the page size. **Any hardware.**
- **Fix:** load once, then build. `blockedUserIds(userId)` is already read in `list` and answers what every `between()` asks: pass it to `visibleTo` and drop the per-row read. Authors: `social.authors([...ids])` in one read, used by the likers list already. Newest replies: one aggregation (`$match {postId, parentId: {$in}, deleted: false}`, `$sort {parentId: 1, _id: -1}`, `$group` with `$firstN` of `REPLIES_FIRST`). Then run `visibleTo` once for all comments and replies together. Expected: about 12 whatever the number of comments.
- **Invariants:** someone blocked either way is never shown nor counted (LP-235); "Former member" when the profile is gone; a page's `byPerson` mark stays. **Privacy-sensitive:** the blocked rule moves from one check per row to one set; keep the block test and add one for a reply inside someone else's comment.
- **Test:** `replies.integration.ts` and `comment-likes.integration.ts` stay green; growth check: the same count with 2 and 10 comments.
- **Effort / priority:** S / P1.

#### PERF-064 Post search reads its authors one by one, some twice, and a rare word walks every public post

**Fixed (LP-373, 2026-12-12).** step 1 (authors together). Step 2, the word index, waits until the numbers ask for it.

- **Where:** `apps/api/src/posts/posts.service.ts:709-737` (`search`: one `RegExp` over nine fields, joined by `$or`), `:742-817` (`scanPublic`; the parallel `readable()` calls at `:787` share an `AuthorFactsCache` that is still empty when they start, so an author with two posts in the batch is read twice), `:801` (`dto` awaited one post at a time).
- **Evidence (measured, local):** 53 operations for a one-letter search, 81 for a filter that keeps reading; 7 when nothing matches. On 20,000 copied public posts a word that nobody used examined all 20,000 documents in 167 ms inside Mongo (measured, local; temporary database, removed).
- **Impact:** on every search, for each word typed after the client's delay. The reading of authors matters **on any hardware** now; the walk is harmless at today's few hundred posts and a second or more on a small shared database at 20,000 (estimated: M0's CPU is far below a laptop's). PERF-037's index removes the sort, not the walk.
- **Fix:** (1) Authors as in PERF-017: facts for the batch's distinct authors in one go (`access.forUsers`, one connections read, one profiles read), before the rows are checked; if that waits, put the *promise* in the cache, not the value, which alone removes the double reads. (2) The words, when there are more than about 5,000 public posts: a `searchText` array on the post, written by create and update from the same nine fields, lower case, split into words, with the index `{audience: 1, searchText: 1, createdAt: -1}`; match the start of a word (`^term`). It finds "chicken" from "chick", not from "icken".
- **Invariants:** every row still passes `readable()`; held and link-only posts never appear; step 2 changes what a search finds, which is a product decision, and adds a derived field: needs a `docs/DECISIONS.md` entry.
- **Test:** `post-search.integration.ts`; growth check on distinct authors.
- **Effort / priority:** S (step 1, with PERF-017) / P1; M (step 2) / P3, when the numbers ask for it.

#### PERF-065 The workout summary reads each exercise's history again, and all weigh-ins once per exercise

**Fixed (LP-374, 2026-12-12).** the recap uses the progress and weigh-ins already read: 12 commands.

- **Where:** `apps/api/src/training/recap.service.ts:25-45` (`sessions.detail`, then `ranks.aroundSession` per exercise), `apps/api/src/training/rank.service.ts:155-206` (`aroundSession` → catalogue row, profile, `load`: sets, exercises, sessions, `weighInsUpTo`), `apps/api/src/training/level.service.ts:36-43`.
- **Evidence (measured, local):** `GET /training/sessions/:id/recap` is 52 operations and 34 ms of CPU for a five-exercise workout, for 534 bytes; 20 for one exercise. The detail alone is 24. That makes it the most expensive read in Training, twice the open workout.
- **Impact:** shown after every finish (27 more operations), again each time an old workout is opened, and again after each save while it is on screen, because it is a `/training*` key (PERF-011). Grows with the number of exercises and with the account's history. **Any hardware.**
- **Fix:** `aroundSession(userId, exercises[], session, loaded)`: take the `ExerciseProgress` map the detail has just loaded (sets, sessions and weigh-ins of exactly these exercises), read the catalogue rows with one `$in` and the profile once. `sessions.detail` must hand the map over: give the service an internal `detailWithProgress()` returning both. `previousSets` is not needed by a summary: skip it (PERF-005). Expected: 52 → about 12, and no growth with exercises. On the client, read it once per finished workout: `{ revalidateIfStale: false }`, refetched only after an edit of that workout.
- **Invariants:** issue #25: only sessions finished by then count, a later workout on the same day is left out, imported ones never count (`NOT_IMPORTED`); the benchmark is the one of that day. `ExerciseProgress` includes imported sets: filter them where the rank needs it. Ranks are computed on the server only (spec 028).
- **Test:** `rank.service.spec.ts`: the same before and after from the loaded map as from the queries, with an imported session and two workouts on one day; budget ≤ 14.
- **Effort / priority:** M / P1.

#### PERF-066 Pausing a workout answers with the whole workout, and nobody reads it

**Fixed (LP-374, 2026-12-12).** answers only what changed.

- **Where:** `apps/api/src/training/sessions.service.ts:387-403` (`pause`, `resume` end in `this.detail`), `:311-340` (`update`: note or day). Client: `apps/web/src/lib/training-offline.ts:598`, `:603` (through the outbox; `:60` refetches everything and ignores the body).
- **Evidence (measured, local):** pause 29 operations, 8.4 KB, 32 ms of CPU; resume 29; a note 26. The write itself is 3. With a key the 8 KB are also stored in the idempotency collection.
- **Impact:** two per pause, then the refetches of PERF-011 on top. **Any hardware.**
- **Fix:** the controller answers with what changed: `{ id, version, pauses }` for pause and resume, `{ id, version, day, notes }` for an edit. The service keeps `detail` for its other callers (the coach tools) as a separate call. A conflict (409 `STALE_EDIT`) must still carry the full `current`: that path stays. Expected: 29 → 5.
- **Invariants:** specs 028 and 030: repeated pause or resume changes nothing and succeeds; a build of the app already on a phone ignores the body too (checked: no caller reads it), so nothing breaks before an update.
- **Test:** `workout-pause.integration.ts` reads the workout with a GET after each call; budget ≤ 6.
- **Effort / priority:** S / P1.

#### PERF-067 Showing the name of a food counts the whole diary

**Fixed (LP-378, 2026-12-12).** `foodsById()` and `ownFood()`: meal plans 9 → 4 operations, cheat 11 → 7, no diary read for either's names.

- **Where:** `apps/api/src/nutrition/nutrition.service.ts:219-266` (`listFoods` always adds `usageByFood`), `:268-291` (an aggregation over every meal entry of the account). Callers that use only names and facts: `:1321` (`listSavedMeals`), `:1542` (`cheatInfo`), `apps/api/src/nutrition/meal-plans.ts:227` (`library`, beside `listSavedMeals`, so twice), and one food by id: `apps/api/src/ai/coach-edits.ts:150`, `:184`, `:332`.
- **Evidence (measured, local, 1,080 entries):** `GET /nutrition/meal-plans` runs the food list and the count twice (9 operations); creating a plan four times (15), logging a plan's day 15; `GET /nutrition/cheat` 11 operations for 124 bytes, `GET /nutrition/meals` 6. The count scans every entry the person ever logged.
- **Impact:** grows with the diary: about 3,300 rows per call after a year. CPU in Mongo and in Node. **Any hardware.**
- **Fix:** `foodsById(userId, ids?)`: the same `foods.find`, no count, no signed photo links unless asked, `lean()`. Use it in the five places above; `library` passes its map to `listSavedMeals(userId, foods)`. `listFoods` with the count stays for the food list itself (PERF-026 covers that one). Expected: meal plans 9 → 6, create 15 → 8, no diary scans.
- **Invariants:** an archived food still shows its name and "missing"; a food's storage key never leaves the API.
- **Test:** `meal-plans.integration.ts`; growth check is not a count but the plan: no `meal_entries` command in `GET /nutrition/meal-plans`.
- **Effort / priority:** S / P2.

#### PERF-068 Batches are saved one row at a time

**Fixed (LP-379, 2026-12-12).** views, feed events, Health hours and other workouts are one write each; the app sends views every 15 s.

- **Where:** `apps/api/src/posts/page-insights.service.ts:93-110` (views: an insert and an update per post), `apps/api/src/posts/feed-metrics.service.ts:140` and `:199-201` (an upsert per event, an `exists` per like, comment or repost), `apps/api/src/training/external-workouts.ts:80-89` (an upsert per workout), `apps/api/src/nutrition/health.service.ts:207` (an update per day), `apps/api/src/training/workout-import.ts:84-137` (per workout: a check, a session, then per exercise a row and its sets).
- **Evidence:** measured, local: `POST /posts/views` with 10 posts, 6 of them by pages, is 12 operations when all were counted before and up to 18 the first time (6 + 2 per new view, from the code). The rest from the code.
- **Impact:** views are the one that matters: sent 2 s after a new post is seen, all the way down the feed. Feed measurement runs every 15 s while it is switched on. The others are rare: the first Health sync (90 days is 90 updates in a row), a file import. **Any hardware.**
- **Fix:** views: `insertMany(keys, {ordered: false})`, take the duplicate errors as "already counted", then one `bulkWrite` of `$inc`. Events the same way. Health and other workouts: one `bulkWrite`. On the client, send views every 15 s or when the page hides, not 2 s after each post. Import: leave it, it is done once; `insertMany` for the exercises if it is ever touched.
- **Invariants:** a view counts once per person, post and day (the unique key decides, as now); no viewer is stored; health hours sent again replace themselves.
- **Test:** `page-insights.integration.ts`: the same posts twice count once; budget ≤ 8 for 10 posts.
- **Effort / priority:** S / P2.

#### PERF-069 People lists read one connection per person

**Fixed (LP-373, 2026-12-12).** likers 12 operations, people search 4, whatever the number of people.

- **Where:** `apps/api/src/posts/post-engagement.service.ts:292` (`likers`: `between()` per liker, up to 50), `:279` (the whole post with its signed photos, for `isOwner`); `apps/api/src/social/social.module.ts:712-719` (`search`: access and connection per person, then `person()` with a signed photo).
- **Evidence (measured, local):** likers 22 operations for 12 people, so about 60 for a full page of 50 (estimated); people search 9 for one result, about 3 more per person (from the code), for each pause in typing and every 30 s while open (PERF-053).
- **Impact:** small today. **Any hardware.**
- **Fix:** `graph.betweenMany(userId, ids)`: one `find({pair: {$in}})` returning a map. Use it here, in PERF-017 and in PERF-024. `likers` reads only the owner's id with `assertReadable`. Search uses `access.forUsers`. Expected: likers about 10, search about 8, whatever the number.
- **Invariants:** a blocked person is never named; likers hides who is not discoverable unless the viewer owns the post.
- **Test:** `post-likers.integration.ts`; growth check with 2 and 12 likers.
- **Effort / priority:** S / P2, with PERF-017.

#### PERF-070 Three answers have no upper limit

**Fixed (LP-378, 2026-12-12).** Entries: 31 days unless asked, at most 92. Insights count the newest 1,000 posts.

- **Where:** `apps/api/src/nutrition/nutrition.module.ts:194-202` → `nutrition.service.ts:1133-1150` (`GET /nutrition/entries`: no day, or a range of any length); `apps/api/src/posts/page-insights.service.ts:129`, `:139-141` (the ids of every post the page ever made, sent back in three `$in` filters); `GET /nutrition/weigh-ins` (PERF-014).
- **Evidence (measured, local):** `GET /nutrition/entries` over 120 days is 506 KB and 39 ms of CPU. No screen asks for a range today (searched in the web app and both native projects), so it is a door left open, not a cost.
- **Impact:** one careless client, or someone with a valid sign-in, can ask for years at a time. On 0.15 CPU a year is seconds for everyone else. **Free tier** mostly.
- **Fix:** entries: with neither `day` nor `from`, the last 31 days; a range over 92 days is a 400. Insights: use the newest 1,000 posts for the three counts of the last 30 days instead of all of them.
- **Invariants:** a page with more than 1,000 posts misses new likes on its oldest ones, so say so in `docs/modules/pages.md`; check `docs/runbooks/` and the connector's tools before refusing a range: `mcp` reads days one by one (`get_nutrition_day`).
- **Test:** integration: a two-year range is refused, a month is not.
- **Effort / priority:** S / P3.

#### PERF-071 Opening the food camera asks for the plan three times

**Fixed (LP-378, 2026-12-12).** 13 → 7 operations; the plan and the month's usage are read once per GET, afresh for a guess.

- **Where:** `apps/api/src/nutrition/meal-guess.ts:509-511` (`usageMe`, then `grant`), `apps/api/src/ai/ai-core.ts:571`, `:793-817`, `:878`, `:1048` (each reads `entitlements` and `ai_usage` itself).
- **Evidence (measured, local):** `GET /nutrition/meal-guess` is 13 operations for 69 bytes: the plan is read three times and the usage three times.
- **Impact:** each opening of the camera, the food form and the leftovers sheet. **Any hardware**, small.
- **Fix:** put `facts(userId)` and the month's usage read through `perRequest` (`common/request-memo.ts`), as the access check already is (it applies to GET only, so a guess itself still reads fresh). Expected: 13 → 8.
- **Invariants:** an allowance is checked again, uncached, when the guess is made (spec 053).
- **Test:** `meal-guess.integration.ts`; budget ≤ 9.
- **Effort / priority:** S / P3.

#### PERF-072 A visitor without an account can make the server build somebody's whole dashboard, as often as they like

**Fixed (LP-375, 2026-12-12).** The widgets of an open portal are kept for a minute per portal and day, and every sharing choice is checked on every visit. Measured: 10 commands for the first visitor, 5 for the next (65 to 89 before). One address may make 60 visits a minute. The other two open reads have no limit by address: our own web server asks for them.

- **Where:** `apps/api/src/posts/posts.module.ts:429-435` (`GET /public/portals/:username`, `@Public()`), `apps/api/src/social/social.module.ts:460` (`publicPortal` → `shared.forViewer`), `apps/api/src/social/shared-widgets.service.ts:62` (→ the owner's dashboard cards, money included, then filtered); nothing in front of it limits requests (the limits in `auth/security` are for signing in). Called once per visit by `components/public-portal.tsx:30`.
- **Evidence (measured, integration suite, a small account with several modules public):** 65 to 89 operations and 1 to 1.7 KB in 16 answers; 10 operations for an account that shares nothing with everyone.
- **Impact:** at 5 to 9 ms of CPU per operation and 15 ms in every 100 (PERF-031), one such visit holds the production server for about 2 to 5 seconds (estimated). A shared link that does well, a crawler, or one person holding "reload" is enough to stop the app for all signed-in people. **Free tier** first; on any hardware it is the dearest thing a stranger can ask for.
- **Fix:** (1) keep the answer in memory for 60 s per username and day (at most 500 usernames), with one shared promise while it is being built, so a hundred visitors cost one build. (2) PERF-012 makes the build itself small: only the modules set to public, without the dashboard. (3) A per-address limit on the three `@Public()` reads (30 a minute), reusing `auth/security`'s counter, or the rule in front of the API at Cloudflare if the plan has it.
- **Invariants:** **privacy-sensitive:** making a module or the portal private must show at once, so a change of sharing, of `discoverable`, a suspension and a deletion clear the copy; the answer stays `no-store` in browsers and proxies; no new field.
- **Test:** `public-portal` integration: two reads build once; switching a module to private is seen by the next read.
- **Effort / priority:** S / P1.

#### PERF-073 "Is this workout open?" loads the whole workout

**Fixed (LP-374, 2026-12-12).** `assertOpen()`: one `exists`.

- **Where:** `apps/api/src/training/live-workout.ts:81` (the lock-screen key) and `:93` (each set logged on the lock screen: `sessions.detail` before `addSet`), `apps/api/src/ai/coach-training.ts:389`.
- **Evidence (measured, local):** `POST /training/live-workout/key` is 24 operations and 21 ms of CPU for 117 bytes. A lock-screen set is 16 in an almost empty workout (measured, suite) and about 24 + 13 in a full one (from the code), three times what the phone's own set should cost (PERF-005).
- **Impact:** every workout on an iPhone with the lock-screen card, once per start and once per set logged there. **Any hardware.**
- **Fix:** `sessions.assertOpen(userId, sessionId)`: one `findOne({_id, userId, status: 'open'}).select('_id').lean()`. Expected: key 24 → 4, set 37 → 14, and 9 with PERF-005.
- **Invariants:** somebody else's workout and a finished one answer 404 as now; `addSet` keeps its own checks and `requestId`.
- **Test:** `live-workout.integration.ts`; budget ≤ 5 for the key.
- **Effort / priority:** S / P1.

#### Part 4 notes on earlier findings

- **PERF-002 (access check), the weight of it in saves.** A repost is 23 operations and undoing one 27, "not interested" and "hide this person" 18, a comment 19, a like on a comment 19, a post's edit 20. In each, 10 to 16 are the same two reads, repeated per module and per account, because a save shares nothing. Step (b) of PERF-002 (share the caller's access in saves too) is worth as much as any single finding here.
- **PERF-007 (workout start):** 38 here. `addExercise`, `swap` and `reorder` are 9, 11 and 6: fine.
- **PERF-012 (portals):** somebody else's portal is the same work: 53 operations, 105 ms of CPU and 6.7 KB for a friend who may see everything (measured, local), 10 when nothing is shared, 65 to 89 for a stranger looking at a portal with public modules (PERF-072). Its budget is the same as your own portal's. The food diary adds 8 or more.
- **PERF-021 (like) and the counts of part 1 and part 3 for messages, likes and comments** leave out what PERF-060 found. The target of PERF-021 stands for the answer; the work after it is PERF-060's.
- **PERF-022 (the bell), step 2, decided: do not write a count per source.** `groupActivity` merges "Ana and 2 others liked", and a count made in Mongo would have to group the same way in eight places. Step 1, PERF-060's memory copy and PERF-061 take away most of the calls instead. `POST /notifications/activity/seen` is the same double build (49 operations): after marking seen the answer is known, so return `{count: 0, badge: unread}` and skip the Activity read altogether: 49 → about 12.
- **PERF-023 (unread):** `markDelivered` runs after the answer, one conversation at a time, so its operations are in no request's count; PERF-060 shows a third way into it.
- **PERF-037 (indexes):** confirmed on 20,000 posts: the plain "newest public posts" query, with no words at all, reads all 20,000 to return 25 (96 ms inside Mongo, measured, local). It is the query under Explore, search and For You: do this index first.

### Money, the AI coach, accounts, admin, and what runs without a request (part 5)

Measured on the seeded account with `sweep-rest.mjs` (a year of payments added: 1,825), on a throwaway
database of 10,028 accounts and 1.5 million meals (`fill-accounts.mjs`), in a browser with the website served
as in production (`cookie-start.mjs`), and in two days of production's own log.

#### PERF-074 One sign-in stops the whole server for everybody

**Fixed (LP-379, 2026-12-12).** (1) and (2). The cost stays 12: lowering it is the owner's decision (docs/DECISIONS.md).

- **Where:** `bcryptjs` (a JavaScript copy of bcrypt) with cost 12: `apps/api/src/auth/auth.service.ts:37` (the cost), `:49`, `:116`, `:141`, `:254`, `:341`, `:346`, `:349`, `:367`, `apps/api/src/auth/password-reset.service.ts:76`, `apps/api/src/account/account.service.ts:323`. The same hash guards the phone's bank-message token: `apps/api/src/spending/ingest-token.service.ts:63` and `:99`.
- **Evidence:** production (log, 2026-12-11 and 12): all nine sign-ins took **2.2 to 2.7 s**, a wrong password too, and both sign-ups 2.6 and 2.7 s. Measured locally: one password check is 286 ms of CPU on the main thread, in pieces of about 100 ms. Another request normally takes 0.7 ms; during one sign-in it waits up to 203 ms, during five up to 505 ms. Changing a password hashes three times: 918 ms. Every bank message costs the same for its token: about 285 of the 290 ms of CPU of the route (7 operations).
- **Impact:** every person in the app waits about two seconds behind each sign-in, sign-up or password change in production. The limit of 30 sign-ins per address in 15 minutes still allows about 70 seconds of a frozen server (estimated: 30 × 2.3 s), so wrong passwords alone can slow the app for everyone. **Any hardware:** on one whole core it is still 0.3 to 0.5 s of nothing else.
- **Fix:** (1) use a native bcrypt that works on another thread (`@node-rs/bcrypt`, or `bcrypt`); it reads the stored `$2b$12$` hashes, so nobody signs in again. All imports go through one `common/password-hash.ts`. Check that Render's build installs the ready-made binary. (2) The bank-message token is 32 random bytes, not a password: store SHA-256 and compare with `timingSafeEqual`, as `auth_sessions` does. Old tokens: on the first correct use, replace the old hash. (3) Optional, a security decision for `docs/DECISIONS.md`: cost 12 → 10, re-hashed at the next sign-in. It takes CPU from 286 to 71 ms (measured, with bcryptjs).
- **Invariants:** an unknown email costs the same as a wrong password (`:43-49`); the 72-byte rule; all rate limits; hashes stay readable both ways, so the change can be rolled back.
- **Test:** unit: a hash made by `bcryptjs` passes and the new one's hash passes in `bcryptjs`. A test that starts five checks and asserts that a 10 ms timer is never more than 50 ms late. Integration: an old bank token works and its row then holds the new hash.
- **Effort / priority:** S / **P0**. Security review.

#### PERF-075 The Numbers and Growth pages would stop the server at 10,000 accounts

**Fixed (LP-379, 2026-12-12).** part (1), one report at a time, kept five minutes. Part (2), the days people were active as rows of their own, is for before about 2,000 accounts.

- **Where:** `apps/api/src/usage/usage.module.ts:208` (`pairs`), `:250` (`rowsPerDay`), `:282-286`, `apps/api/src/analytics/analytics.module.ts:54-66`.
- **Evidence (measured, local, 10,028 accounts, 90 days):**

  | | Time | CPU | Memory, from about 320 MB |
  |---|---|---|---|
  | `GET /usage?range=30` | 5.1–7.5 s | 4.2 s | 1,357 MB |
  | `GET /usage?range=90` | 13.6 s | — | — |
  | `GET /usage/analytics`, 30 days | 6–21.7 s | 4.6 s | 1,256 MB |
  | `GET /usage/analytics`, 90 days | 10.7 s | — | — |

  Every other request waits up to 1.9 s. Mongo returns one row per person, per day, per kind of activity; the server makes an object of each and counts them in JavaScript. Growth always reads the period before and 37 days more, and allows 400 days. The date filters have no index: all 1.5 million meals are read (658 ms), all 600,000 likes (197 ms).
- **Impact:** production has 512 MB, so opening the page would kill the process for everybody (estimated from the local memory). Today, with few accounts: 23 operations and 14 ms. It grows with accounts × days. **Any hardware.**
- **Fix:** (1) now: one run at a time, the answer kept for 5 minutes per range, the range limited to 90 days. (2) Before about 2,000 accounts: one collection `usage_days` with a row per account and day and the kinds they used (`kinds: ['food', 'training']`), written once a night for yesterday with `$merge`, today read live. At most one small row per person a day, and the curves come from `$group` in Mongo. This stores a derived value (principle 3), so it needs a `docs/DECISIONS.md` entry, like `sync_health_daily`, and a line in `ACCOUNT_PLAN`. (3) The page's counts then stay in Mongo; only retention needs rows per person.
- **Invariants:** counts only, never an id or content in the answer; pages and the team stay out where they are out now; the same numbers as before.
- **Test:** the existing usage and analytics tests against both ways; a script test on `fill-accounts.mjs` with 10,000 accounts: under 1 s and under 100 MB more.
- **Effort / priority:** S for (1), M for (2) / P1 for (1), P2 for (2).

#### PERF-076 Opening the website sends its first 17 requests twice

**Fixed (LP-377, 2026-12-12).** The session is renewed first. Measured with `cookie-start.mjs`: 5 requests and none refused (36 and 17 before).

- **Where:** `apps/web/src/lib/api.ts:274-307` (a request without a valid token goes out, is refused, and only then the session is renewed), `:46` (`memoryAccess`: on the website the token lives only in memory, so every page load starts without one).
- **Evidence (measured, local, the website as production serves it, 130 ms per request):** 36 requests on Home, of which 17 are refused (401), then one renewal, then the same 17 again. The first useful answer comes after 620–680 ms, and the renewal was asked for only at 182–237 ms. Three loads in a row gave the same counts. Production's log shows renewals of 0.4 to 2.9 s, one per page load. The apps do the same whenever they were closed for more than 15 minutes, the token's life (from the code: nothing reads `exp`). Part 3's 19 requests were measured with the token in storage, so they leave this out.
- **Impact:** one round trip more before anything appears (about 130 ms on the website, plus the wait behind 17 refusals, which cost 0.5 ms of CPU each locally and no database). Every open. **Any hardware.**
- **Fix:** in `request()`, before sending, when the call is not anonymous and the token is missing or ends within 30 s: wait for the shared `refreshPromise`, then send. The existing 401 path stays for everything else. The clock: compare `exp - iat` with the time since the token was received, never with the phone's own clock. Expected: 36 → 19 requests, first answer one round trip sooner.
- **Invariants:** exactly one renewal at a time, in all tabs (the Web Lock); no session and no hint → no renewal; offline never signs anybody out; a refused renewal ends the session as now; the renewal token stays in the `HttpOnly` cookie.
- **Test:** `api-cookie.spec.ts`: no token and a session hint → the first request is the renewal and nothing is refused; six calls at once → one renewal. `cookie-start.mjs`: 0 refused.
- **Effort / priority:** S / P1. Security-sensitive file: review.

#### PERF-077 The everyday-foods job never finishes, and undoes the admin's corrections every hour (a bug)

**Fixed (LP-370, 2026-12-12), with one change from the fix below:** corrections are remembered per field (`byHand`), so one also wins when it clears a name.

- **Where:** `apps/api/src/nutrition/world-foods.ts:512-520` (when it runs again), `:540-590` (`applyEveryday`), `:561` (writes name, "checked" and words every time), `:562` (the photo).
- **Evidence:** production's log has the same line every hour from 2026-12-10 12:00 to 2026-12-12 09:00: "108 named, 92 with a photo, 1 not found yet". It can never end: it waits until every food has a photo, but 16 of the 109 in the list have none to fetch, and one has no match. Each run reads by a name pattern that no index serves: it walks the basic foods until it finds the name, 109 times (749 ms for 7,800 rows, measured, local), then makes 108 saves. It ran for 2 to 44 s in production.
- **Impact:** (1) **Bug:** the admin's correction of one of these foods (`curate()`, `:437-466`: its name, its photo, or taking "checked" away) is replaced by the list's version within the hour, as long as the job never ends (from the code). (2) About 220 operations and some 400,000 rows read every hour for nothing (rows estimated: half the list per name). **Any hardware.**
- **Fix:** (1) run again only for foods that are missing or whose photo can still come (`food.photo && !row.image`), and stop after three runs without progress. (2) Never write over a person's correction: set the name and "checked" only when the row has no `curatedName`, and the photo only when the row has none. (3) One read for all: `{source: 'usda', name: {$in: [...]}}` after normalising, or by `words`, and save only what changed.
- **Invariants:** a new food in the list still arrives after a deploy or the admin's button; a photo refused today is tried again; the credit stays beside its photo.
- **Test:** `world-foods.integration.ts`: correct a name, run the job, the correction stays; a second run writes nothing and the status is `done` when only foods without a photo are left.
- **Effort / priority:** S / **P0** (it loses the admin's work).

#### PERF-078 Every start of the server asks for the same exchange rates again

**Fixed (LP-371, 2026-12-12).** Measured with the real bank: a start asks 0 times, after 37 the first time with an old archive. **Correction:** the start waited for the bank only when the archive was empty, that is on a new database; the call that ran into its limit on 2026-12-12 was the detached backfill's.

- **Where:** `apps/api/src/fx/fx.module.ts:186-211` (`onModuleInit`), `:98-122` (`backfill`).
- **Evidence (production log):** "FX backfill: 18 day(s) added" after every start, about 25 starts in 46 hours. The National Bank answers a Saturday or Sunday with Friday's rate, filed under Friday, so the weekend is never "held" and is asked for again: about 35 requests one after another, then the whole archive is written again. `onModuleInit` also **waits** for the bank when the archive is empty.
- **Impact:** CPU and network during the slowest half minute of the server (PERF-028), on every push; a first start that can wait 8 s for an outside service. **Any hardware.**
- **Fix:** (1) a day is also held when the latest point before it is at most 4 days old and the day is a weekend, or keep `askedThrough` on the archive row and ask only for later days. (2) Do not wait: `void this.fx.ensureRatesFor(today)…`; without today's rate the code already uses the last one before it.
- **Invariants:** a past figure never moves; gaps in working days are still filled; one request at a time.
- **Test:** unit, with a fake bank: a second backfill over the same range makes no request; the module starts while the bank does not answer.
- **Effort / priority:** S / P1.

#### PERF-079 The weekly look-back reads everybody's food profile every hour

**Fixed (LP-379, 2026-12-12).** all four points but (3), which would save nothing after (1).

- **Where:** `apps/api/src/ai/ai-chat.ts:444-470`.
- **Evidence (from the code):** every hour, all week, it loads every coach settings row and, for each person who said yes, `nutrition.profile()`, which writes the profile and reads all weigh-ins (PERF-013, PERF-014), only to learn the time zone. Then it finds that it is not Monday morning. The answers are written one after another inside the same loop.
- **Impact:** today a handful of rows. At 10,000 people with the coach: at least 20,000 operations every hour, over three minutes of M0's whole allowance (estimated). **Grows with users.**
- **Fix:** (1) return at once when it is Monday 8–12 nowhere on earth: that is all but about 30 hours of the week. (2) One read of `{userId, timeZone}` with `$in`, 500 at a time, instead of `profile()`. (3) Filter `reviewWeek` in the query. (4) At most 3 answers at the same time.
- **Invariants:** claimed before it is sent, so never twice; only Plus or the free week, with consent, not turned off; a provider error skips to the next week.
- **Test:** unit on "Monday morning nowhere"; integration: 50 people, a Wednesday → 0 profile reads.
- **Effort / priority:** S / P2, before the coach is advertised.

#### PERF-080 A coach answer costs about as much in "what is it doing" questions as in work

**Fixed (LP-380, 2026-12-12).** The steps come over the live connection; asked only while it is down, every 4 s. One answer reads the plan, the profiles and shared training once. A plain message is 35 operations (42), one with four lookups 57 (99 at most before).

- **Where:** `apps/web/src/components/ai-chat.tsx:1265-1280` (asks every 0.9 s), `apps/api/src/ai/ai-chat.ts:360` and `:1253` (the answer is in memory, the sign-in and module checks are not). Repeated reads in one answer: `apps/api/src/ai/ai-core.ts:571` (the plan, 3–4 times), `apps/api/src/training/summary.service.ts:57-139`, `apps/api/src/training/plans.service.ts:92-151`, `apps/api/src/training/progress.service.ts:94-113`, `apps/api/src/ai/coach-training.ts:333`, `:366`, `:479`.
- **Evidence (measured, suite; the waiting time is from the code):** one question about the steps is 3 operations. An answer of 20 to 60 s is about 20 to 60 questions: 60 to 180 operations. The message itself is 42 in the middle and 99 at most; the largest reads the training profile four times, access three times and the training summary once per tool.
- **Impact:** every message to the coach, on a server that shares 100 operations a second. **Any hardware.**
- **Fix:** (1) send the steps over the live connection (`LiveHub.publish`, a new event `coachStep`); ask only when it is not connected, at 1, 2, then every 4 s. (2) Let one answer remember what it read: `send()` runs inside the per-request memory (`requestMemo`, GET only today), so the plan, access, training profile, summary and plans are read once; a tool that writes a card clears nothing, because cards write nothing.
- **Invariants:** the steps go only to the person's own sockets and hold labels, not content; the coach never writes to the diary; tools answer errors as text.
- **Test:** `ai-chat` integration: budget ≤ 45 operations for the largest answer; web test: live → no `/ai/chat/progress`.
- **Effort / priority:** S / P2.

#### PERF-081 The money page reads the same rows up to seven times, and all payments ever

**Fixed (LP-380, 2026-12-12).** `GET /cashflow` 10 operations (35), `GET /loans` 12 for three loans (50), `/spending` 4 (14), `/spending/savings` 9 (23); the same figures, compared field by field. The list of every payment comes 14 days at a time.

- **Where:** `apps/api/src/cashflow/cashflow.module.ts:57` (the parts run side by side and share nothing), `apps/api/src/cashflow/cashflow.service.ts:81` (all payments), `:88`, `:104`, `:138`, `:169`, `:288-310`, `:331-332`, `:382`; `apps/api/src/spending/spending.service.ts:221`, `:373`, `:427-451`, `:474`, `:795`; `apps/api/src/loans/loans.service.ts:260-265`, `:312-346`, `:386` (loans one by one); `apps/api/src/fx/fx.module.ts:47` (the whole archive per question); `apps/web/src/app/cashflow/page.tsx:143-147`, `apps/web/src/components/payments-panel.tsx:186` (the list without dates).
- **Evidence (measured, local, 3 loans, a year of payments):**

  | Read | Operations | CPU | Bytes |
  |---|---|---|---|
  | `GET /cashflow` | 35 (the rates 7 times, the settings saved 5, balances, incomes and expenses 4 each, all payments 2) | 158–167 ms | 90 KB |
  | `GET /spending` | 14 | 163–180 ms | 106 KB |
  | `GET /spending/savings`, `/suggestions`, `/day` | 23, 16, 12 | 117, 113, 109 ms | — |
  | `GET /spending/payments`, no dates | 4 | 47 ms | **912 KB** |
  | `GET /loans` | 50 for three loans | 45–63 ms | 44 KB |

  The page asks for the first four at once: 88 operations and about 600 ms of CPU here, about 5 s in production (estimated, ×9).
- **Impact:** the owner and the team only: money is off for everybody else. It grows with each payment. **Any hardware.**
- **Fix:** (1) settings, rates, items, share lots, balances, incomes and expenses through the per-request memory; the rates archive also in memory until it is saved again. Expected: 35 → about 12. (2) Payments: add them up per day in Mongo for the past and read rows only for the page's month. (3) Loans: payments, plans and linked expenses once for all loans, then group: 50 → about 10. (4) The list asks for one month and loads older ones on scroll.
- **Invariants:** whole cents; each amount converted at its own day's rate, so sum per day **and currency**; balances stay computed; `loansPriority` order.
- **Test:** the existing domain tests; integration: the same answer as before on the seeded account, and budgets of 15 for `/cashflow`, 12 for `/loans`.
- **Effort / priority:** M / P3 while only the team has money, P1 before anybody else gets it.

#### PERF-082 Two timers work when nothing changed

**Fixed (LP-379, 2026-12-12).** both.

- **Where:** `apps/api/src/team/team.module.ts:581-613` (`pollRender`), `apps/api/src/live/live.ts:199-206` (`recheckSessions`).
- **Evidence (from the code):** every two minutes the board asks Render for the last 20 deploys and saves all of them, one after another, changed or not: about 22 operations, 15,000 a day. It also runs where schedules are switched off (`disableSchedules`). Every five minutes the live connection asks the database once per open connection, one after another: 1,000 people online are 1,000 reads.
- **Fix:** (1) keep the last seen state per commit in memory and save only what changed; stop polling while the newest deploy is finished and no push came (the GitHub webhook says so); honour `disableSchedules`. (2) One `find({_id: {$in}})` per 500 sessions.
- **Invariants:** a signed-out session still closes its connection within five minutes; a failed database read never closes one; the board shows a deploy within two minutes.
- **Test:** unit: two polls with the same answer → one save; 1,200 sockets → three reads.
- **Effort / priority:** S / P2.

#### PERF-083 Calls to the photo storage and to Render have no time limit

**Fixed (LP-379, 2026-12-12).** 10 s and 30 s for the photo storage, 10 s for Render.

- **Where:** `apps/api/src/storage/storage.module.ts:83`, `:94`, `:108`, `:118`, `:128`; `apps/api/src/team/team.module.ts:586` and the list of services at `:568`.
- **Evidence (from the code):** every other outside call has a limit (the AI providers 60 s, Trybe, the food databases, the National Bank). These use `fetch` alone, which waits up to five minutes for an answer.
- **Impact:** rare. When the storage hangs, saving a post, a profile photo or deleting an account hangs with it, and the phone has no limit of its own either (PERF-054). **Any hardware.**
- **Fix:** `signal: AbortSignal.timeout(10_000)` for HEAD, COPY and DELETE, 30 s for GET and PUT, 10 s for Render; a time-out answers 503 like any failed storage call.
- **Invariants:** an upload that timed out is not marked as checked; the hourly clean-up still finds what was left.
- **Test:** unit with a server that never answers.
- **Effort / priority:** S / P2.

#### Part 5 notes on earlier findings, and what is fine

- **PERF-013 (settings saved on every read):** five times in one `GET /cashflow`. Same fix.
- **PERF-025 (cold start):** PERF-076 belongs to the same change; do it first, it is small.
- **PERF-037 (indexes at 10,000 accounts):** the scans of `users` by group (5 ms), the admin's list (4 ms), pages (4 ms) and `ai_chat_settings` (3 ms) read all 10,000 rows and are rare: fine. Deleting an account: 131 to 261 operations, 135 ms of CPU, its slowest scan 15 ms (`food_posts.linkViewers`): fine, rare.
- **PERF-028 (starting the server):** add PERF-078. The other work at start (exercise catalogue, team board, AI settings) is 1 to 3 reads each.
- **PERF-071 (food camera), measured in a browser:** opening it sends 3 requests and 38 operations, of which `GET /nutrition` is 21 and 59 KB.
- **The coach's screen, measured in a browser:** five requests, about 97 operations: the coach itself is 12; the rest are the chat list (25), friends (41), unread (15) and the portal (4), as on every chat (PERF-048). An idle minute is 14 requests, all the shell's (PERF-023, PERF-053).
- **Assistants (`/mcp`):** a call that is not on a held connection builds a server with every tool, and the list of tools is 288 KB: 15–29 ms of CPU locally, about 0.2 s in production (estimated). A handful of workers: fine. If there are many, build the list once at start and keep it as text. The sign-in for assistants (OAuth, outside the route list): 1 to 4 operations per step, limited, one password check (PERF-074): fine. **Corrected and fixed (LP-380, 2026-12-13).** Production showed 1.2 to 2 s per call, not 0.2, on a server everybody shares. The tools are now described once per process and a call sets up the one tool it names: 2 to 2.6 ms of CPU locally instead of 17 to 24, with byte-identical answers.
- **AI providers, Stripe, Paddle, RevenueCat, Trybe:** all waiting is outside the database, with limits: fine.

## 5. Coverage matrix

- **API routes:** [`routes.md`](routes.md), generated by `scripts/perf/route-matrix.mjs` from the
  source and [`route-verdicts.json`](route-verdicts.json). 549 routes in 40 modules, all with a
  verdict after part 5. "from the code" in the list means read, not run. The sign-in router for assistants
  (MCP OAuth) is mounted outside Nest and not in the list: part 5 notes, fine.
- **Client request sources (part 3):** [`client-sources.md`](client-sources.md), generated by
  `scripts/perf/client-sources.mjs`: 315 reads and 299 writes in 147 files. What each main screen sends,
  measured with a workout open ("ops" are Mongo operations; "its N reads" is from the code, a dash means
  not looked at):

  | Screen | First open | Pull-to-refresh | Back after 30 s | Idle minute | Verdict |
  |---|---|---|---|---|---|
  | Home | 19 requests, 222 ops | 25, 334 | 59, 902 with 50 posts | 11, 197 | PERF-025, 020, 047, 006 |
  | Messages | 4, 64 | its 4 reads | its 4 reads | — | PERF-023, 024 |
  | A chat | 6, 95 | none (it owns its scroll) | one sync | 12, 218 | PERF-048 |
  | Search | 3, 143 | its 3 reads | its 3 reads | — | PERF-017, 052 |
  | Your portal | 6, 92 | its 6 reads | its 6 reads | 14, 300 | PERF-012, 053 |
  | A friend's portal | 4, 41 | its 4 reads | — | profile and posts every 30 s | PERF-053 |
  | A post | 3, 27 | its 3 reads | — | 12, 201 | PERF-045, 053 |
  | Food | 3, 29; as the first screen 32, 456 | its 3 reads | — | 17, about 400, when it was the first screen | PERF-046, 049, 026 |
  | Training | 14, 102; as the first screen 38, 488 | every `/training*` read | — | 12, 198 | PERF-046, 050, 011 |
  | Training: Plans, History, Exercises | 4, 33 / 3, 19 / 6, 40 | the same | — | nothing of their own | PERF-027, 052 |
  | Settings, money, boards, admin | their own reads (`client-sources.md`), from the code | the same | — | nothing, except the page assistant (60 s) and a running food import | fine: rare |

- **Timers (part 3).** Every read with an interval; all stop while the page is hidden (SWR's default, or
  their own check).

  | What | Every | With the live connection | Verdict |
  |---|---|---|---|
  | Open workout (`training-offline.ts:156`) | 10 s | 10 s | PERF-006 |
  | Own small profile, on every screen (`app-shell.tsx:133`, Home, rail, wallpaper: one shared key) | 30 s | 30 s | PERF-053 |
  | Own full portal, a profile, a food diary | 30 s | 30 s | PERF-043, 053 |
  | Friends list, people search | 30 s | 30 s | PERF-053; in a chat on a phone PERF-048 |
  | Friends feed, a portal's posts (`posts.tsx:149`), an open post | 30 s | 30 s | PERF-053 |
  | Comments of an open post | 15 s | 15 s | PERF-053 |
  | Counts of each post in view | 60 s | 60 s | PERF-020 |
  | Open chat's sync (`messages.tsx:610`) | 3 s | 10 s | keep: it is the presence signal; cheaper with PERF-023 |
  | Conversations, unread messages | 15 s | 60 s | fine; cheaper with PERF-023 |
  | Friend requests | 30 s | 5 min | fine; PERF-024 |
  | Bell | 60 s | 5 min | fine; PERF-022 |
  | `/portal` | 5 min | 5 min | fine |
  | New version check, website only (`version-guard.tsx`) | 5 min | 5 min | fine: a static answer |
  | Waiting for a payment or a coach top-up | 3 s, only then | the same | fine |
  | Outbox retry (`offline/runtime.ts:130`) | 30 s, only with something waiting | the same | fine |
  | Rest timer, workout clock | 1 s, no request | the same | fine |

- **On focus or when the app comes back (part 3):** the reads above with a timer, once each; the widgets'
  read (PERF-059); the live connection reconnects and asks for messages, the bell and requests once
  (`resync`, fine); Health import at most as often as its own throttle allows (`apple-health.tsx:54`, fine).
- **After a write (part 3):** money, boards and items: `revalidateLinked()` re-reads every key under
  eight roots, food included (`hooks.ts:191`). Owner-only and rare: fine, but it should go through
  PERF-045's `refetch`, which skips what nobody sees. Food: PERF-049. Training: PERF-011. Social: one or
  two keys (`social-offline.ts:21-29`), fine once PERF-045 is fixed.
- **Background sources (part 5; some seen by parts 1 and 4).** Everything that runs without a request. "ops"
  are Mongo operations.

  | What | When | Costs | Verdict |
  |---|---|---|---|
  | Everyday foods (`world-foods.ts:512`) | hourly | was about 220 ops, for ever; now 2 reads | PERF-077, fixed |
  | Weekly look-back (`ai-chat.ts:444`) | hourly | 2 ops or more per person with the coach | PERF-079 |
  | Render's deploys (`team.module.ts:581`) | 2 min | about 22 ops | PERF-082 |
  | Live connection: is the session still valid (`live.ts:199`) | 5 min | 1 op per connection | PERF-082 |
  | Live connection: ping (`live.ts:64`) | 30 s | none | fine |
  | Live event to people (`live.ts:157`) | per event | 1 op | fine |
  | Page assistant's planned actions (`page-assistant.ts:412`) | 1 min | 2 ops when nothing is due | fine |
  | Sales to Trybe (`trybe.ts:308`) | 2 min | 1 op when nothing waits | fine |
  | Photo check, second try (`post-moderation.service.ts:131`) | 10 min | 1 op when nothing waits | fine |
  | Challenges (`challenges.module.ts:243`) | hourly | 1 profile per participant of a running survival challenge | fine today; PERF-013 |
  | Tournaments (`tournaments.module.ts:67`) | hourly | work only when a season closes | fine |
  | Unused uploads (`media.service.ts:441`) | hourly | at most 200 files | fine |
  | Old coach and scan photos (`ai-chat.ts:601`, `meal-scans.ts:216`) | 3:00 | at most 500 each | fine |
  | Exchange rates, share prices | 6:00, 22:00 | one answer each | fine |
  | Held assistant connections (`mcp-protocol.ts:32`) | 1 min | memory only | fine |
  | Rest alarms (`rest-alarm.service.ts`) | a timer per rest | memory; one push | PERF-060 for the push |
  | At start: exchange rates | each start | was about 35 requests to the bank; now 0 or 1 | PERF-078, fixed |
  | At start: exercises, team board, AI settings | each start | 1–3 ops each | fine |
  | After the answer: a notification | per notification | 25–32 ops | PERF-060 |
  | After the answer: messages marked delivered | per read of the chats | 1 op per chat | PERF-023 |
  | After the answer: sync-health, AI usage, visits, the error log | per event | 1–4 ops | PERF-003; fine |

- **Collections and indexes:** [`collections.md`](collections.md): 133 collections, 425 indexes, each
  with a verdict (PERF-037 adds seven and replaces one, PERF-038 drops 31). Seven collections were never touched by the
  integration suite, so their indexes were only read, not exercised. There is no `populate()`, no
  transaction and no change stream in the API.
- **Guards, interceptors, middleware (part 2), in the order they run:**

  | Step | Costs per request | Verdict |
  |---|---|---|
  | `requestTiming`, with the Mongoose debug hook | about 0.04 ms per operation (measured, local) | fine |
  | `requestMemo` (GET only) | nothing | PERF-002 (b) |
  | Web proxy check, CORS, JSON body, validation | under 0.2 ms together (measured, local: `/health` is 0.22 ms in all) | PERF-041, PERF-044 |
  | `JwtAuthGuard` | 1 operation | PERF-001, PERF-044 |
  | `ActingGuard` | nothing, unless acting as a page | fine |
  | `ModuleAccessGuard` | 2 operations | PERF-002 |
  | `IdempotencyInterceptor` | 3 operations on a keyed write | PERF-003 |
  | `RecordingExceptionFilter` | only on a 5xx, not awaited | fine |
  | Answer: JSON, `ETag` | one hash of the body | PERF-042 |

## 6. Fix plan

**The app is slow because one screen asks the database 50 to 100 things where 10 to 20 would do.** The database
answers each in 3 to 7 ms; the work around each question is what takes the time. So this plan removes the
questions. It is code only: it does not wait for a bigger server or a paid database (owner, 2026-12-12), and
PERF-031 and PERF-032 are no step of it.

Seconds are estimated for today's server, one request alone: 95 operations took 5.8 s in production (measured), so
about 60 ms each. With several requests at once they are longer today, and that waiting shrinks with them.

### What the big calls become

| Call | Operations today → after | Seconds today → after | Package |
|---|---|---|---|
| For You, first page | 80–96 → 30 | 5.5 → 1.8 | 2 |
| Search (Explore) | 53 → 16 | 3.2 → 1.0 | 2 |
| Friends feed | 31 → 14 | 1.9 → 0.8 | 2 |
| Numbers under ten posts | 10 requests, 140 → 0 | 8.4 → 0 | 2 |
| Comments of a post, every 15 s | 22–70 → 10 | 1.3–4.2 → 0.6 | 2 |
| Start a workout | 41 → 16 | 2.5 (9.6 seen) → 1.0 | 3 |
| Log a set, with what follows | 107 → 20 | 6.4 → 1.2 | 3 |
| The open workout, every 10 s | 24 → 0 (8 when asked) | 1.4 → 0 | 3 |
| Finish a workout, with what follows | 193 → 50 | 11.6 → 3 | 3 |
| Your portal | 51–95 → 20 | 5.8 → 1.2 | 4 |
| Home's cards | 21 → 12 | 1.3 → 0.7 | 4 |
| The bell | 38 → 12 | 2.3 → 0.7 | 5 |
| Friends list | 65 → 9 | 3.9 → 0.5 | 5 |
| Unread messages | 15, and up to 22 after → 5 | 2.2 → 0.3 | 5 |
| **Open the app on Home** | **19 requests, 222 → 8, 70** | **13 → 4** | 1–6 |
| **Pull to refresh on Home** | **26 requests, 346 → 8, 80** | **21 → 5** | 1–6 |

### What came out (measured again on 2026-12-13, after all nine packages)

The same heavy test account and the same scripts as the first measurement. Operations are exact; seconds
still need production.

| | Operations before | After | Aimed at |
|---|---|---|---|
| **Open the app on Home** | 222 in 19 requests | **108–113 in 6** | 70 in 8 |
| **Pull to refresh on Home** | 346 in 26 requests | **69 in 4** | 80 in 8 |
| Home left alone for a minute | 173 in 10 requests | 24 in 3 | |
| For You, first page | 80–96 | 29–30 | 30 |
| Search (Explore) | 53 | 14 | 16 |
| Friends feed | 31 | 13 | 14 |
| Comments of a post | 22–70 | 10 | 10 |
| Start a workout (the save) | 41 | 14 | 16 |
| Log a set, with what follows | 107 | 28 | 20 |
| Finish a workout, with what follows | 193 | 89 | 50 |
| Your portal | 51–95 | 24 | 20 |
| Home's cards | 21 | 15 | 12 |
| The bell | 38 | 16 | 12 |
| Friends list | 65 | 6 | 9 |
| Unread messages | 15 | 3–5 | 5 |
| Cash flow | 35 | 10 | |
| Debts | 50 | 12 | |

**Home again (LP-397, 2026-12-13).** The owner asked for 70 or fewer on Home. The test data was made anew, so
the first column is the same code as "After" above, on it:

| Home | Before LP-397 | After | With every money, work and plans card on |
|---|---|---|---|
| First opening of the day, server just restarted | 119 in 7 requests | **64 in 3** | 81 |
| Opening again | 97 in 6 | **42 in 2** | 59 |
| Pull to refresh | 72 in 4 | **36 in 2** | 53 |

About 13 of the 64 are read once after each restart of the server, and 9 are the badge check, once a day.
The frame, the cards and the open workout are one request; For You is the other.

**Not reached (before LP-397 and LP-403):** opening Home, finishing a workout, logging a set and the bell. Opening still reads the whole
frame (about 42), For You (30), the cards (15), the open workout (11) and the badges (10). Finishing is 13
requests, some of them for the screen before and after it.

**Workouts again (LP-403, 2026-12-13).** Same scripts, the test data of LP-397, the same code before and after:

| | Before LP-403 | After |
|---|---|---|
| Log a set | 22 in 3 requests | **8 in 2** |
| Log three sets | 46 in 7 | **24 in 6** |
| Finish a workout, with what follows | 59 in 11 | **34 in 5** |
| Start a workout from a plan | 35 in 5 | **25 in 4** |
| Open Training from Home | 27 in 5 | **21 in 2** |

The aims of 20 and 50 in the table above are met.

**Food (LP-426 and LP-427, 2026-12-14).** The phone's requests and their database operations, 40 foods and about
1,080 meals, the same steps before and after:

| | Before | After |
|---|---|---|
| A photo of four foods | 59 in 16 requests | **15 in 3** |
| Repeat an earlier meal | 31 in 7 | **14 in 3** (21 in 4 when the meal came from a photo) |
| Log one food | 25 in 6 | **14 in 3**, and 2 for the brands when not read in five minutes |
| Scan a new barcode, until its sheet is open | 25 | **7 in 3** |
| Record what was scanned | 14 | **13 in 2** |
| Log a recipe of five foods | 21 | **15 in 3** |

The badge check, once a day, is left out of both. What remains is mostly the one read of the day after a save (9).

This measurement found one more waste: when the live connection opened, the app asked for the whole frame
again to get three counters. `GET /shell?parts=` now reads only the parts named (LP-380).

Production's own log after the deploys held no slow line from a screen of the app, only from the assistants'
connector (`/mcp`, 1.2 to 2 s each, nearly all processor time). That was fixed too: see the part 5 notes.
It was night, so this says little about the screens yet.

### The packages, in order

Each is one task on the board, one or two sessions, and ships on its own. Each begins by checking its findings
against the code of that day and ends with a test that fails when the count grows again (section 3).

| | Package | What it does | Findings |
|---|---|---|---|
| 1 | **Every request** (LP-372) | The sign-in check and the feature rules come from memory, not from the database each time. Reading settings or the food profile stops writing them. The training history is no longer copied (24% of the CPU of the hot reads). Every other package gets cheaper with it, so it is first. | PERF-001, 002, 013, 014, 033 |
| 2 | **Feeds and posts** (LP-373) | One question for all authors of a page instead of four per author. The ranking reads only what it needs. The counts under posts come with the feed. | PERF-017, 018, 019, 020, 021, 037, 063, 064, 069 |
| 3 | **Workouts** (LP-374) | Start, set and finish read the history once, narrowly, and save rows together. The app uses the answer it gets instead of asking for everything again, so "Syncing" ends with the save. | PERF-004, 005, 006, 007, 008, 009, 010, 011, 050, 065, 066, 073 |
| 4 | **Home and portals** (LP-375) | A portal builds the cards it shows, not the whole Home of its owner, and no longer every 30 seconds. | PERF-012, 015, 016, 029, 030, 043, 072 |
| 5 | **Bell, messages, friends** (LP-376) | Count instead of building whole lists to count them. A message stops setting off a rebuild of the receiver's Activity. | PERF-022, 023, 024, 048, 060, 061 |
| 6 | **Opening the app** (LP-377) | One answer for the frame of the app instead of ten; nothing asked twice; the website renews its session before it asks. 148 KB less code on every page. | PERF-025, 041, 052, 053, 055, 056, 076 |
| 7 | **Food and badges** (LP-378) | The food day goes from 48 to about 10 KB and is read once after a save. Badges stop reading the whole diary on each opening. | PERF-026, 027, 049, 062, 067, 070, 071 |
| 8 | **Sign-in and the server itself** (LP-379) | A sign-in no longer stops everybody for 2 s. Faster start. Jobs and batches that do less. | PERF-003, 028, 034, 035, 036, 038, 039, 040, 042, 044, 068, 074, 075, 079, 082, 083 |
| 9 | **On the phone, the coach, money** (LP-380) | Less written to storage, smaller photos, requests that give up in time, fewer questions while the coach thinks, the money page. | PERF-051, 054, 057, 058, 059, 080, 081 |

Packages 1 to 6 are the speed people feel. 2, 4 and 5 move checks of who may see what: each needs tests that
compare the answer before and after for friends, strangers and blocked people. 1 and 8 touch sign-in and need a
`docs/DECISIONS.md` entry.

**Already fixed:** PERF-045, 046, 047 (LP-364), PERF-077 (LP-370), PERF-078 (LP-371), and the false "Delivered" of
PERF-060 (LP-367).

## 7. Refuted and rejected

- **"The boot log shows the database is 0.7–1.8 s away."** Refuted: the same line prints 300 ms
  against a local Mongo (PERF-028).
- **"`GET /social/me` on Home is the 66–95 query read."** Not on Home: Home asks for
  `?preview=normal&widgets=none`, which is 5 operations. The expensive form is the profile and
  portal (51 here).
- **"Local times show the API is fast enough."** Rejected as evidence: a laptop core is not 0.15
  of a shared one, and the database is on the same machine. Only counts, bytes, CPU and the 45 ms
  emulation are used from the local runs.
- **A stored "records" collection for training bests.** Rejected for now: principle 3 forbids
  persisting derived values, and the projection plus the in-memory cache (PERF-004) reach the
  target without it.
- **"Each query takes 45 ms because the database is far."** Refuted: 3–7 ms (PERF-031). Moving
  Atlas or Render to another region would buy nothing.
- **"`users {kind, createdBy}`, `ai_settings`, `team_counters` and the exercise seeder miss an
  index."** Refuted: the scans in the log happened on databases a second old, before their indexes
  were built. On a normal start the seeder is one count; only a new catalogue version rewrites its
  888 rows.
- **Compression in the API.** Rejected: Cloudflare and Vercel already compress with brotli.
- **`NODE_COMPILE_CACHE` for a faster start.** Rejected: about 5% (measured, local).
- **Compressing the database connection.** Rejected: it spends CPU, which is short, on bytes, which
  are not.
- **Skipping the idempotency claim for writes that carry their own id.** Rejected: the phone relies
  on getting the first answer back, not only on the write happening once.
- **`lean()` everywhere.** Rejected: 161 reads are left, most of them on cold routes. PERF-039 names
  the hot ones.
- **Reading through Capacitor's native HTTP to avoid preflights.** Rejected for now (part 3 notes on
  PERF-041): fewer addresses first.
- **The website calling the API directly instead of through Vercel.** Rejected: about 60 ms saved per
  step, spent again on preflights, and it needs a session cookie on a shared domain. PERF-056 is the
  part worth having.
- **"The open chat keeps polling while the app is hidden"** (the playbook). Refuted: the timer ticks, but
  the sync returns at once when the page is hidden (`messages.tsx:542`).
- **"Hidden tabs keep polling."** True only until the first tab is opened (PERF-046). After that their
  reads are paused, as LP-156 intended (measured).
- **"`<img>` instead of `next/image` is the photo problem."** Refuted: Next's optimizer cannot help the
  apps, and signed private photos must not pass through a shared cache. The missing sizes are the
  problem (PERF-057).
- **"The service worker serves stale or uncached files."** Checked, fine: hashed files come from its
  cache, pages from the network first, `/api` is never kept.
- **Unmounting hidden tabs.** Rejected: they are mounted on purpose (scroll position, instant switch);
  pausing their reads is enough.
- **"`GET /training/sessions/:id/recap` is 28 operations"** (part 3's journey). True for a short workout
  only; it is 52 with five exercises (PERF-065).
- **A count in Mongo for each Activity source.** Rejected: see the part 4 notes (PERF-022, step 2).
- **"The workout list, the plans, exercise history and rank are slow."** Refuted: 7 to 9 operations each
  and at most 21 KB on the seeded account. What they need is PERF-002, PERF-004 and PERF-014, not their own
  fix.
- **Saving challenge results so the badges can read them.** Rejected: principle 3. Skipping the work that
  cannot win a badge removes most of it (PERF-062).
- **Batching the workout import.** Rejected: one file, once.
- **"Account deletion and the admin's lists need indexes."** Refuted at 10,000 accounts: 3 to 15 ms, rare
  (part 5 notes).
- **"Holding assistants' connections uses up the memory."** Already limited to 10 of about 3 MB each.
- **Sign-in without hashing for an unknown email.** Rejected: the time would tell which emails have an
  account. The hash must move off the main thread instead (PERF-074).
- **Keeping the website's token in storage so a page load has one.** Rejected: it is in memory on purpose
  (issue #29). Renewing first costs the same single round trip without giving that up (PERF-076).
- **Scans of `world_foods` in food search.** Refuted: search uses the word index. Only the hourly job walks
  the collection (PERF-077).

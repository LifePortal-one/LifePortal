# Performance audit: progress (LP-357)

The playbook is `docs/playbooks/performance-audit.md`. One part per session: do the first part
not ticked here, write its findings into `audit.md`, tick it, stop.

- [x] **Part 1**: hot paths: the endpoints and actions in "What is known", measured, traced, findings written
- [x] **Part 2**: per-request overhead (guards, interceptors, middleware) and the database (indexes, pool, `autoIndex`, lean/projection)
- [x] **Part 3**: clients: every request source per screen, polling, revalidation, IndexedDB writes, images, bundle
- [x] **Part 4**: training, food, posts, messages, social, notifications, pages, portal, badges, challenges, tournaments and the small modules around them
- [x] **Part 5**: the remaining modules (money, AI, accounts, admin) and everything that runs without a request
- [x] **Last**: the fix plan and its board tasks. Each finding is checked again at the start of its package, right before the code changes, not all at once beforehand

## Part 1 (done 2026-12-12)

**What was done**

- Tooling in `scripts/perf/` (read its `README.md` first): a per-request Mongo tracer that names
  the app code behind every operation, a heavy local seeder, a solo measuring run, a phone-sized
  browser run, a database-distance emulator, and the route matrix generator.
- Measured on a local stack with a 120-day account: 41 routes (every hot endpoint in the
  playbook plus the rest of what Home and the workout screens call), and three user actions on
  Home (cold start 19 requests / 223 operations, pull-to-refresh 26 / 346, idle minute 10 / 173).
- Production `[Timing]` lines and Render metrics read for 2026-12-11/12.
- `audit.md`: sections 1 (provisional), 2, 3 (budgets and the CI harness design), 4
  (PERF-001 … PERF-030), 5–7 as far as part 1 goes.
- `routes.md`: all 548 routes; 41 have a verdict, 507 are `pending`.

**What the next parts should know**

- *Reuse the stack.* Docker container `lp-mongo-perf` (port 27041) holds database `lp-perf-1`
  with the seeded account; credentials are in `tmp/perf-audit/creds.json` (git-ignored; if it is
  gone, seed a new database name, the seeder refuses one that has accounts). Start the API with
  `scripts/perf/api.sh lp-perf-1 <trace> 3341`. Port 4200 on the owner's machine is in use by
  another process: leave it alone (the audit used 3341 for the API and 4241 for the web).
- *To give a route its verdict:* add it to `docs/performance/route-verdicts.json`
  (`"METHOD /api/path": { callers, queries, rtt45Ms, cpuMs, bytes, verdict }`) and run
  `node scripts/perf/route-matrix.mjs`. To measure a new route, add a line to `READS` or the
  writes in `scripts/perf/measure.mjs`, or just `curl` it with an `x-perf-tag` header, then
  `node scripts/perf/trace-report.mjs <trace> --ops 'GET /api/…'` shows every operation with
  its `file:line`.
- *Times (corrected by part 2).* 45 ms is **not** the distance to the database, which is 3–7 ms: it
  is the wait for the next slice of CPU (PERF-031). Use the 45 ms emulation only to count round
  trips in a row. Use solo runs (`measure.mjs`) for CPU and for the 45 ms emulation. Times from the
  browser run are inflated (the browser and the API share the machine) and stack capture adds
  CPU: only counts come from there.
- *Finding numbers continue at PERF-045.*

**Handed to part 2:** all answered, see below.

**Handed to part 3**

- The Home request lists (PERF-025) and the designs that are client-side: PERF-006 (10 s poll of
  the open workout), PERF-011 (refetch of every `/training*` key per acknowledged write; this is
  where "Syncing 1" waits), PERF-020 (one engagement request per post), PERF-027 (badge check on
  every open). Part 1 read the code and measured the server side; part 3 confirms the client
  behaviour on other screens and writes the final designs.
- `/portal` is requested twice on every cold start and refresh; `/themes/active`,
  `/notifications/config` and `/posts/for-you/metrics` are refetched on every refresh.
- Polls found by grep, not yet measured: `/messages/unread` 15 s, `/social/requests/count` 30 s,
  `useSocialApi` 30 s, comments 15 s, activity 60 s (5 min with the live socket up).
- "This phone's storage is not answering" when saving a meal is the IndexedDB stall (LP-166,
  fixed separately): part 1 did not look at it. The server side of a meal save is small
  (5 operations; 9 with a key). What follows the save is not: the Food day refetch is 21
  operations and 48 KB (PERF-026).
- The native apps were not measured.

**Handed to part 4** (modules with no verdict yet; counts are routes)

access 4, account 3, ai 21, analytics 1, auth 36, badges 2, billing 10, boards 23, cashflow 13,
challenges 6, creators 21, dashboard 4, errors 2, feedback 5, fx 3, items 7, loans 15, mcp 16,
media 1, messages 17, notifications 10, nutrition 69, pages 18 (follows included), personal 5,
portal 1, posts 43, programmes 4, roadmap 1, settings 1, social 10, spending 18, stocks 19,
sync-health 1, team 17, themes 5, tournaments 5, training 62, usage 2, verification 6 (507 in all;
`routes.md` is the list).
Also: background sources (crons, intervals, fire-and-forget, live socket, startup), the MCP OAuth
router (not in the route list), and `markDelivered` (PERF-023) as the first background write found.

**Not verified in part 1**

- Targets in section 3 are estimates from the fix designs.
- Free-tier seconds in part 1's findings are too low: production needs about 5–9 ms of CPU per
  operation, not twice the local cost (PERF-031).
- `e2e/store/seed-local.mjs` fails with `ADULT_REQUIRED` and drops the database under a running
  API (its indexes are gone until the next boot). Not fixed here (product code and e2e are out of
  scope); worth a small board task in the last part.

## Part 2 (done 2026-12-12)

**What was done**

- Every guard, interceptor and middleware read, measured and given a verdict (`audit.md` section 5).
- The database: 133 collections and 425 indexes checked against 107,380 logged commands from the
  whole integration suite, the hot requests and the source ([`collections.md`](collections.md)).
- Production: the distance to the database, the CPU limit's signature in the `[Timing]` lines, three
  starts, the transport. Findings PERF-031 … PERF-044; PERF-001, 002, 003 and 028 refined (003 has
  its final design, and a case where a write can be done twice).
- New tools: `mongo-plans.mjs`, `db-distance.mjs`, `cpu-report.mjs`, `preflights.mjs`
  (`scripts/perf/README.md`).

**What the next parts should know**

- *Rank by operations and CPU, not by round trips in a row.* One operation is about 5–9 ms of CPU in
  production and one round trip 3–7 ms.
- *M0 allows 100 operations a second.* A count in the budgets is also seconds on that limit.
- *The counter misses `getMore`*: a read of more than 101 rows is two commands (PERF-036).
- The plans of any run can be had by starting a throwaway Mongo with `--slowms -1` (README).

**Handed to part 3**

- PERF-043: the own portal asks for all of itself every 30 s. Confirm nothing on it needs the timer,
  and check the other users of `useSocialApi` (`/social/profiles/:id`, the food diary, friends).
- PERF-041: one preflight per distinct address in the apps. Count the distinct addresses of a cold
  start, and decide whether reads should go through Capacitor's native HTTP.
- The website reaches the API through Vercel: 133 ms against 73 ms directly (measured, `/health`,
  median). Weigh that against what a direct call would cost (cookies, preflights).

**Handed to part 4**

- Scans that only schedules, reports or imports make: `challenges` (three filters), `world_foods`
  (`uses`, missing images, names during the import), `users` by cohort (`access/access.module.ts:223`),
  the analytics and usage reports by date. Harmless at today's size; say what happens at 10,000 accounts.
- Account deletion updates and deletes without an index on several collections (the 18-times
  rows of the integration log). Rare; one line is enough.

**Handed to the last part**

- `docs/PLATFORMS.md` says Render Starter; it is the free plan. Correct it with the upgrade.
- Two decisions are the owner's and cost money: PERF-031 and PERF-032.

**Not verified in part 2**

- The API was not run under a 0.15 CPU limit here: the conclusion rests on production's own timing.
- Nothing was read from Atlas itself: its version, region name and index list are not confirmed.
  The index list is what the schemas build; production may hold older ones nobody dropped. Before
  PERF-038, list them once.
- Preflights were tried in Chromium and in macOS's WebKit, not on a phone.

## Part 3 (done 2026-12-12)

**What was done**

- Every request source in the web app listed from the source ([`client-sources.md`](client-sources.md))
  and the timers, focus reads and refetches given a verdict (`audit.md` section 5).
- A journey of 32 steps measured in a browser (cold starts, every tab, a chat, the feed, food, a
  whole workout, idle minutes) as the website, as the phone app and without the live connection.
- Writes to the phone's storage, photos, the JavaScript every page loads, and where the website's
  pages are made. Findings PERF-045 … PERF-059; final client designs for PERF-006, 011, 020, 025, 026,
  027, 041 and 043. Section 3 has budgets for 23 user actions and for the device.
- New tools: `ui-journey.mjs`, `bundle-size.mjs`, `client-sources.mjs` (`scripts/perf/README.md`).

**What the next parts should know**

- *Three findings are bugs people see*, not only costs: PERF-045 (a like and Home's calories stay
  wrong), PERF-046 (all tabs load when the app opens elsewhere), PERF-047 (the feed loses its place).
- *The counts of a screen depend on how the app was opened* (PERF-046). Measure a cold start on
  the screen itself too, not only through Home.
- *`ui-journey.mjs --only a,b`* runs single steps; they run in the file's order, so a step that needs an
  open workout needs `open-training` first. Use counts only while the machine is busy.
- *Finding numbers continue at PERF-060.*

**Handed to part 4**

- `GET /training/sessions/:id/recap` (28 operations after every finish) was seen in the journey and has no
  verdict yet.
- `POST /errors/client`, `POST /posts/views`: the client's own reports, not looked at.
- The AI coach's screen (`ai-chat.tsx`) and the food camera were read only for their reads, not measured.

**Handed to the last part**

- PERF-056 and PERF-048 are a few lines each and can be given to anybody at once.
- PERF-045, 046 and 047 were fixed right after part 3 (LP-364). Measure the client again before
  ranking what is left: the counts in `audit.md` are from before that.
- PERF-052 (how long an answer counts as fresh), PERF-057 (smaller photo files) and PERF-058 touch
  offline and privacy rules: give them `docs/DECISIONS.md` entries.

**Not verified in part 3**

- Nothing ran on a real phone: iOS's own storage speed, the widgets' and the Health plugin's work,
  photos kept on disk and the request timeout (PERF-054, 058, 059) rest on the code.
- Photo sizes in the feed are estimated (PERF-057): the local stack has no file storage.
- The gain of PERF-056 is the difference between two measured routes, not a test of the change.

## Part 4 (done 2026-12-12)

**What was done**

- The 253 routes of 15 modules measured or read, each with a verdict in [`routes.md`](routes.md): 294 of 549
  are done, 255 are part 5's.
- Findings PERF-060 … PERF-073, notes on PERF-002, 007, 012, 021, 022, 023 and 037, and budgets for 14 more
  requests in section 3 of `audit.md`. PERF-022 step 2 (a count per Activity source) is decided: not worth it.
- What a notification costs after the answer, measured with push switched on locally.
- New tools: `sweep.mjs`, `sweep-writes.mjs`, `suite-routes.mjs`, `jest.trace.config.cjs`
  (`scripts/perf/README.md`).

**What the next parts should know**

- *PERF-060 is a bug people see*: any notification marks the receiver's messages "Delivered", even when the
  push failed. Fixed right after part 4 (LP-367); its cost, 25 to 32 operations per push, is still there.
- *Counts of messages, likes and comments in parts 1 and 3 are without push.* Production pays 25 to 32
  operations more for each.
- *Run the traced suite one file at a time* (README). In one process it runs out of memory, and a command
  that ends in `wc` or `tail` hides that (it did once here): look at each file's own exit code.
- `lp-perf-1` now also has a few more badge awards, two small groups and one more finished workout than
  after part 1. The counts of the seeded reads did not change.
- *Finding numbers continue at PERF-074.*

**Handed to part 5**

- Modules (routes): auth 36, boards 23, ai 21, creators 21, stocks 19, spending 18, team 17, mcp 16, loans 15,
  cashflow 13, billing 10, items 7, verification 6, feedback 5, personal 5, themes 5, access 4, account 3,
  fx 3, errors 2, sync-health 2, usage 2, analytics 1, roadmap 1. The traced suite already covers many:
  start from it.
- The MCP OAuth router (not in the route list), the AI coach's screen and the food camera as journeys, and
  `POST /errors/client`.
- Everything without a request: schedules, intervals, work after an answer, the live socket, startup. Read
  here: the hourly jobs of challenges and tournaments (fine).
- From part 2, still open: what the scans of `world_foods`, `users` by cohort, analytics and usage cost at
  10,000 accounts; account deletion without indexes.

**Handed to the last part**

- `GET /nutrition/summary` has no caller in the web app or the native projects: check the connector, then
  remove it or leave it.
- PERF-072 (cached public portals) and PERF-064 step 2 (search by word) need `docs/DECISIONS.md` entries, and
  PERF-063, 064, 069 and 072 move privacy checks: stronger model or a person's review.

**Not verified in part 4**

- The 45 ms emulation was not repeated, and no times are used: other programs kept the machine busy.
- The cost of a message in a group with push on is estimated from the direct chat.
- M0's speed on the search walk (PERF-064) is estimated; the walk itself was measured locally.
- Routes marked "from the code" in `routes.md` were read, not run.

## Part 5 (done 2026-12-12)

**What was done**

- The last 255 routes measured or read: all 549 have a verdict in [`routes.md`](routes.md).
- Every schedule, interval, start-up step and piece of work after an answer, in one table (`audit.md`,
  section 5), with two days of production's log beside it.
- 10,028 accounts with 1.5 million meals: the numbers pages, the admin lists, account deletion.
- The website with its session in a cookie, as production serves it; the coach and the food camera in a browser.
- Findings PERF-074 … PERF-083, notes on PERF-013, 025, 028, 037 and 071, eight more budgets.
- New tools: `sweep-rest.mjs`, `fill-accounts.mjs`, `cookie-start.mjs` (`scripts/perf/README.md`).

**What the last part should know**

- *PERF-077 is a bug that loses work*: the hourly food job overwrites the admin's corrections. Both it
  and PERF-078 were fixed right after part 5 (LP-370, LP-371).
- *Cold starts of the website in parts 1 and 3 are too low*: they kept the token in storage. Add 17 refused
  requests and one renewal (PERF-076).
- *The seeded database* `lp-perf-1` now also has three loans, two incomes, 15 expenses, 10 things to sell, 1,828
  payments and one board of 40 tasks. The 10,000-account database was dropped; `fill-accounts.mjs` makes it again
  in a few minutes.
- *Finding numbers continue at PERF-084.*

**Handed to the last part**

- `docs/DECISIONS.md` entries: PERF-074 (if the cost goes from 12 to 10) and PERF-075 step 2 (a stored row per
  person and day). Security review: PERF-074 and PERF-076.
- From part 4, still open: whether `GET /nutrition/summary` has a caller.
- PERF-075 and PERF-081 have a size that depends on when the app grows or money opens to more people: the owner's
  question.

**Not verified in part 5**

- 97 of the 255 routes were read, not run (mostly saves in the money and admin modules); `routes.md` marks them
  "from the code".
- That the food job undoes a correction, and PERF-079, 082 and 083, are from the code. The job's hourly repeat and
  PERF-078 are in production's log.
- Memory of the numbers pages was measured on a laptop, not inside Render's 512 MB.
- No real AI provider was called: the coach's counts come from the test suite's stand-in, and the number of
  "what is it doing" questions from an assumed 20 to 60 seconds.

## Last part (done 2026-12-12)

- `audit.md` section 6 is the plan: nine packages, each a board task. Every finding is in one, except those already
  fixed and the two hosting upgrades, which the owner decides on separately.
- The findings behind packages 1 to 6 were compared with the code of 2026-12-12 at their main lines. They are not
  tested by a change yet: a package starts by measuring its calls again (`scripts/perf/`).
- The seconds in the plan are estimates (about 60 ms per operation on today's server).

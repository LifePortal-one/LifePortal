# Performance audit tooling (LP-357)

Measurement only: nothing here is imported by the apps, and nothing here changes app code. The
audit that uses it is `docs/performance/audit.md`; which part is next is in
`docs/performance/progress.md`.

Everything runs against a **local** stack. `seed.mjs` and `api.sh` refuse a database whose name
does not start with `lp-perf`, and `seed.mjs` refuses a host that is not this machine and a
database that already has accounts. Never point any of this at real data.

## The stack

```bash
docker run -d --name lp-mongo-perf -p 27041:27017 mongo:7      # once
npx nx build api                                                # the production bundle
scripts/perf/api.sh lp-perf-1 tmp/perf-audit/trace.ndjson 3341  # API on :3341, tracer on
```

`api.sh <database> <trace file> [port]` starts `dist/apps/api/main.js` with
`trace-preload.cjs` loaded, `SLOW_REQUEST_MS=0`, schedules off and mail in dev mode. It keeps its
JWT secret in `tmp/perf-audit/jwt.txt` so tokens survive a restart. `LP_MONGO_PORT` picks the
Mongo port (default 27041; use 27045 to go through the lag proxy). `LP_PERF_STACKS=0` turns
stack capture off (use that for CPU figures).

Port 4200 may be in use by someone's dev server: the audit used 3341 (API) and 4241 (web).

## Data

```bash
LP_API=http://localhost:3341/api LP_MONGO=mongodb://127.0.0.1:27041/lp-perf-1 \
LP_CREDS=tmp/perf-audit/creds.json node scripts/perf/seed.mjs --days 120 --people 24 --posts 6
```

About 70 seconds and 3,000 API calls. It writes the account's email, password and the ids the
other tools need to `LP_CREDS`. Everything is created through the API (so snapshots, counters and
indexes are the server's own); only dates are moved back in Mongo afterwards, because the API
refuses a workout older than 14 days and more than 30 messages a minute.

## Measuring

| Command | Gives |
|---|---|
| `LP_API=… LP_CREDS=… node scripts/perf/measure.mjs --runs 5 [--only reads\|writes]` | The hot reads and writes, one at a time, tagged `m:<name>` in the trace. Ends with a workout open. |
| `node scripts/perf/trace-report.mjs <trace> [--tag m:] [--md\|--json]` | Per tag and route: requests, status, operations, operations after the response, median ms, CPU ms, bytes. |
| `node scripts/perf/trace-report.mjs <trace> --ops 'GET /api/dashboard' [--nth 2]` | One request's operations: collection, method, filter shape, when it started, and the app code that asked (`file:line Class.method`). |
| `LP_CREDS=… node scripts/perf/sweep.mjs [--runs 3]` | About 75 reads of the people-facing modules, tagged `s:<name>`. Read it with `trace-report.mjs <trace> --tag s:`. |
| `LP_CREDS=… node scripts/perf/sweep-writes.mjs` | Every everyday save of the same modules once, tagged `w:<name>` (foods, plans, a whole workout, posts, chats, a challenge, settings), removing what it made. It finishes a workout that is open. |
| `node scripts/perf/suite-routes.mjs <trace> [--json]` | One line per route from any trace: answers, operations (middle and highest), operations after the answer, biggest answer. Made for the integration suite's trace (below). |
| `LP_MONGO=…/lp-perf-1 LP_CREDS=… node scripts/perf/sweep-rest.mjs [--runs 3]` | About 60 reads of the money, board, AI, account and admin modules, tagged `r:<name>`, and a sign-in, a bank message and assistant calls (`rw:`). Fills the money modules first when they are empty. Start the API with `DEVELOPER_USER_ID` set to the account. |
| `node scripts/perf/fill-accounts.mjs --from lp-perf-1 --to lp-perf-10k [--accounts 10000] [--days 90]` | Many accounts with three months of rows, written straight to Mongo, to see what a scan costs. Start the API on the new database once first (indexes); drop it afterwards. |
| `LP_CREDS=… node scripts/perf/cookie-start.mjs [--path /] [--latency 130]` | The website as production serves it: the API on the same address, the session in a cookie. Lists how many requests of a page load are refused and sent again. Needs the web built with `NEXT_PUBLIC_API_URL=/api` and the API with `CORS_ORIGINS=http://localhost:4242`. |
| `LP_WEB=http://localhost:4241 LP_CREDS=… node scripts/perf/ui-requests.mjs --out ui.json --idle 60` | The built web app in a 390×844 Chromium: every API request on cold start, opening again, pull-to-refresh and an idle minute, tagged `ui:<step>`. Counts only: do not use its times. |
| `LP_WEB=http://localhost:4241 LP_CREDS=… node scripts/perf/ui-journey.mjs --out journey.json [--native] [--live off] [--latency 500] [--cpu 4] [--only cold-home,log-set] [--idle 60] [--shots dir]` | An evening in the app, step by step: 32 screens and actions, each with its requests (and when each started), bytes, IndexedDB reads and writes, and script time; tagged `uj:<step>`, so `trace-report.mjs <trace> --tag uj:` gives the operations. `--native` makes the page believe it runs in the iPhone app (no plugins), so it keeps its offline copies. It writes (a message, a like, a food, sets, a workout), so only on the seeded database. |
| `node scripts/perf/client-sources.mjs [--json]` | Every read and write in `apps/web/src`, with its address, when it runs and its `file:line`; rewrites `docs/performance/client-sources.md`. |
| `node scripts/perf/bundle-size.mjs [--cut page-library.tsx,exercise-history.tsx]` | What the root layout makes every page download, by package and by file, and how much is left when the named files are loaded later instead. Uses esbuild on the source, so it ranks; it does not equal the Next.js build. |
| `node scripts/perf/lag-proxy.mjs --listen 27045 --to 27041 --rtt 45` | A TCP proxy adding 45 ms per database round trip. Start the API with `LP_MONGO_PORT=27045`. A request's time ÷ 50 ms ≈ its sequential round trips. |
| `node scripts/perf/timing-stats.mjs [--bursts\|--json] <file>` | Per route: count, p50/p95/max ms and operations, from production `[Timing] slow …` lines saved to a file (or the worst 10-second windows). Production logs only requests over 400 ms. |
| `node scripts/perf/mongo-plans.mjs <mongod.log> [--bad\|--boot\|--unused <indexes.json>\|--json]` | Every command by filter shape: the index used, keys and documents examined, sorts in memory, extra `getMore`s. Needs a Mongo that logs everything (below). |
| `node scripts/perf/db-distance.mjs --n 30` | Production's database round trip from outside: a public route with no query against one with exactly one. Harmless reads; keep `--n` small. |
| `node scripts/perf/cpu-report.mjs <file.cpuprofile> [--from 0.3] [--top 30]` | CPU by package and function. Make the profile by starting the API with `node --cpu-prof`. |
| `node scripts/perf/preflights.mjs` | How many CORS preflights a cross-origin client sends (Playwright's Chromium; WebKit too when installed). Local, no API. |
| `node scripts/perf/list-routes.mjs [--json]` | Every route the API declares, from the source. |
| `node scripts/perf/route-matrix.mjs` | Rewrites `docs/performance/routes.md` from the source and `docs/performance/route-verdicts.json`; prints how many routes still have no verdict. |

A Mongo that logs every command with its plan, and the suite run against it:

```bash
docker run -d --name lp-mongo-plans -p 27043:27017 mongo:7 --slowms -1
INTEGRATION_MONGODB_URI=mongodb://127.0.0.1:27043 npm run test:integration   # about 11 minutes
docker logs lp-mongo-plans > tmp/perf-audit/mongo.log                        # about 300 MB
node scripts/perf/mongo-plans.mjs tmp/perf-audit/mongo.log --bad
```

Collection scans on a database that was just created are often only its indexes still being built:
check the shape against the index list before believing one. `indexes.json` for `--unused` is
`[{ "c": "<collection>", "ix": [{ "k": { "userId": 1 }, "u": true }] }]`, from `getIndexes()`.

The integration suite under the per-request tracer, for routes the sweeps do not reach. Run each file in
its own process: the whole suite in one runs out of memory after about ten minutes with the tracer on.

```bash
mkdir -p tmp/perf-audit/suite
for f in integration/*.integration.ts; do
  LP_PERF_TRACE=$PWD/tmp/perf-audit/suite/$(basename "$f" .integration.ts).ndjson \
  INTEGRATION_MONGODB_URI=mongodb://127.0.0.1:27041 \
    npx jest -c scripts/perf/jest.trace.config.cjs --runInBand "$f" || echo "FAILED $f"
done
cat tmp/perf-audit/suite/*.ndjson > tmp/perf-audit/suite-all.ndjson
node scripts/perf/suite-routes.mjs tmp/perf-audit/suite-all.ndjson
```

The tracer writes a request's line 1.5 seconds after its answer; `jest.trace.wait.cjs` keeps each file open
until the last one is written. Its accounts are a second old, so its counts are the least a route costs. **Nothing here has a push key**,
so `notify()` stops at once and messages, likes and comments look cheaper than in production (PERF-060).
To see the rest, start `api.sh` with a throwaway VAPID key pair in the environment and register a device
whose endpoint is a local address; delete both afterwards.

For the web app: `NEXT_PUBLIC_API_URL=http://localhost:3341/api npx nx build web`, then
`npx next start apps/web -p 4241`, and start the API with
`CORS_ORIGINS=http://localhost:4241 WEB_BASE_URL=http://localhost:4241`.

## Reading a trace line

One JSON object per request: `route`, `status`, `ms`, `cpuMs` (process CPU between start and end;
only meaningful when `overlap` is 0, that is no other request was in flight), `queries` (counted
exactly as `apps/api/src/app/request-timing.ts` counts them), `late` (operations that ran after
the response was sent), `bytes`, `tag` (the `x-perf-tag` request header), `keyed` (an
`Idempotency-Key` was sent), and `ops`: `c` collection, `m` method, `t` ms since the request
started, `q` the filter's shape (keys only, never values), `src` the app frames.

The tracer skips `OPTIONS`, like `request-timing.ts`, so CORS preflights are not counted.

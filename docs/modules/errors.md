# Errors

Error monitoring: the developer finds out that something broke in production without a person
having to say so. Built in-house, in the same spirit as sync health: counted, scrubbed, and with
nothing about who it happened to.

## What is recorded

`error_events`, one row per kind of error per day:

| Field | Meaning |
| --- | --- |
| `day` | `YYYY-MM-DD` (UTC) |
| `fingerprint` | a hash of source, name, scrubbed message and place: what makes it "the same error" |
| `source` | `api` (a request failed on the server) or `web` (something broke on a page) |
| `name`, `message` | the error's name and message, **scrubbed** |
| `where` | a route pattern (`GET /posts/:id`) or a page pattern (`/posts/:id`), never an address |
| `status` | the HTTP status answered, for `api` |
| `stack` | the first 12 lines of the most recent stack, scrubbed, without query strings |
| `count`, `lastAt` | how often that day, and when last |
| `expiresAt` | Mongo deletes the row after 30 days |

**No account, no request body, no query string, no address with ids.** Never add one.

## Scrubbing (pure, `libs/shared/domain/src/lib/error-reports.ts`)

`scrubErrorText` removes email addresses, 24-hex ids, UUIDs, long tokens, numbers of four or
more digits, and anything in quotes (a quoted value is usually the input that failed). It is
applied in `ErrorsService.record()` to everything, whatever the caller passed. `pagePattern`
turns a page's path into a pattern and drops its query and hash (a link-only post's key is in
the query). Each has tests with the kinds of text that must not survive.

## Where errors come from

- **The server:** `RecordingExceptionFilter`, a global filter. It records a request that failed
  with no HTTP status (a crash) or a 5xx, then calls Nest's own filter, so **the response is
  exactly what it was before**. A 4xx is the caller's doing (a refusal, `STALE_EDIT`, a bad
  form) and is not recorded. Tested over real HTTP.
- **The page:** `ErrorWatch` listens for uncaught errors and unhandled rejections, and
  `app/error.tsx` (the screen shown when a page crashes while drawing) reports what it caught.
  `reportError()` sends each kind once per visit, at most ten per visit, never an `ApiError`, a
  `NetworkError` or an `AbortError`, and ignores a failed report.

## Limits

- 200 different kinds a day per server process; known kinds keep counting.
- `POST /errors/client`: ten reports a minute per account (in memory); the rest are dropped.
- Recording is never awaited and never throws.

## Endpoints

| Route | Who | What |
| --- | --- | --- |
| `POST /errors/client` | any signed-in account | `{ name, message, stack?, page }`. Who sent it is not kept |
| `GET /errors?range=1\|7\|30` | developer | kinds over the range, most frequent first |

The admin page is `/settings/errors` (Menu → Errors).

## Not covered

Errors before sign-in (the route needs a session), a server that cannot start, and alerts: the
log is read, it does not notify. A hosted service (Sentry) remains the Tier 1 choice in the
roadmap if those matter.

## Slow calls (LP-156)

`app/request-timing.ts` times every request and counts its Mongo operations (AsyncLocalStorage
and a mongoose debug hook). A request of 400 ms or more (`SLOW_REQUEST_MS` overrides it) is
logged to the server log as `slow <METHOD> <route pattern> <ms> queries=<n> status=<code>`: the
pattern, never an id, a person, a body or a query string. At start the server logs the median of
five database pings. Many queries in a slow call means queries made one after another; few
queries but a long time means a slow query or a crowded server.

**One read per request (LP-325).** `common/request-memo.ts` keeps, for the length of one GET
request, the first answer of a read wrapped in `perRequest(key, read)`; the rest of that request
gets the same answer (callers take a `copyOf()` where they could change it). A write (POST, PUT,
PATCH, DELETE) shares nothing, so it always sees its own changes; a failed read is not kept. It
wraps the access check, the food profile, targets, weigh-ins, one day's meals, followed meal plans,
the Health connection's day, the training profile, the training streak and lift progress: the
widgets and cards of one screen each asked for these again (`GET /social/me` 92 queries → 50 on
the store demo data). The food privacy baseline (`ensurePrivateSharing`) runs once for all accounts
per server process (LP-397), since rows are created already at version 1.

**One read on Home (LP-397).** A person's connections (`SocialGraphService.mine()`), their conversations,
the newest message in each, and the public facts of the profiles on screen are each read once per GET, and
every function that asked its own question picks from those rows. The rows are shared: never change them.

**Kept between requests.** `common/keep-in-memory.ts` says whether a process may keep things for a moment;
it is off in tests (`KEEP_IN_MEMORY=true` turns it on), which change rows straight in the database. What is
kept: what decides an account's access (15 s, `access/kept-accounts.ts`) and the posts For You ranks (30 s,
`posts/kept-pool.ts`). Both are dropped by the schema's own hooks after **every** write made through Mongoose
(`common/watch-writes.ts`). A write straight to the `users` collection must call `keptAccounts.forget()`.


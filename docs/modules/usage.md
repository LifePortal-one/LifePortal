# Usage: the numbers

Roadmap step 3, first part. `apps/api/src/usage`, `libs/shared/domain/src/lib/usage.ts`, web
`app/settings/numbers`. Developer only.

## What it answers

`GET /usage?range=7|30|90&today=YYYY-MM-DD` → `UsageReport` (`libs/shared/types/src/lib/usage.ts`).
`today` is the developer's own calendar day, sent by the browser.

| Figure | Meaning |
|---|---|
| `totalAccounts` | Every account that exists, suspended ones included |
| `newAccounts` | Accounts created in the range |
| `activeToday`, `active7`, `active30` | Distinct people who did something today, in the last 7 days, in the last 30 days |
| `newAccountsActivated` | Of the accounts created in the range, how many ever did anything |
| `retention` | For 1, 7 and 30 days: of accounts created in the last 90 days and old enough, how many did something on that day after joining or later |
| `people` | Distinct people who logged food, trained, weighed in, posted, or engaged (liked, commented, messaged) in the range |
| `days` | Per day: new accounts, active people, people who logged food, trained, posted |

**"Active" means the person did something that leaves a record.** Opening the app and only
reading is not recorded anywhere, so it is not counted. The page says so.

## Where it reads

`USAGE_SOURCES` lists each source: collection, the field holding the person, and either a stored
calendar day or a timestamp turned into a day in `USAGE_TIMEZONE` (`Asia/Tbilisi`).

| Kind | Collection | Day |
|---|---|---|
| food | `meal_entries` | `day` |
| training | `workout_sessions` | `day` |
| weight | `weigh_ins` | `day` |
| post | `food_posts` (live, not reposts) | `createdAt` |
| social | `post_comments`, `post_likes`, `messages` | `createdAt` |

Sign-ups are `users.createdAt`. The look-back is always 90 days, whatever range is shown,
because retention needs it.

## Rules

- **Derived, never stored** (principle 3): there is no collection. Each read aggregates distinct
  (person, day) pairs per source, and `usageReport()` (pure, "today" explicit) counts them.
- **No person leaves the API.** Ids are used to count distinct people and are never returned.
- **Only who and when is read**, never a record's content.
- `UsageService` reads other modules' collections by name through the database driver. That is
  allowed only here and in `AccountService` (DECISIONS, 2026-11-22).
- A new kind of activity is one line in `USAGE_SOURCES`.

## Visitors and the sign-up funnel (LP-45)

Our own counter, not an outside analytics service (the privacy page says there is none).

- **`site_counts_daily`** (`SiteCountRow`, no person, in `ACCOUNT_PLAN` as `noPerson`): day (in
  `USAGE_TIMEZONE`), metric (`visit`, `source`, `codeSent`), a bounded key, a count, `expiresAt`
  (400 days, a Mongo TTL). Nothing else: no address, cookie, browser, path or referring address.
- **`POST /api/public/visit { page, from?, landing? }`** (`@Public`, `@AsPerson`, 204): `page` is
  one of `VISIT_PAGES` (home, pricing, login, register, support, legal, portal, post, trainers, join (LP-287));
  `from` is the referring host only, turned by `visitSource()` into a group (`VISIT_SOURCES`:
  direct, search, social, messaging, store, other) and forgotten; only the first page of a visit
  (`landing`) counts a source. Crawlers and link previews (by their browser name) are ignored.
- **LP-332: creator link visits.** On `join`, the beacon may also carry `trybe` (the link's
  `?trybe=` code, at most 40 characters). `SiteCountsService.linkVisit()` keeps it only when
  `cleanTrybeCode()` accepts it and the browser is not a crawler, and adds one to
  **`trybe_link_visits`** (`LinkVisitRow`: `day`, `code`, `count`, and LP-355's `bio`, how many of
  `count` came with `via=bio` from a creator's bio link; unique per day and code; no TTL;
  `ACCOUNT_PLAN` `noPerson`). At most `LINK_CODES_PER_DAY` (500) distinct codes are counted a day,
  so a flood of made-up codes stops there. No route of its own: the public write is the existing
  visit beacon, which already answers 204 to anything. Counted whatever the cookie choice: it holds
  no person and sets nothing on the device. `linkVisits(codes?, { bio? })` (exported) sums all days per code (or only the bio opens)
  for Menu → Creators → Performance (`docs/modules/creators.md`).
- **The web** (`components/visit-counter.tsx`, in the root layout) sends one per view of a public
  page (`visitPage()` decides which paths are; the app's own screens never are), never from the
  native apps or an automated browser, and stores nothing on the device.
- **Sign-up codes** sent to new addresses are counted in `AuthService.startSignup()` (a number;
  the existing-address branch is not counted, so the count says nothing about any address).
- **The report** adds `visits` (total, by page, by source, per day) and `signupFunnel` (sign-up
  page views → codes sent → accounts made → accounts that did something), all in the range;
  `usageReport()` computes them from the counters (pure, tested).

## Channels, campaigns and payments (spec 059, LP-252)

- **Arrival** (owner, 2026-12-07: "track where users arrive from, the channel, the campaign,
  everything"): the first public page of a visit gives `arrivalFrom(search, referrer)` (domain):
  the source group (a paid ad when `utm_medium` is cpc, paid_social…, otherwise the referrer's) and
  `utm_source`, `utm_medium`, `utm_campaign` as `cleanTag()` short forms. The web holds it in memory
  (`components/visit-counter.tsx`); for Google or Apple sign-in it waits in the tab's session
  storage while the page leaves and is removed on return. After any sign-in the web sends it once
  (`POST /auth/arrival`); the server keeps it on `users.arrival` only if none is set and the
  account is under 15 minutes old. Never shown per person; deleted with the account.
- **Campaign counts**: the visit counter adds `campaign` (`source|campaign`) to `site_counts_daily`
  on a landing page with tags; at most `CAMPAIGNS_PER_DAY` (100) distinct a day, the rest "other".
- **Subscription events** (`subscription_events`, no person, kept): `subscriptionEvents(before,
  after)` (domain) turns two readings of one subscription into trial, paid, renewal, cancelled or
  ended; `SubscriptionEventsService.changed()` is called from the App Store, Paddle and Stripe
  syncs, and refunds are recorded from Paddle's adjustment. Each row: day, kind, provider, plan,
  currency, the list price as an estimated amount, and the account's arrival group, campaign and
  sign-up week. The day and the week are in `USAGE_TIMEZONE`, like sign-ups and visits (LP-391; rows
  from before 2026-12-13 keep their UTC day). Sandbox purchases are not counted.
- **The report** (`GET /usage/analytics?from&to&today`, developer only, `AnalyticsModule`):
  `analyticsReport()` (domain, pure) builds it from accounts with their arrival
  (`UsageStore.arrivals`, team and pages left out), who-did-something-which-day pairs and rows per
  day from `USAGE_SOURCES`, the daily site counts, the subscription events and
  `BillingService.paidNow()` (prices from settings, no ids). It answers the funnel (visits →
  sign-up page → codes → accounts → activated → free week → paid) with the same funnel for the
  window just before (`previous`), channels and campaigns each with accounts, activated, trials,
  paid and revenue, retention per sign-up week (day 1, weeks 2 and 3, day 30+; `null` when the
  cohort is too young), subscription events per day, revenue per day, MRR (a yearly plan counts a
  twelfth), paying and in a free week now, and feature use per day. **Activated** = food or a
  workout on 3 different days within the first 7 (`ACTIVATION_DAYS`, `ACTIVATION_WINDOW_DAYS`).
  Revenue is the list price, before fees, per currency (not converted). At most 400 days.
- **The screen**: Menu → Growth (`/settings/growth`, linked from Numbers): 7/30/90 days or dates up to
  the calendar day, as on Numbers (not the food day, which starts at 4 a.m.; LP-395),
  the funnel against the period before, tables with a CSV download each (counts only, made in the
  browser), retention, charts of subscription events, revenue and feature use, and a link to AI
  economics for AI cost.
- Tests: `integration/arrival.integration.ts`, `integration/analytics.integration.ts` (developer
  only, a campaign followed from the visit to the payment, no id in the answer or the events),
  `libs/shared/domain/src/lib/analytics.spec.ts`.

## Not here

A per-person history of what anyone looked at, health information in analytics, and third-party
trackers with cookies: never (roadmap step 3). The one exception (owner, 2026-12-08) is Trybe's
creator-attribution pixel (LP-287), on the public website pages only and only after the visitor
accepts the marketing cookie (below).

## Cookie consent (LP-290, spec 061)

The website asks for cookie consent before anything marketing loads. `apps/web/src/lib/consent.ts`
holds the choice and `components/consent-banner.tsx` asks for it.

- **Where**: the public website pages (`consentPath()`: `/`, sign-in and sign-up, pricing, for
  trainers, support, the legal pages, and `/join`, the creators' page of LP-287), signed out
  only. Never on a signed-in screen and never in the native apps (`consentApplies()`: no
  `NATIVE_BUILD`, no `html[data-app]`, no `html[data-native]`).
- **The choice**: two equal buttons, "Only necessary" and "Accept", nothing pre-ticked. A fixed
  bar at the bottom on a phone (a floating box at the bottom right on `desk:`), not a modal, with a
  spacer under the page so the sign-up button is never left beneath it.
- **Stored on the device only**: `localStorage['lp.consent'] = { v, marketing, at }` (`at` is
  `YYYY-MM-DD`, UTC). A different `v` (`CONSENT_VERSION`), junk, a future day or a choice
  `CONSENT_DAYS` (365) old reads as no choice, so the banner asks again. Never sent to the server.
- **Changing it**: "Cookie settings" (`CookieSettingsLink`) in the public pages' footer and in the
  privacy policy's section 3 (`/privacy#cookies`) fires `lp:consent-open`, which reopens the bar,
  signed in or not.
- **The hook**: `onMarketingConsent(callback)` runs the callback once marketing consent is given
  (at once, or when it is). LP-287's `TrybePixel` loads Trybe's pixel from there and nowhere else,
  and listens with `onConsentChange()`: on withdrawal it deletes Trybe's cookies and reloads a page
  the pixel was loaded on. The CSP allows `track.lifeportal.one` and Trybe's attribution service
  (`docs/modules/billing.md`, "Creator attribution: Trybe").
- **Tests**: `apps/web/src/lib/consent.spec.ts`, `components/consent-banner.spec.tsx`,
  `e2e/tests/23-cookie-consent.spec.ts`. Every other screen test starts with the choice made
  (`consentChosen` in `e2e/support.ts`).

## Tests

`integration/site-counts.integration.ts`: visits, sources, bots and unknown pages ignored, what a
row holds, codes sent, and the report.

`libs/shared/domain/src/lib/usage.spec.ts` (counts, windows, retention, an empty app) and
`apps/api/src/usage/usage.module.spec.ts` (sources exist, kinds, developer only, no id in the
answer). The aggregation itself runs only against a real database.

## Reports are made once (LP-379)

Numbers and the Growth report read every account's history. `KeptReports` makes one at a time, hands
the same one to whoever asks again within five minutes, and never keeps one that failed. From about
2,000 accounts the days people were active should be kept as their own rows instead
(`docs/performance/audit.md`, PERF-075).

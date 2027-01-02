# Decisions

Why things are the way they are. Append, do not rewrite — a superseded decision is more
useful with its replacement noted underneath than deleted.

Format: what was decided, what it buys, and what it costs.

---

## 2026-08-03 · The API's port variable is `API_PORT`, not `PORT`

`AppConfig.port` resolves `API_PORT` first, then `PORT`, then 3333. The web app's dev and start
ports are pinned to 4200 in `apps/web/project.json`.

**Why:** `PORT` is not an API-specific variable — `next dev` and `next start` read it too. With a
single `PORT=3333` (which `.env.example` originally told you to set), `npm run dev` started both
apps against the same socket and whichever lost the race died with `EADDRINUSE`. Passing
`--port 4200` explicitly to Next means the web app ignores `PORT` entirely, so the two can never
collide again regardless of what the environment holds.

**Why keep the `PORT` fallback:** Render, Railway and Fly inject `PORT` and expect the process to
bind it. Only the API runs there, so there is nothing to collide with, and honouring it keeps
deployment zero-config.

**Verified** by exporting `PORT=3333` *and* `API_PORT=3333` and running `npm run dev`: API on
:3333, web on :4200, no `EADDRINUSE`, and a CORS preflight from `http://localhost:4200` accepted.

---

## 2026-08-03 · Optional money fields have no schema default

`centsField` (the optional variant) deliberately sets **no `default: 0`**. Only
`requiredCentsField` defaults to zero, because there the value must exist anyway.

**Why:** "not set" and "zero" are different facts, and a `default: 0` conflates them, breaking
every `??` fallback downstream. Two real bugs this caused, both caught by an end-to-end run
rather than by the type checker — the types said `number | undefined` while Mongo returned `0`:

- A `StockTarget` carrying only a horizon (exactly what the seed creates) stored
  `targetPriceCents: 0`. Since `0 ?? suggestion` is `0`, the suggested target was silently
  discarded and *every* "value at target", liquidation and earmarked figure came out zero.
- A `SellableItem` with no walk-away price stored `minPriceCents: 0`, so
  `minPriceCents ?? expectedPriceCents` made the pessimistic proceeds zero rather than falling
  back to the realistic price.

**Also hardened at the consumer**, because defence in depth is cheap here: `foldPositions()`
treats a target price of `0` as "not set" regardless of how it got there — a target of zero is
meaningless as an instruction to sell. Regression tests live in `stock-positions.spec.ts`.

**Lesson worth keeping:** a Mongoose default silently widens what a nullable field can contain,
and TypeScript cannot see it. Prefer no default on anything optional.

---

## 2026-08-03 · Config is a `@Global()` module, not an `AppModule` provider

`CONFIG` is provided and exported by `ConfigModule` (`@Global()`), not declared inline in
`AppModule`.

**Why:** a provider declared in `AppModule` is **not** visible to the modules `AppModule`
imports. `FinnhubProvider` inside `StocksModule` could not resolve `APP_CONFIG`, and the app
failed to boot with `UnknownDependenciesException`. Typecheck and both builds passed — only
actually starting the process caught it, which is why a boot smoke test is part of the gate.

Configuration is genuinely cross-cutting (auth, the JWT strategy, the Finnhub client and the
scheduled job all need it), so `@Global()` is the honest description rather than threading an
import through every feature module.

---

## 2026-08-03 · Calendar dates are stored as strings, not `Date`

Every user-facing date (`purchaseDate`, `asOf`, `dueDate`, …) is a `YYYY-MM-DD` string in
Mongo, in DTOs and in the domain library. Only Mongoose's automatic `createdAt`/`updatedAt`
are real timestamps.

**Buys:** a salary lands "on the 7th", not "at 00:00 UTC on the 7th". Strings remove every
timezone question — no server-locale surprises, no daylight-saving off-by-one, no accidental
date shift when a document round-trips through JSON. ISO day strings also sort lexicographically,
so Mongo range queries and `Array.sort()` work without a comparator.

**Costs:** no native date arithmetic in queries, and the domain library needs its own date
helpers (`libs/shared/domain/src/lib/dates.ts`, ~150 lines, UTC-anchored).

---

## 2026-08-03 · The cash-flow expense owns the loan repayment amount

A monthly loan repayment exists as one row: an `Expense` with `linkedLoanId`. The loan's
`RepaymentPlan` holds `linkedExpenseId` and reads the amount from it, treating its own
`amountCents` as a fallback only.

**Buys:** editing the $1,000 monthly figure from either the Debts screen or the Free money
screen changes the same row, so the two can never disagree. The debt's payoff scenarios and
the cash projection are automatically consistent.

**Costs:** `LoansService` depends on `CashflowService`, and deleting a plan has to decide what
happens to the expense. It deletes it by default (`?keepExpense=true` opts out), whereas
deleting the whole *loan* unlinks the expense but keeps it — the money is still leaving the
account, and silently deleting a budget line would be a nasty surprise.

---

## 2026-08-03 · Scenarios are named by assumption, not by outcome

The three loan scenarios are labelled "Everything sells at target", "Realistic" and
"Salary only" rather than best/expected/worst. The keys stay `best`/`expected`/`worst`.

**Why:** the best case maximises money *recovered*, which can make it finish **later** than the
realistic case — holding shares until they reach the target price pays more but takes longer
than selling at today's price. A card reading "best case: April 2027, realistic: January 2027"
looks like a bug. Naming them by what they assume makes it legible, and each scenario returns
its `assumptions` array for the UI to show.

There is a test asserting the realistic case can beat the best case, so nobody "fixes" it later.

---

## 2026-08-03 · Free money excludes obligations due on payday

`CashSnapshot.committedBeforeNextIncomeCents` counts expense occurrences in the window
*(date, nextIncomeDate)* — exclusive of the income day itself.

**Why:** the loan repayment falls on the 7th and so does the salary. It is funded by that
salary. Counting it against the balance you hold on the 3rd would understate free money by a
full month of obligations. Tested both ways in `cash-projection.spec.ts`.

---

## 2026-08-03 · Suggested target price is a transparent blend, not a model

Four weighted anchors: 52-week high (0.30), damped trend extrapolation (0.30), peer-P/E
reversion (0.30), cost-basis hurdle (0.10). Missing inputs drop their term and the remaining
weights renormalise. The result is clamped to 0.85×–2.5× the current price.

**Buys:** every term is returned with its own `basis` string and weight, so the UI can show the
full arithmetic — required by constitution principle VI for a number that could drive a sell
decision. Degrades gracefully: a symbol with only a 52-week high still gets a suggestion, at
`low` confidence.

**Costs:** it is a heuristic, not a valuation. The `basis` string says so explicitly.

Two specifics worth knowing:

- **Trend is halved before extrapolation** and clamped to [−25%, +35%] a year. Undamped
  momentum on a strong runner produces a fantasy number.
- **Peer P/E, not the symbol's own P/E.** Using its own trailing P/E makes the term collapse to
  `eps × (price/eps)` = the current price, contributing nothing. Peers cost ~6 Finnhub calls,
  so they are fetched on demand (`POST /stocks/refresh-fundamentals/:symbol`), not on every
  quote refresh.

---

## 2026-08-03 · Price history is grown, not backfilled

Finnhub's free tier does not serve `/stock/candle`. Rather than pay or scrape, the app appends
each refreshed quote to `stock_price_history` as one point per day.

**Costs:** the trend term of the suggested target is unavailable for the first ~90 days
(`MIN_DRIFT_DAYS`), and the price chart starts the day the app does.

**Mitigation:** `POST /stocks/history/:symbol` accepts a batch of `{ date, closeCents }` points,
so history can be imported by hand from any source.

---

## 2026-08-03 · JWT lifetimes are configured in seconds

`ACCESS_TOKEN_TTL_SECONDS` / `REFRESH_TOKEN_TTL_SECONDS`, not `15m`-style strings.

**Why:** `@nestjs/jwt` types `expiresIn` as `number | StringValue`, where `StringValue` is a
template-literal union from `ms`. A plain `string` read from `process.env` does not satisfy it,
so a string-based config needs a cast that defeats the point of the type. Seconds are also
unambiguous.

---

## 2026-08-03 · Refresh tokens rotate, and the client shares one refresh

Every successful refresh issues a new refresh token and stores its bcrypt hash on the user,
replacing the previous one. Logout and password change clear the hash, which genuinely revokes
outstanding sessions rather than asking the client to forget a still-valid token.

**Consequence the client must respect:** two concurrent 401s must not both call `/auth/refresh`
— the first rotates the token and the second would present a stale one and be rejected,
signing the user out mid-session. `apps/web/src/lib/api.ts` shares a single in-flight
`refreshPromise` across all callers for exactly this reason.

---

## 2026-08-03 · Nx config helpers are avoided in Next/Tailwind config files

`apps/web/next.config.js` does not use `@nx/next`'s `withNx`, and `apps/web/tailwind.config.js`
does not use `@nx/react/tailwind`'s `createGlobPatternsForDependencies`.

**Why:** Next 16 builds with Turbopack, which bundles config files' transitive requires. Both
helpers reach into the Nx devkit, which requires `@angular-devkit/architect` — a package this
workspace has no reason to install — and `next build` fails with ten module-not-found errors.

**Costs:** Tailwind's content globs list `libs/**/src/**` by hand instead of deriving them from
the project graph. Add a line if a new UI library appears.

---

## 2026-08-03 · Registration can be closed with an invite code

If `REGISTRATION_INVITE_CODE` is set, `POST /auth/register` requires it. If unset, registration
is open.

**Why:** the app is meant for a free public host. Leaving registration open would let anyone
create an account on your instance. Set the variable in production; leave it unset locally.

---

## 2026-08-03 · The seed records the $6,500 already repaid as one opening payment

The friend loan is seeded with its true `principalCents` of $1,700,000 (i.e. $17,000) and a
single payment of $6,500 dated at the loan start, leaving the correct $10,500 outstanding.

**Why:** the real payment dates are not known, and inventing a plausible monthly history would
put fictional data in a ledger that principle III makes authoritative. One clearly-labelled
adjustment is honest and easy to replace: delete it and enter the real payments, and every
balance and scenario recomputes.

---

## 2026-08-18 · The web app deploys to Vercel, the API to Render, from one repo

`vercel.json` builds only `web` and points `outputDirectory` at `apps/web/.next`. `render.yaml`
builds only `api` and starts `dist/apps/api/main.js`.

**Why:** Nx runs `next build` with `apps/web` as its cwd, so the output lands in `apps/web/.next`
while Vercel looks for `.next` at the repo root — the first deploy failed with "The Next.js
output directory .next was not found" even though the build had succeeded. Narrowing each
platform's build command to a single project also stops Vercel from building the NestJS API and
Render from building the Next app, neither of which the other can serve.

The API is a long-lived process holding a Mongoose connection pool and running the daily quote
cron, so it cannot be a Vercel serverless function without being rewritten.

**Costs:** two dashboards and two sets of environment variables. Three of them are coupled and
easy to get wrong:

- `NEXT_PUBLIC_API_URL` (Vercel) must carry the `/api` prefix, and is baked in at build time —
  changing it requires a redeploy, not just a restart.
- `CORS_ORIGINS` (Render) must list the Vercel origin, or every browser request fails against a
  perfectly healthy API.
- `API_PORT` must **not** be set on Render. Render injects `PORT` and waits for the process to
  bind it, but `AppConfig.port` resolves `API_PORT` first — an `API_PORT` copied over from
  `.env.example` makes the API listen on 3333 while Render scans 10000, and the deploy never
  goes live despite a clean boot.

Vercel's **Root Directory must stay at the repo root**, not `apps/web`. `outputDirectory`
resolves relative to it, so a Root Directory of `apps/web` looks for
`apps/web/apps/web/.next` and fails. The repo root is the honest root anyway: there are no npm
workspaces and no `apps/web/package.json`, and pointing Vercel inside `apps/web` also makes it
warn that it cannot find an Nx `build` target. The equivalent alternative — Root Directory
`apps/web` plus `outputDirectory: .next` — was rejected to keep the whole deploy config in git
rather than split between git and the dashboard.

Neither file carries a `"//"` comment key: Vercel validates `vercel.json` against a schema with
`additionalProperties: false` and rejects it. `render.yaml` is YAML and comments freely.

---

## 2026-08-18 · Node is pinned to 22 LTS for deploys

(Superseded 2026-12-23, LP-503: now 26. The rule about where to pin still holds.)

`.node-version` and `package.json` `engines` both pin Node 22.

**Why:** Render defaults to the newest Node when nothing pins it, and picked 24.14.1. Node 24
ships OpenSSL 3.5, whose stricter default security level fails the TLS handshake against a
MongoDB Atlas shared-tier cluster with `tlsv1 alert internal error` (SSL alert 80). Mongoose
reports that as its generic "your IP isn't whitelisted" message, which sends you looking in the
wrong place — the Atlas access list can be perfectly correct.

A `NODE_VERSION` entry in `render.yaml` did not take effect; the two files do.

**Costs:** the pin has to be lifted deliberately once the driver and Atlas agree on OpenSSL 3.5.

---

## 2026-08-18 · Cash from a sale is derived from the sold row, and earmarked proceeds are excluded

Selling an item or a share lot now shows up as cash in the Free money widget. It is **derived on
read** by `realisedSales()` from the `sold*` fields the item and lot rows already carry — there is
no transactions collection and no second write when something sells (constitution principle III).
Correcting a sale price on the Items screen corrects the cashflow in the same edit.

**Earmarked proceeds are left out of the inflow.** When a sale is allocated to a debt
(`allocateToLoanId` + `allocationRatio`), the loans widget already counts that money against the
balance owed. Counting it as spendable cash as well would let the same dollar do two jobs, which
is exactly what principle IV exists to prevent. So `RealisedSale.amountCents` is the unearmarked
share only; `grossCents` keeps the full figure for display. A fully earmarked sale produces no
cash event at all, and the day panel shows it as a `$0` row labelled "to debt" rather than hiding
it.

**A sale is not a payday.** `snapshotFromDays()` used to end the committed-spending window at the
next day with *any* inflow. With sales in the projection that would close the window on the day
you sold your laptop, dropping every obligation between then and the real salary out of "due
before payday" and overstating free money. It now looks for `sourceKind === 'income'` — income
sources only. Tested.

**Costs:** `CashflowModule` now imports `ItemsModule` and `StocksModule`, so every projection
reads two more collections. Both are small, unindexed-scan-cheap lists, and the alternative —
writing an income row on every sale — trades that for two rows that can disagree.

A sale dated before the last reconciliation is outside the projection window and so is ignored,
on the same reasoning that already applies to expenses: the reconciled balance includes it.

---

## 2026-08-18 · Today's cash balance is derived; the loan's is not

**Cash.** `CashflowSummary.currentBalanceCents` is now the projection's closing balance for today
rather than the latest `cash_balances` row. The reconciliation is an anchor, not an answer: with a
balance last confirmed on the 3rd and a salary paid on the 7th, the old headline was two weeks and
one payday out of date while every other figure on the screen was current. `reconciledBalanceCents`
keeps the confirmed figure for display, and the derived one carries an `est` mark (principle VI).

`firstShortfallDate` became forward-looking for the same reason — it was reporting a dip that
happened before today, which is neither actionable nor necessarily what really happened.

**Debt.** The symmetric change was *rejected*. `remainingCents` still counts recorded payments
only, because a repayment plan is an intention: rolling it forward would quietly mark a debt as
repaid on the strength of a schedule, and the person owed the money would disagree. Instead
`loanBalance()` reports the gap — instalments that have fallen due with nothing recorded — plus
`expectedRemainingCents` as a labelled estimate, and the UI offers to record the missing payments.
The user confirms what happened; the app does not decide.

**Costs:** two figures where there was one, and a note on the Debts screen that will look alarming
the first time a schedule has been running longer than the payment history. That is the honest
reading of the data: either the payments happened and want recording, or the debt really is that
big.


---

## 2026-08-19 · Constitution 1.1.0 — a summary card may carry one quick action

Principle I said a summary card has "no interaction beyond navigation". The food widget breaks
that: logging a meal happens three to six times a day, and making every entry start with a
navigation is the difference between a tracker that survives and one that is abandoned in week
three. The governance clause allows exactly two responses — follow the principle, or amend it in
the same change. Amended.

The exception is deliberately narrow: **one** primary action per card, nothing else. A second
button, an inline form or an editable field on a card is still a violation, because the moment a
card takes arbitrary input it has become a second, worse detail page.

**Rejected:** a floating quick-add in the app shell. It needs no amendment, but it puts a
food-specific action into chrome shared by every widget, which is a worse boundary violation than
one button on the widget's own card — and it would be the first thing to break when a second
widget wants the same treatment.

---

## 2026-08-19 · Nutrition facts are per 100 base units, as integers, with macros in milligrams

Amounts are logged in base units, so per-100 storage makes every derivation one multiply and
removes the serving size from the arithmetic entirely — editing a serving size can no longer change
a food's calorie density. Storing what the label says (per serving) would have made every figure
depend on a mutable field, and two foods with different serving sizes incomparable.

Precision follows principle II by analogy: whole kilocalories, and macronutrients as whole
**milligrams** in `*Mg` fields — three decimal places of a gram, far more than any label carries,
and no float ever reaches Mongo. Optional nutrients have **no `default: 0`**, for exactly the
reason `centsField` does not: "unknown fibre" and "no fibre" are different facts.

The food form still accepts per-serving *or* per-100 input and remembers which via `entryMode`, so
the owner types what the packet says and reopens the form to find what they typed.

---

## 2026-08-19 · A logged meal freezes the food's numbers

A `meal_entries` row stores `foodId` **and** a `facts` snapshot: name, brand, serving size and the
per-100 numbers as they were at that moment.

This is the only place in the codebase where a value is copied rather than referenced, and it is
not a cached derivation — it is what an event row is *for*. Without it, fixing a typo in a food's
calories next month silently rewrites every day that food has ever appeared in, and the log stops
being evidence of anything. A stock lot stores its purchase price for the same reason.

What follows from it: the snapshot is built server-side and never accepted from a request;
`PATCH /entries/:id` corrects an amount **without** re-pricing the meal; `foodId` is immutable
(a different food is a different meal); and deleting a food that has been eaten *archives* it, so
the picker stays clean while history keeps its name.

**Rejected:** pure reference (retroactively mutates history), immutable foods (forbids ever fixing
a typo), and versioned foods (fills the picker — the one surface that must stay clean — with
near-duplicates).

Totals are still never stored. Only the inputs are.

---

## 2026-08-19 · Amounts stay in the food's own unit; grams and millilitres are not interchangeable

A food is measured in grams or millilitres and its facts are per 100 of that unit. Nothing is
converted between them, because we have no densities: 1 ml = 1 g is wrong by −8% for oil, +3% for
milk and +40% for syrup, and that error would quietly corrupt every total involving a liquid.

The original request was to convert everything to grams. The UX it was asking for — "let me type
servings or millilitres, whichever I prefer" — needs only the serving size, which the modal already
has, so nothing was lost by keeping the honest unit.

**Rejected:** a per-food density field. It adds a field to every liquid to enable a conversion
nothing in the app performs.

---

## 2026-08-19 · The verdict on a target's rate is wider than the recommended band

Recommended rates are 0.5–1.0% of body weight a week for loss and 0.25–0.5% for gain. Using those
as *verdict* thresholds made the app flag its own `fat_loss` recommendation — about 0.45% a week
for an 80 kg frame — as "too slow". A tool that contradicts its own advice teaches you to ignore
its warnings, so the thresholds are now `fast` above 1.0% (loss) or 0.5% (gain) and `slow` below
0.25% either way, with the recommended bands still shown as the target.

Caught by a unit test asserting the five goals, not by review. This is what "a test per branch"
is for.

---

## 2026-08-20 · Recomposition is its own goal, not a shade of fat loss

"Lose fat and build muscle at once" is a real outcome with its own numbers, and squeezing it into
`fat_loss` gets both halves wrong: fat loss uses too big a deficit for muscle to arrive, and
`lean_gain` uses a surplus. Recomposition sits between them — maintenance − 10%, protein 2.4 g/kg
of body weight (2.8 g/kg of lean mass when it is known), fat 0.8 g/kg.

It is the only goal whose **outcome depends on behaviour the app cannot observe**, so it is the
only one that ships a `goalNote` about conditions rather than arithmetic: resistance training, the
protein target actually being hit, sleep, and how much fat there is to start with. Naming the
conditions is the same principle as labelling an estimate — the number is not the whole claim.

It also needed its own protein ceiling. The default 40%-of-energy guard exists to stop a per-kg
figure going silly at a high BMI, but at recomposition intakes it would clip a target the evidence
supports (Longland 2016 used 2.4 g/kg in a deep deficit), so `GOAL_PLAN` gained an optional
`proteinEnergyCap` and this goal sets it to 50%.

**Not changed:** the model still refuses to promise recomposition. It reports a deficit and a
protein target; whether muscle arrives is decided in the gym.

---

## 2026-08-20 · `min-width: 0` is the default, everywhere

Grid and flex items default to `min-width: auto`, meaning they refuse to shrink below their
content's min-content width. One `shrink-0` control cluster beside a long food name was enough to
make `/nutrition` 496px wide and `/cashflow` 485px wide inside a 390px phone: the page scrolled
sideways, the header wrapped into four rows, and — the part that took longest to see — **every
`truncate` in the app was inert**, because the item grew instead of the text ellipsing.

`global.css` now sets `min-width: 0` on everything, wrapped in `:where()` so it carries zero
specificity: an explicit `min-w-*` utility still wins, and `shrink-0` still protects control
clusters from being squashed — it only stops them widening the page. Measured after the change:
every page fits exactly at 390, 768 and 1280.

**Rejected:** `overflow-x: hidden` on the body. It hides the symptom, leaves the content clipped
instead of wrapped, and the next long label reintroduces it somewhere new.

---

## 2026-08-20 · Installable, and the service worker caches no data

The app is a PWA: manifest, maskable icons, `display: standalone`, theme colour, safe-area padding
for the notch and the home indicator. The reason is mundane — this is a dashboard opened several
times a day from a phone home screen, and browser chrome is wasted vertical space.

The service worker is deliberately thin and hand-written (a workbox dependency would need
justifying, and this is forty lines). What matters is what it does **not** cache: **every `/api`
response goes straight to the network, always.** A cache lives on disk long after the tab closes,
and this API returns one person's debts, weight and food log. Offline you get the app shell and an
honest failure, never a stale copy of private numbers. Content-hashed build assets are cache-first;
navigations are network-first with a shell fallback.

*Data at rest superseded on 2026-11-14 (issue #16): the service worker still caches no `/api`
response, but training, food and social now keep allowlisted data in the page's IndexedDB.*

**Nav:** eleven widgets do not fit on a phone. Wrapped, they took four rows and pushed the content
below the fold; as a horizontal scroller, half of them hid behind a gesture nobody discovers. Below
`lg` it is now a menu button opening a two-column list — one tap to any widget — and the full row
returns above it.

---

## 2026-08-21 · Zoom is locked off, and 16px inputs are the reason it works

The viewport previously carried a comment saying `maximumScale` was deliberately left alone because
pinch-zoom is an accessibility feature. Reversed, for one concrete reason: **iOS zooms the page in
by itself whenever it focuses a control whose text is under 16px**, and this app's `.field` is 14px.
Every tap on a text field left the layout scaled up and horizontally scrolled, and in a standalone
PWA there is no browser chrome offering a way back out.

Three changes, because no single one of them is enough:

- `maximumScale: 1, userScalable: false` in the viewport. Honoured in a standalone PWA, **ignored by
  iOS Safari in a browser tab** since iOS 10 — which is why it is not the whole fix.
- `.field { font-size: 16px }` under `@media (pointer: coarse)`. This is the part that actually stops
  the focus zoom, and it is a UA behaviour no viewport attribute overrides. Fine pointers keep the
  14px control size. Every text input, select and textarea goes through `Input`/`Select`/`Textarea`,
  so one rule covers the app; the bare `<input>`s left in pages are all checkboxes, which never
  trigger the zoom.
- `touch-action: pan-x pan-y` on the body, which blocks pinch and double-tap zoom in the browsers
  that ignore the viewport flags, while leaving scrolling alone.

**On accessibility:** losing pinch-zoom is a real cost, and it is accepted here because this is a
single-user dashboard whose own text scales with the OS font setting, and because the zoom being
removed was overwhelmingly *unwanted* zoom — triggered by focus, not by intent.

---

## 2026-08-21 · The boot loader is the logo's gauge, animated

`AppShell` rendered the generic inline `Spinner` while the session resolved: a 16px circle with
`py-12`, sitting near the top of an empty page — it read as a broken page rather than a loading one.
The boot state now fills the viewport and centres in it (`100dvh`, so visible browser chrome does
not push the mark low), and it draws the app's own mark from `public/icon.svg`: the ring is already
a progress gauge, so the loading animation is that gauge sweeping to 100%, holding, and unwinding
back to 0%.

Two implementation notes worth keeping:

- The sweep animates **`stroke-dasharray`, not `stroke-dashoffset`**. An offset sweep unwinds from
  the wrong end — the arc slides around the circle instead of shrinking back to where it started.
- `.portal-bar` sets its animation with **longhand properties**, because the three bars are
  staggered with `[animation-delay:*]` utilities and an `animation` shorthand in the later rule
  resets that delay to zero, putting all three back in lockstep.

**No percentage is shown.** The boot is one `/auth/me` round trip with no measurable stages, and a
counter that is not measuring anything is the sort of unlabelled fiction principle VI exists to
forbid. Under `prefers-reduced-motion` the animation stops and the mark falls back to the static
logo.

---

## 2026-08-24 · Per-slot meal suggestions, ranked by recency-weighted frequency

Logging the same breakfast every morning took a picker, a search and an amount. The slot itself now
offers it: `mealSuggestions()` in `libs/shared/domain/src/lib/nutrition.ts` turns the last fourteen
days of log into a short list per slot, and the API ships it on the overview as `suggestions`.

**Ranked by recency-weighted frequency.** Each distinct day a `(slot, food)` pair appeared
contributes `1 / (1 + age in days)`, so yesterday is worth 0.5 and a week ago 0.125. A food eaten
five mornings running therefore outranks yesterday's one-off, and yesterday's one-off still
outranks something eaten once a fortnight ago. Frequency alone would bury a new habit under an old
one; recency alone would make the list flap every day. Ties break on the most recent day and then
the name, so the order cannot depend on the order Mongo returned the log in.

**Priced with the food's current facts, not with the old snapshot.** Logging one of these goes
through the ordinary `POST /entries`, which takes a fresh snapshot — so pricing the button from a
month-old snapshot would print a number the tap does not deliver. This is the mirror image of the
snapshot rule rather than an exception to it: a *past* meal keeps the numbers it was eaten with, a
*future* meal gets today's.

**The amount is that food's total in that slot on the last day it appeared.** Two spoonfuls of oats
at one breakfast were one breakfast's worth of oats, and repeating it should repeat the portion
rather than half of it. Summing per day also makes the figure independent of input order, which the
"most recent entry" reading is not.

**Nothing is stored, and no endpoint was added.** The list is derived on every read (principle III)
and rides along on the overview the page already fetches — the fourteen-day window it ranks over is
the same query that now serves the day being viewed, so the round trip count did not change. The
day is the one being *viewed*, not today, so filling in a missed evening is offered that evening's
history and never suggests itself. Foods already logged in that slot on that day, and foods since
deleted or archived, are left out — the first is a fact rather than a suggestion, and the second
cannot be logged at all.

The dashboard card was deliberately left alone: it already carries the one quick action a card is
allowed under constitution 1.1.0, and a row of food buttons would be a second one.

---

## 2026-08-24 · The dashboard arrangement is a list of card ids on settings

`user_settings.widgetOrder` holds the card ids in the order the user dragged them into.
`arrangeWidgets` (`libs/shared/domain`) sorts the payload with it; a card the list does not mention
sorts after the ones it does, by the widget's own `order`, and an id with no card is ignored.
Written only by `PUT /api/dashboard/order` — `UpdateSettingsDto` deliberately refuses the field, so
there is exactly one writer.

**Why not a `position` on each card:** there is nothing to put it on. Cards are derived from each
widget's summary on every read (principle III) — they are not rows. The set changes when a board is
added or archived, so the arrangement has to be a list of *preferences* that tolerates ids it has
never seen and ids that no longer exist. It does, which is why archiving a board needs no
migration and leaves no hole.

**Why the server sorts, not the browser:** one definition of the order, and a fresh page load is
already correct before any JavaScript runs. The browser reuses the *same* function to reorder
optimistically while a drag is in flight, then hands ownership back to the payload once the write
has landed.

**Cost:** a card added by a deploy lands at the end for anyone who has ever rearranged, rather than
in the position its author picked. This is the home-screen convention and the alternative — moving
cards somebody has positioned by hand — is worse.

**On principle I** ("a card may carry one quick action and nothing more"): dragging is not a second
control on the card. It belongs to the dashboard, which owns the arrangement of its cards; the card
itself gained no button, and in edit mode it loses the one it had. Nothing in a `build*Card` method
knows this feature exists.

---

## 2026-08-24 · Two things make long-press-to-drag work on a touch screen

Both were found by driving the real gesture in a browser, and both look like tidying-up when read
cold. `apps/web/src/components/sortable-grid.tsx` carries the same notes.

**1. The `touchmove` listener is registered when the grid mounts, not when a card is picked up.**

A browser decides at `touchstart` whether a gesture can be cancelled: if the hit test finds no
non-passive `touchmove` listener, the pan is handed to the compositor and the first movement is
answered with `pointercancel`. Adding the listener at pickup — 420 ms into the gesture — is far too
late, and the symptom is exact: the card lifts, the dashboard enters edit mode, and the drag dies
on the first millimetre with the page scrolling instead. The listener now lives on the grid for as
long as it is mounted and does nothing at all unless a drag is in progress, so swiping the
dashboard is untouched. It sits on the grid rather than the document so only touches that start on
a card pay for the lost compositor fast path.

**2. A card stays an `<a>` in edit mode. Its navigation is cancelled, its element is not replaced.**

Rendering the card as a `div` while rearranging reads better — a link that navigates on the mouse-up
of a drag is a bug waiting to happen — but the long press that turns edit mode on *removes the node
the finger is touching*, and a browser answers that by cancelling the touch. Same dead drag, from a
completely different cause. So the card is always a link, `onClick` calls `preventDefault()` while
editing, and `tabIndex={-1}` keeps it out of the tab order in favour of its draggable slot.

**Cost:** the tidier-looking version of both is wrong, and nothing in a type check or a lint pass
says so. `npm run check` passed through both bugs.

**Also load-bearing, less subtly:** `-webkit-touch-callout: none` on `.widget-slot` (otherwise iOS
raises its link preview over the card being lifted), and swapping a card is locked until the finger
leaves the card it just displaced — cards are different heights, so a swap moves the neighbour
under the finger and the two would otherwise trade places every frame.

## Converted money is never stored, and never converted at today's rate

**2026-08-25.** Adding a display currency looked like a data migration: the owner's rows were all
`USD`, the app was to read in `GEL`, so convert the rows and change the default. That would have
been wrong twice over.

**Converting the stored amounts destroys what the number is.** `stock_lots` and `stock_quotes` hold
EPAM, which trades on NASDAQ in dollars; rewriting them as lari leaves the daily Finnhub refresh
writing a USD quote back next to GEL lots, and every position, gain and ESPP projection silently
becomes garbage. `income_sources` is an EPAM salary genuinely paid in dollars — as lari it would
appear to change every time the exchange rate did. Denomination is a fact about the world, not a
display preference.

**And a converted amount is derived (principle III).** Persisting one bakes one day's rate into
history permanently.

So: rows keep their own currency, `settings.displayCurrency` decides what they are rendered as, and
conversion happens on read. No migration ran; the only write was `displayCurrency: 'GEL'`.

**The non-obvious half.** Converting on read is not enough on its own — it has to be at the rate in
force on *the amount's own day*, which is why `fx_rate_history` exists rather than a flat table of
current rates. The `fxRates: Record<string, number>` field already on `user_settings` was exactly
the wrong shape: with a single snapshot, every past figure re-values itself whenever the lari moves,
so a payment that filled Breakfast yesterday would fill Lunch tomorrow. An exchange rate is an
*observation*, like a share price, so archiving one per day keeps principle III intact while making
history stable. `fx.spec.ts` asserts a past conversion does not move when a newer rate is published.

**Rates are floats.** Principle II says money is integer cents; a rate is a ratio, not an amount,
and rounding 2.6121 to two decimals would put visible error into every conversion. The one
exception, and the reason it is written down here.

## A payment's day is written, not derived — and the server decides it

**2026-08-29.** Two deliberate inconsistencies in the spending module, both of which look like
mistakes and would be "fixed" by a future session that did not know why.

**1. `spend_payments.day` is stored.** Everywhere else in this codebase a day is computed on read
(principle III). Here it is written once at ingest and never recomputed, because deriving it needs
`dayStartHour` — *a setting the owner can change*. Recompute it later and every historic payment
made between midnight and 4am silently moves to a different day, changing what past periods spent
and what they saved. Writing it freezes the answer that was true when the payment happened, which
is the only stable choice.

**2. The server applies `dayStartHour`, unlike meals, where the browser does.** A meal is logged by
the browser, which knows the profile, so it sends `?today=`. A payment is submitted by an iOS
Shortcut, which cannot read anything: it can only report the moment. `localDay` is reused, so the
4am rule still has exactly one implementation — only the caller differs.

## The ingest route is `@TokenAuth()`, deliberately not `@Public()`

**2026-08-29.** `POST /api/spending/ingest` cannot use a JWT: a phone automation has no way to hold
a session or refresh a token. It carries a long-lived ingest credential instead.

The obvious way to let it past the global guard is `@Public()`, and that is wrong here — not
technically, but as documentation. This route writes the collection holding **every payment the
owner makes**. A future reader grepping for unauthenticated routes must not find it and conclude
the app leaks financial data. So `@TokenAuth()` is a separate marker meaning "authenticated, just
not by a session", and `JwtAuthGuard` honours both while the two stay legible apart.

**Found by running it.** With only `@UseGuards(IngestTokenGuard)`, every submission returned 401:
the global guard rejects before a route-level guard runs. `npm run check` was green throughout.

## Duplicate messages are matched on text *and* time

**2026-08-29.** The natural design — a unique index on `hash(userId + raw)` — silently loses money
here, and the owner's own data shows why. A BOG message carries no time, only a date:

```
გადახდა: GEL4.00
Card:***9582
NILE
24.08.2026
```

Two ₾4.00 coffees at the same shop on the same day are **byte-identical**. A content hash would
discard the second, under-reporting spending — precisely the failure the whole feature exists to
prevent. A retried automation fires seconds apart; a real second coffee does not. So a duplicate is
the same text arriving within **120 seconds**, and the same text an hour later is a second payment.

## An unreadable message answers 201

**2026-08-29.** `POST /api/spending/ingest` returns success even when the parser cannot read the
message, storing the raw text and queueing it. This looks like swallowing an error.

iOS Shortcuts has no error handling and no retry. Any non-2xx response means the message is gone
permanently — the SMS stays on the phone, but nothing will ever send it again. Answering 201 with
`status: 'unparsed'` is what makes a bank changing its wording a queue to work through rather than
a silent hole in the record.

## A budget proposal is the median, and a dismissal suppresses a figure rather than a line

**2026-08-29.** Two decisions in `spend-suggestions.ts` that look like arbitrary statistics choices
and are not.

**The median, never the mean.** A budget funds a routine, so the statistic describing one has to
survive the days that were not routine. Twenty-seven ordinary ₾20 days and one ₾500 dinner give a
mean of ₾37.14 — 86% over the allowance, past both thresholds, and the app would confidently
propose nearly doubling the food budget on the strength of a single evening. The median reports
₾20 and proposes nothing. `spend-suggestions.spec.ts` asserts both halves of that: no proposal, and
that a mean would have crossed the thresholds.

**A minimum history, and a minimum deviation, and both thresholds.** 28 days / 8 weeks / 4 months
(FR-037), because a proposal is a claim about a habit and a handful of days is not evidence of one
— and because capture is incomplete at the start, so early periods read as thrift when they are
really silence. That is also why `observedFrom` drops periods predating the first captured message.
The deviation floor is 15% **and** ~₾5 together: 15% of a ₾10 daily line is ₾1.50 and ₾5 of a ₾900
rent line is noise, so either alone is wrong in one direction. A permanent ±3% trickle of proposals
is a notification that is never read, which costs more than the silence.

**Dismissal is about the number, not the line.** Stored as `suggestionDismissedAt` +
`suggestionDismissedCents` on the expense row rather than in a collection — a new collection has to
buy something, and two fields on the row the proposal already concerns buy the same thing for less.
Storing the *value* rather than a flag is what lets the proposal return once the median has moved
materially (the same 15%-and-₾5 test) away from what was refused: refusing "cut breakfast to ₾4"
must not silence "breakfast has become ₾20" for ever.

A consequence worth naming: a proposal for a purpose that has no budget line yet has no row to
record a dismissal on, so `POST /suggestions/purpose:…/dismiss` is a 400. Accepting one creates the
expense through `CashflowService`; the alternative was a collection existing solely to remember a
"no", which is what the whole design avoids.

## Cashflow reads `spend_payments` directly, and actuals replace only the card budget

**2026-08-30.** The projection now prefers what was really spent on days already past. Two
decisions inside that, both of which look wrong from one side or the other.

**1. `CashflowService` reads the `spend_payments` collection itself** instead of asking
`SpendingService`, which owns it. `SpendingModule` already imports `CashflowModule` to read the
budget, so the reverse import is a cycle, and a `forwardRef` would couple the two modules'
lifecycles to save one collection read. A scoped, read-only query of another widget's rows is the
same trade `realisedSales()` already makes with `sellable_items` and `stock_lots`. Writes still
have exactly one owner.

**2. Captured payments replace only the `auto` card-spending budget.** The loan repayment and the
utilities are transfers and direct debits — SMS capture never sees them — and a one-off expense is
a dated record of money that left, not a repeating plan. Replacing a whole past day with its
captured payments would silently delete the ₾2,600 loan repayment from the projection on every
repayment day. So for a past day with actuals: `out = captured + manual-settlement occurrences +
one-off records`. The same reasoning keeps **captured credits out of the projection entirely**:
the salary arrives as a `ჩარიცხვა` message, and counting the capture *and* the budgeted income
source would double every payday.

## The spending UI lives inside the Free money page

**2026-08-30.** Principle I says one module, one route — and the spending widget shipped that way:
its own `/spending` page beside `/cashflow`. The owner merged them after using both: *"in the end
they kind of have the same goal"*, and they are right — budget, balance, spending and savings are
one question asked four ways, and answering it across two pages meant the best view of each half
was missing the other.

So the **module boundary stays** — `apps/api/src/spending/` keeps its own collections, endpoints
and service, and reads the budget through `CashflowService` exactly as before — but its **UI
renders inside the Free money page**: the cadence panels are the ladder, the one-off panel carries
the waterfall's overflow, the day panel shows captured payments beside planned lines, and payments
and capture-health sit in compact side panels. `/spending` as a page is gone; `/spending/tokens`
(capture setup) remains.

Read this as a deliberate, owner-decided amendment to the "one Next route" half of principle I,
not drift: the API namespace separation that principle exists for is untouched.

## A payment's day comes from the timestamp's own wall clock — and ingest never rejects over it

**2026-08-30.** Two production bugs found the day the owner set up their real Shortcut, both
invisible on a developer machine in Tbilisi.

**1. The 400 that lost messages.** `at` was validated `@IsISO8601()`, and an iOS date variable
left on its default format sends the device locale's prose — "30 Aug 2026 at 22:38". The request
was rejected, which violates this module's founding rule: a Shortcut cannot handle an error, so a
non-2xx loses the message for good — and here it was lost over a *metadata* field while the raw
message it carried was perfectly parseable. `at` is now an unvalidated string; anything unreadable
falls back to the arrival time, which for a live automation is seconds from the truth.

**2. The server-timezone day.** `localDay(new Date(at))` reads `getHours()` in the *server's*
zone. On this Mac (Asia/Tbilisi) every test passed; on Render (UTC), 05:00+04:00 is 01:00 server
time, so the 4am rule fired against the wrong clock and filed every early-morning payment a day
early. `wallClockDay()` now reads the literal fields out of the string — the wall clock a phone,
a browser or a bank message sends is already the owner's — and the server's zone plays no part.
Verified with `TZ=UTC`.

Candidate order matters and is deliberate: a timestamp *with a clock* (TBC's own, or the phone's)
outranks BOG's date-only stamp, because a printed date cannot say that a 01:00 payment belongs to
yesterday. `localDay(Date)` remains for the browser, where the `Date` really is in the owner's
zone.

## The completeness chain converts foreign payments, and forgives the bank's spread

**2026-09-01.** A $10 charge on the lari card made `detectMissedMessages` report a permanent
"missed payment": the message prints the amount in USD but `Nashti` in GEL, and the chain deducted
the raw 10.00 from a lari balance — reporting the difference between ten dollars and their lari
value as missing money, forever.

Three decisions, each following an existing rule rather than adding a new one:

1. **The chain runs in the account's currency.** The parser now keeps `Nashti`'s currency
   (`reportedBalanceCurrency`) instead of discarding it, and a payment in any other currency is
   converted at the rate in force on *its own day* — the fx module's one rule — before it is
   deducted. Rows ingested before the field existed are all lari accounts, so its absence reads
   as GEL.
2. **A converted segment is checked to within 5% of the amount converted, not to the tetri.**
   The bank converts at its card rate; the archive holds the published NBG rate. The spread is a
   percent or two, so demanding exactness would swap one phantom gap for a smaller one. A lost
   message misses by its own whole size and still shows; the tetri-exact check remains wherever
   nothing was converted, which is almost every segment.
3. **No rate means no verdict.** A foreign payment on a day the archive does not reach makes its
   segment unverifiable, and an unverifiable segment reports nothing — the same "silence is not
   evidence" stance the check already takes for BOG. Its closing reading still anchors the next
   segment, so one unratable day never blinds the whole chain.

## An early salary moves the payday — it never adds one, and it is never inferred

**2026-09-04.** The salary regularly lands days before its scheduled date, and the projection kept
paying it on the calendar day: "on hand now" lagged the real account for half a week and the
free-money window closed on the wrong date. Three options were considered.

1. **Infer it from the captured bank credit.** Rejected: captured credits deliberately never feed
   the projection (counting them beside the budgeted income source doubles every payday), and
   guessing which credit *is* the salary would import that double-count risk through the back
   door.
2. **Add a one-off income for the real day.** Rejected: the scheduled occurrence still exists, so
   the same salary lands twice unless the owner also remembers to end-date the schedule around it.
3. **Move the occurrence** — chosen. `income_sources.arrivalOverrides` holds
   `{ scheduledDay, actualDay }` pairs; the scheduled day identifies which occurrence moved, so
   the schedule itself is untouched and next month is back to normal with no cleanup. Because it
   is a move, the money can never be counted twice, "next salary" skips an occurrence already
   received (`nextIncomeDay()`), and marking a payment *late* works with the same mechanism.

The occurrence expansion pads its window by the largest shift among the overrides, so a payday
moved into the window from just outside it is found and one moved out of it is dropped —
`incomeOccurrences()` has the tests.

## 2026-10-18 · MCP OAuth supports phone sign-in without changing dashboard sessions

A fixed token cannot supply the plugin portal's missing token-entry flow. The API now offers
OAuth authorization code + S256 PKCE using the existing MCP SDK and explicit nutrition consent.
DCR avoids a manually provisioned shared client secret and supports host-specific callbacks.
The canonical issuer is configured, not inferred from untrusted request headers. Mongo stores
registrations and hashed expiring grants so Render restarts do not disconnect every assistant.
Client registration metadata is encrypted because confidential clients include a shared secret.

The consent page checks the existing account password without calling `login()`, which would
rotate the dashboard refresh token. OAuth tokens are independent, opaque, resource-bound and
accepted only by MCP. Existing manually generated tokens retain their behavior. Every transport
request now verifies a credential and session ownership: a session ID must never become a
substitute bearer token. Users can revoke OAuth connections from the AI Assistant settings.

## 2026-10-21 · Consent privacy headers must preserve native form Origin

The OAuth page used `no-referrer`, which makes a browser's native HTML form POST carry
`Origin: null`. Our strict CSRF guard therefore rejected legitimate sign-ins before checking
credentials. Previous HTTP smoke tests explicitly supplied Origin and missed browser behavior.
Use `strict-origin` to preserve native POST origins without leaking the ticket path/query in
Referer. Keep exact issuer-origin checks, browser-binding cookies and single-use tickets;
do not allow null origins. Reproduce and verify with a real browser form as well as HTTP tests.

The consent CSP also allows the validated request's callback origin alongside self. Chrome
applies `form-action` to the POST's redirect, so self alone prevents returning to the assistant.
The server still validates exact registered redirect URIs; no wildcard destinations are allowed.

## 2026-10-22 · Separate feature availability, Home selection and sharing

The portal is preparing for invited users and later social sharing. Registration now explicitly
assigns production access (Food by default); missing legacy cohorts retain internal access.
The legacy owner role is common to all users and cannot grant administration. Developer identity
is an explicit server account ID, and EPAM is reserved for it. A small feature_policies collection
allows cohort release switches without deployment, with individual overrides on users.

Hidden selections retain data. Dashboard summary loading is conditional, and net position is
omitted when any contributing module is absent. Money and Projects each have one product card
while retaining existing bounded services. Setup owns the same preferences as module/privacy
settings and can be skipped, resumed and revisited. Home/Menu navigation leaves social tabs for
their actual implementation. All module audiences start private; existing food visibility is
reset once using atomic per-row version markers, and public queries exclude unversioned foods.

Verification uses an isolated ephemeral Mongo database and separate API/web ports. No seed,
configuration changes or migration is run against the connected production database.

Constitution 1.2.0 records the move from a single-user dashboard to private-by-default accounts,
permits related modules to share a product card while keeping collection ownership intact, and
names the bounded exceptions for explicit food catalogue sharing and developer feature-account
administration. Owner-scoped tracking APIs remain the rule.

The API also includes an empty local `.fork-ts-checkerrc.json`, so Webpack's checker does
not inherit or try to read unrelated ancestor/home configuration files. This made the normal
API build reproducible across the workspace's two macOS account paths without changing any
home-directory permissions or skipping typechecking.

## 2026-10-22 · Social profiles use dedicated projections and atomic connection pairs

Constitution 1.3.0 permits explicit audience-checked social projections while maintaining the
private tracking API boundary. Profiles live separately from auth users so social APIs cannot
accidentally return email/credentials. Discovery is opt-in; known links work independently.

One canonical pair owns friendship, directional blocks and mutes. Conditional state writes
prevent opposite requests auto-accepting and prevent accept-after-block races. A global graph
service also lets Food honor blocks without importing the entire SocialModule back into
Nutrition and creating a module cycle. Shared widgets use separate allowlisted stats instead
of stripping fields from the much larger owner dashboard. Food's category switches constrain
its shared stats independently of the module audience.

Social is a feature flag, not a selectable tracking module. It defaults to internal/developer
only. Search/Friends ship with their behavior; Wall remains deferred until real posts exist.

### 2026-10-22 — Explicit food publication snapshots (constitution 1.4)

A post is an intentional publication event, independent of a live widget's audience. Server-created snapshots freeze the facts an author reviewed; a preview fingerprint catches source changes before publishing. This adds a narrow principle III/IV exception for immutable publications and recipient-owned imports while keeping derived totals and social widget projections transient. UUID/tombstone publishing and uniquely indexed copy imports make retries safe, without Mongo transactions or new dependencies. Imports preserve provenance, start private and cannot be recalled after another account copies them; audience changes and deletion revoke subsequent reads/imports. Public posts still require authenticated enabled accounts. Mute affects Wall; bilateral blocks and unfriend immediately affect every read. Reports hide a post from the reporter and provide a developer removal queue without granting access to private post payloads.

### 2026-10-22 — Pull-to-refresh requires a separate gesture at the top

Momentum and scroll-to-pull chaining caused accidental refreshes during normal navigation. Remove momentum-driven bounce/refresh and require the gesture to start at the page top. Keep the existing pull distance and release threshold; cancel upward/sideways gestures, interrupted touches and gestures claimed by another control. Regression tests cover normal scroll arrival, starting below the top, deliberate release, short pulls and cancellation.

### 2026-10-31 — Appearance is a browser preference

Build light/dark mode on the existing RGB semantic tokens, with System as the default and a versioned local-storage override. Resolve the saved palette in the document head to prevent a wrong-theme first paint, and synchronize OS changes, other tabs, native controls and browser chrome after hydration. This preference needs no account schema or API change. Accent text uses shared tokens; text-only status overrides improve light-mode contrast without changing nutrition progress fills.

## 2026-10-31 — Separate movement forecasts and conservative Health replacement

New profiles separate resting energy, digestion, everyday movement and net exercise; legacy
multipliers stay stable until reviewed. Only matching sampled periods can replace expected
activity. No downward adjustments are enabled because missing/zero Shortcuts data does not
establish complete wear/permission coverage. Steps and workouts never add calories on top of
active energy. Scoped one-use upload tickets avoid storing account secrets in the shared
Shortcut. Daily source snapshots preserve history. See `docs/APPLE_HEALTH_SETUP.md` for equations,
source merging assumptions and the actual iCloud-signing/device-verification blocker.

Setup completion now uses stable step IDs; legacy completion covers only the original steps.
New questions do not reset widget choices. The homepage wall replaces duplicate Wall navigation.

Constitution 1.6.0 explicitly permits the fifth Food quantity as a non-progress activity
adjustment, matching the approved UI. Weekly/cheat banking continues to use the starting target;
a sync adjustment for today must not be copied onto all other days' allowances.

## 2026-11-01 — Explicit Health sync, no browser callback, resumable query windows

The actual iPhone handoff was disruptive: launching Shortcuts automatically and returning via
an HTTPS callback opened a browser tab outside the installed PWA. Sync now requires a user tap;
a six-hour reminder replaces the five-minute launch policy. No success/error/cancel browser
callback is supplied. The existing PWA refreshes receipts on manual return. There is no claimed
iOS API for forcing an existing PWA/tab to receive that external return.

The new Shortcut uses acknowledged, server-owned hour windows rather than guessing how many
samples a calorie total needs. Capped queries split; interruptions preserve the queue. Record
identity upserts preserve previously known data when a query returns nothing, since permission
loss and actual inactivity/deletion are indistinguishable. The legacy path remains compatible.
Users build the updated Shortcut directly from the manual guide; generated plist source is
not represented as an installable signed file.

## 2026-11-03 — Push notifications: one shared system, decided on the server, no worker

Notifications are a global module that other modules register types with (who receives it,
access re-check, collapse key, URL, optional `suppress`) rather than a feature of Social or
Posts. Chat and challenges will register their own types and badge sources without touching it.

- **Whether to notify is always decided on the server, never in `sw.js`.** iOS revokes
  subscriptions that receive pushes showing nothing, so the service worker must show every push
  it gets. "Skip while the recipient is looking at the conversation" is therefore a
  server-side `suppress` hook.
- **No worker.** `notify()` is called after the write and not awaited, with a 5-second limit per
  device, because the constitution requires the app to run on free tiers. The cost is that a
  push in flight during a restart is lost. Activity still shows the item because it is derived
  on read.
- **Collapsing without a timer**, using one atomic `findOneAndUpdate` on
  `notification_deliveries`. The first like in a window sends; the rest are counted, and the
  next push after the window says "and N others". On the device, a shared `tag` replaces rather
  than stacks.
- **Activity and the badge are derived** from likes, comments and connections, with only
  `activitySeenAt` stored. Withdrawn likes, deleted comments and new blocks drop out with no
  cleanup code.
- **Subscription endpoints are allow-listed** to known push services. Otherwise a client could
  make the API POST to any URL, including internal addresses.
- **Development registers `/sw.js?mode=push`.** This makes push testable on localhost while
  keeping the old rule that development never caches bundles.
- **`web-push` (3.6.7) is used despite having no release since January 2024.** The protocol is
  frozen, and only `push-sender.ts` imports it.

The lockfile was updated by hand-merging the seven new entries. On this machine npm 11 also
pruned the Linux optional builds (rolldown) that Render and Vercel need.

## 2026-11-03 — Direct messages: friends only, polling as presence, references for posts

- **Friends only.** Only accepted friends with no block can message. A private-by-default
  health app should not let strangers send messages. Message requests can come later.
  Unfriending or blocking keeps the history readable and stops new messages.
- **Short polling instead of sockets.** A 3-second `sync` runs while a conversation is
  visible, and nothing runs in the background. This needs no always-on service (constitution:
  free tier). The same sync records `viewingAt`, which is the presence signal the `message`
  notification's server-side `suppress` hook reads. That works across devices because it is
  stored per member. A WebSocket gateway with Redis fan-out is the Tier 1 upgrade; the `sync`
  payload stays the contract.
- **Nothing derived is stored.** The inbox's last message and unread counts are computed on
  read (principle III). The cost is one count per conversation (at most 50), acceptable at this
  scale. A read model later needs a constitution amendment.
- **Shared posts are `postId` references**, rendered through `PostsService.detail()` for each
  viewer (principle IV). A recipient outside the post's audience sees "Post unavailable", and
  deleting or narrowing a post updates every card.
- **Unsend erases content** and keeps a tombstone, so ordering and "Seen" stay consistent.
  Sync reports IDs unsent since the last poll, so older bubbles update too.
- **The rate limit (30 a minute) is counted in Mongo**, so it holds across instances without
  Redis.
- **Message previews on the lock screen are opt-in** (`showMessagePreviews`), like comment
  previews.

## 2026-11-04 — Swiping between tabs: who owns a sideways swipe, and preloaded neighbours

- **Only the five tab roots swipe**, and only on touch screens. Swiping on a detail page (a
  module, a profile, a chat) would fight its own gestures and has no obvious neighbour.
- **A swipe that starts in anything that scrolls sideways belongs to that element for the whole
  gesture, even at its end.** This is how iOS nests scroll views. Android instead hands the
  gesture to the pager once the inner scroller can't move further, which is the behaviour that
  makes people change tabs by accident while flicking past the last item. The same applies to
  form controls, charts (`.recharts-wrapper`), fixed layers (modals, the editing toolbar) and
  anything marked `data-no-tab-swipe`.
- **The direction is decided once**, after 10px, and sideways must beat vertical by 1.2×. A
  vertical start stays a scroll, and a sideways one never scrolls the page.
- **All tab roots stay mounted** (superseding the first version, which mounted read-only
  previews of the neighbours and navigated to a fresh page). The shell (`PortalShell`) now lives
  in the root layout, so it survives navigation, and `TabHost` keeps every tab mounted: the
  open one in the normal page flow (the window scrolls it, so the hiding header,
  pull-to-refresh and status-bar-tap-to-top keep working), the others as hidden, inert, fixed
  layers. Each tab's scroll position is restored before the first paint after a switch. The
  previews had two costs this removes: a page shown twice, and a jump on landing (the preview's
  inline top padding replaced the page's own, so content shifted by that padding).
- **The scroll position is recorded on every touch, click and back**, not only on scroll
  events. A browser may not deliver the last scroll event before a switch (a background tab
  delivers none), and after the switch commits the old position is gone.
- Pages still wrap themselves in `AppShell`, which is now a pass-through, so the 28 pages did not
  change. On a tab root the shell ignores the page's own render and shows the live tab.
- The cost: the five tabs' data loads, and the inbox polls, while the portal is open.
- **At rest no tab has a transform at all**, not `translateX(0)`. Modals render inside the
  tab with `position: fixed`, and any transform on an ancestor would pin them to the tab.
- The tab pages' contents moved into components (`home-dashboard`, `people-search`,
  `friends-list`, `menu-content`), because a Next page file may only export the page itself and
  the pager needs to render the neighbour without its shell.

## 2026-11-04 — iOS 26's top blur: move the header below it, don't fight it

Since iOS 26, a Home Screen web app gets the system "scroll edge effect": a progressive blur over
roughly the top 40pt of the page, below the status bar. Other projects tried removing
`black-translucent`, adding an opaque strip and splitting the header's `backdrop-filter` into
another layer, and none of those removed it on a device. The approach reported to work is
keeping content out of that band. In the installed app on iOS (`display-mode: standalone` with
`@supports (-webkit-touch-callout: none)`), `--top-chrome` (the app header) is the safe-area
inset plus 0.375rem, and `--chat-top` (a conversation's header) the inset plus 2rem. The app
header already had 16px of its own padding and only its top few pixels were blurred; 1.5rem
there, tried first, pushed it visibly too low on an iPhone. The chat header has 0.5rem of
padding and needed the full clearance. The band
is the header's own flat colour, so blurring it changes nothing visible. The cost is a few pixels of
app header and 24px of chat header, only on iPhone/iPad Home Screen apps. If a future iOS changes the depth,
this is the one value to tune.


## 2026-11-04 — Post media: signed links straight to R2, re-encoded on the phone, video only from the camera

Spec 014 adds photos and video to posts on the free tier. The choices, and why:

- **The browser uploads straight to a private R2 bucket with a signed PUT**; the API never
  handles the bytes (Render's free instance has little memory and bandwidth). R2 because egress
  is free and 10 GB is free. The type *and exact size* are signed into the link (`aws4fetch`
  with `allHeaders`), so R2 itself answers 403 to a different file; the size is checked again
  with a `HEAD` when a post claims the upload. `aws4fetch` (zero dependencies) instead of the AWS
  SDK, which is several MB of packages for four calls.
- **Reads are signed links, never a public bucket.** Friends-only photos must stop working for
  someone who leaves the audience. Each read signs after the post's audience check; the
  signature uses the time floored to the hour and lasts two hours, so the same URL repeats for
  an hour (the browser cache keeps working across feed refreshes) and any link dies within two.
- **An upload ledger (`post_media`) with a reservation by `requestId`.** A publish first claims
  its uploads for its own request id, then checks the files, then inserts the post. Two posts can
  never take the same upload, a retried publish finds its own reservation, and anything never
  claimed is deleted after a day. The post keeps a copy of each file's facts (dimensions, kind,
  keys): these describe immutable files, not derived values, so principle 3 is not bent.
- **Photos are re-encoded on the device** (canvas, 2048 px, JPEG 0.85). It strips EXIF/GPS,
  which nothing on the server could do without receiving the file, and keeps uploads around
  300–600 KB. The cost: no HEIC/PNG originals, no transparency.
- **Video only from the in-app camera, 30 s.** No transcoding exists (free tier), so the app
  only accepts video it recorded itself: known length, a codec the recording browser can play
  (MP4 on Safari, WebM on Chrome). A WebM recorded on Chrome may not play on an older iPhone;
  accepted until Tier 1 adds a video service (Mux or Cloudflare Stream, see the roadmap).
  The duration comes from the recorder's clock because a MediaRecorder WebM reports `Infinity`.
- **Moderation relies on reports for now.** Public images need automated scanning before a
  public launch; it is listed as a gap in the roadmap.

## 2026-11-04: the new post page (015)

- **`/new` is a route, outside the tabs.** The tab bar's middle **+** navigates there; it is not
  one of the four tab roots, so it does not take part in swiping and never stays mounted. The
  shell hides its header and nav there, the way it does in a chat.
- **The camera is half the page and lazy.** Its stream runs only while it is visible, and the
  microphone is asked for on the first video, not when the page opens, so photo-only use never
  sees a microphone prompt. Typing puts the camera away, because the keyboard and a half-screen
  camera do not fit on a phone together. iOS may ask for camera permission again on a later visit;
  that is the browser's choice.
- **An unsaved new food is an archived food.** A post must snapshot server-side facts, and the
  publication service only builds from owned records. Creating the food archived keeps it out of
  the list and the picker without a second publication path. The single-food publication now
  accepts archived foods; the database kind does not.
- **Food photos are copies of uploads.** See [nutrition](modules/nutrition.md#food-photos-015).
- **Macro rings show shares of calories, not targets.** A post's viewers have different targets;
  shares mean the same to everyone and need no private data.
- **The media ledger moved to its own global `MediaModule`.** Foods and posts both use uploads;
  the collection name `post_media` is unchanged, so no migration.

## 2026-11-05: one camera stream per session

The installed iOS app asked for camera permission every time the new post page opened, the
camera panel came back or the camera flipped, because each did a fresh `getUserMedia` after the
previous tracks were stopped. `lib/camera-stream.ts` now keeps one stream: putting the camera away
*disables* its tracks (iOS turns the camera and its indicator off) and only ten idle minutes stop
it. Flipping asks for the new camera before stopping the old one. The microphone works the same
way between recordings. Don't go back to stopping tracks on unmount; that brings the prompts back.

The microphone is now asked for right after the camera opens, not on the first hold of the
shutter: a prompt in the middle of a hold ended the gesture, so the first video never recorded.
Its track stays muted until a recording starts.

## 2026-11-05: one Share button with a sheet, not Send and Share

A post's footer had four buttons (Like, Comment, Send, Share). Send and Share are now one Share
button opening a bottom sheet: chat heads first (sending in a chat is the share people use most),
then Copy link and More… (the system share sheet, shown only where `navigator.share` exists). The
sheet is the place to grow: reposting to your own wall and app-specific targets (Instagram,
TikTok, Messenger) belong in its second row. Every route still carries only a reference or a
`/posts/:id` link, so the post's audience applies wherever it lands.

## 2026-11-05: a repost is a reference row, and the original's audience always wins (016)

A repost is a `food_posts` row holding only `repostOf`, never a copy of the post: copying would
let content outlive its author's deletion or audience change. Every feed read checks the
repost's own audience (so a friends-only repost reaches the reposter's friends) and then the
original's, loaded fresh (so it reaches only those who could read the original anyway). For a
friends-only post that means friends of both. One-tap reposts copy the original's audience
rather than asking; a private post cannot be reposted at all. The `requestId` `repost:<id>`
reuses the existing unique index for idempotency, and a repost id is never addressable, so likes,
comments, reports and imports can only ever reach the original.

## 2026-11-05: sharing outside the app shows only what a stranger may see (017)

A Story image or a link preview leaves the app for good, so both follow the strictest audience.
The image is offered only for your own posts (you choose to show your own) and public ones
(`canShareImage()`); a friend's friends-only post never becomes a picture someone can repost
anywhere. It is drawn in the browser from what the viewer already has, so nothing new is stored.

Link previews need an unauthenticated read, because crawlers have no session. That is the
`@Public()` route `GET /public/posts/:id/preview`, deliberately narrow: public, live, original
posts only, a 404 that does not distinguish "hidden" from "missing", and a projection of title,
short caption, author name, totals and one signed photo. Everything else gets a generic preview.
Keep it the only public posts route, and keep the web page itself behind sign-in.

The canvas loads the photo with `fetch` and `createImageBitmap`, not an `<img>`: the post's own
`<img>` fetched the same URL without CORS, and reusing that cached copy taints the canvas so it
cannot be exported. The image is rendered when the sheet opens, because iOS only lets
`navigator.share` run within the tap that started it.

## 2026-11-05: one palette for calories and macros

`apps/web/src/lib/macro-colors.ts` holds the colours (`MACRO_COLORS` hex for SVG and canvas,
`MACRO_TEXT` classes for text): calories green because they are energy, protein purple, carbs
blue, fat amber. The Home widget, Food page, rings, Story image and OG card had drifted into
three different palettes. Use the constants; don't write a macro hex at a call site.


## 2026-11-11: CI runs the quality gate on every push, with no services

`.github/workflows/check.yml` runs `npm ci` and `npm run check` on every push to main and every
pull request, on the Node version in `.node-version`. Nx Cloud is off (`NX_NO_CLOUD`).

**Why now, before any launch:** the project commits straight to main, often many times a day,
and `npm run check` only ran when someone remembered. Polishing touches shared code (posts,
sharing, the shell) where a quiet regression is easy to miss on a phone.

**What it does not cover:** it needs no MongoDB and no secrets, so it does not boot the app.
CLAUDE.md's "Verifying a change" still applies; CI is the floor, not the check.

**Access tests:** the same change added specs for `AccessService` and `ModuleAccessGuard`,
`SocialService` (profiles, diaries, search, connection actions across blocks) and money widget
sharing. They assert that a refused viewer never causes the owner's summary to be computed, not
only that the response is empty, so a leak through a later field cannot hide behind a filter.

## 2026-11-11: a Claude session works GitHub issues labelled `claude`

A long-running Claude session on the owner's Mac checks issues every 15 minutes and follows
`.claude/issue-watcher.md`. It runs as one session rather than a GitHub Action so it keeps
context across questions and answers; the cost is that the Mac must stay awake. The repo is
public, so it acts only on issues the owner labelled and comments the owner wrote, and marks its
own comments (they post under the owner's account) with `🤖 **Claude watcher**`. Finished work
goes straight to `main` because the project is a test environment; revisit both when it launches.

## 2026-11-12: For You shows only discoverable authors, and only originals

Spec 018 (issue #2). Public has always meant "any signed-in member", but until now a stranger
reached someone's public posts only by opening their profile. A feed pushes them to everyone, so
an author who switched off "Let people find me" would be surprised to be broadcast; For You
therefore takes candidates only from `discoverable` profiles. Reposts are not candidates, so the
same original never appears twice; reposts become a ranking signal in #3. A page shows at most two
posts per author and skips the rest rather than deferring them, the simplest rule that stops one
prolific poster filling the page until #3 ranks properly. Its cursor is keyed separately from
Wall's so positions are never interchangeable. The `forYou` flag stays off for production until
image moderation exists (roadmap launch gate).

## 2026-11-13: For You interests match published topics only

Issue #10 (owner decisions). Interests are explicit, private choices stored in `feed_preferences`,
never an inferred profile and never health attributes. A broad interest is defined by the post
topics it matches (#8): diet tags, or a few caption hashtags. That keeps the promise honest (an
interest can only lift posts that actually say they're about it) and means the catalogue can grow
without touching ranking. Interests only add to a score; they never filter, so a thin interest
cannot empty the feed. *Clear interests* and *Reset recommendations* are separate: one forgets what
you chose, the other what you did. The setup step is optional for existing members, offered through
the existing setup continuation, and never blocks Home.

## 2026-11-13: For You ranking v1 stores a short-lived order, and reads no nutrition

Issue #9 (owner decisions on the review). Ranking is derived on read like everything else, but a
ranked feed cannot be paged by position the way a newest-first feed can: likes arriving between
pages would move posts across the page boundary, so a reader would see some twice and miss others.
So a first page stores **only the order**: `for_you_sessions`, one row per viewer, ≤ 300 post ids
with reason codes, deleted by a TTL index after 30 minutes. It is the one exception to principle 3
in posts. It holds no content and no scores, and every page re-reads and re-checks its posts, so
the cache can never show something the viewer may no longer see. Budget: ≈ 15 KB a viewer.

Inputs are the viewer's own likes, comments and reposts (90 days) and, later, chosen interests.
**Imports are not a signal**: they are recorded only in the viewer's private food rows, and even a
post-id-only read crosses the nutrition boundary; a future social "save" event could carry them
after its own privacy review. Exploration is seeded per session rather than random so ranking stays
deterministic and testable. `forYouRanking` is a separate flag from `forYou` (the production
moderation gate), off for production. Hiding an author stays an exclusion, not a down-weight.

## 2026-11-12: For You ranking is on hold; Not interested ships first

Issue #3 asked for signals, an interest profile, topics, ranked paging and metrics at once. The
owner chose to validate the plain For You feed with real use first: ranking, onboarding
interests, impression tracking and the TTL feed-session design are on hold, and #3 stays open as
the umbrella. What shipped is the user control (task A): Not interested and hide an author, in
`feed_feedback`. Hiding an author excludes them rather than down-weighting, because with no
ranking there is nothing to weigh; it can become "show fewer" when ranking exists. Recorded rule:
private nutrition logs, weight, targets and Apple Health never drive recommendations.

## 2026-11-12: Training comes before diet plans, and its catalogue is facts only

The owner wants programs (diet, training or both, possibly paid). Programs need both halves, so
training was built first (spec 020). Its exercise catalogue is seeded from free-exercise-db,
whose data is public domain, but **only its facts** are imported: its images have no stated
source and an open issue claims some come from ExRx.net, and its instruction text has the same
unknown origin. So shared exercises have no pictures or instructions yet; licensed ones are a
later addition. The catalogue seeds itself at boot (production needs it, the free tier has no job
runner) and only when the file's `version` changes. One open workout per person is enforced by a
partial unique index, which is why `status` is stored next to `endedAt`. Sets are their own rows
so two devices never overwrite each other. Training produces no burned-energy figure: Apple
Health's Active Energy already feeds Food, and counting a workout too would double it.

## 2026-11-12: Profile replaces Menu as the last tab; own profile decided by who you are

The feed links every author to `/people/:id`, and `ProfileView` chose "own" from whether the
route had an id, so your own name opened your profile as a stranger. "Own" is now decided from
the signed-in user, and `/people/<your id>` redirects to `/profile` so the Profile tab is lit and
there is one URL for one page. Menu moved behind a ☰ on your profile: people visit their profile
far more often than settings, and a fifth tab would crowd the New post button. Accounts without
social keep Menu as the tab, because they have no profile.

Profile photos reuse the food-photo path rather than a new upload type: an ordinary image upload,
copied server-side to `avatars/<userId>/` so a post using the same capture never shares the file.
The browser crops to a 512 px square because the photo is drawn beside every post in a feed; a
2048 px original there would be wasted bandwidth. The photo is identity, so it has no audience of
its own; it is signed wherever the name is shown, after that response's own check. Only your own
profile carries a friend count: showing other people's counts would reveal the size of a private
list. No cover photo: it would be a second upload flow for little, and the owner wanted the page
to stay serious.

## 2026-11-12: Training search ranks in memory; a workout's machine may be corrected

**Search ranking (spec 020 US2).** `GET /training/exercises` filters in Mongo and ranks in the
service: name or alias starts with the query, then a word starts with it, then it appears inside a
word; recent use (90 days) first within each tier. Ranking needs every match before paging, and the
catalogue is under a thousand rows, so it is done in memory with a 2,000-row cap rather than with an
aggregation or a search index. Atlas Search is the move if the catalogue or private rows grow by an
order of magnitude. The third tier exists because "row" otherwise listed "Ball throw" among the rows.

**The machine part of a snapshot is correctable.** `workout_exercises.snapshot` still never
refreshes from the catalogue, but `PATCH …/exercises/:weId {machineId}` sets the machine and copies
its current name and brand. Saying which machine was used is a fact about the workout being
corrected, not a catalogue change leaking backwards; renaming the machine afterwards changes no past
workout.

**Measure is locked once an exercise is logged** (409 `MEASURE_LOCKED`) rather than migrating old
sets, whose fields were validated against the old measure.

**`Modal` renders a `<form>` only when it has `onSubmit`.** The training picker opens "Create
exercise" and "New machine" (form modals) from inside a plain modal; every `Modal` used to wrap its
body in a form, so those nested one form in another (invalid HTML; React warns and the inner form is
unreliable). A modal without `onSubmit` never submitted anything, so nothing else changes.

## Group feature access has no "default" option

The access screen offered "Built-in default" for a cohort, which hid the value production users
actually got behind code in `resolveFeatureAccess`. `GET /api/access/users/policies` now returns
each cohort's resolved `access` map and the group editor saves the full map, so the admin sees
and owns every value. The code fallback remains only for a feature never saved for a group (a new
flag ships with it), and it is shown as a concrete value, not as "default". Individual accounts
keep "Group default", because inheriting from the group is meaningful there.

## 2026-11-12: Training estimates use Epley; kg/lb is display only

**Epley** (`load × (1 + reps / 30)`, one rep = the load) is the 1RM estimate, used only for
working sets of 1–12 reps: past about 12 reps every formula drifts, and Epley and Brzycki agree
closely below that. The estimate is never a bare number: it carries `basis` (formula, the set
it came from, and the weigh-in day for bodyweight work) and the UI prints it (principle 6).

**The weight unit changes no stored number.** Weights are whole grams; `training_profiles.weightUnit`
only decides how they are shown and how a typed value is read (1 lb = 453.59237 g, rounded to
grams once). Display keeps two decimals, so 225 lb reads back as "225 lb" and 1.25 kg plates
survive; one decimal would have shown 101.25 kg as 101.3. The Home card is built on the server,
so the summary carries the unit, read without creating a profile row: a dashboard read should
not write.

## 2026-11-12: When a training set counts as a personal record

Records (spec 020 US3) are computed on read from every set of an exercise, in **done order**
(session day, session start, set order). `loggedAt` is not used for order: a set added to last
week's workout today still happened last week.

- **A set is marked only once there is an earlier session to beat.** Otherwise a first workout
  marks every heavier set as a "PR", which teaches people to ignore the badge. Within a later
  session, each set that beats everything before it is marked, so a progression of top sets can
  all be records.
- **Marks look backwards only.** A set's marks depend only on earlier sets, so a later set never
  removes an earlier badge, and deleting or lowering a record set hands the record to the true
  best remaining set with no stored state to clean up.
- **"Most reps" on weighted exercises is at this load or heavier.** Comparing reps across loads
  would make light, high-rep sets the only reps records. The current best of the kind is still
  "most reps in one set", shown with its load.
- **Bodyweight loads need a weigh-in on or before the day.** Without one there is no load, so no
  volume, heaviest or 1RM: no figure rather than a guessed one (FR-020). The weigh-in day travels
  with every figure that used it.

## 2026-11-12: Badge awards are stored facts; progress is derived

Profile badges (spec 022) store one row per person, badge and tier the moment a tier is reached,
and nothing else about progress. The award is a fact about a moment, like a published post, not
a cache of a live value. It is never recomputed, edited or deleted, so later edits to history
cannot revoke it.
- **Why it has to be stored:** unfriending unsets `acceptedAt` and sets the pair back to
  `none`, so "had a first friend" cannot be derived afterwards. Deleting meals would likewise
  revoke streak badges.
- **What stays derived:** streak lengths, totals and on-target days are computed on every
  evaluation (principle III).

**Evaluation is triggered by the browser.** There is no event bus, the free tier allows no
worker, and Nutrition, Training, Posts and SocialGraph must not import Badges (Posts imports
Social, so a cycle would follow). So evaluation runs on the badges read and on a throttled,
unawaited `POST /badges/check`. The web fires it from the API client's `onSuccessfulWrite` hook
after qualifying writes, and once at app start. Writes from MCP or a Shortcut are picked up at
the next app start.

**"On target" uses the starting target.** It is the target before the Apple Health activity
adjustment, with the weigh-in in effect on that day. The adjustment depends on Health samples
that are deleted on disconnect, so it cannot be reproduced for past days. Weekly banking already
uses the same figure. The Food profile is not versioned, so past days are judged against the
current goal; this is labelled in the badge's description.

**Earned dates come from history.** An award is dated the day the history reached the tier, not
the day the check ran. Launch backfill and back-dated logging then follow one rule, and no "first
evaluation" marker is needed.

## 2026-11-12: How workout plans become a workout (spec 023)

- **A started plan copies its targets onto the workout (`planned`) — a third snapshot.** Editing
  or deleting a plan must not change a workout in progress or in history, and the suggestions must
  survive a reload or another device. Reading the plan live would let an edit rewrite a workout.
  Suggestions are not stored as unlogged sets: every volume, record and summary query would have
  to exclude them forever.
- **Logged sets use targets up in order; nothing links a set to a target.** "Three sets of eight"
  means three sets, so the open suggestions are `targets.slice(loggedCount)`. No extra field to
  keep consistent through edits and deletes, and deleting a set brings its suggestion back.
- **A swap is a new row.** `exerciseId` stays immutable on a workout exercise, so swapping replaces
  the row in the same position, and only before any set is logged.
- **One document per plan, with stable inner ids.** A plan is read and saved whole by one person;
  sessions point at a workout `id`, so ids survive edits and re-seeds (seeded workouts use the
  file's keys).
- **Nested Mongoose classes need `@Schema()`.** The plan's workout/exercise/target classes first
  had only `@Prop`s and `SchemaFactory.createForClass`; Mongo then stored every workout as `{}`
  while every unit test (on the in-memory fake) passed. Found by running the app. A string-union
  field also needs an explicit `type: String`, or the API refuses to boot.
- **Own plans are replaced whole (`PUT`), last write wins.** One person edits a plan, usually on
  one device; a patch language for nested lists (move, insert, remove) would be most of the code
  for no gain. What must not be lost is identity, so a sent `id` is kept and an `id` the plan does
  not have is refused (400) rather than trusted: a client cannot invent ids that sessions point at.
- **A copy is unlinked.** `copiedFrom {planId, name}` is a label for "Based on", never followed:
  updates to a ready-made plan do not flow into copies, and deleting the original changes nothing.
- **Progress and "next" are computed on read from sessions** (principle III). Storing a
  "current workout" pointer would have to be repaired on every session delete and edit; reading
  the sessions that carry `plan` needs one indexed query, and a deleted session just stops
  counting. An open session counts as done, so the next suggestion moves on as soon as you start.
- **An own exercise a plan uses is archived, not deleted**, as one a workout used already was, so
  a plan never names something that no longer exists.

## 2026-11-12: The badge notification is the one a person sends themself

**Decision.** `badgeEarned` is registered with `selfAllowed: true`, and `shouldNotify` skips
its `'self'` rule only for such a type. Activity keeps a `selfAllowed` type's own rows too.

**Why.** The `'self'` rule exists so a person never hears about their own like or comment, and
it is the safeguard that stops every other type from notifying the actor. A badge is the first
event that is about the recipient's own doing, so actor and recipient are the same person. A
per-type opt-in keeps the rule for everything else instead of weakening it globally.

**Also decided.** One push per evaluation, not per award, so the first check after launch (which
may backfill several badges) sends one "You earned n badges". Training consistency counts weeks
with two workouts, not consecutive days, because rest days are part of training.

## Training colours are derived, not stored (spec 024)

**Decision.** Training's colours come from data it already has: an exercise's first primary
muscle (or its measure, for cardio) and a plan's position among the ready-made plans, else a hash
of its id. Nothing is persisted and the API did not change. Colours are `--train-<hue>` CSS
variables, themed per theme block, plus `-solid` variants for white text.

**Why.** A stored colour would be a second source of truth for something the muscles already say,
and a user-picked plan colour is a feature nobody asked for yet. Two variables per hue because
one value cannot be both readable as text on white and dark enough under white text in both
themes. Plan colours by seed position, not hash, so the four ready-made plans never collide.

## 2026-11-12: Sticky content sits under the header and fills the status-bar band itself (issue #4)

**Decision.** The app header publishes `--header-offset` (its height while shown, `0px` once
hidden) and `--header-band` (`0px` while shown, `var(--top-chrome)` once hidden) on `<html>`.
Content that sticks to the top (the workout's rest timer) uses `top: var(--header-offset)`, a
solid background and `padding-top: var(--header-band)`.

**Why.** Home's feed tabs once stuck at `--top-chrome` when the header hid, and the iOS status-bar
band above them showed through hollow, so they were made non-sticky (spec 019). The rest timer has
to stick, so it fills that band itself, as the chat header does. On Training the header never
hides, so today it simply sits under the header. It is the same element made sticky, not a copy
shown on scroll, so its state can't fork and there is never a duplicate.

## 2026-11-12: Supersets are neighbours with the same key, and logging stays per exercise (spec 025)

**Decision.** A superset is a `superset` key on plan and workout exercises; only adjacent
exercises with the same key count. Sets are still logged on each exercise. Done, current and
the rest after a set are derived in the domain lib, never stored.

**Why.** A superset changes the order you do things in and when you rest, not what a set is, so
history, records and 1RM need no change. Adjacency instead of a group table means reordering can
never leave a broken group behind: an exercise moved away simply stops belonging. A key rather
than a "linked to next" flag, because a flag would follow the exercise when it moves and silently
link it to its new neighbour.

## 2026-11-12: A workout's rest is its own field, not an edit to `planned` (spec 025)

**Decision.** Changing an exercise's rest during a workout sets `workout_exercises.restSeconds`;
`planned` stays the frozen copy of the plan. Saving it to the plan is a separate, explicit PUT of
the person's own plan.

**Why.** `planned` is a snapshot (the meal rule): editing it would make it lie about what the plan
said. The timer's ±15 s and Skip are not stored at all; they are about this one rest.

## 2026-11-12: No live notification for a running workout (spec 025)

**Decision.** The open workout is shown by a bar inside the app, not by an ongoing notification.

**Why.** A PWA cannot make one: iOS Live Activities need a native app (ActivityKit), and the web
Notification API has no ongoing or chronometer notification on Android; the scheduled-
notification proposal (Notification Triggers) was abandoned. A rest-over notification through
the existing web push is possible and is the natural next step.

## 2026-11-12: Rest-over pushes are personal reminders, timed in memory (spec 025)

**Decision.** `restOver` is a `personal` notification type sent with `NotificationsService.remind()`,
not `notify()` with `selfAllowed`. The browser tells the API when the rest ends; the API holds one
`setTimeout` per person and never stores it.

**Why.** `selfAllowed` exists for a member's own doing reported back to them (a badge) and stays
limited to that; a reminder has no actor at all, so the actor, block and mute rules are
meaningless for it rather than bypassed. Only the browser knows the rest (superset rule, ±15 s,
Skip), so it must send the time. In memory because the free tier has no job runner and a rest
lasts minutes: losing a pending alarm on a restart costs one missed reminder, and storing it
would persist something derived. **Cost:** with more than one API instance, an alarm lives on
whichever instance received the last update; it still fires once.

## 2026-11-13: Training levels are computed on read, from your own finished workouts (issue #5a)

**Decision.** An uncapped level from XP for meaningful finished workouts:
- 100 XP each, plus up to +20 for extra sets.
- Weekly and daily diminishing returns: 4 full a week, then 2 half; a second workout in a day earns half.
- A quadratic curve: `17 × L` XP from level L to L+1.
- Computed by a pure function on every read; nothing about it is stored.

**Why.**
- **Deriving it** (principle III) means edits, deletions and backfilled history need no special
  handling and the rules can change without a migration.
- **Sets rather than kilograms** for the bonus, because XP measures participation, not strength.
- **Diminishing returns rather than a cap**, so farming earns little, nobody is pushed past about
  six sessions a week, and rest is never penalised.
- **The quadratic curve** gives quick early levels and about level 100 after five years at three a
  week (the owner's calibration target), with no maximum.

**Also decided.** Strength ranks (#5b) are not built: using other members' private training data,
the cohort threshold and the reference data need explicit owner approval first.


## 2026-11-13: For You measurement is built but off for everyone, with pseudonymous keys (issue #11)

**Decision.** Count what For You shows and what people do with it as **daily aggregates only**,
behind `forYouMetrics`, which is **off for every cohort and the developer** until turned on
(`DEFAULT_OFF_FEATURES`, a new rule in `resolveFeatureAccess`; the developer follows the internal
group's value for these). De-duplication, visits and the daily cap use **HMAC keys** keyed by a
secret derived from `JWT_SECRET`, kept 2–8 days. Opting out in Settings stops counting at once and
deletes the account's keys. The metrics never feed ranking.

**Why.**
- **Building, not collecting.** The owner lifted the hold for building only. A flag that is off by
  default even for the developer means existing code collects nothing until someone decides to.
- **HMAC, not a plain hash.** A SHA-256 of a user id, post id and day can be reversed by anyone
  holding the database, because the inputs are guessable. With a keyed HMAC only the server can
  link a key to an account. That is still pseudonymous, not anonymous, and the docs say so.
- **Aggregates, not events.** No row says who saw what; a per-account history cannot be built from
  stored data beyond the 2-day key window, and only with the secret.
- **Rates need 30.** A rate over three views describes three people, not the post.

**Not met / open.** A post with one known viewer still shows a count of one to the developer.
There is no per-IP or bot defence beyond per-account limits. Rollout needs a separate decision.

## 2026-11-13: Strength ranks are personal, fixed-standard and derived (issue #5b)

**Decision.** Rank each standard lift against **fixed, versioned published standards** (an
allometrically scaled Epley one-rep max, or reps for push-ups), never against other members.
Show a **current** rank (best valid set in 90 days; none → inactive, never lower) and a
**highest-ever** rank (each set judged by the benchmark version of its day). **Store nothing:**
both are recomputed from the member's own sets and weigh-ins on every read. Standards (men's or
women's) are the member's own explicit choice in the training profile.

**Why.**
- **Owner decision**: fixed benchmarks replaced live population percentiles, so no cross-member
  data is collected and workouts stay private.
- **Derived, not persisted**: edits, deletions, backfills and corrected weigh-ins need no special
  handling, and "never lost to a later benchmark" holds because old versions stay in code with their
  date ranges. Persisting achievements would have kept ranks earned from data later found wrong.
- **2/3 exponent** rather than load ÷ body weight, which over-rewards light lifters; no height or
  age, which would need evidence and data we don't have.
- **An explicit standards choice** rather than reading `sex` from the Food profile: a training rank
  should not quietly depend on a nutrition field, and the member can see and change it.

**Open, for the owner.** The v1 thresholds are a draft (`v1-draft`) until reviewed; whether two
standards sets (and these references, 80 kg and 60 kg) are the right categories; the exercise list.

## 2026-11-13: Tournament seasons run on Tbilisi time and group by division, mixing standards (issue #12, proposed)

**Status: superseded** by "Tournaments run on UTC, in separate categories chosen with consent" below: the owner chose UTC and separate men's and women's categories.

- **One clock for everyone.** A tournament needs a single lock and finish instant for every
  entrant, unlike meals and payments, whose day belongs to one person. Asia/Tbilisi is UTC+4 all
  year, so there is no daylight-saving edge. A set still belongs to the month by its workout's
  own `day`.
- **Lock, then grace.** Enrolment locks at 00:00 on the 1st, with no late entries, so groups are
  formed once and never reshuffled. Three days of grace let late-logged workouts count. A set
  saved after grace never counts, which is what makes final standings final.
- **Groups mix men's and women's standards.** A milestone is already normalised to each member's
  own standards. Splitting groups by standards would tell up to 100 people which one a member
  chose.
- **Sparse is honest.** Short divisions widen upward, and the widened range is shown. An exercise
  with fewer than 3 entrants has no tournament that month. Nobody is invented.
- **Snapshots are coming.** Entries will snapshot rank and baseline at lock, and results will be
  frozen at finalisation. This is a deliberate exception to "derived never persisted", for the
  same reason as `meal_entries.facts`: a later edit or benchmark change must not rewrite a
  finished competition. Not built yet.

## 2026-11-13: Rank standards v1-draft-2: researched, more exercises, machines, capped work capacity (issue #5)

**Owner direction (2026-11-13):** fixed, stable, research-informed thresholds per exercise;
separate variants including machines; separate men's and women's standards; a modest, capped
work-capacity part; no invented percentiles; no automatic calibration; any later population
analysis needs its own privacy and consent decision.

- **Derived from a few base lifts, by ratios.** Men's back squat, deadlift, bench, pull-up and dip
  thresholds are set directly. Variants are a base times a ratio from the research (front squat
  0.80, incline 0.80, overhead press 0.65, …). Women's thresholds are the men's times a factor
  per movement family. Each threshold is therefore explainable in one line, and a later
  correction changes one number rather than forty. The full evidence and its strength are in
  `docs/modules/training.md`.
- **Legend stays below world records.** It is held at about 65–80% of IPF raw records at the
  reference weight, and a test fails if it passes 85%.
- **Machines get their own, rougher standards** instead of being excluded. A free-weight lift
  still does not count a set with a specific machine attached, because that is not the lift.
  No research compares machines, so the panel says machine ranks are rough.
- **Work capacity is scored per workout and capped.** +1% for each hard set (≥ 75% of the
  workout's best) after the first, up to +5%. It is per workout so that spreading sets across the
  week, or logging dozens of light sets, earns nothing. It is capped so that it moves a rank by
  about one division at most. Tier starts stay pure strength. This replaces the earlier "no
  work-capacity component" decision, on the owner's direction.
- **Still a draft.** The version is `v1-draft-2`, which replaces `v1-draft` in place (drafts may
  change). v1 is frozen only after the owner reviews it. After that, changes are new versions,
  and highest-ever ranks are kept under the version of their day.

## 2026-11-13: Tournaments run on UTC, in separate categories chosen with consent (issue #12)

Owner decisions on #12. Scoring followed later the same day (next entry).

- **UTC is canonical.** Every boundary is a UTC instant; the web shows it in local time. It
  replaces the proposed Tbilisi clock: one instant for everyone, with no zone the app has to
  explain.
- **Separate categories, chosen explicitly.** Men's and women's tournaments are separate,
  matching the separate standards. The member picks the category, told that group members will
  see it, and it must match the standards their rank uses. The join is refused rather than
  silently converted, so the private standards setting is only ever disclosed by the member's
  own choice. The recorded `consentVersion` makes a later change to what is disclosed require
  fresh consent.
- **The lock is a snapshot, formed lazily or hourly.** Groups and each entrant's frozen rank are
  written once, at the first read or hourly job after the lock. They are the second exception to
  "derived never persisted", for the same reason as `meal_entries.facts`. A unique
  `tournament_locks` row makes formation happen once across instances; a stale claim is taken
  over. The rank at the lock counts only sets saved before the lock instant, so a backdated set
  logged later cannot change the group.
- **Retention by TTL.** Every row expires 12 months after the season finalises, so retention
  needs no job. Withdrawal deletes the entry at once rather than marking it.

## 2026-11-13: Tournament scoring: absolute strength with a capped improvement bonus (issue #12)

Owner-approved formula: `best × (1 + min(5%, improvement / 15% × 5%))`. The choices made in
building it:

- **Strength alone.** `best` and the baseline strip the rank's work-capacity bonus
  (`basis.strengthScore`). Otherwise extra sets would buy a higher score, which the owner ruled
  out.
- **The baseline is frozen at the lock, from sets saved before it.** A post-lock edit, deletion
  or backdated set can't move it. Season sets must be dated in the month and saved before
  `finalizesAt`.
- **Rounding never grants a bonus.** Improvement and bonus are whole basis points rounded down;
  the score is rounded to a whole unit. Exact ties are therefore exact integer equality, and
  they share the place.
- **A replaced draft withholds the bonus.** Ranks are still drafts that can be replaced in place.
  If the version frozen at the lock is gone, the season is scored on the current standards with
  no bonus, because a baseline under other standards would invent or hide improvement. Flagged
  to the owner.
- **Live, then frozen once.** Standings are derived on read during the season. Results are
  written once at `finalizesAt` by a conditional update, so the results reminder goes out once.
  Places are derived from frozen scores and current members, so leaving still takes effect.
- **Others see place and score only.** The breakdown (best, baseline, improvement, bonus, day)
  goes to the viewer alone, matching the owner's privacy limits.

## 2026-11-13: Rank standards v1-draft-3: 280 exercises, provisional ratio standards, load conventions everywhere (issue #5)

Owner direction: rank substantially more of the catalogue, keep variants distinct, label weaker
evidence instead of excluding it, and make the weight convention obvious.

- **Ratios to a main lift, labelled provisional.** There are no published tables for most
  isolation, dumbbell, cable and machine lifts. Each one is a typical ratio to the squat,
  deadlift or bench standard, and is flagged `provisional`. The rank shows a "Provisional" tag
  and explains it, instead of the exercise staying unranked.
- **Variants stay distinct.** Smith, machine, cable, EZ-bar, dumbbell and barbell versions each
  have their own standard and load convention. A Smith press is never a bench press, and the
  rules that keep machine sets off free-weight standards are unchanged.
- **Every standard states how load is entered, and logging shows it.** A set entered per pair
  instead of per dumbbell, or with the sled's weight included, would rank wrongly. The note comes
  from the standard (`rankLoadNote`), is shown under the exercise in a workout, and is derived
  on read, never stored.
- **The catalogue measure is checked, not assumed.** A test pins every standard to its catalogue
  row and that row's measure. That is how the 17 body-weight lifts filed under "other" equipment
  (weighted pull-ups, ring dips…) were found to be logged as weight only; they stay excluded
  rather than ranked on the added weight alone.
- **Reps tiers are at least 3 apart**, so every division is reachable. That moved women's push-up
  Explorer from 2 to 3 reps.
- **Still a draft.** `v1-draft-3` replaces `v1-draft-2` in place. Not frozen, production off.


## 2026-11-13: Weighted pull-ups and dips as body weight plus a signed load; a season keeps one standard; rank standards v1-rc1 (issue #5)

Owner direction (12:55Z): support weighted pull-ups, dips and related lifts without reinterpreting
history; freeze one standard per tournament season; check the standards systematically against
public evidence and propose a named release candidate, without enabling production.

- **Signed load, not a new measure.** `bodyweight_reps` now accepts added weight *or* assistance,
  never both. A new measure would have split Pullups' existing history; the signed load reads
  every existing body-weight set exactly as before (they carry no assistance) and lets assisted
  Pullups and Dips count, which v1-draft-3's doc wrongly claimed they already did.
- **The catalogue measure changes; history does not.** Catalogue v2 measures 16 "other" pulls and
  dips as body weight. Sets keep their snapshot measure, so a weight-only set logged before stays
  weight only. Reading it as "added load" would have been a guess (some people log the total), so
  those sets are left out of the new measure's figures and counted (`earlierMeasureSets`)
  instead. Converting them would need each person to say which they meant: a migration choice
  for later, not taken silently. Sled Row stays weight × reps: the sled is the load.
- **Nine of the 17 stay unranked** with reasons: muscle-ups (skill), one-arm chin-up (no data),
  rare chin variants, a combination drill, a feet-on-floor dip, an unclear row setup, the sled.
- **A tournament copies its standard at the lock.** A version name could be resolved to a
  replaced draft, which forced the "bonus withheld" fallback. The copy (`lockedStandard`) makes
  the season immune to new versions and measure changes; the fallback remains only for entries
  locked without a copy, of which there are none.
- **Spread for ratio standards.** Public app-user tables (Strength Level) showed constant ratios
  were up to 2× too strict at the top for small isolation lifts, and their implausibility ceiling
  would have discarded genuine sets. Ratio standards now widen above Explorer by
  (base_i / base_Explorer)^spread: 0.5 for small raises, flyes and kickbacks, 0.25 for other
  isolation lifts and machines. Kickbacks and rear-delt raises moved from 0.09–0.10 to 0.11–0.12
  of the bench. The bent-over low-pulley lateral was dropped: its divisions are about 1 kg apart,
  finer than stack plates.
- **v1-rc1** is the name for review. Still `draft: true`; freezing it is the owner's go/no-go.

## 2026-11-13: Strength standards v1 frozen (issue #5)

The owner approved promoting `v1-rc1` to official `v1`. It is the same definition: 287 standards
with the same thresholds, mappings, load notes and labels. A test checks a sha256 fingerprint of
the content, taken from `v1-rc1` before the promotion.

- **Why a fingerprint test.** Nothing else stops an innocent-looking ratio edit from moving every
  rank. A failing fingerprint says plainly that a frozen version was touched; the fix is a new
  version, not a new fingerprint.
- **Why an alias instead of keeping the old name.** "rc1" in the UI and API would read as
  unfinished. `v1-rc1` → `v1` keeps any record made under the old name (a tournament entry's
  `lockedVersion`) resolving to the same standard, so it is not treated as a replaced draft.
- **What freezing does not do.** `trainingRanks` stays off in production, and weight-only sets
  logged before catalogue v2 stay as logged.

## 2026-11-13: Tournament release readiness: no machine tournaments, reminders once per season, an erase hook (issue #12)

- **Machine and cable standards have no tournament.** The owner asked not to claim
  cross-machine fairness. Machines are private rows (`training_machines`), so two members'
  "Leg Press" can be different sleds with different cams and carriage weights, and the app can't
  tell. `tournamentExclusion()` excludes all 99 `machine: true` standards of v1, and ranks are
  unchanged. Free weights are safe because machine sets never count toward a free-weight
  standard. The way back is a shared machine identity, not a looser rule.
- **The enrolment reminder moved into the hourly job, with a unique row per season.** The daily
  00:10 cron sent nothing if the server was down at that minute, and two instances (or a manual
  rerun) would each have sent it. The trade-off: a crash between the claim and the sends loses
  that month's reminder. Losing one is better than sending two, since a reminder is optional and
  a duplicate costs trust.
- **`eraseMember()` exists before account deletion does.** Deletion is not claimed. The hook
  removes entries, group membership and frozen results, so the future flow has one call to make
  and a test that says what it must remove.
- **The group view reads `method` and `standardsVersion` from the frozen copy.** It used to read
  today's rank view, so a later release could have changed how a finished season's scores were
  labelled.

## 2026-11-14: One exercise picker; private machines retired without a migration (issue #14)

**An exercise names its equipment, and there is no machine step.** Adding an exercise was two
choices (the exercise, then which of your machines), and the machine was a private record with a
name, brand and photo. The machine added nothing the exercise could not say, and it was a second
catalogue to keep. Now picking an exercise adds it; equipment is a filter and a label. The
`/training/machines` routes and every `machineId` input are gone (an old client sending one gets
a 400 from `forbidNonWhitelisted`, rather than having its choice silently dropped).

**No data was migrated, on purpose.** Every history query, record, statistic, rank and tournament
figure was already keyed on `exerciseId`; the machine sat on top as an attribute. So nothing needed
re-pointing. Past workouts keep `machineId` and the frozen machine name, shown read-only, and
`training_machines` rows stay because those ids point at them. Rewriting history to "canonical"
exercises would have meant guessing what a free-text machine name meant.

**The ambiguous case stays as it was.** A free-weight exercise logged with a machine attached (a
barbell squat on a Smith machine) is really another movement. Ranks already left those sets out of
the free-weight standard, and they still do, so no rank or tournament score moves. They are
not re-pointed to a machine exercise, because that would silently add sets to another rank;
`npm run training:machines-audit` lists them for an explicit decision instead.

**Naming over merging.** Catalogue v3 adds "(Machine)" or "(Cable)" to the 19 machine and cable
rows whose dataset names hide it, keeping the old name as an alias. Look-alike rows (plate-loaded
*Leverage Chest Press*, selectorised *Machine Bench Press*) are not merged: merging shared rows
moves people's history and rank standards between exercises, which is the silent combining the
issue rules out.

## 2026-11-14: Rank emblems and the rank journey (issue #13)

**Signed off before building.** The emblems were shown as a concept sheet first and the owner
approved the direction and five defaults: the silhouettes and materials, pips for III/II/I, Legend
at the top of the ladder scrolled to the member, motion only on Legend's rays (none under reduced
motion), and entry points on each exercise's rank card and the training level.

**A shape per tier, not a colour per tier.** The old badge was one hexagon in eight gradients with
the tier's initial, which leaned on colour. Each emblem now has its own silhouette and glyph, and
the division is a count of filled pips with the empty ones outlined, so both read in greyscale.
The rank stays written as text everywhere, so emblems are `aria-hidden` unless labelled.

**The journey only reads the rank view.** `rankLadder` and `oneRepMaxToNextGrams` are pure
functions over the view the API already returns; frozen v1 thresholds, scoring and tournament
rules are untouched. The "load still needed" figure runs the score formula backwards, assuming the
same body weight and work-capacity bonus, and is labelled "est" (principle 6). Opened from the
training level, the journey shows the tiers alone: thresholds belong to an exercise, and there is
no account-wide strength rank by design.

## 2026-11-14: Updating a plan day from a workout is a patch, with per-day revisions (issue #15)

**A patch onto today's day, not a copy of the workout.** Copying the workout over the day would
undo anything edited after the workout started, and would turn this workout's performance into
next week's prescription. `planDayUpdate` instead applies only what the workout changed (added,
removed, swapped, moved, rest, superset) to the day as it is now; everything else stays.

**Removal must be explicit.** Finishing drops planned exercises with no logged set, so after a
workout "not done" and "removed" looked the same. Treating every missing one as a removal would
silently shrink a plan after one short session. `removedPlanExerciseIds` records deliberate
removals from now on; workouts logged before this never propose removals.

**Never a weight, never an unlogged set.** Targets are derived only where there are none to keep
(a new exercise, a swap to another measure): one per logged set, type plus reps, time or distance.
A kept exercise's sets are not touched, even if more or fewer were done.

**Per-day revisions, checked on both writers.** A plan-level version would make an edit to Legs
block updating Push. The day's `revision` is bumped on content change only (a rename is not), the
update is a conditional `$[day]` write, and the plan editor and "Also save to plan" send back the
revision they loaded so a stale editor cannot undo an update either. Old clients that send none
keep last-write-wins rather than breaking.

**Once per workout; ready-made plans become a copy.** `planUpdate` on the session makes any repeat
return the first result, which also covers the ad-hoc exercise that, once added to the plan, the
workout still has no link to. Ready-made plans are seed-owned and read-only, so applying copies
the plan first (ids mapped by position, which `copy()` preserves) and updates the copy. That is
the one product call flagged on the issue for the owner to overrule.

---

## 2026-11-14 · Some data now lives on the device, and only some (supersedes the data-at-rest half of 2026-08-20, issue #16)

2026-08-20 said no private data rests on the device: the service worker caches no `/api`
response. That still holds for the **service worker**, unchanged. What changes is that the page
itself now keeps data in IndexedDB, because a set logged at the gym with no signal was lost when
the app closed, and #17/#18 need training and food to work offline at all. The owner approved
this on #16 with conditions, which are the design:

- **Allowlist, enforced in code.** Only `training`, `nutrition` and `social` may store anything
  (plus the exact key `shell:portal`, module flags with no records, without which the shell cannot
  draw offline). Money, banking, investments and work stay online-only; the outbox and cache throw
  for any other key, and a test asserts that money keys are refused.
- **Opt-in by use, minimum kept.** Nothing is stored until an offline-capable screen stores it.
  Unused cached reads go after 30 days, the refresh-token lifetime. Unsynced writes never expire.
- **Not encrypted at rest.** Browser storage is readable by anyone using that browser profile, and
  iOS can evict a site's storage after weeks without use. Settings says both, plainly.
  `navigator.storage.persist()` is requested, which reduces but does not end eviction.
- **One database per account**, deleted on logout, never replayed under another identity: a 401
  pauses the queue until the same account signs in. A second account on the device does not see
  the first's data.
- **Never silently discard a write.** Logout and "Clear offline data" with anything pending show
  the count and offer Sync now / stay / discard, the last behind a second confirmation.
- **Idempotency on the server, not just the client.** A retry after a lost response is the normal
  case offline, so every authenticated write may carry `Idempotency-Key`, stored per user for 7
  days. 4xx refusals are replayed too (the write was decided); 5xx releases the key.
- **"No answer" is not "signed out".** A token refresh that gets no answer used to clear the
  session, which offline meant being logged out by a tunnel. Now only a refusal does.
- **No dependency.** `idb` and `fake-indexeddb` were approved in principle; installing either
  rewrote ~1,400 unrelated lockfile entries, and the adapter needed is four operations on two
  stores. Hand-written, tested through an in-memory store behind the same interface.

See `docs/modules/offline.md` and `specs/027-offline-foundation/`.

## 2026-11-14 · Offline workouts: client ids, a pure overlay, the server decides (issue #17)

A workout done with no signal has to show every set at once, survive a reload and sync exactly
once, while records, ranks and tournaments stay the server's. The owner approved the defaults on
#17; these are the non-obvious parts:

- **The device chooses ids.** A set logged offline must be editable, untickable and removable
  before the server has seen it, and must not change identity when it has. So every create sends
  an ObjectId-shaped `id`; the API validates the format and refuses one that *any* user already
  has (409 `ID_TAKEN`), so a guessed id cannot reach another account's row. Rows a plan start copies
  get ids derived from the start's `requestId` (sha256, first 24 hex), the same function on both
  sides with a shared test vector, so the device knows them without an answer.
- **No second store.** What the screen shows is computed: the cached server copy with the outbox's
  writes applied in order (`training-overlay.ts`). Nothing is copied into a "local workout" that
  could drift; a reload rebuilds the same thing. Each op is idempotent, so an acknowledged write
  stays applied until the refetch arrives — no flicker, no double.
- **Two open workouts are the person's call.** A start with a client id while one is open is 409
  `SESSION_CONFLICT`, never resumed or merged: merging two sets of sets silently is how a PR gets
  counted twice. The sync sheet offers finishing the other (at its last set) or discarding this
  one. The exception is an online start that collides with nothing logged on it yet: that is the
  old "a stale screen pressed Start" case, and it still just shows the open workout.
- **Client times are clamped, not trusted.** `startedAt`, `loggedAt` and `endedAt` are accepted so
  a workout synced an hour later is timed correctly, but clamped to now and to 48 h back, a set
  never before its workout, a finish never before the last set. A wrong device clock can shift a
  workout, not invent one in another week.
- **Derived figures stay on the server.** Records, ranks, levels, 1RM and tournament results are
  not computed on the device, even provisionally as numbers; the workout says they update once
  synced. One code path computes them, so there is nothing to reconcile and nothing to duplicate.
- **The plan half of a rest change stays online.** "Also save to plan" is a whole-plan `PUT`; queuing
  it would overwrite edits made elsewhere. The workout's rest is saved offline; the plan says it
  needs a connection. A plan-day update (#15) is different: it is conditional on the day's
  revision, so it is queued and a `PLAN_CHANGED` refusal sends the person back to review.

- **A 409 is not replayed (amends spec 027).** The idempotency layer stored every 4xx and
  replayed it for the same key, so a write refused with `SESSION_CONFLICT` kept getting the same
  refusal after the other workout was finished: "resolve, then Retry" could never work. A conflict
  is about the state at the time, not the write, so a 409 now releases the key like a 5xx. Other
  refusals (a 400 for a bad set) are still replayed. Found by the runtime check, not the tests.

See `specs/028-offline-workouts/`, `docs/modules/offline.md`.

## 2026-11-14 · Offline food: the server still takes the snapshot (issue #18)

The snapshot rule says a meal's facts are built by the server and never accepted from a request.
Offline, the server only sees the meal when it syncs, so the food may have been corrected in
between (on another device, say). The owner kept the rule: the device shows the meal with the
food as it has it, marked provisional, and sends only the id, food, amount, day and slot; the
server snapshots at sync and its numbers win. When they differ, the meal says "Updated after sync"
with both figures. Accepting the device's facts would let any client write arbitrary nutrition
history, which is what the rule exists to prevent.

- **A day never opened is still loggable.** The newest kept day is reused with nothing eaten, so
  crossing midnight (or the day-start hour) in a basement does not lock Food. Its week and
  targets are the latest copy's, which is close enough for provisional figures.
- **2,000 foods, most recently used first.** Waiting meals carry their own facts, so trimming the
  foods can never break one; the owner's "never evict a food a pending entry needs" holds by
  construction rather than by bookkeeping.
- **Withdraw, don't delete.** Removing a meal that never reached the server discards its queued
  create (and its corrections) instead of queuing a delete the server would 404.
- **The settling list is shared.** Training's "acknowledged but not refetched" list moved to
  `lib/offline/settling.ts`; both modules use it.

See `specs/029-offline-food/`.

## 2026-11-14 · Edits carry the version they were made against; nothing is merged on its own (issue #19)

**Context.** Since #17/#18 edits can be queued on several devices and arrive hours apart. Every
`PATCH` was last-write-wins: correcting a set on the phone and on the laptop kept whichever
arrived last, silently.

**Decision.** A counter `version` on every row a device can edit (sets, workout exercises,
workouts, meals, weigh-ins), bumped with `$inc` by each edit, and an optional `baseVersion` on
each edit. A mismatch is 409 `STALE_EDIT` with the current row; the update is also filtered on
the version, so a race between the check and the write is caught. The owner chose the policies:
numbers are mine-or-theirs by explicit choice; a note may be combined only through a preview the
person edits and confirms; a weigh-in is never overwritten without a choice (and the choice can
be undone); deleting what is already gone succeeds; editing a deleted row is `ROW_DELETED`,
recoverable by discarding or adding it again.

**Why a counter, not `updatedAt`.** Clocks differ across devices and Mongo's `updatedAt` moves on
bookkeeping writes. A counter only moves on edits, and only the server increments it.

**Why bookkeeping does not bump it.** Reordering exercises, finishing a workout or recording a
plan update cannot clash with a note or a rest time; bumping on them would turn harmless
concurrent actions into conflicts the person has to resolve.

**Why unchecked edits still work.** The MCP tools and Shortcuts edit without a version, as do
writes queued by an older build. They keep last-write-wins, which is what they had.

**Why "keep mine" gets a new outbox id.** The idempotency fingerprint covers the body; the same
key with a new `baseVersion` would be `IDEMPOTENCY_KEY_REUSED`. A resolved write is a new request.

**Why deletes no longer 404.** Two devices deleting the same row is not an error the person can
do anything about. The delete still only matches the caller's own rows, so answering "deleted" for
an id that is someone else's reveals nothing and changes nothing.

## 2026-11-14 · Offline likes and comments; a like/unlike pair cancels only if it never left (issue #20 S1)

**Context.** The owner split offline social into S1 (likes, reposts, comments), S2 (drafts) and
S3 (reading kept posts, deferred until a privacy policy for other people's posts is confirmed).

**Decision.** S1 rides the outbox like training and food. Comments take a device-chosen id. A
"post not readable" 404 carries `POST_GONE`, so a queued like or repost on it is dropped quietly,
while a comment (the person's own words) waits in the sync sheet with its text.

**Why cancelling needs `maybeSent`.** The owner wants a like/unlike made offline to send nothing.
But a like whose answer was lost may already be on the server; withdrawing its unlike would leave
the server liked and the screen not. So `api.ts` refuses without fetching when the browser says it
is offline (`NetworkError(notSent)`), and the outbox marks any other transient failure
`maybeSent`. Only a write that provably never left is withdrawn; otherwise both are sent, which
ends in the same state, at the cost of the author possibly seeing a notification.

**Why no posts are kept.** Interactions need a post on screen, which is enough for S1. Keeping
other people's posts on the device is S3 and is waiting for the owner.

## 2026-11-14 · A post draft is one outbox item that holds its photos (issue #20 S2)

**Decided:**
- A post written with no connection is kept as a single outbox item (`social.post`) whose body
  holds the photos themselves. The runtime sends it with its own sender, which performs the
  several requests a post needs.
- The outbox's `send` gained `save(body)`, so each uploaded photo's id is written onto the item as
  soon as it lands.
- Upload links are asked for at publish time and never stored.
- `POST /posts` relies on the draft's `requestId` rather than an Idempotency-Key, because the
  body may legitimately change: a photo the server lost (`MEDIA_GONE`) is uploaded again, once.

**Buys:**
- Drafts get the outbox's ordering, retries, auth handling, the sync sheet and `dependsOn` for
  free. A draft of a meal logged offline simply waits for that meal.
- A retry never uploads a photo twice, and never creates a second post: `requestId` makes a
  repeat return the same post, and the composer copies the ids of photos already uploaded.

**Costs:**
- Up to 50 MB sits in the outbox while it waits.
- A large upload holds back the writes queued after it.
- Discarding the meal a draft depends on discards the draft too.
- Limits follow the owner's answer on #20: photos only, at most 4 per draft, 50 MB in all.

## 2026-11-14 · Only your own posts are kept for reading offline (issue #20 S3)

**Decided:**
- The owner chose option (a) on #20: keep only the signed-in person's own posts, never other
  people's posts or photos.
- Copies are filtered when kept (`offline/own-posts.ts`): an own post, the first page of the own
  profile, and the own profile header with its widgets dropped.
- A refusal from the server, or an answer with nothing to keep, removes the copy.

**Buys:**
- The person's own content opens offline.
- Nothing of anyone else's sits on a device that may be lost, shared or unencrypted.
- A shared widget showing money never reaches the device through the profile header.

**Costs:**
- Offline, the feed and other people's profiles still need a connection.
- Photos show only if the browser still has them. No image is copied, and signed links expire
  within 2 hours.
- Caching other people's content would need its own explicitly approved decision.

## 2026-11-14 · Offline writes have limits in time, version and account (issue #21)

**Decided:**
- Device times are kept for 14 days. An older workout start is refused (`CLIENT_TIME_TOO_OLD`);
  the person may move the whole workout to now after seeing both times, or discard it.
- A write queued more than 30 days ago is `held` until the person confirms it.
- Stored offline records carry `schema`. An outbox record this version cannot read is
  `incompatible`: kept exactly as stored, never sent, discarded only with confirmation. A cache
  entry of another schema is simply dropped.
- Per-account unsent counts in localStorage, counts only, to notice eviction and to tell a person
  that other accounts have work waiting. A write never leaves with another account's token.

**Buys:**
- History is never silently rewritten, and a stale or foreign write is never sent by surprise.
- An app update cannot destroy unsent work; a future version can still send it.
- On a shared device, nobody sees or sends anyone else's work.

**Costs:**
- A workout synced after more than 14 days needs a decision instead of just arriving.
- The eviction warning is best effort: iOS clears localStorage with IndexedDB, so it rarely fires
  there. Silent loss on iOS remains possible.
- An `incompatible` item sits in the sheet until a newer version sends it or the person discards it.

## 2026-11-14 · Sync is tested against real Mongo, and measured without content (issue #22)

**Decided:**
- Integration tests boot the real API in the test process against a throwaway database, and
  drive the web app's own outbox and send function against it. No new dependencies; plain
  `fetch`.
- They run in their own CI job and command, never in `npm run check`, which stays fast and
  database-free.
- Sync-health counters live in the idempotency interceptor. Each holds a day, a metric, a
  bounded key and a count, with refusal codes allowlisted and ages bucketed. No opt-out, since
  nothing about a person is stored. Developer only, 90 days.

**Buys:**
- Unique indexes, TTLs and concurrent retries are tested where they actually behave (the
  concurrent-retry test would pass against a fake model even if the index were missing).
- A rise in `STALE_EDIT` or `CLIENT_TIME_TOO_OLD` after a release is visible without opening
  anyone's data.

**Costs:**
- With very few accounts, a day's counts can still mirror one person's activity; the page says
  so.
- Only writes with an `Idempotency-Key` are counted, which is the outbox's traffic, not every
  write.
- The server's day is UTC, not the person's day.

## 2026-11-14 · The machine chest press is renamed, not duplicated (issue #23)

**Decided:**
- The selectorised chest press already existed as *Machine Bench Press*. Search matches only the
  name and aliases, so "chest press" never found it.
- Catalogue v4 renames it *Seated Chest Press (Machine)* and adds aliases in
  `CATALOGUE_DISPLAY_NAMES`, rather than adding a new row.
- Offline search now matches the aliases too (`searchName` in the device copy).
- *Leverage Chest Press* (plate-loaded) stays separate, with a "Plate-Loaded Chest Press" alias.

**Buys:**
- The four searches people use all put it first, online and offline.
- A new row would have split history and rank standards between two exercises. The rename moves
  nothing.

**Costs:**
- Past workouts keep the old name in their frozen snapshot, so one exercise shows under two
  names across time.

## 2026-11-15 · The workout list anchors its own scroll (issue #24)

**Decided:**
- A done exercise's body folds away with a CSS grid-row transition instead of unmounting.
- The workout list turns native scroll anchoring off (`overflow-anchor: none`) and keeps the
  reader's place with one hook, `useScrollAnchor`. The anchor is the card last touched, else the
  first card on screen.
- After each commit and each size change, the hook scrolls the window by however far the anchor
  moved. A `min-height` floor stops the page shrinking under the current scroll.

**Buys:**
- The same behaviour in every browser. Safari has no `overflow-anchor`. Chrome's can pick a node
  inside the collapsing card and drift with it.
- One mechanism covers the collapse, the expand and the rest timer appearing or ending.

**Costs:**
- A brief empty space can remain below the list after a collapse near the bottom of the page. It
  closes as soon as the reader scrolls up.
- Lists that should keep their place need `data-scroll-anchor` on their cards. Nothing else in the
  app uses the hook yet.


## 2026-11-15 · Finishing a workout: a reviewed sheet, a recomputed recap, Training's own weigh-in (issue #25)

**Decided:**
- Finish opens a sheet, and nothing is saved until "Confirm & finish workout". The sheet holds the
  workout's numbers, one optional body weight for the whole workout, and the note.
- **The recap is recomputed on every read**, as of the workout, not stored:
  - records are the set marks;
  - strength ranks are `exerciseRank` without and with the workout, as of its day;
  - the level is `trainingLevel` without and with it, as of its day.
  
  From History it says it was recalculated with current weigh-ins and rank settings.
- **Body weight from Training:**
  - Uses Food's `weigh_ins` row and service, through `/training/weigh-in`, for anyone with
    Training (owner decision on #25).
  - Weight only, with a required version. The same weight again is not a write.
  - It replaces today's weigh-in only when the number was changed, and says so.
- Achievements animate only when confirmed by the server within seconds, online. Offline, they
  appear later in History without animation.
- Sharing a workout is a separate issue (owner decision).

**Buys:**
- No stored recap to drift from the sets.
- No misleading rank-ups or records: everything celebrated comes from the server's engines.
- Training-only accounts can log body weight without opening Food or copying its data model.
- A finish sheet confirmed twice cannot double a weigh-in or blank Food's body fat.

**Costs:**
- **An old recap can change** if its sets, a weigh-in or the person's rank standards are corrected
  later. This is the price of "derived, never persisted", and it is labelled.
- **A Training-only account writes a Food row.** `weigh_ins` now has two writers. Both go through
  one service method.

## 2026-11-15 · Sign-in sessions, and why refresh tokens are not bcrypt-hashed (issue #27)

**The bug.** One bcrypt `refreshTokenHash` per user was meant to make logout and password changes
revoke refresh tokens. bcrypt only reads the first 72 bytes of its input. A refresh JWT's first
72 bytes are the header (`eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.`) and the start of the payload,
which is `{"sub":"<user id>…`, so they are the same for every refresh token of a user. Any
unexpired refresh token therefore matched whatever hash was stored. Rotation did nothing, and
logout or a password change revoked old tokens only until the next sign-in.

**The fix.**
- **One `auth_sessions` row per device.** Each holds the SHA-256 of its current refresh token.
- **SHA-256 is enough.** The token is a signed JWT with a random `jti`, so there is nothing to
  brute-force, and a slow KDF would only cost time.
- **Rotation is atomic.** The filter requires the presented hash.
- **A replay revokes the session.** Only that session, so a fault cannot sign someone out
  everywhere.
- **The token that was just replaced gets a 30 s grace,** answered with 409
  `REFRESH_SUPERSEDED`. Two tabs refreshing with one token is normal and must not count as theft.
  The web client also serialises refreshes across tabs with a Web Lock.

**Instant revocation.** Access tokens carry `sid`, and the guard checks that session on every
request: one indexed `exists` on `_id`. It is not cached, because a cache would bring back the
window in which a revoked session still works.

**Everyone signs in again once.** Tokens without `sid` are refused, refresh and access alike. We
did not upgrade old refresh tokens into sessions: because of the bug, any of a user's old tokens
was as good as another, so none of them could be trusted as the one live token. Pending offline
writes survive this, because an expired session only pauses the outbox, and the login page
explains why.

**Not done here.** Tokens stay in `localStorage`. httpOnly cookies would stop an XSS bug from
reading them, but would bring in CSRF protection and change the offline and MCP flows. That is a
separate follow-up.

## 2026-11-15 · Sign-in rate limits in Mongo, always behind one proxy hop (issue #27 S2)

**Counters live in Mongo, not in memory.** They are fixed-window counters in `auth_rate_limits`.
An in-memory limiter forgets on every deploy and counts separately on each instance, so a limit
would really be "per process". One upsert per hit is cheap next to the bcrypt compare it guards.
A fixed window can let through up to 2× the limit across a boundary, which is acceptable for
slowing guessing down.

**Subjects are HMAC-hashed.** The HMAC key is derived from `JWT_SECRET`, so neither the counters
nor `security_events` hold an email or an IP. Groups can still be counted.

**`trust proxy` is always set now.** It used to be set only when MCP OAuth was enabled. Behind
Render, every request would then carry the proxy's address, and the per-IP limit would throttle
everyone at once. `TRUST_PROXY_HOPS` defaults to 1. Set it to 0 where clients connect directly,
or they could pick their own IP with `X-Forwarded-For`. Per-account limits hold either way.

**Unknown emails get a real dummy hash.** The placeholder hash for unknown emails was not valid
bcrypt, so bcrypt rejected it in about 1 ms instead of about 280 ms. That timing told anyone
which emails were registered. A real cost-12 hash of a random secret is made once at boot.

**The 72-byte password limit is enforced.** bcrypt ignores everything after byte 72, so a longer
password is silently a shorter one. New passwords are capped at 72 UTF-8 bytes; existing ones
are untouched.

## 2026-11-15 · Password reset: answer first, token in the fragment, no sign-in after (issue #27 S3)

**No guessing in the answer or its timing.** `forgot-password` answers before doing anything
account-specific. The token and the email happen afterwards, so neither the answer nor its
timing depends on whether the email exists. The price is that a send failure is invisible to the
person; it is logged and recorded instead.

**The token travels in the fragment, not the query.** `#token=` is never sent to the web host,
so it cannot end up in access logs or a `Referer`. The page strips it from the address bar.

**The password is checked before the link is spent.** Otherwise a typo against the policy would
force the person to request a new email.

**A reset ends every session and does not sign in.** Someone who could read the inbox could
otherwise skip straight into the account. Signing in once with the new password also confirms it
works.

**The development sink refuses anything but loopback.** `MAIL_PROVIDER=dev` writes messages to
the database. Config refuses it unless `WEB_BASE_URL` is localhost, so a misconfigured production
cannot quietly store reset links in Mongo instead of sending them.

## 2026-11-15 · Continue with Google: a bound round trip and no linking by email (issue #28)

**`google-auth-library`, not `openid-client`.** Both are maintained; `openid-client` v6 and
`jose` are ESM-only and this API compiles to CommonJS. Google's own library does PKCE, the code
exchange and ID-token verification (keys, `iss`, `aud`, `exp`); the nonce is checked by us. It is
given Node's `fetch`, because otherwise its HTTP layer lazy-imports `node-fetch`.

**The callback ends on the web, with a code bound to the browser.** The API and the web are on
different sites, so the API cannot set a session the web can read, and putting tokens in a URL
leaks them into history. The callback stores the outcome and sends a one-time code in the
fragment, and the code only works with a secret the browser kept before leaving (it sent only
the secret's hash). That defeats login CSRF (someone else's code pushed into your browser) and
makes a callback that lands in the wrong browser (an installed iOS app's link opening in Safari)
fail safely instead of signing in there.

**An email match never links, even a verified one.** Google's `email_verified` proves the Google
account controls the address today, not that it is the person who made the account here. The
account's password is required once. It costs a step for the honest case and closes the
takeover case completely.

**Keyed on `sub`.** Google emails change and can be recycled; `sub` does not. The stored email
is display only.

**Invite-only applies to Google too.** Otherwise Google would be a way around the invite code.

**No lockout by construction.** Unlinking the last way in is refused; a Google-only account adds
a password through the reset email, which already proves the inbox.

## 2026-11-15 · A workout starts from last time, and untyped rows stay on the device (issue #32)

**Last time overrides the plan, count included.** The owner's call: what was actually done is a
better start than what was planned, so an exercise with history starts with exactly those sets.
The plan stays visible in the caption and still decides done/current. Only an exercise with no
history uses the plan.

**Typed-but-unticked rows are device state, not data.** They are kept in the training cache
(already allowed on the device, spec 027) so a reload does not lose them, and are never sent:
the tick is still the only thing that logs a set. A draft read back from the device never
replaces typing done in this visit, and derived values never replace a typed one. Cleared on
finish, discard and sign-out.

**No previous-values UI.** Last time already shows in the exercise header; a PREV column would
cost width on a phone for something already on screen.

**Offline workouts still start without history.** A workout or exercise started offline has no
`previous` (no per-exercise sets are cached), so it falls back to the plan. Caching history per
exercise is a separate, larger change.


## 2026-11-16 · An ad-hoc workout is saved into a plan, not as a thing of its own

**No "saved workout" entity.** What can be started again is a plan's workout, so a finished
ad-hoc workout is offered a place in a plan: a new workout at the end of an own plan, or a new
plan made on the spot. A second kind of template would need its own list, editor and start path
for nothing a one-workout plan does not already do.

**Same rules as updating a plan day (#15).** Offered after the recap and from History, never in
the finish sheet (finishing stays one decision), once per workout, and planned sets never take
weights: last time's sets already prefill the next start (#32).

**The saved workout counts as the plan's progress, without getting a `plan`.** The owner's call:
having just done the workout, the plan should show it as done and be the one Play continues.
`plan` is frozen at start and stays absent (setting it later would break that rule); progress
instead also reads `planUpdate` on sessions that have no `plan`. Derived on read, as before.

**Online only.** The prompt needs the server's preview and the person's plan list; nothing is
lost by waiting, since it stays in History.

## 2026-11-16 · Home's widget strip is a plain pager

**One face per widget, no scroll-driven layout.** The focus strip (spec 008) gave every widget a
narrow and a full layout, resized the cards under the finger and showed the full layout only once
the strip had stopped. That wait after every swipe was built into the design, so no timer tuning
removed it, and the narrow layout was cramped at 56 px. The owner's call: less is more. Now every
card is one fixed width that always shows its whole summary, and the browser's own scrolling and
snapping do all the moving (`widget-carousel.tsx` has no layout code; widths are CSS).

**Snap points: first card left, last card right, the rest centred**, so a middle card shows a
slice of both neighbours and the ends never leave an empty gutter.

**Glass cards and walls (owner requests, 2026-11-17).** The cards are glass in the manner of iOS:
a translucent, slightly lit surface with a bright top edge and a hairline border (`.home-widget`,
inset light only, because the strip clips exactly at the cards' edges). The strip has 4 px
gutters on a phone and clips with the cards' own radius, so a card leaving it is cut on a curve.
Where a card is cut by an edge, its outline is closed there by a line in the card's border colour
that follows that curve, so the card reads as sliding behind glass (the line only: a fade behind
it was tried and dropped, it read as a shadow on the card). The wall
shows only while a card actually crosses that edge: never over the gap between two cards, never at
the start or end of the strip, and with no fade-out, because a lingering line over empty space is
exactly what was asked not to happen. This is the one thing scrolling drives: `cutEdges()` (pure,
tested) and two attributes written straight to the DOM, with no React state and no layout change,
so the "plain pager" rule above still holds. A first version cut the strip straight; the owner
preferred the rounded cut.

**Beside the first card, the next one shows its icon and its padding** (same request). Cards are
65 px narrower than the strip on a phone: border, padding, the 32 px icon, padding, and the gap.
The snap points are unchanged (first left, last right, the rest centred), so a centred card
splits that width between its two neighbours and their icons are cut; the owner asked for exactly
that. A version that snapped every card to the left, to show the whole icon each time, was
rejected the same day.

**Still opens on Food** wherever it sits in the order, as spec 008 asked. Long-press to arrange
is unchanged. Dragging the strip with a mouse was dropped with the rest: dots, arrow keys and a
trackpad cover desktop.

**A widget's colour is identity only**: its icon tile and quick action, never a figure, because
green and red already mean good and bad on money and the macros have their own colours. For now
the six hues are Training's `train-*` tokens (the only theme-aware set); giving them general
names belongs to the wider redesign.

## 2026-11-16 · Session in an HttpOnly cookie, through the web app's own `/api` (issue #29)

**The API is reached through the web's origin, because a cookie on the API's own site would be
third-party.** `vercel.app` and `onrender.com` are separate sites (both on the Public Suffix List).
A `SameSite=Strict` cookie from Render is never sent from the web, and `SameSite=None` is blocked
by Safari, which is the installed iPhone app. The owner chose a Vercel rewrite over a custom domain
for now; a single domain behind a load balancer keeps the same `/api` shape later. The rewrite is a
`vercel.json` route, which runs at the CDN with no function and no cold start.

**Cookie mode follows the build, not a flag.** It is on exactly when `NEXT_PUBLIC_API_URL` is
relative. Shipping the code first changes nothing; switching the variable turns it on. A stored
token moves into the cookie on its first refresh, so nobody is signed out, and the API keeps
answering body-mode clients unchanged.

**The CSRF barrier is a custom header plus `Origin`.** `x-lp-session: cookie` both opts into
cookie mode and cannot be sent cross-site without a preflight, which CORS refuses for unlisted
origins. A cookie refresh also needs a listed `Origin`. Data routes stay bearer-only, with the
access token in memory, so they gain no CSRF exposure at all.

**The visitor's address needs proof, not another trusted hop.** Raising `TRUST_PROXY_HOPS` to 2
would let anyone calling Render directly name their own IP. Instead the rewrite sends a shared
secret, and only a request carrying it may use Vercel's `x-real-ip`. Direct requests are treated
exactly as before.

**Only a user id stays in storage** (`lp.session`). After a reload no access token is in memory
until the first refresh, and spec 034's "never replay under another account" check still needs
to know whose session the cookie is. The id is not a credential.

**CSP is its own change.** Next.js needs nonces for its inline scripts, and a wrong policy breaks
the whole app at load. It ships separately so it can be rolled back separately.

## 2026-11-16 · Content-Security-Policy by nonce, report-only first (issue #33)

**Decision:** every page gets a Content-Security-Policy whose scripts are allowed by a nonce made
per request, with `'strict-dynamic'` so the scripts Next loads from them are allowed too
(`apps/web/src/lib/csp.ts`, `apps/web/src/proxy.ts`). It ships as
`Content-Security-Policy-Report-Only`; `CSP_ENFORCE=true` enforces it, after the checks in
`docs/runbooks/content-security-policy.md`.

**Why not hashes:** a static, hash-based policy would keep pages on the CDN. It was tried with
Next's experimental `sri` option in a production build: none of the 15 external scripts got an
integrity attribute, and the page carried 7 inline scripts, 6 of them `self.__next_f.push` data
that differ per page and per build. No fixed list allows those, so the nonce is the only way to a
policy without `'unsafe-inline'`.

**The cost:** a nonce is new per response, so every page renders on request (the root layout
reads `headers()`) and the HTML is `no-store`. That is one Vercel function call per page load and
no CDN-cached HTML; about 4 ms of render locally. Assets, icons, the manifest and `sw.js` stay
static and outside the proxy. The service worker's cached shell keeps the headers it was stored
with, so its nonce and policy always match.

**Other choices:** `'unsafe-eval'` only in development (React's dev tooling), never in production.
Styles keep `'unsafe-inline'`: React `style` attributes need it and a style cannot run code. The
storage origin comes from `NEXT_PUBLIC_STORAGE_ORIGIN` and is accepted only as a bare origin
(no path, wildcard or credentials), so a mistyped value narrows the policy rather than widening
it. There is no report endpoint: reports carry URLs, and a blocked URL can be a signed storage
link, so violations are read in the browser console instead.

## 2026-11-16 · The `/api` route lives in `apps/web/vercel.json` (issue #29)

**What happened:** with `NEXT_PUBLIC_API_URL=/api` live, `/api/health` on Vercel rendered the
app's not-found page (`x-matched-path: /_not-found`) and sign-in said "Request failed". The route
in the repo-root `vercel.json` was valid against Vercel's schema but never applied: Vercel reads
`vercel.json` only from the project's Root Directory, and this project's is `apps/web` (that is
why `outputDirectory` `.next` works, while Nx writes the build to `apps/web/.next`).

**Decision:** the route is in `apps/web/vercel.json`, which holds only `routes` so the build stays
under the project settings. The repo-root file keeps the same route for a project rooted at the
repository; exactly one of them is read, and `apps/web/src/lib/vercel-config.spec.ts` fails if they
differ. The CSP proxy (`apps/web/src/proxy.ts`) never matches `/api`, so nothing in Next sits in
front of the route.

**Follow-up, the same day:** with the route live, `/api/health` answered `proxy: no-ip`: the secret
matched, but Render's front proxy had replaced `x-real-ip`, so every visitor still looked like
Vercel. A proven request now takes the visitor from `x-forwarded-for`, the entry just before the
trusted hops (Vercel overwrites that header on the way in, so a visitor cannot plant it; Render
appends Vercel's address after it). Without the proof, `x-forwarded-for` beyond `trust proxy` is
still never read.

## 2026-11-17 · Home keeps what it loaded, recovers on its own, and is not kept offline (issue #34)

**What happened:** the installed iPhone app sometimes showed an empty Home with "No connection."
Home rendered its error instead of its data whenever the `/dashboard` read had an error. SWR keeps
the last good data next to the error, but Home checked the error first. `useApi` also turns off
focus revalidation and error retries, and Home is a tab root that never unmounts, so one dropped
request (typical while an installed app resumes) stayed on screen until a pull to refresh.
Separately, the startup session check treated any `ApiError` as "signed out", so a 5xx from an API
outage sent people to the sign-in page.

**Decision:**
- Data on screen wins over a later error. The error becomes a status line.
- Home and the shell use `RECOVERS`: read again on focus and reconnect, and retry network and 5xx
  failures with backoff. Other screens keep `useApi`'s quiet defaults.
- Only a 401 or 403 ends a session on start.
- Home's dashboard is still **not** kept on the device. It mixes modules that spec 027 keeps online
  only. Caching just its Training and Food cards would move that boundary, so it is left for a
  separate decision.

## 2026-11-17 · Glass surfaces, and a floating tab bar

**Glass is the app's raised surface for chrome and summary cards** (owner direction, after the
Home widget cards): a translucent, slightly lit surface with a bright top edge and a hairline
border. The classes are in `global.css`: `.glass` / `.home-widget` (cards), `.glass-tabs` with
`.glass-tab-on` (in-page tab strips: Training, Food, profile sections, connections) and
`.glass-bar` with `.glass-bar-pill` (the bottom bar). "For You / Friends" on Home stays an
underline, by the owner's choice.

**The bottom bar floats.** It is a capsule inset from the screen's edges, above the safe area;
the page scrolls under it, so its blur is stronger than in-page glass. The band beside it is
`pointer-events-none` so the page stays touchable there. A pill sits behind the open tab and
slides to the next one with a small overshoot (`transform` only, one element, no layout), and an
icon scales down while pressed; both are off under `prefers-reduced-motion`. **During a tab swipe
the pill follows the finger**: `TabHost` writes the swipe's progress to the root as `--tab-swipe`
(and `data-tab-swiping` while a finger drives it), and the pill travels with the finger the whole way, like a drop of water being
moved: between two tabs it is at most 12% longer and a few pixels flatter, most at the halfway
point, and its normal shape on arrival. (A first version leaned only 45% of the way and stretched
much more; the owner found it unnatural.) A tap plays one squash-and-settle on the drop itself. The
property is cleared in the same layout effect that switches the tab, so the pill never jumps back.
**In-page glass tabs slide too**: `GlassPill` is one absolutely positioned pane that takes the
selected tab's box (measured, written straight to its style, no state). The pill is
positioned from the cell count, so New post in the middle is a cell it passes over and never
rests on. Hiding the bar on scroll moves it 140% of its height, enough to clear the inset.

## 2026-11-17 · Training sharing: a fourth snapshot, and copies that say where they came from (spec 036)

**A post's Training attachment is a snapshot built by Training, stored by Posts.** The same split
as food: `TrainingPublicationService` reads the author's rows and builds the publication; posts
stores it beside the food publication and never reads a training collection. It is hashed for the
preview-then-publish check, never accepted from a request and never refreshed. This is the fourth
deliberate copy in the codebase (after `meal_entries.facts`, the workout snapshots and food
publications), for the same reason: correcting the original must not rewrite what was published.

**Privacy defaults are the owner's.** Weights and reps are off unless "Include weights and reps"
is on; records are off unless "Show records" is on; body weight, ranks, level and XP are never
in a snapshot. A record that depends on a weigh-in is left out even with records on, because its
value is the body weight. Copying is on by default and is the author's switch, before and after
publishing. A partial plan says "N of M workouts" and nothing about the rest. Selling is out of
scope; partial sharing and the copy switch are the parts built now for it.

**One attachment per post for now, but nothing depends on it.** The owner wants a later feature
where one post carries a whole plan that works for someone, workouts and meals. So the training
fields sit beside the food ones and are read independently; only `POST /posts` refuses both.

**A copy records its source on itself.** No import ledger: a copied plan has `postImportKey` and
`sharedBy`, a copied workout is a plan day whose id is the post's id, a copied exercise has
`postImportKey = <author>:<their exercise id>`. That is how a repeat returns the same copy, and
why deleting the copy frees the post to be copied again. The indexes are not unique: a deleted
(archived) exercise keeps its key.

**A copied workout whose reps were hidden gets placeholder reps.** A planned set must say how
many reps (or how long, or how far). Using the author's hidden reps would leak them through the
copy, so the copy gets 10 reps (60 s, 1 km) for the copier to edit. If the author shared their
sets, the copy uses their reps, never their weights.

**No preview without a connection.** The spec asked for sharing to work offline. The preview is
the server's snapshot, and showing a client-built one would mean a second implementation of the
privacy rules. So an offline draft exists only once the preview has loaded, and is re-checked by
hash when sent. Building the preview on the device is a possible later step, not done here.

**Viewing still needs Food.** Every post route requires `nutrition`. The spec says viewing needs
only Social and posts; the existing gate was left alone, because changing it changes all posts.

## 2026-11-17 · The tab bar and header follow a drifted screen on iOS

**Seen:** in the installed iPhone app the floating tab bar was sometimes drawn a third of the way
up the screen, with the header gone. **Likely cause** (not reproduced; diagnosed from a
screenshot): after the keyboard has been open, iOS can leave the visual viewport offset inside
the layout viewport. `position: fixed` and `sticky` are laid out against the layout viewport, so
both edges are off by that offset. The composer already compensates for the same thing.

`lib/viewport-drift.ts` publishes the drift as `--vv-bottom-shift` and `--vv-top-shift`, and the
bar and header add it with the `translate` property (so it composes with their hide-on-scroll
`transform`). Nothing moves while a field has focus (the difference is then the keyboard) or
while the page is pinch-zoomed. It compares against `window.innerHeight`, which follows Safari's
collapsing toolbars like the visual viewport does, so a browser tab is unaffected.


## 2026-11-17 · Colours are roles, and a theme is data (spec 037)

**Why:** the owner wants to change the app's whole look, more than once, without a code change
per colour. Colours were ~640 palette classes and a dozen literals across 78 files.

**Every colour is a role** (`THEME_ROLES`, 43 of them), a CSS variable holding `r g b`. A theme
is a value per role for light and dark. v0 is today's look, lives in code and in `global.css`,
and is never a database row, so a broken or deleted theme always falls back to something whole.

**v0 is not pixel-identical to before.** Near-identical shades were merged into one role each:
dark-mode text in emerald/amber/rose/lime used shades 100 to 400 and is now the 400 shade (lime
200); fills and borders used 400 and 500 and are now 500; the log-food sheet's meal colours now
match the Food page's. The alternative, a role per shade, would have made a theme ~150 values
nobody could reason about.

**One theme for the whole app, set by the developer account.** Not a per-member choice; members
still choose light, dark or system. Per-member themes can be added later on the same roles.

**No public route.** `GET /themes/active` needs a session like everything else. The sign-in
screens use what the device kept, or v0. A first-ever visit therefore signs in on v0.

**The kept theme is in `localStorage`, outside spec 027's offline stores.** Those stores hold a
person's data and are limited to three modules. A theme is colours and a version, identical for
every account, and must be readable by a script that runs before the page loads; IndexedDB is
asynchronous and would flash.

**Values are checked three times** (save, read, stylesheet build) because they end up in a
`<style>` element on every device: only `--role: r g b` can be written. Applying needs
`style-src 'unsafe-inline'`, which the policy already had; the pre-paint script uses the nonce.

**Readability gates activation**, so a theme cannot make the app unusable for everyone at once.
The thresholds are WCAG's (4.5:1 body text, 3:1 for faint and status text).

**Fixed colours stay fixed** where a theme has no business: brand colours, photos' overlays,
rank materials, and images drawn for outside the page. The list is the allowlist in
`apps/web/src/lib/theme-roles.spec.ts`.

## 2026-11-19 · Link-only posts are private posts with a key, not a fourth audience

**Why:** the owner wants to send a food or a workout to one person, in a message or through
another app, without it appearing on their wall. A message can only carry a post, and a private
post could not be opened by the person it was sent to.

**A private post plus a key and a reader list**, not a new `Audience` value. `Audience` is shared
with module visibility, and every feed, profile and repost rule already hides private posts. A
new value would have had to be excluded in each of those places, and one missed place would
leak. As it is, only the single-post read knows about the reader list.

**The link carries a secret key.** Post ids are Mongo ids: sequential enough to guess. The key
is 128 random bits.

**Opening the link adds you to the readers**, so likes, comments and copying then work without
threading the key through every route. Anyone signed in with the link can open it and pass it
on; that is what "has the link" means. It is capped at 200 readers per post.

**Still no public route.** A link-only post needs an account to open. The one public posts
route stays for public posts only.

**Choosing an audience revokes the link** for everyone, so there is a way to take it back.

**Not done:** a link-only post written offline is kept as "Only me" (never wider) and has no
link until it is shared again.

## 2026-11-19 · Brands join foods by name, and logos are not shipped

**Why brands at all:** the owner wants brands with logos, a picker that prevents duplicates,
filters by brand, and public brands managed by the admin.

**A food keeps its brand as text and finds the brand by a normalised key**, instead of holding a
brand id. Foods already had a free-text brand; barcode lookups and copies from other people
arrive with one. With a key (`brandKey`: lower case, no accents, letters and digits only) every
one of those matches its brand without a migration, and "McDonald's", "mcdonalds" and
"Mc Donalds" are one brand. The cost is that a rename must update the foods' text, which the
brand service does.

**A typed brand is never refused on a food.** The request was that a person cannot type a name
that already exists. Refusing would break barcode imports and offline saves, so the text is
turned into the existing brand instead; only creating a brand directly in the manager is
refused, with `BRAND_EXISTS`.

**Starter brands are names without logos.** A logo is the brand's own artwork; it is not ours to
put in the repository. The admin uploads logos in the app. Until then a brand shows its initial
on a tint.

**The admin publishes only their own brands.** Listing other people's brands to pick from would
show the admin what other people eat; the admin creates or publishes brands of their own.

## 2026-11-19 · The tab bar's drift correction uses the screen's slide, never its reported height

**Seen (twice):** after leaving the installed iPhone app and coming back, the tab bar sat in the
middle of the screen. The second report added the key detail: scrolling one way put it right,
scrolling the other way put it back in the middle.

**Likely cause** (from screenshots, not reproduced): the app was left with a field focused. On
return iOS behaves as if the keyboard were still up: `visualViewport.height` stays the
keyboard-shortened height with no keyboard on screen, and `offsetTop` moves between 0 and the
keyboard's height as the page scrolls. The whole screen is visible throughout.

The correction first used `offsetTop + height - innerHeight` for the bottom bar. With a stale
height that is wrong in both positions: it lifts the bar when the screen has not slid, and
leaves it lifted when it has. Clamping it to "never up" fixed one position and not the other.

**Now** the bar and the header both move by `offsetTop` only: a `fixed` element is laid out
against the page's box, so the screen sliding down by `offsetTop` is exactly how far both edges
are off. The reported height is ignored. A focused field is also blurred when the app is
hidden, which is what leads to the state in the first place.

---

## 2026-11-22 · Vercel installs from the root lockfile (`apps/web/vercel.json` `installCommand`)

**What happened:** setting `CSP_ENFORCE` and redeploying *without* the build cache failed with
`NEXT_NO_VERSION`. The Root Directory is `apps/web`, which has no `package.json`, so Vercel's Next.js
builder wrote a stand-in with only a `vercel-build: next build` script, ran `npm install` against
it (installing nothing), and found `next` and every other dependency only because the build cache
restored an old `node_modules`. Production was being built from whatever that cache held, not
from `package-lock.json`, so a dependency added or upgraded at the root would never have reached
Vercel.

**Decision:** `apps/web/vercel.json` sets `installCommand` to `cd ../.. && npm ci`, so every build
installs exactly the root lockfile (the builder runs it with `apps/web` as its cwd and finds `next`
by resolving upward). The build itself is still the builder's `next build` in `apps/web`.
`vercel-config.spec.ts` checks the command is there. `npm ci` deletes `node_modules` first, so builds
no longer reuse cached modules; that costs some seconds and buys a reproducible install.

## 2026-11-22 · Error monitoring is an in-house, scrubbed log, not a hosted service yet

**Why now:** friends use the app and the only way to learn of a production error was to be told.

**An own log rather than Sentry.** A hosted service would receive stack traces and request
context from an app holding health and money data, needs an account, a key and another host in
the content policy, and is more than a handful of users need. The log here stores a scrubbed
message, a route or page *pattern* and a count: no account, no body, no address with ids. It
costs one small collection with a 30-day expiry. Sentry stays the Tier 1 choice.

**The filter changes no response.** It extends Nest's own filter and delegates to it, so every
answer is byte-for-byte what it was; it only looks first. Only crashes and 5xx are recorded: a
4xx is a refusal, and recording those would bury the real faults.

**Scrubbed where it is stored, not where it is thrown.** Messages are written all over the code
and by libraries (Mongoose quotes the failing value). One scrub at the single writer is the only
place that can be relied on.

## 2026-11-22 · The name is kept, written in one place, and its mark is one colour

**The name stays "Life Portal" for now.** "LIFEPORTAL" is claimed in the US by two unrelated
companies (a registered mark for communications consulting; a pending one for an app that stores
end-of-life documents), and nothing is registered in the EU, the UK or Georgia (TMview,
2026-11-22). The owner launches in Georgia and the EU, will file there once the app shows its
worth, and leaves the US until it is a market. Not legal advice; a specialist should confirm.

**So a rename has to be cheap.** `apps/web/src/lib/brand.ts` holds the name (`APP_NAME`) and
the wordmark (`APP_WORDMARK`); everything that says the name to a person reads it from there.
The iOS Shortcut's name ("Life Portal Health") is not changed with it: people have it installed
under that name.

**The wordmark is one colour** (`components/wordmark.tsx`). It was "Life" and "Portal" in two
tones, which is how the pending US mark's logo writes the same word.

**The address will be `lifeportal.one`.** Every plain ending (.com, .app, .net, .org, .ai, .me,
.io, .co) is taken; the hyphenated forms were rejected because people type the name without one.

## 2026-11-22 · Deleting an account is immediate, complete, and done by one module

**One module reaches into every collection, by name.** Principle 1 gives each module its own
collections, and deletion is the one job that is about all of them at once. The alternative, an
`eraseFor(userId)` on each of thirty modules, is thirty places to forget. `AccountService` works
from one table (`ACCOUNT_PLAN`) through the database driver, and a test reads the API's source
and fails when a collection is not in the table. Nothing else may use that route into other
modules' data.

**No grace period and no tombstone.** A delayed deletion needs a state every query would have to
respect, and keeps health data for weeks after the person asked for it to go. Instead the
confirmation is strong (password, or the email typed out for Google accounts), and an email to
the deleted address is how a deletion nobody asked for is noticed.

**Files first, the account row last.** A stored file whose record is gone can never be found
again, so if storage refuses a delete, nothing in the database is touched. The account row goes
last so an interrupted run can be repeated after signing in again.

**Conversations go for both people.** A message thread with a deleted account would keep that
person's words in someone else's inbox. Deleting the whole conversation also deletes what the
other person wrote in it; that is the price of not keeping anything.

**Copies stay with whoever made them, without the name.** A food, exercise or plan someone
saved from a post is theirs (spec 007, 036). The label "Shared by Ana" becomes "Shared by a
former member".

**Badge awards are deleted too.** They are otherwise written once and never removed; an account
that no longer exists is the exception.

## 2026-11-22 · Photos are held until checked, and the reviewer may read what was reported

**Held, not published-then-removed.** A post with photos that other people can reach starts out
visible to its author only (`heldAt`), and is released when the check passes. Publishing first
and removing on a bad verdict would show the photo for the seconds that matter. If the checking
service is down, posts stay held and are retried: failing closed costs a delay, failing open
costs showing exactly what the check exists to stop.

**Holding is one field that the read rule honours.** `canReadFoodPost({held})` is where every
read path already goes, so a held post needs no new filter in feeds, links, reposts, messages or
previews. Only the author's copy says it is held.

**Only photos other people can reach are sent to the checking service**, as a link that expires,
with no account and no text. A private post never leaves; it is checked when its audience is
opened. This is a second place the app sends personal content to an outside service (after
email), and the privacy policy must say so.

**OpenAI's moderation endpoint, behind an interface.** It is free, takes an image link, and is
built for this. It classifies what a picture shows; it does not match known child-abuse images,
which needs a hash-matching service the app does not have yet. That gap is why a single
"puts a child at risk" report hides a post at once. `ImageChecker` is the seam for a second
service.

**The reviewer reads reported and held posts whatever their audience.** Before, the developer
got a post id and a reason, and removed blind. A decision about a photo cannot be made without
seeing it. Private still means private from every other member; it no longer means private from
the one person reviewing a post that someone who could see it reported, or that the check
flagged.

**Suspension switches the account's features off instead of deleting anything.** Posts are
already unreadable when their author's features are off, so `forUser()` answering "nothing is
on" hides everything with no new filter, and restoring brings it all back.

## 2026-11-22 · One sentence for the terms, one tick for health information

**Terms, privacy policy and rules are agreed to by creating the account**, stated in a line
under the button with links. That is the usual and accepted form for a contract; a privacy
policy is information, not something to consent to.

**Health information gets its own unticked box.** Food, weight and training are health data, a
special category under the GDPR and under Georgia's data protection law, and the ground for
storing it is explicit consent: a clear, specific yes, which a sentence under a button is not.
The box sits above both ways of signing up, and the Google button is inactive until it is
ticked. The date and the documents' version are stored on the account (`agreedAt`,
`agreedVersion`, `LEGAL_VERSION`). The server records the tick but does not refuse without it,
because the integration tests register without a browser; the web app is the only client.

**The documents are pages in the app, written to match what the code does.** Every claim in the
privacy policy (who handles what, what the checking service receives, what deletion removes) is
a description of existing behaviour. A change to that behaviour changes the page and
`LEGAL_VERSION` in the same commit. They were drafted without a lawyer and should be read by
one; the operator's legal name and address are in `apps/web/src/lib/brand.ts`.

## 2026-11-22 · Usage numbers are computed from the records, not tracked

**No events, no tracker.** What the owner needs first (how many people, how many come back, what
they use) is already implied by the records: a meal entry, a workout, a post each say who and
which day. `usageReport()` (pure, "today" passed in) reduces those pairs to counts. Nothing is
stored for it (principle 3), nothing new is collected, and the privacy policy's "no analytics"
stays true.

**The cost is that "active" means "did something".** Opening the app and only reading leaves no
record, so it is not counted. That is said on the page. Counting visits is the second part of
the roadmap step and a separate decision.

**A second module reads other modules' collections by name, read-only.** `UsageService` reads
who and when from seven collections through the driver, like `AccountService` does for
deletion. It reads no content and returns no id.

## 2026-11-22 · A page is an account you act as, and routes are closed to pages by default

**A page is a `users` row of kind `page`.** Every module already finds an author, a feature set
and a suspension by user id. A second kind of thing would have meant a second lookup in each of
them; a second kind of row means none. The cost is a reserved, undeliverable email on the row,
because the field is required and unique.

**Acting is a header on the person's session, checked on every request.** The web app holds one
sign-in. A second session for the page would have to be issued, refreshed and revoked in step
with the first. With a header, signing out, a suspension or losing the page takes effect on the
next request, and nothing can be left signed in as a page.

**Closed unless opened.** A route does one of three things with the header: ignore it
(`@AsPerson`), run as the page (`@ForPages`), or refuse. Refusal is what an unmarked route does.
The alternative, marking what pages may not do, fails silently the day someone adds a route that
logs something. This way a forgotten marker costs a page a feature, not a person their privacy.

**Switching identity reloads the app and clears the offline store.** Everything on screen, in
memory and kept on the device belongs to one identity. Until the offline store is kept per
identity, a clean start is the only way to be sure a page's write is never sent as the person or
the other way round; a switch also waits for the outbox to empty.

**Three pages per person, changeable per person, none for the owner** (owner's decision). It is
a guard against flooding a feed that needs no approval to reach, not a ceiling on what someone
may run.

**One person's pages may engage with each other, also through an assistant** (owner's decision,
2026-11-23, spec 041). The connector was first built to refuse a like, follow, comment or message
between pages sharing a manager ("never a crowd", from the roadmap). The owner removed it: a page
is always labelled as a page, and as run with AI when it is, so such engagement is not presented
as coming from people. What still limits it is the daily caps per page. If a rule on fake
engagement ever applies here, the place to bring a check back is `PageAssistantService`.

**An assistant uploads its own pictures; the server generates and fetches nothing** (owner's
decision, 2026-11-23, spec 041). Three routes were weighed: fetching an image from a web address
(arbitrary fetches from the server, and ChatGPT does not hand a connector a fetchable link to
what it generated), generating on the server (rejected: a cost per image on the owner's account),
and handing the assistant the same one-time upload link a browser gets. The last was built. It
is the one upload that does not pass a browser's re-encoding, so the server reads the file once
and does what the browser would have: a real JPEG or nothing, true size, Exif/XMP/IPTC removed
(`cleanJpeg()`, pure, no image library). JPEG only, because nothing on the server can convert.
The tools say "media" and take a `kind`, so video can join later.

**The tab bar names only the open tab** (owner's decision, 2026-11-23). Every cell keeps its
width, because the sliding pill and the swipe between tabs rely on equal cells; the label unfolds
beneath the icon (`--show` on `.tab-label` in `global.css`, 0 to 1), and during a swipe it follows
`--tab-swipe`: the open tab's fades as the target's (`data-swipe="next|prev"`) appears. The names
stay in the page for screen readers. Scrolling down still folds the bar to icons only.

**A recipe may have no nutrition numbers** (owner's decision, 2026-11-23, spec 042). The app is
built on honest numbers, and this lets a recipe be shared with none: ingredients in words and a
method. It is the owner's call that a reader can ask for the macros, and a recipe people cannot
post at all is worse than one that says "no nutrition numbers". Such a recipe is never logged and
offers no foods to save, so no invented figure enters anyone's diary.

## 2026-11-23: A plan's "eaten" is matched from the diary, not marked

Spec 042. Whether a meal plan line was eaten is worked out on read by `matchPlanDay()`: meals
logged from the plan, then the same recipe, then the same food, at one of the line's meals first.
Marking lines done (or only trusting `planEntryId`) missed what people actually do: log the same
chicken from search or a suggestion, or log before starting the plan. Matching by food keeps it
derived (principle 3), lets deleting a meal reopen its line, and lets any past day be compared
with the plan. The cost is that a food eaten for other reasons can count for the plan; that is the
more honest error for a plan the person chose.

## 2026-11-23: Plans are followed, several at once, as rules plus foods (spec 043)

A meal plan was one list of foods, used one at a time. The owner wants plans to be any advice,
mostly numbers, and to combine ("30 g protein at breakfast" and "5 eggs at breakfast" help each
other). So a plan holds rules as written (metric, place, limit, basis) and foods, and any number
of plans are followed. Rules combine per metric and place: the highest floor and the lowest
ceiling, naming the plan. Conflicts warn and the person chooses; both then show. There is no
partial following: changing a plan is saving it as one's own. Resolving a rule (per kg, shares)
happens on read with the weights and the day's calorie target passed in, so nothing derived is
stored. The single-plan routes (`/meal-plans/active`) were replaced by `/following` and
`/:id/follow`, the same day they shipped.

## 2026-11-23: A followed plan's number beats a hand-typed override (spec 043)

Owner's decision. Precedence for each daily target is: a followed plan's daily rule, then the
person's own override ("Override the targets by hand"), then the app's calculation. Following a
plan is the newer, more deliberate choice; the overrides section says when a plan is setting the
numbers, and stopping the plan brings the override back.

## 2026-11-23: Workers load their instructions from the app

Pasting new instructions into five ChatGPT tasks after every change was error-prone. Each task now
holds a short block that calls `get_worker_instructions`, and the full text is generated into the
API from the playbook. Only the owner's account can read it (it holds the plan for the pages).
The instructions are trusted because they come from the owner's own app; the tool's result is
the one place where the connector hands an assistant instructions rather than data.

## 2026-11-23: Workers engage only among the owner's pages, for now

Owner's decision. The ENGAGE run likes, comments on, follows and (not at all) reposts only the
pages the owner runs; real people's posts and other people's pages are left alone. Answering
comments and messages on the pages' own posts stays on for everyone. The playbook has one line,
`REACH: OWN PAGES ONLY`, that becomes `REACH: EVERYONE` when the owner turns outside engagement
on; the rules for that mode are already written beside it.

Changed the same day: the owner wants the pages to engage with real people. `REACH: EVERYONE` is
on: people's posts first, any page in the subject, one repost of a person's post per run at most.
`OWN PAGES ONLY` stays written as the fallback.

## 2026-11-23: A small MCP session table that evicts, never refuses

A held MCP session costs about 3 MB (its own server with every tool). Five page workers could
fill the 100-session table (ChatGPT holds a GET stream open, so idle cleanup never freed them):
up to 300 MB on a 512 MB instance, so the server ran out of memory and restarted. When the table
was full, every new connection also got 503. Both showed as `-32603` for every worker at once.
Sessions hold no state a tool needs and an unknown session is answered statelessly, so the table
is now 10 sessions, idle after 5 minutes, and a new session evicts the longest-idle one.

## 2026-11-26: Screens people use have no title bar; the shell gives the way back

The owner found "Find your people / Search by name or username / My profile" on Search and a
"Post" title over a framed card on a post: space spent saying what the screen already shows.
Social screens (search, a post, Activity, friends) lost their `PageHeader`, and a post opens
edge to edge on a phone like in the feed. Because an installed iPhone app has no browser back
button, the shell's top bar now shows a back arrow on every screen that is not a tab
(`router.back()`, or Home with no history). Tool screens from Menu keep their titles. Written into
CLAUDE.md so new screens follow it.

## 2026-11-26: Comment likes are counts; who liked is never listed

Comment and reply likes show a heart and a number. Nobody can see who liked a comment: a list of
likers raises the same questions as one for posts (friends only, blocks, private profiles,
hiding your likes), which the owner put on the roadmap as its own low-priority piece with post
views. The comment's author is told, grouped per comment, so a like is not anonymous to them in
the notification, as with post likes today.

## 2026-11-26: A page's notifications follow each manager's own switches

Found while building spec 045: `shouldNotify()` reads the recipient's preferences, and a page has
none, so `enabled` read as off and no page notification was ever pushed. A page cannot hold
switches of its own (nobody signs in as it), so the page's checks run with everything on and each
manager's own on/off and per-type switches decide. Previews stay off for pages. The owner also
asked for a per-page choice: always (the default), or only while a device is using the app as
that page, so a manager of many pages is not flooded. The device reports its identity when it
re-registers on start; switching identity reloads the app, so that is enough.

## 2026-11-26: A page is its own account, with up to ten equal managers

The owner: a page should not go down because one person who runs it was suspended, and it should
have several managers. So suspending a person leaves their pages alone, and a page is suspended
only when every one of its managers is (restored when one is). Managers join by invitation,
accepted by the invited person; all are equal except that the page's creator can remove others
(anyone can leave, never the last one). Ten at most, so an invitation cannot be used to spray a
page's notifications across many phones. Deletion is unchanged: deleting a person deletes the
pages only they manage, because the privacy policy promises deletion removes everything.

Changed the same day: two roles. The page has one **owner** (its creator until they hand it
over), who removes managers, deletes the page and makes another manager the owner; everyone else
is a manager. The owner cannot leave without handing over, so a page always has someone
answerable for it; if the owner's account is deleted, the longest-serving other manager becomes
the owner. Ownership is a separate field (`ownerId`) from `createdBy`, because the page limit
counts pages a person created and a handover must not push the receiver over theirs.

## 2026-11-26: A portal opens without an account, only for people who chose to be found

The owner wants portals visible to people without an account, with a popup to join after a
little scrolling. The popup cannot be the protection (anything sent to a browser can be read), so
the server sends a visitor only the public side: identity, public modules and two newest public
posts in the link preview's narrow form. And only for people who turned on "Let people find me"
(pages always): someone who never chose to be found by strangers should not become visible to
the whole internet because this feature shipped. The setting's text and the privacy policy say so.

## 2026-11-26: A portal widget is Home's widget, minus what is not shared

The owner saw his portal's Training widget without the record his Home card shows, although he
shared everything: the portal had its own drawings of each module, and they drifted. Now one
component and one server builder serve both: the portal renders `HomeWidget` read only, from the
card `DashboardService` builds for Home, with each unshared part taken out before it leaves the
server (Training's record without `shareRecords`, every quick action and alert always). Opening
a widget should follow: the module's own screens, read only, built from shared components rather
than a second set; that is the next piece of work, one module at a time.

## 2026-11-27: Steps stand in for active energy only where there is none

Without an Apple Watch, Health has steps but no active energy, so the activity adjustment never
moved. Now each hour uses recorded active energy when it has any (a Watch's figure already
includes the walking, so adding steps would double count), and an hour with steps only is
estimated from the steps, height and the latest weigh-in (0.415 × height stride, about 0.5 kcal
per kg per km net). Decided per hour rather than per day so a Watch taken off for the evening is
filled in by the phone. A steps-only hour counts as covered in full, because phone step samples
cover only the minutes spent moving; counting only those minutes would replace almost none of
the forecast and overstate the adjustment. The estimate is labelled everywhere it shows.

## 2026-11-28: The portal gets a wallpaper, not a cover photo

Shown two concepts, the owner chose a picture behind the whole portal over a banner in the header
card: the portal is built like a phone's home screen, its widgets are already glass, and the
picture can reach the top of the screen. Ten presets are drawn for the app, each fading to dark
at the bottom, because a random photo is easy to get wrong. The readability risk of a photo
behind text is handled by a veil of the theme's own surface that strengthens towards the bottom
and as the page scrolls. Android cannot draw under its status bar, so it takes the picture's top
colour instead. A wallpaper is public in the same way as a profile photo and goes through the same
photo check; pages have none until pages' portals exist.

## 2026-11-28: Android's status bar colour is set per scheme and in hex

On Android the status bar is whatever `theme-color` says; the page can never show under it. A
friend's phone showed a bar that did not match the header. The page now ships one `theme-color` per
colour scheme (so the first paint is right before any script runs), and `ThemeSync` writes the
theme's surface to every one of them as hex, which every Android browser reads, instead of an
`rgb()` value to the first tag only. While a portal's wallpaper is on screen it writes the
picture's top colour instead.

## 2026-11-28: The header is glass on every page and hides while scrolling down

The owner liked the see-through header over a wallpaper and asked for it everywhere, hiding on the
way down like the feed's. It is now `bg-surface/60` with a strong blur on every page, and
`chromeHidden` no longer checks for the feed. The installed iPhone app's rule that made it solid
(because iOS 26 blurs whatever sits under its status bar) now applies to a chat's header only: a
glass header shows what is under it, blurred, which is what that band does anyway. Sticky content
still follows `--header-offset` and `--header-band`, so the rest timer is unaffected.

## 2026-11-28: "Your own profile" means the identity in use

Acting as a page, tapping your own (person's) name opened the page's profile, because `/people/<you>`
and `ProfileView` compared the id with the signed-in person. Both now compare with
`actingPageId() ?? user.id`, so the page's id opens the Portal tab and the person's opens their
profile as someone else's, seen as the page.

## 2026-11-28: Every modal opens like a folder, from <body>

A badge's dialog opened inside the portal's glass header card: `backdrop-filter` (like a
transform) makes an element the containing block of its `fixed` descendants. `Modal` is now
portalled to `<body>` and, like a portal widget's folder, grows out of whatever was just tapped
(`lib/tap-origin.ts` remembers it for 1.5 s; without one it rises and fades in) over a blurred
screen. The owner made this the rule for every dialog. The few hand-made full-screen dialogs (the
post composer, the share sheet, the photo viewer, the new plan editor) are already outside any
card and keep their own entrances for now.

## 2026-11-28: The team's work is tracked in the app, not on GitHub

A tester joins. The owner wants every piece of work logged and marked for testing, a roadmap that
follows the work, and the commits, checks and deploys behind each task, visible to developers
only. Built into the app (spec 049) rather than an outside tracker, because the roadmap and the
team role already live here and an assistant can log its work through the existing connector. A
`team` group sees every feature and the team's screens but not moderation or people
administration: testing does not need other people's data. 30 whole-workflow test tasks start the
board instead of one per feature, so a test reads like something a person does. GitHub reaches
the board through a signed webhook (Vercel's deploys come with it); Render, which does not report
deploys to GitHub, is asked with a key pasted in the app. Both secrets are sealed and never shown
again.

## 2026-11-29: The header follows the scroll; sticky content never resizes

Two bugs in one recording of a workout. Near the top, hiding the header gave the rest timer a
padding the size of the status bar while it was still in the page's flow, so a gap opened above
it. Mid-page, every small scroll up flipped the whole header in or out. The header now slides by
exactly the scroll distance, clamped to its height, and settles when the finger lifts or momentum
ends (more than half shown comes in, else it hides; near the top it always comes in).
`--header-offset` follows it every frame. The timer sticks at `max(header offset, top chrome)` with
a fixed size, and covers the status bar with a band drawn above it only while it is stuck.

## 2026-11-29: The developer sees people's emails and can set a temporary password

Menu → People showed names only. The owner asked to see each person's email and to reset a
password for someone who has lost it, as the app's administrator. Developer only, never the team
group. The email and the sign-in methods (password, Google) are shown; the hash never leaves the
API. A temporary password follows the same rules as any password (10 characters, not a common
one), ends every session, is recorded in the person's security log (`password_set_by_admin`) and
is emailed to them, so a reset they did not ask for is noticed. Never on the developer's own
account or a page. The privacy policy says so (`LEGAL_VERSION` 2026-11-29).

## 2026-11-29: Render builds only when the API changes, and pushes are batched

Render rebuilt the API (about 2.5 minutes) on every push to `main`, including web-only and
docs-only ones, and about 45 pushes in three days used the month's 500 free pipeline minutes. A
build filter on the service now lists the paths the API is built from, and work is pushed in
batches rather than after every small step. The service was also on the paid Starter instance;
the owner intends to run on the Free instance until launch.


---

## 2026-11-29 · A world food catalogue that grows with use, instead of buying a database now

Spec 050. `world_foods` keeps every Open Food Facts product any search or scan returns, plus the
USDA's basic foods imported once; searches read it first and ask Open Food Facts only when it has
fewer than 8 hits, within a server-wide budget.

**Why:** the owner chose free open data now and a paid database past a threshold of people.
Open Food Facts allows about 10 searches a minute per address, and every person shares the
server's, so searching it live for everyone would hit the limit with a handful of people; keeping
what it answers means popular products are asked for once. Adding a catalogue row still copies it
into the person's own food (as importing always did), so the catalogue is a cache of public data,
never anyone's record, and holds no account: it is `kept` on account deletion.

**Cost:** coverage is whatever Open Food Facts has (thin outside Europe and the US) until the
paid database; a product corrected in Open Food Facts is refreshed only when it is returned again.
The privacy policy now says search words go to Open Food Facts.

---

## 2026-11-29 · The centre button is the Food camera, and the camera reads barcodes by itself

Spec 051, owner's call. The + opens `/log`, a camera whose default mode is Food: any barcode in
view is read without a button, and the shutter is for the AI meal reader. Post is the other mode;
the last one used is remembered on the device (`lp.capture.mode`).

**Why:** people log food several times a day and post a few times a week, and food is what sets
the app apart from a feed. One camera with modes beats three entry points: posting already
started at the camera. Separate "scan" and "meal" modes were dropped: pointing at a barcode is
unambiguous, and pressing the shutter is the deliberate act.

**How:** codes are read on the device: `BarcodeDetector` where it supports EAN-13 (Android), else
zxing-wasm, pinned, with its WebAssembly copied to `public/zxing/` (a test fails when the version
and the file disagree) rather than loaded from a CDN. That needed `'wasm-unsafe-eval'` in
`script-src`: it lets WebAssembly compile and does not allow JavaScript `eval`.

**Cost:** posting is one tap further away for people who mostly post, which the remembered mode
softens. A page (which cannot log food) still gets the new post page.

---

## 2026-11-29 · The meal guess: the model names foods, the database supplies the numbers

Spec 052. A meal photo goes to one model, which returns foods, amounts, a confidence and its own
per-100 estimate in a fixed JSON schema. Each item is matched to the person's own food, then the
world catalogue (no live Open Food Facts call), and only an unmatched one uses the model's figures,
labelled "AI estimate". Nothing is logged until the person ticks and confirms.

**Why:** the owner asked for the best accuracy per dollar. Models are far better at "chicken
breast, about 150 g" than at nutrition figures, so a cheap model plus our database should be close
to an expensive model alone. Which model is best value cannot be known on paper, so both providers
are wired in behind one switch, and Menu → Meal guess compares them on the same photo with the
measured cost of each call. Prices are a list in `MEAL_GUESS_MODELS`, read from the providers'
pages on the date beside them; update both together.

**Privacy:** the photo is re-drawn on the phone at 1024 px (no location), checked to be a JPEG
and stripped again on the server, sent once and never stored. Consent is asked per provider on the
device and sent with every request; the API refuses without it. `meal_guess_daily` holds counts and
cost by model, never a person; `meal_guess_counts` holds today's count per person for the 30-a-day
limit (deleted with the account).

**Not done:** no page-assistant tool, because pages cannot log food (spec 040), and assistants
connected to a person read photos with their own model.

---

## 2026-11-29 · AI is priced by a monthly allowance in money, not by model

Owner's decision (LP-53). Each tier gets a monthly AI budget; every meal guess and chat message
deducts its measured cost (`mealGuessCostMicros`, already recorded per call). Past the budget the
call runs on the cheap model rather than being refused (Free says it is used up for the month).
People see "Standard" and "Precise", not model names; Pro may choose a model in settings.

**Why:** a tier defined only by "choose your model" loses money on its most active users (a strong
model costs $10–18 a month for someone chatting all day), while an allowance caps the cost of every
tier whatever the model. Starting estimates: Free about 5–10¢ of AI a month, Plus (about $5) about
$1, Pro (about $12–15, added later) about $4–5. To be replaced by measured costs after the model
test (LP-37). Launch with Free and Plus.

---

## 2026-11-30 · Payments: Stripe through a US company, an opt-in trial, RevenueCat in the apps

Owner's decisions (LP-67).
- **Stripe** on the web, through a US company made with Stripe Atlas (the business is registered
  in Georgia today, where Stripe does not take businesses; the owner plans to operate in the US).
  If Atlas's or Stripe's terms turn out wrong, a merchant of record (Paddle, Lemon Squeezy, Polar)
  is the fallback.
- **USD and EUR** to start.
- **Tiers for now: Trial, Free, Plus.** Pro later.
- **The trial is opt-in**: offered at registration with Skip, then a gentle reminder now and then;
  no card on the web. Inside the apps it is the store's own introductory offer, whose "renews
  unless cancelled" comes from iOS/Android, not from us. Later, a second trial for people who have
  not used Plus for a long time. More users matter more than more subscriptions.
- **Order:** AI tasks, then entitlements (each person's tier, provider-neutral), then web payments,
  then the native apps (Capacitor) with in-app purchase through RevenueCat writing the same
  entitlements. Web first because it is ready today and keeps about 95% of each payment; Apple
  and Google take 15% (Small Business Program) of what is bought inside their apps.

---

## 2026-11-30 · AI tiers: allowances in photos and money, decided in one place (spec 053)

Owner's decisions (LP-53, LP-63–65, LP-68), built overnight.
- **One door for every AI call.** `AiCoreService.grant()` decides whether a call runs and on which
  model; features never pick a model. That is what lets the developer change models, allowances
  and budgets per tier without a deploy, and what makes the economics page add up.
- **Free gets the strong model, a little of it** (3 photos a month on Sonnet) rather than the weak
  model more often: the first answer is what decides whether someone comes back. Plus gets 150.
- **Past the budget, a cheaper model, not a refusal**; past the photo allowance, a plain message
  and search. Follow-ups are free for the person but bounded per day.
- **The tier is derived from `entitlements`**, never stored as a tier, so a lapsed trial or paid
  plan needs no job to expire it. Payments will only write `plus` through `setPaidPlus()`.
- **Warnings by pace.** 70% used before 70% of the month warns; 70% near the end does not. Once
  each a month, as notifications, never banners.
- **The meal guess is on for everyone now.** Before, it was off until a model was chosen. The
  model chosen in the old switch became the default photo model, once.
- **Quality is measured by corrections**, counted per model, never with the foods.

---

## 2026-11-30 · The AI coach: its own conversation, tools instead of a dump, cards instead of writes (spec 054)

Built overnight from the owner's shape (LP-54).
- **Its own collections and route, pinned in Messages**, not a row in `conversations`: a
  conversation there is between accounts, and the coach is not one. `/messages/ai` sits under
  Messages so it looks and behaves like a chat (the shell's chat layout matches it).
- **The model looks things up with tools** rather than receiving the whole diary each turn: each
  message carries today's totals, targets and memories, and anything more is read on demand. That
  keeps a message near 2–3k input tokens (about 0.03¢ on Haiku) and sends less personal data.
- **It never writes.** `propose_log` makes a card; the person's tap logs through `createEntry`,
  so facts are snapshotted by the server as everywhere else. A card logs once.
- **Consent per provider, stored on the server**, because the chat sends health data with every
  message (unlike the meal photo, which is one picture): the person is asked again if the
  developer moves the chat to another provider. Privacy page updated (LEGAL_VERSION 2026-12-03).
- **Memories are visible and deletable**; health conditions are remembered only when asked.
- Not in v1: a running summary of older messages (the window is the newest ~2k tokens), a photo
  in the chat (Ask in chat carries what the AI saw as text), training questions, check-ins the
  coach starts.

---

## 2026-11-30 · Stripe: Plus only from the webhook, built before the keys exist (LP-69)

Built overnight following the payments plan (LP-67), dormant until the keys are set.
- **Checkout and the customer portal, not our own card forms**: no card data ever reaches us,
  and Stripe's pages handle tax, receipts, cancelling and card updates.
- **Only the signed webhook turns Plus on or off**, and it re-reads the subscription from Stripe
  instead of trusting the event body, so retried or out-of-order events end in Stripe's state.
  Returning from Checkout only polls.
- **`past_due` keeps Plus** while Stripe retries the card; Plus ends at the paid period's end
  without a job, because `until` is stored and the tier is derived.
- **Deleting an account cancels the subscription first**, and refuses to delete if Stripe cannot
  be reached, so nobody is charged for an account that no longer exists.
- **Config is all or nothing**: a secret key without the webhook secret or a price would charge
  without ever giving Plus, so the API refuses to boot that way.

---

## 2026-11-30 · The meal guess gets a short list of the person's foods, not tools (LP-76)

Owner's choice after the khinkali case: the photo said "dumplings" at 50 g each while the person's
own Khinkali is 80 g a piece, and the follow-up ("it's my khinkali, 8 not 7") could not reach it.
- **A short list, not the whole list and not a tool.** The whole food list (~4k tokens) would
  double a Sonnet photo's cost; a search tool would send the photo again on every round. Up to 30
  most-logged foods are ~0.15¢ on Sonnet and add no wait.
- **Servings, not grams, when it is the person's food**: the server multiplies by the food's own
  serving, so counting pieces is the model's job and weighing them is not.
- **The person's words are searched without AI**: filler and numbers dropped, word starts and
  one-letter typos matched; a wrong hit is one line the model ignores.
- **Only refs the server offered count.** A ref the model makes up falls back to normal matching.

---

## 2026-12-01 · Meal photos are kept 90 days, in the person's own storage (LP-80)

Owner's decision: people should enjoy scanning, finding their scans, and later sharing them and
asking the coach about them, so the photo is no longer thrown away.
- **90 days for the photo, until deleted for the result.** The result is small text; the photo is
  what costs storage and privacy, so it goes on its own after 90 days.
- **Our own storage, never the provider's**: providers still get the photo once per call and keep
  nothing for us. Private bucket, signed links per read, deleted with the scan or the account.
- **A new consent with its own key**, so everyone is asked again with the new wording, and a
  label or leftovers photo (still not kept) can never stand in for it. Privacy page updated,
  LEGAL_VERSION 2026-12-05.
- **Keeping a scan never fails a guess**: without storage, or if a write fails, the scan keeps
  the result without its photo.

---

## 2026-12-01 · Paddle instead of Stripe, for now

Owner's decision: Stripe needs a US company (Stripe Atlas, $500 plus yearly upkeep), because it
does not serve businesses based in Georgia. Paddle, a merchant of record, sells to and pays out
an Individual Entrepreneur in Georgia, and collects and pays VAT and sales tax in every country
itself, at 5% + 50¢ a sale against Stripe's ~2.9% + 30¢ (about 30¢ more on a $5 sale).
Lemon Squeezy (closing) and Polar (no payouts to Georgia) were ruled out; Creem and Dodo are
cheaper but young. The Stripe code stays, off; billing rows carry `provider` so a US company
later can run both side by side, new subscriptions on Stripe and Paddle's renewing until
cancelled. Plus is still turned on only by the provider's signed webhook, re-reading the
subscription from the provider.

## 2026-12-01 · The free week takes a card once payments are open (LP-87)

Owner's decision: a week of Plus costs real AI money, so once Plus can be paid for, the free week
is the start of a subscription. The card is taken at the start, nothing is charged for
`trialDays`, and the first month is charged when the week ends unless the person cancelled.
Paying at once, without the week, stays possible for everyone. While no payment provider is set
up the week is as before: no card, nothing renews (there is nothing to take a card with).

- The trial is not a second catalogue price. Paddle keeps a trial on a price, so the checkout
  sends a copy of the catalogue price with the trial added; its length stays in AI settings.
- The week is used when the provider reports `trialing`, not when the checkout opens.
- Cancelling stays where it was (Menu → AI this month → Manage subscription → the provider's
  page), and the terms shown before the week starts name that place, the price and that the card
  is charged when the week ends. It is not made harder to find than that: a trial that turns into
  a charge with a hidden way out is what card schemes, consumer law in the EU and the US, and
  Paddle as merchant of record all act on, and it produces chargebacks rather than revenue.

## 2026-12-01 · Verified means checked, by links, and only while on Plus (LP-90)

Owner's decision. The verified mark is a Plus perk, but it is not sold: a person on Plus may ask
for it, and gets it only after the owner has checked, by hand, links that show the account is
theirs. Selling the word "verified" without a check invites impersonation.

- Links only, no identity documents: the app holds no passport or ID images, so there is nothing
  of that kind to protect, export or delete. An AI pre-check may be added if requests grow.
- The approval is stored (`social_profiles.verified`); the mark is derived on read, because it
  also needs Plus today. Plus ending hides it without anything being written.
- The approval is for a name: changing the display name removes it and the person asks again.
- People only. Pages keep "official"; whether a page pays once for a mark is not decided.

## 2026-12-01 · Plus at $11.99 a month or $79.99 a year, tax included (LP-91)

Owner's decision. $5 priced Plus like a workout logger and lost 15% to Paddle's 5% + 50¢; the
apps it is compared with (AI calorie counters, Strava, MacroFactor) charge $10 to $12 a month,
and a price near theirs says it belongs among them. $11.99 a month; $79.99 a year, 44% less
than twelve months, is the plan offered first, as those apps do. Prices include tax
(`tax_mode: internal`), so the number advertised is the number charged, also in the EU where a
consumer price must include VAT; this replaces the same day's tax-on-top setting.

The app shows the prices kept in AI settings and Paddle charges its own, so the two are kept
equal by hand. The economics page still estimates revenue from the monthly price for every
paying person: a yearly subscriber is over-counted until it reads the plan.

## 2026-12-01 · Menu always invites to Plus (LP-92)

Owner's decision, replacing the reminder of 2026-11-30 (three times at most, weeks apart,
dismissable): Menu shows the free week while it is unused, the Plus offer once it is used, and
"Keep Plus" for someone who cancelled and still has time left. Menu is where a person goes to
look for such things; everyday screens still carry no offer. Someone on Plus that renews sees
nothing.

## 2026-12-01 · Real payments for everyone, the sandbox for the team (LP-94)

Owner's decision. Until now one switch (`PADDLE_SANDBOX`) put the whole app on Paddle's sandbox,
where the test card pays: any visitor could have had Plus for nothing. Now both accounts are
configured side by side and the server decides per account: everyone pays through live, the
developer and the team test in the sandbox and may choose real payments for themselves.

A global switch was rejected: flipping it strands every subscriber of the other account (their
customer and subscription ids belong to it) and opens the test card to everyone while it is on
the sandbox. The rule that matters is in the webhook, not the checkout: a sandbox subscription
gives Plus only to an account in the team, so nothing a browser sends can turn a test payment
into Plus for a real user. Until the live account is approved and its keys are set, people
outside the team cannot buy Plus at all.

Paddle's webhook is trusted by its signature (per account), not by its sender's address: the API
runs behind Render's proxy, where an address list would be both fragile and weaker than the HMAC.

## 2026-12-01 · Three ways to have Plus without paying, closed (LP-98)

A review the day live payments opened. None involved the sandbox, which was already the team's
alone.

- **A failed charge kept Plus for a month.** `past_due` counted as paid for as long as Paddle
  retried the card (30 days). With the card-required free week that meant: pass the card check,
  have no money, keep Plus for five weeks, repeat on a new account. Now three days.
- **The account id in a purchase was believed.** Paddle lets anyone with the public client token
  open a checkout carrying any `custom_data` or any customer's email. Nobody got Plus free that
  way, but a subscription bought in another person's name and then cancelled switched that
  person's Plus off. The server now signs the id it sends and adopts nothing unsigned.
- **A refund left the subscription running.** Paddle treats a refund and a cancellation as
  separate. A refunded buyer kept Plus to the period's end and was charged again the next month
  unless someone remembered to cancel. A full refund or a chargeback now cancels at once; the
  owner asked whether to keep charging people who were told to cancel themselves, and chose not
  to.

Left as it is: one person can take the free week on several accounts, each with a card. The
allowances bound what an account can cost, and the three-day rule removed most of what there
was to gain.


## 2026-12-02: A pinned chat cancels drags that have nothing to scroll (LP-103)

While the keyboard is up, `useKeyboardFrame()` pins a chat to the visible area. A drag that
started on the composer or header had no scroll container under it, so iOS panned the whole
page instead; the frame followed the pan a frame late, so the chat shook and snapped back. The
hook now cancels `touchmove` while pinned unless the touch is inside something that can scroll
(the message list, a long message in the composer). The listener is non-passive and added at
mount for the same reason as pull-to-refresh's: a listener added later is not consulted for a
gesture that has already started.

## 2026-12-02: A promised card is checked, not trusted (LP-104)

The coach told the owner "I've prepared a card" and none appeared; no tool had failed. A model
that has used its tool rounds (the last round may not call tools), or that follows its own earlier
"I can't add foods", can still write that a card is ready. The server cannot make the card for
it, so an answer that claims one when the turn made none is sent back once with a note from the
app. A second miss says plainly that no card was made. The extra call is paid only when this
happens. A regex decides "claims a card"; a false alarm costs one short call ("OK") and changes
nothing the person sees.

## 2026-12-02: The keyboard frame settles; Send keeps the focus (LP-105)

iOS animates the visible area as the keyboard opens, and its `visualViewport` events can arrive
mid-way: the chat was pinned to a stale position (a gap under the composer, the header off
screen) until another event came. `useKeyboardFrame()` now measures every frame for 700 ms after
each event. Separately, tapping Send moved focus off the message: on iOS that closes the keyboard
and unpins the chat before the click lands, so the tap missed. The button sends on `touchend`
(which it cancels, so no click or focus change follows) and cancels `mousedown` on desktop.

## 2026-12-02: A chat's place is its distance from the newest message (LP-107)

A chat scrolls in two places: the page normally, and its own list while pinned above the
keyboard. Switching between them made iOS clamp the page's scroll, so closing the keyboard
dropped the reader far up the conversation. A bottom sentinel scrolled into view also left the
last card under the sticky composer. `useChatScroll()` keeps one number, the distance from the
bottom, updated from whichever element the reader scrolls. It re-applies that number across
the keyboard switch (for the length of the animation, unless the finger comes down), after
older messages are prepended (`hold()`), and as 0 for "to the newest". Older pages load when a
sentinel 200 px from the top comes into view, only after the chat has first been shown at the
bottom, so opening a chat never fetches every page.

## 2026-12-02: The keyboard frame is placed from a probe, not from iOS's offset (LP-106)

The owner's diagnostic showed that iOS (installed app, iOS 26) reports a fixed element's
position relative to what is on screen: pinned at `offsetTop` 165, the chat's box read 0, and the
composer ended exactly on the keyboard. In the gap case the chat sat about 110 pt too high
(header off screen), which means `visualViewport.offsetTop` was stale. `window.innerHeight` also
shrank from 956 to 729 with the keyboard up, so "keyboard up" can no longer be judged from it.
Now an invisible probe pinned at `top: 0` gives the real offset (minus its on-screen top). That
is used once the browser has been seen to measure this way; elsewhere `offsetTop` is used as
before. "Keyboard up" compares against the tallest the window has been, and page scroll events
re-measure too. The diagnostic now sits above the composer, so it shows when the chat is placed
wrong.

## 2026-12-02: The keyboard frame moves with the keyboard (LP-109)

With the frame placed right (LP-106), what remained was a jump: iOS reports the keyboard's
final size as soon as it starts to slide, so the pinned chat took its final shape at once while
the keyboard was still moving. The frame now opens at the full height and shrinks to the visible
height over 300 ms, about the keyboard's own duration, with a CSS transition. On closing it grows
back to the full height before letting go of the chat. `useChatScroll` re-applies the distance
from the newest message every frame during the switch, so the messages slide with it. Reduced
motion turns the transition off.

## 2026-12-02: A chat is a fixed box, like the post composer (LP-110)

LP-104 to LP-109 patched one design: a chat scrolled with the page and was pinned to the visible
area only while the keyboard was up. Every switch between the two moved the header, jumped the
messages and depended on iOS's numbers at the worst moment. The owner pointed at the post
composer, which never had the problem. It is always a fixed box the size of what is visible,
and the keyboard only makes it shorter. Chats now work the same way. `useKeyboardFrame()` gives
the box's style (top from the probe, height from `visualViewport`) and whether the keyboard is
up. The message list is the only scroller, and `useChatScroll()` keeps its distance from the
newest message whenever it is resized, so the newest message rides above the composer. The page
itself never scrolls in a chat (a screen test checks), so the header cannot move. The LP-109
height animation is gone: the box follows the keyboard the way the post composer's does.

## 2026-12-02: The chat box follows iOS exactly as the post composer does (LP-111)

LP-110 still jumped on the owner's phone while the post composer did not. Two differences were
left. The chat re-measured every frame for 700 ms with the LP-106 probe, so it picked up values
from the middle of the keyboard's animation; the composer follows `visualViewport` events only
and places itself with a transform. The chat's bottom padding also switched by the home
indicator's 34 pt on focus, a moment before the box resized, so closing the keyboard moved it
twice. The chat now uses the composer's rule exactly (events only, a transform, no probe, no
re-measuring), and the padding follows the box's height alone, so both change in the same frame.
The probe was only needed while the chat scrolled with the page; a fixed box that the page never
scrolls under does not get the stale offsets.

## 2026-12-02: Claude's session branches are not deployed

Claude Code sessions push their work to a `claude/<name>` branch as well as to `main`, and
Vercel built a preview for each of those pushes: a second deployment of every change, which the
owner did not want. `git.deploymentEnabled` in both `vercel.json` files now turns off
deployments for `claude/**`; `main` deploys as before.

## 2026-12-02: A tap on the chat's message box focuses it without a scroll (LP-112)

The owner's video, with the diagnostic on, showed `scrollY 415` while the keyboard was up. iOS
scrolled the page behind the fixed chat to bring the message box, which sits where the keyboard
appears, into view. It animates that scroll, and the header moved with it. The post composer
never did this because its text box sits above the keyboard, so there was nothing to reveal. The
chat's box now takes a first tap itself: it cancels the touch and calls
`focus({ preventScroll: true })`. Once the box is focused, taps behave natively.

## 2026-12-02: The composer attaches from two pickers, and each makes new things (LP-115)

The composer had four ways in: "Add from Food", "Create and attach" (food for a page, recipe,
existing plan, new plan, exercise), the "New food" card and photos. A finished workout, the one
thing a person most wants to show after training, was only shareable from the workout's recap.
The owner's design replaces them with one Food picker (Diary, Foods, Recipes, Database) and one
Training picker (Workouts, Plans, Exercises). Making something new lives in the tab it belongs
to, so nothing is a separate button. The Training picker lists only the person's own exercises
(`?own=1`): a catalogue exercise cannot be posted (spec 036). Recipes were already a person's
(saved meals with a method, spec 042). Food now puts them behind a Foods / Recipes switch,
because below the foods they went unnoticed.

## 2026-12-02: A workout photo is private, and posting it makes a separate copy (LP-116)

The owner asked for a photo at finish, shown in History, and for the finish sheet to post the
workout. The photo is the person's own memory, like a meal scan: kept in private storage, signed
per read, and never on the portal. The portal list strips it by name, because it is built from the
same history list. Posting goes through the existing paths: the training snapshot (spec 036) and
post media. The post therefore carries its own copy of the photo and is moderated like any other.
Removing the workout's photo never touches a post. The finish sheet's writes are queued and can
happen offline, while a photo upload and a post need the server to have the finished workout. So
the sheet only records what was asked, and the recap does it once the workout's recap loads from
the server. Unlike scan photos, these are kept until removed (they are memories), not 90 days.
The privacy page says so; LEGAL_VERSION 2026-12-12.

## 2026-12-02: Progress photos are their own private collection, with consent (spec 055)

Progress photos are not workout photos (LP-116). A workout photo is a memory that can be posted;
a body photo never leaves its owner. So they have their own collection, their own storage prefix,
no path to a post or a portal, and a separate consent stored on the account (body photos are
health information). The owner set the product rules: nothing required, one free slot, angles
and every comparison and AI tool in Plus, and no free AI try. Plus is read from the AI tiers
(`tierOf`), with the free week counting as Plus. A slot keeps one photo a day, so replacing is
the only overwrite, and its files are deleted at once.

## 2026-12-02: Progress analysis is paid Plus only, in words, with consent each time (spec 055)

The owner asked for no free try, so the grant refuses the free week as well as Free. Body photos
are the most sensitive thing the app holds. The person agrees for each analysis, with the company
named; only the two photos are sent; and the result is deleted with either photo. Answers are
estimates in words ("looks leaner"), never numbers: a body-fat percentage read from a phone photo
is not something to present as fact. The model is told so, and `cleanAnalysis` strips any number
with a unit that slips through. The brief carries the coach's care for disordered eating.

## 2026-12-02: Navigation never silently does nothing (LP-128)

The owner found that, after some navigating, often with the iPhone's back swipe and on a day of
many deploys, nothing that changes the address worked any more, while the tabs did. Two causes fit
and both are handled. First, version skew: the installed app stays open across deploys, asks for
build files the new deployment no longer has, and Next.js drops the navigation. The service worker
also cached those 404s for good. Second, the address and Next.js's router getting out of step after
a back gesture. The fixes:
- `deploymentId` in `next.config.js`, so Next.js can tell deployments apart;
- `VersionGuard` (compares `/app-version` on return and every five minutes; when stale, the next
  link loads in full and a real return after ten minutes reloads; a failed build file reloads);
- the service worker caches only successful build files (v4 drops the old 404s);
- `NavigationWatch`: after a back gesture the page on screen must match the address within 1.2 s,
  or the address is loaded; a tapped link that has not moved the address in 6 s is loaded in full.
Vercel's Skew Protection would remove the first cause at the source, if the plan allows it.

## 2026-12-02: Sign-up waits for an emailed code (LP-48)

Sign-up answered "That email is already registered", which let anyone test whether a person has an
account. A generic answer is impossible while a new address is signed in on the spot and a taken
one is not, so with email the account is made only from a 6-digit code sent to the address, and a
registered address gets the identical answer while its owner is emailed. A code rather than a
link because an installed iPhone app keeps its own storage: a link opens in Safari and would sign
in there, not in the app. The cost is one more step at sign-up; it also confirms the address, so
the separate verification link is no longer sent to new accounts. Both branches hash the password
and neither awaits its email, so timing tells nothing either; `register:email` (5 an hour) bounds
how many emails a stranger can make an address receive. A server without email keeps the old
instant sign-up and its 409, since it has no way to confirm anything. Google sign-in is unchanged:
Google already proved the address.

## 2026-12-02: The native apps start as a Capacitor shell around the live site (LP-70)

The shell opens `https://lifeportal.one` in a native web view instead of a bundled copy, so the
first build exists before LP-130's bundling (a static export of this Next app is real work) and
every web deploy reaches the app at once. The cost is a start that needs the network; LP-130 fixes
that. Capacitor 8.3.7, not the two-day-old 9.0.0, whose CLI needs Node 24 (the repo is pinned to
22 for Atlas) and whose plugins have not caught up. Inside the app the web turns off what the
stores or the web view forbid: Paddle's checkout (store payments only; Plus there is LP-71), Google's
browser sign-in (refused in web views; LP-139), web push and the service worker (LP-134, LP-130).
The owner publishes as an individual entrepreneur, so the stores name the owner. (Corrected
2026-12-11: Play is an organisation account, so no 12-tester closed test applied; the app is live.) Subscriptions in the apps are the stores' own.

## 2026-12-02: The native apps carry their own copy of the web app (LP-130)

The first shell opened lifeportal.one, which is as slow as the PWA: every page is rendered per
request (the CSP nonce makes it dynamic) and nothing shows without the network. The apps now ship
a static export of the same Next app and replace it whole in the background, so they open
instantly and offline, and a web deploy still reaches them without a store release. Choices:

- **One codebase, two builds**, separated by file name (`.web.tsx` / `.native.tsx`) rather than by
  runtime checks, because Next refuses some exports in a static build and others (a static-params
  function) change how the website renders.
- **Pages with ids are one template each**, served for every id by the native file server, because
  a static export can only contain the ids known at build time. The rule lives in one tested TS
  function and two native copies.
- **Bundles are published by the website's own deploy** (`public/app-bundles`), not a bucket or a
  live-update service: they are public code, the deploy is atomic, and it needs no new account or
  secret. Capawesome's live-update plugin (MIT) downloads and rolls back; its cloud is not used.
- **Sessions travel as bearer tokens** in the app: a page on `capacitor://localhost` cannot have a
  first-party cookie for any server, so the API's body mode (kept since #29 for other clients) is
  what the app uses; moving the tokens into the Keychain / Keystore is LP-142.

## 2026-12-02: One wallpaper picture shared by every tab

After a tab switch the wallpaper appeared about 0.1 s late: each screen had its own copy of the
picture, and a copy that was covered (never hidden, see 2026-11-29) could still be dropped by the
phone and drawn again on return. The owner chose to show the wallpaper behind Messages and Search
as well, so it is behind every tab, and the screens now share one layer per picture, kept across
navigations. Screens that are not tabs (a post, Settings) still cover it; the native wallpaper
(LP-78) removes the gap there too.

## 2026-12-03: The last Home is kept on the device, other people's posts included (LP-147)

Opening the app waited for the server three times before anything showed: the session check,
the portal state, then Home. Like Facebook and Instagram, the app now opens from what it kept at
the last start and replaces it with the fresh answer: the session opens from the remembered
account (a refusal still signs out), the portal state from `shell:portal`, Home's widgets from
`shell:dashboard` (Food and Training only, `keptDashboard`), the wallpaper from the own profile, and
the feeds' first page (`social:feed:*`, eight posts, no next page). That last one reverses spec 033's
"never keep another person's post" for this one purpose; the owner chose it on 2026-12-03 and the
privacy policy says so. Money and the other modules still never stay on a device. Everything sits
in the account's own store, deleted on sign-out. The native app also calls the API directly
instead of through the website's /api, which Vercel serves from the US.

## 2026-12-03: The operator is IE Ani Beroshvili

The store accounts are registered on IE Ani Beroshvili's D-U-N-S, so the terms and the privacy
policy name the same operator (`LEGAL_OPERATOR`), at the same address the owner uses for it. The
owner represents the IE. Her registration number is left off the pages on purpose; add it only if
a store or a regulator asks for it.

## 2026-12-03: Apple goes through Google's code, and native sign-in through the system browser (LP-139)

Sign in with Apple reuses `GoogleAuthService` (decide, finish, the one-time code, the binding
secret, the password-before-link rule) with a `provider` on the flow and the outcome, instead of a
second copy of the same rules: the rule that matters (never link by email alone) then has one
home. In the app, Google runs in the system's secure browser rather than a native Google SDK: no
SDK, no second OAuth client, and the same one-time code and binding secret as the website, so the
custom return address (`one.lifeportal.app://auth/…`) carries nothing another app could use.
Apple's refresh token is the one provider secret we keep, sealed, only because Apple requires the
link to be revoked when an account is deleted. Apple tokens are checked with Node's crypto, not a
JWT library, to add no dependency to the sign-in path.

## 2026-12-03: Never return a Capacitor plugin from an async function

A Capacitor plugin object answers every property with a native method, `then` included. Returning
one from an `async` function (or resolving a promise with it) makes JavaScript treat it as a
promise and call a native `then` that never answers. `token-vault.ts` did exactly that, and the
iPhone app waited on it forever at start. Wrap the methods in a plain object, or keep the plugin
in a module constant. The vault also gives up after 3 seconds and starts on web storage, so no
native store can hold the app's start hostage again (`token-vault-plugin.spec.ts`).

## 2026-12-03: Check a native plugin is in the app build before calling it

An app installed before a plugin was added still downloads the newest web app (LP-130), and an
Xcode build whose Swift packages failed to download has the plugin's JavaScript but not its
native half. Most plugins then fail cleanly ("not implemented"), but the @aparajita ones
(`SecureStorage`, `BiometricAuthNative`) hand the call back to themselves forever: the page ran
out of memory and iOS restarted it in a loop. `nativePluginAvailable()` (its native name) guards
every call to them; `token-vault-plugin.spec.ts` and `token-vault.spec.ts` pin it.

## 2026-12-03: The app keeps your own wallpaper photo on the phone (LP-78)

Until now no photo was ever copied to a device (#20). The owner's LP-78 asks for the wallpaper to
be there from the first frame, and a signed link (new every read) means no browser cache can help,
so the native app keeps one file: the signed-in person's own uploaded wallpaper, in the app's
cache folder (`lib/wallpaper-cache.ts`), replaced when it changes and deleted on sign-out. Never
another person's wallpaper or any other photo: a portal you visit still loads from the network.
The website keeps nothing. The privacy policy says so (LEGAL_VERSION 2026-12-19).

## 2026-12-03: Apple Health is read by the app; the Health Shortcut is gone (LP-132)

The owner retired the Shortcut everywhere, the website included: only they used it, and a
Shortcut is not a production feature. The iPhone app reads HealthKit itself and posts with the
person's own session, so the pairing, the 30-day tickets, the `@TokenAuth` upload route, the
lenient Shortcut body parsing and the developer's install-link setting are all deleted
(`health_shortcut_settings` stays in the database, unused). Activity is read as HealthKit's
hourly totals rather than raw samples: HealthKit applies its own source priority there, which the
sample-based overlap policy only approximated, and an hour with a fixed id makes uploads
idempotent. Health weights become weigh-ins but never replace a person's own, and an edit makes
an imported day theirs (`weigh_ins.source`). The bank-message Shortcut (spending) is unrelated
and stays.

## 2026-12-03: Background weigh-ins use a narrow upload key, not the session (LP-132)

A scale's reading can wake the app while it is closed, when the web app may not be running. The
native side cannot use the person's session: the access token is short-lived, and refreshing it
from the background would rotate the refresh token under the web app, whose next refresh would
then be seen as a replay and end the session. So each phone gets its own key, made from a signed-in
request, kept in the Keychain, stored on the server only as a hash, able to send Health readings
for that one account and nothing else (`@TokenAuth()` + `HealthKeyGuard`), and revoked by
Disconnect. Writing to Health reads what the server already returns instead of hooking every
place that logs (offline queue included), and is idempotent by Health's own sync identifiers.

## 2026-12-03: Other apps' workouts are shown, never mixed into ours (LP-153)

Owner's decisions: other apps' workouts count for "this week" (shown apart, "2 +1") and for active
days and the week streak, never for ranks, records, levels or badges, and stay private (only the
streak count reaches a portal). One recorded alongside ours is the same workout: the overlap rule
(more than half of its own time) attaches it to ours instead of listing it twice, decided on read
by a pure function, never stored.

## 2026-12-03: The lock screen logs a set with its own key (LP-135/136)

A Live Activity's button runs in the app's process, but iOS keeps the web view asleep while the
phone is locked, so handing Set done to the page did nothing until the app was opened. The phone
now logs the set itself: the page gives it a key for the one open workout and the next sets worked
out ahead. The key is an HMAC (person, workout, 12-hour expiry) rather than a stored row or a
session token: it can only add a set to that open workout, dies with it, and needs no cleanup or
`ACCOUNT_PLAN` entry. Giving the phone the session's tokens instead would have meant a second
refresher racing the page's refresh rotation.

## 2026-12-03: Pull-to-refresh refetches the tab on screen, and preflights are cached

The five tab roots never unmount, so "refetch everything in the cache" refetched every tab, and
the gesture waited for the slowest read in the app. `useApi` now registers each key under its tab
(`lib/refresh-scope.ts`); a pull refetches keys read on screen or by the shell, and a key read
only by hidden tabs is marked stale and refetched when its tab opens. Separately, the API's CORS
answer now carries `maxAge` (2 h; Safari keeps it 10 min): in the app every request is
cross-origin, and without it each one was preceded by an OPTIONS round trip, which Render's
counts showed as thousands of 204s an hour.

## 2026-12-03: The app keeps what was seen, other people's included (LP-137)

Owner's decision: in the iPhone and Android apps, the Training, Food and Social screens already
visited open offline, including other people's posts, profiles, comments and chats and the photos
in them. Bounded on purpose: a feed only as far as the person scrolled since the last refresh (a
refresh starts it over), a chat's first page as last opened, at most 800 reads and 500 photos per
account. It lives in the app's own storage, encrypted by the phone, and goes on sign-out. Money,
banking, investments, work, settings and admin stay online-only (owner, 2026-12-02), and a
profile's widgets are never kept since a shared widget can show money. The website keeps the
narrower rules of specs 027 to 033: its storage is the browser's, which other code on the device
and the browser itself handle less predictably.

## 2026-12-03: Background sending uses a session-bound key, not the session's tokens (LP-138)

To send queued writes with the app closed, the phone's native side needs a credential. Giving it
the refresh token would make a second refresher race the page's refresh rotation (the same reason
as the lock screen's key). Instead the page asks `POST /sync/device-key` for an HMAC over the
person and the sign-in session; the phone trades it for a ten-minute token whose `scope: 'outbox'`
`JwtStrategy` limits to Training, Food and Social writes, as the person. Because the key names
the session, it dies with it (sign-out, sign out everywhere, a password change) without any
stored row, revocation list or `ACCOUNT_PLAN` entry. Post drafts with photos are not sent in the
background: they need upload links and the draft sender, so they and every write after them wait
for the app.

## 2026-12-03: One design on both platforms (LP-129)

A Material look for Android (full-width bar, tonal pill, no blur, bottom-sheet dialogs) was built
and reverted the same day by the owner's choice: like Instagram and most large apps, LifePortal
keeps its own design on iPhone and Android and adapts behaviour, not looks. Kept: predictive back
on Home. If blur proves slow on mid-range Android phones, remove only the blur there, keeping the
shapes.

## 2026-12-03: Fewer, parallel queries on the hot reads (LP-156)

Measured in production: the profile took 122 queries, the friends list 91, a feed page 56 and
For You 108, run one after another at about 10 ms each, so 1-2 s alone and 9-11 s when the app's
start-up reads arrived together on the small server. The fix is fewer queries where the answer is
not used (`?widgets=none` for the tab photo, the wallpaper and the Messages friends row), building
a feed page's cards together instead of in turn, and checking access to a post without building it
for its counts. A caller that shows widgets still asks for them.
Second step, same day: the steady load was polling. Every social read refreshed every 15 s, in
all five tabs at once (they stay mounted). Now `useApi` pauses the reads of tabs out of sight
(SWR `isPaused`, `lib/refresh-scope.ts`); a tab reads everything when first opened (so tabs not
yet opened no longer load at start: 22 start-up calls became 14) and again when it comes back
after more than 30 s; and social reads refresh every 30 s. The ceiling that remains is the free
Atlas tier (M0), which allows about 100 database operations a second for the whole cluster.

## 2026-12-03: Websockets for live updates, carrying no content

Owner's call: chats polled every 3 s and the inbox every 15 s, each poll a full request with its
sign-in and access checks. Now one websocket per open app (`docs/modules/live.md`) says only
"this changed" and the app reads through the normal routes, so access rules stay in one place and
the socket holds nothing private. Plain `ws` (Nest `WsAdapter`), not socket.io: the apps' web views
and browsers speak it natively. The socket goes straight to Render, not through Vercel's `/api`
rewrite, which cannot carry a websocket; the token is the first message, never in the address.
Polling stays as a slow safety net, and the open chat's 10 s sync is still the "viewing" signal.
One server, so the fan-out is in memory; a second one needs Redis or change streams.


## 2026-12-04: Button press feedback from one listener (LP-169)

Every button's press-in and haptic comes from `lib/press-feedback.ts`: one capture-phase
`pointerdown` listener sets `data-pressed`, which `global.css` styles with `scale` (not
`transform`, so a button's own translate is kept), unlayered so a `transition-colors` utility
cannot drop it. Which buttons: every `.btn` and anything marked `data-press` or `.press`; a light
haptic only for `.btn-primary`, `data-haptic` and `data-haptic-only` (the tab bar, which animates
itself). Marking a button is one attribute, so new screens get it by using `btn-primary` or
adding `data-haptic`. Controls that already buzz on success (a set's tick, the food and post
shutters) are `data-press` only, so they never buzz twice.

## 2026-12-04: Android notifications are Firebase data messages the app draws (LP-134)

The Android app gets its notifications from FCM as **data-only** messages, drawn by
`LpMessagingService`, not as FCM "notification" messages. A notification message is drawn by the
system only while the app is in the background and handed silently to the page in the
foreground, and its look (channel, tag, tap) is limited to what FCM offers; data messages are
drawn the same way in every state, go to the right channel (messages, people and posts, badges
and tournaments, reminders), and replace an older one with the same tag. They are high priority
with a day to live, like Web Push. The cost: unlike Web Push, an FCM message is not encrypted
end to end, so Google can read the notification's text. The text is what the lock screen shows
anyway (names and what happened; previews only when the person turned them on), and the privacy
policy says so. Devices stay one collection: an app's token is stored as `endpoint: "fcm:<token>"`
with `platform: 'fcm'`, so the unique index, eviction, sign-out and "gone" cleanup are shared.
The rest-over reminder is not sent to an Android phone, which rings its own (LP-136). Our own
small plugin (`LpPush`), not `@capacitor/push-notifications`, because we draw the notifications
ourselves and keep the iPhone's APNs work (LP-186) separate.

## 2026-12-04: A notification reply uses the background key, widened by one route (LP-134)

Replying from an Android message notification happens without the app, so it needs the same kind
of credential as the background outbox. Rather than a second key, the outbox token's scope gains
exactly one route: `POST /messages/conversations/:id/messages`. It still cannot read a
conversation, open one, mark one read, forward or delete, and never as a page (a page's message
notification has no Reply). The reply is sent at once from a broadcast receiver and never written
to the phone, so Messages stays out of the device's offline storage (spec 027); if it fails, the
notification comes back with "Not sent" and the person opens the chat.

## 2026-12-04: A page only replies, for 7 days (owner)

Facebook and Instagram let anyone message a page but a page only answer, with a 24-hour window
for ordinary replies. We had let a page write to anyone who followed it, at any time, which would
let a large page message all its followers. Now a page may write to a person only within 7 days
of that person's last message to it; following the page grants nothing. Seven days rather than 24
hours because pages here are run by people, not support teams. A new message from the person
opens the window again. `pageMayReply()` holds the rule; the page assistant's `reply` tool follows
it like the app.

## 2026-12-04: In the apps, the keyboard's height comes from the app too (LP-195)

The chat, the post composer and the field reveal follow the keyboard through `visualViewport`
(LP-110/111/157). In the iPhone app, with the web view not resized (`Keyboard.resize: 'none'`),
the visible area did not always shrink when the keyboard opened, and the chat's composer stayed
under the keyboard. `lib/native-keyboard.ts` adds Capacitor's `keyboardWillShow`/`WillHide`
height, which always arrives, and `visibleArea()` takes whichever of the two leaves less visible,
so a web view that does shrink is never counted twice. The browser and Home Screen app are
unchanged.

## 2026-12-04: Feed pages carry their counts and read each author once (LP-156)

Production's slow-call log (2026-12-04) showed the app's start as one burst the small server
queues: each post card asked `GET /posts/:id/engagement` for its own likes, comments and reposts
(about 20 queries each, a dozen at once), and every feed page re-read the same few authors' facts
once per post (blocks, access, profile, the viewer's report: about 5 queries a post), so For You
ran 145-160 queries a page. Calls needing 3 queries then waited 1-4 s behind them.

- Feed pages (`/posts`, `/posts/for-you`, `/posts/explore`, `/posts/search`) now carry each post's
  `engagement`, counted for the whole page in five queries (`PostEngagementService.attach`); a card
  uses it and asks again only after a minute on screen, on focus, or after a change.
- `readable()` takes a per-request cache of author facts and, where the page already read them,
  the viewer's reports for its rows. Each post's own audience, hold and link grant are still
  checked post by post: only what posts by the same author share is read once.

Locally, with 24 posts by 4 authors: For You 145 → 61 queries, Explore 140 → 37, a Friends page
of 12 posts 37 with no per-card calls after it.

LP-156, the second pass (same day): your own portal (`/social/me`, about 3 s in production) built
each shared widget one after another and then Home's card for each; they are now built at once,
with the cards alongside, and taken in display order as before. The bell's count re-read every
minute although the live connection already announces new Activity; with it connected the count
is a five-minute safety check, like the friend-request count (LP-173).

## 2026-12-04: The coach's two plan proposals are not strict tools (LP-120)

Anthropic compiles every strict tool of a request into one grammar and refuses the request when it
is too large ("The compiled grammar is too large"): adding `propose_workout_plan` and
`propose_meal_plan` (arrays of objects inside arrays) to the coach's tools made every message fail
with a 400. Those two go without `strict` (`ChatTool.strict: false`); the rest stay strict. Their
input was never trusted anyway: `CoachTrainingTools` checks every ref, number and length.

## 2026-12-04: The coach changes a plan by proposing all of it (LP-197)

The coach edits a plan by sending the whole plan as it should be, with the plan's id, rather than a
list of patch operations. One shape for new and changed plans keeps the tool small and the card
honest (it shows exactly what Save will make). What the model cannot express (alternatives,
rotation, supersets, meal options, slots, rules) is carried over on Save from the plan as it is
then, matched by workout/day id and by exercise or food within it, so an edit never silently
drops them. Ready-made plans are refused; the coach can still propose a new plan of theirs.

## 2026-12-04: The coach's progress is polled, not streamed (LP-198)

The steps shown while the coach works come from our own tool loop, so they cost no tokens. They are
kept in memory per person and polled (`GET /ai/chat/progress`) rather than streamed: the answer
request stays one plain POST (idempotent, retried and failed like any other), and nothing has to
pass a stream through the web host's rewrites. Streaming the answer's words as they are written is
still possible later with the providers' streaming APIs at the same price; it needs an event
stream end to end. The Markdown is parsed into React elements, never HTML, so a model's output
cannot put markup or links in the page.

## 2026-12-04: Widgets draw a snapshot the app hands them; they never call the API (LP-143)

A widget could fetch its own numbers, but then it would need a token outside the app's Keychain /
Keystore vault, readable by another process, for a view that sits on the lock screen. Instead the
app reads `GET /widgets/today` and hands the result over (App Group on iOS, preferences on
Android), refreshing on open, on going to the background and after writes. The cost is
freshness: a meal logged from another device shows once this phone's app runs again. The diary
day's rollover is handled in the widget from `day` and `dayStartHour`, so a widget is never
showing yesterday's eaten calories as today's. The iPhone widgets live in the existing LiveWorkout
extension rather than a new target, so there is one extension to sign.

## 2026-12-04: Widget buttons run in the app; Start opens it (LP-143)

The widgets' buttons (quick log, Set done, ±15 s, − / +) run in the app's process (iOS Live
Activity intents, Android broadcasts), with keys the widget never holds: quick log uses the
offline outbox's write-only token, sets use the workout's own key. Start opens the app for a
moment instead of starting in the background: building a workout's sets (warm-ups, rotations,
supersets, planned weights) lives in the web app, and a second copy in Swift and Kotlin would drift.
The widget's − / + stay on the phone (applied to the planned sets the page sends, until the workout
ends) rather than going through the page, which may be asleep; the sets they log carry the numbers.

## 2026-12-04: The workout's lock-screen key lives in the App Group (LP-202)

Set done on the home-screen widget logged the set only once the app was opened: the widget moved
only after the server answered, and the workout's planned sets and key were in the app's own
storage, which the widget's process cannot read. They are now in the App Group the app and the
LiveWorkout extension share. The key is the per-workout one from `POST /training/live-workout/key`:
it can only log sets of that workout, and it is dropped when the workout ends.

## 2026-12-04: Who may see who liked a post (LP-40, owner)

The count is everyone's to see. Names follow profile privacy: the author already sees each like in
their notifications, so the author's list is complete (blocked people excepted); anyone else sees
only people whose profile is open to them (themselves, friends, pages, people who can be found),
and the rest as a number. No setting hides one's likes; who viewed a post is not stored at all.

## 2026-12-05: The coach searches with the provider's own tool, capped per tier (LP-205, owner)

The coach uses the web search built into Anthropic's and OpenAI's APIs rather than a separate
search service: no new company receives anything, and the query goes only to the provider that
already gets the message. The cap is a tier setting (`webSearchesPerMessage`, Plus 3, Free 0)
because a search costs about a cent, ten times a short chat turn; it is charged into the call's
cost so the monthly budget and the fallback model still bound it. The model writes the queries,
so the brief forbids anything about the person in them, and the privacy policy says so. Cited
pages are kept as `sources` (url and title only) and shown under the answer, so a figure from
the web can be checked. Costs: a search can still be worded badly; only the brief prevents it.

## 2026-12-06: The App Store account stays the owner's personal one (LP-74, owner)

The Apple developer account is enrolled as Levan Beroshvili personally, while Google Play,
Paddle and the terms name IE Ani Beroshvili. It stays that way for release: Apple is the seller to
App Store customers anyway, and converting to an organisation can be done later without losing
the app. Levan is declared the EU trader under the DSA (in review 2026-12-06), so his name,
address and phone are shown in EU storefronts. Before Plus is sold in the iPhone app (LP-71, the
Paid Apps Agreement): Apple's payouts are income of his own IE (small-business status, 1% of turnover; owner, 2026-12-06), paid to an account in his name; a short written
agreement (draft: `docs/legal/app-store-publishing-agreement.md`) says he publishes the app for the IE and the data stays the IE's (also the proof if
Apple asks about the LifePortal brand); and the terms say the iPhone app is published by him for
the IE (LEGAL_VERSION bumped then). Cost: two names for one product, until a conversion.


## 2026-12-06: In-app Plus trusts only RevenueCat's own read (LP-71)

The apps sell Plus through RevenueCat (owner, 2026-12-02: native subscriptions are the baseline).
RevenueCat's webhook is authenticated only by a shared header value, and the app could say
anything, so neither turns Plus on: both make the server read the person's subscriber from
RevenueCat with the secret key and follow that, the same rule as Paddle's re-read. A transfer
(restore under another account) re-reads both accounts. **Sandbox purchases count**, unlike
Paddle's sandbox: App Review buys in the sandbox and rejects an app whose purchase unlocks
nothing; sandbox and TestFlight subscriptions stop renewing after a few accelerated periods, so the
exposure is days of Plus for invited testers. The public SDK keys come from `GET /billing`, not the
build, so turning sales on is a Render change. In the apps the store's free trial replaces the web's
free week (and uses it up); without the store's trial no "free week" is offered there, because a
purchase would charge at once. A store subscription cannot be cancelled by us, so deleting the
account warns instead of cancelling, and asks RevenueCat to forget the person.

## 2026-12-06: The Android app sells nothing for now (LP-71)

Google Play has no merchant registration in Georgia (developer registration only), so the IE that
publishes the Android app cannot sell Plus through Play billing, and Play forbids steering to the
web purchase from inside the app. Android launches free: Plus is sold on the web (Paddle) and in the
iPhone app (Apple pays individuals in Georgia), and web Plus works in the Android app. Apps that
cannot sell offer no free week either. When Plus justifies it, a company in a supported country
(the US company already considered for Stripe, or an Estonian or UK one) takes a new Play developer
account and the app is transferred to it; the server side (RevenueCat, `REVENUECAT_GOOGLE_KEY`) is
ready for that day.

## 2026-12-06: Finished work is tested by an assistant before a person (LP-217)

The board gets a column, To be tested by AI (`aiTest`), before To test, and a task gets
`aiVerdict` (owner). Everything a person was asked to test had first to be found broken by that
person; an assistant can run most checks itself, so finished work now goes to `aiTest` and only
reaches To test as `tested` or `cannot` (nothing would let an assistant test it: a real phone, a
live payment). `blocked` means a change to the assistant's environment or an answer would let it
test, so the task stays with a comment. A failed task goes back to To do rather than on to a
person. The verdict is one stored field, not a general label system: three values with a fixed
meaning is all the workflow needs, and it is unset when a task comes back for another test so a
chip never describes older work.

## 2026-12-06: The coach's allowance is metered by price, not raw tokens (spec 058, LP-228)

`chatTokens` counted every input token in full, including the ones read back from the cache at a
tenth of the price, so a 30k-token answer with several tool rounds used the allowance as if
nothing were cached and Plus ran out after about 100 messages. It now counts metered tokens: input
at 1, cache reads and writes at their price ratio to input, output at the model's output/input
ratio. That is the real cost expressed in input tokens, so the meter and the budget agree, and a
model change does not need the allowance re-tuned by hand. The conversation itself is cached too
(a breakpoint on the newest user turn each round), and lookups are capped per answer in code,
because the instruction to search exercises once with a list was ignored (18 calls in one answer).
Cards are never capped: an answer that hit the cap can still end in the card it was asked for.

## 2026-12-06: Coach credits are derived, lots are facts (spec 058 phases 3–4, LP-228)

The owner's rule was "we show it based on our real usage": no balance is stored or decremented.
What is stored are facts: each month's recorded chat cost (already there), the month's grant
(`creditsGranted`, raised with `$max`, never lowered within a month), and each purchase as a lot
with the month's cost at the moment it was bought. `coachCredits()` replays months in order to
work out what each lot still holds. The purchase-time cost is what keeps it fair: without it, a
lot bought after the assistant had been answering from its reserve would be charged for those
answers. Credits are worth a fixed `creditMicros` of real cost, so a model or price change moves
how far a credit goes, not how many people have; changing `creditMicros` re-values the current
month, which the admin page says.

Top-ups on the web are Paddle transactions with a non-catalogue item made per purchase, so packs
are set in AI settings without touching Paddle; the order is HMAC-signed into `custom_data` and
the paid transaction is re-read, because anyone with the public client token can open a checkout
with arbitrary `custom_data`. In the iPhone app they are App Store consumables read from
RevenueCat's subscriber (`non_subscriptions`), never from the app or the webhook body. The budget
in AI settings now limits photos only; the chat's limit is credits.

## 2026-12-06: Our own visit counter, not an analytics service (LP-45)

The privacy page promises no third-party analytics, and the owner's rule is "never a per-person
history". A daily counter of our own, like sync health's, answers the two questions the roadmap
asked (where visitors come from, where sign-up loses them) with nothing that can name anyone: a
page from a fixed list, a source group from the referring host (the host itself is not kept),
and codes sent as a number. Only public website pages count, never the app's screens or the
native apps, so nothing about what a signed-in person looks at is recorded. Bots are skipped by
their browser name; the endpoint is open, so a determined person could inflate a number, which
matters little for a counter used to see trends. Plausible or Umami would add sessions and
devices; that would be a privacy-page decision, not a detail.

## 2026-12-07: Plus follows any subscription that still pays (LP-246)

An entitlement row holds one `plus` with one source. Rather than turning it into a list of
sources (every reader of Plus would change), the billing code reconciles: when a source ends, or
when billing is read, it looks at the subscriptions we store (web and store) and turns Plus back
on from one that still pays. The owner found it: paid on the web, bought again in TestFlight, the
sandbox subscription expired, and the account showed Free beside "Plus ends on 1 January 2027".

## 2026-12-07: Plus per source, worked out on read (LP-247)

LP-246 put Plus back after the fact; the owner asked that it could not go wrong in either
direction. A single `plus` with one source can't: whichever source wrote last owns it, so a store
ending after a web purchase, a web refund after a store purchase, or any payment after a gift
could each switch it off. Each source now keeps its own grant and Plus is derived from all of them
whenever it is read (constitution principle 3; "today" explicit). `plus` stays stored as the last
answer for older readers and is never what decides. The billing reconcile stays as a net for
rows written before.

## 2026-12-07: iPad, turning with the screen (LP-209)

Owner's go. A release with iPad can never drop it, so the choice was how, not whether. The web
screens already lay out at tablet and desktop widths, so the iPad app is the same app, not a
second layout. It is not locked to portrait full screen (`UIRequiresFullScreen`): Apple is
retiring that key and iPadOS windows resize, so the app has to cope with any shape anyway. The
one native part that assumed an upright phone was the cameras; on iPad they follow the window's
orientation (`LpCameraRotation`), and a phone keeps its fixed 90° so nothing changes there.

## 2026-12-07: Sending something is not posting it

Owner: sharing a plan went through the new post page ("Just send it"), then the new post, then
its share sheet, and the friend got a card saying "Post". Now Share opens the sheet first, and a
friend tapped there gets it at once. Underneath it is still a link-only post (a message carries a
`postId`, never content: the messages rule stands), made the first time it is sent or linked and
reused for everyone after, so nothing is posted that was not sent. The chat draws the post whole
with the feed's own card, read again for the viewer each time, so Copy and Save work there and a
deleted or narrowed post still disappears.

## 2026-12-07: Reports from everyone go to an inbox, not the board (LP-256)

The owner wants everyone to report problems, the bad ones most of all. Strangers' reports go to a
feedback inbox only the developer reads, never straight onto the team board: the board is the
team's plan, and a public form writing tasks into it would fill it with duplicates and noise (and
anyone could script it). The developer turns a report into a task with one tap. The shake is on by
default; on iPhone it is UIKit's shake gesture, because the web's motion events need a permission
prompt there, and a feature that asks for motion access on first launch would be asked about
before anyone knew what it was for.

## 2026-12-07: Where people came from is kept with the account; payments are counted without a person (spec 059)

The owner decided to judge marketing by paying users per channel and campaign, not by visits. That
needs a link from a campaign to an account, so the account keeps its arrival (a source group and
campaign tags, cleaned): personal data, on the privacy page, never shown per person, deleted with
the account. Payments are recorded as events with no id but with the arrival campaign and sign-up
week copied in, so revenue per campaign and cohort survives an account's deletion without keeping
anyone. The arrival is sent once after sign-in and kept only for an account minutes old, which
covers email, Google and Apple sign-ups the same way; the Google and Apple redirects hold it in the
tab's session storage for the few seconds they take.


## 2026-12-07: food search ranks basic foods first and hides impossible numbers (LP-261)

The owner searched "puree" and got "Pure Fruit Puree", three plain "Puree"s and a 540 kcal potato
purée. Lose It's data is no better, but its list reads better. We now require every typed word
(with synonyms) in both our catalogue and Open Food Facts' loose answers, show basic foods first,
and leave out results whose calories cannot come from their protein, carbs and fat. Hiding rather
than flagging: a person picking from a list cannot judge it, and the packet is still there to type
from. Photos for basic foods come from the developer's curation, one by one, only with a licence
that allows it, because neither free database has them; a photo then marks the usual entry.

## 2026-12-07: screens slide with the browser's view transitions, not by moving the page (LP-263)

A tester asked why screens appear at once where Instagram slides them in and out. The shell keeps
the five tabs mounted and modals are `position: fixed` inside them, so transforming a live screen
would trap fixed layers and shift the tabs (the two bugs the tab swipe already had to avoid).
Instead React's `<ViewTransition>` (Next's bundled React has it) wraps the screen that is not a tab,
and the browser animates *pictures* of the two states; `html[data-nav]` gives the direction. React
finishes a `popstate` synchronously and never animates it, so the back arrow (`goBack()`) starts the
transition itself before going back; it first cancels the finished animations React leaves on the
root layer, which otherwise hide the next transition's root picture. Back swipes the system already
draws (Safari's `hasUAVisualTransition`, the iPhone app's edge swipe) are not animated twice. Tab
switches stay instant, as on iOS. Browsers without view transitions simply change screens.
After the first try on a phone (same day): each screen is its own picture and the page's root
picture never moves, because React drives the root with animations of its own; the open tab is
named only while a navigation starts (`html[data-sliding]`, so it is not a stacking context at
rest), and a chat's fixed frame is named itself, since its screen's box is empty. `<html>` carries
`data-nav`, so a pressed element's mark is looked up with `[data-nav]:not(html)`: without that,
one back made every later tap a back.

## 2026-12-07: the desktop layout is its own variant, never the apps' (LP-265)

The owner asked for a full desktop redesign: on a computer the app was the phone layout in the
middle of the window, with the phone's floating tab bar at the bottom. The desktop gets its own
Tailwind variant, `desk:` (1024 px and up) and `wide:` (1280 px and up), defined as a wide window
in a browser only: `html:not([data-app]):not([data-native])`. The native build marks `<html
data-app>` from the start, so an iPad in landscape keeps the phone layout and its native tab bar,
not even a frame of the desktop's. On the desktop a rail down the left edge (`DesktopRail`: icons,
with names from 1280 px) replaces the tab bar and the header's name and bell; the header shows
only where there is a way back. The rail is always in the tree and sits after the phone's bar, so
the shell keeps one shape and the first navigation in the page is the one on screen. Messages is
two columns: the chats beside the rail and the open chat (or "Your messages") to their right,
both fixed, like the chat's own frame. Home's widgets become a grid, three to a row, with the feed
in a 640 px column and what is around the portal in a sticky side column.

## LP-266: "Delivered" is when their phone had it, stored per member (2026-12-07)

Other apps say Delivered once the message reached the device. We have two moments that prove it:
the recipient's app fetched their chats (the inbox or the unread count, which the tab bar asks
for on every open), and a push of the message was accepted for one of their devices. Either sets
the member's `deliveredAt`, which, like `lastReadAt`, is a fact about that member and not a
derived figure; "Sent / Delivered / Seen" is still worked out on read (`seenLabel()`). An accepted
push is not proof the phone showed it (APNs and FCM only queue it), but it is what the other apps
mean too. The inbox path is throttled to one check per person every 10 seconds, and a member's
time only moves when someone else wrote after it, so polling does not write. Groups keep "Seen by
N" and show no Delivered. The double tap's emoji is one per chat (`quickReaction`), changed by
either member for both, because two different hearts in one chat would read as two languages.
The chat's options are a dropdown from the header like the AI coach's, a list of rows, so the
"shared media" row and whatever comes next are added without a new screen.

## LP-265: the desktop rail becomes Menu, and the wallpaper is cropped for a wide window (2026-12-07)

Owner, 2026-12-07: your profile is the rail's first item, set apart from the rest, with a
dropdown for who you use the app as (the same list as Menu's, `IdentitySwitcher`). Pressing Menu
turns the rest of the rail into Menu's own groups (`useMenuSections()`, shared with the Menu
screen) with a back arrow and Sign out; the profile stays. Menu's screens (`/menu`, `/settings/*`,
`/library`, `/setup`, `/friends`) keep that list while they are open, so the screen you are on is
lit in it; the back arrow shows the main items again without leaving the screen. On a wide
desktop the Menu screen therefore drops its own lists and switcher and keeps the Plus invitation
and the modules.

The wallpapers are drawn for a phone, tall, with their scene in the top half. A wide window shows
a strip of a tall picture, and from the top that strip was sky alone. On a desktop the strip is
taken around the scene (`object-position: 50% 24%`), the veil reaches the page's colour at 92% of
the window instead of 65%, the rail is glass over it, and the chats column is see-through without
a blur: a backdrop filter makes an element the box its fixed children are placed in, and the
"Your messages" placeholder beside the column is one of them (it vanished). Home's feed is not a
solid sheet on a desktop: held to its column it was a pale box over the picture; the feed is cards
over the picture's own fade instead.

## LP-265: desktop slides, portal widgets, contrast over a wallpaper; the web camera stops (2026-12-07)

- **Slides on a desktop.** The phone's slide moved the whole content area, which on a wide window
  read as the page lurching (owner). On a desktop the chats column is one picture across Messages
  and an open chat (`view-transition-name: desk-inbox`, held still), only the chat flies in, and
  every other screen comes in 40 px and fades while the one it replaces only fades. The rail is in
  the page's own picture, which never moves. A chat has no back button on a desktop: the chats are
  beside it.
- **A post on a desktop** with photos opens like Instagram's: photos on the left, kept in view,
  words and comments (open from the start) on the right (`.post-detail-split`).
- **Portal widgets** are eight columns on a desktop instead of four (`--portal-cols`): a row is
  0.8 of a column, so on an 830 px portal a full-width Food widget was 330 px tall and empty.
  Each widget keeps its shape at half the size, like a tablet's home screen.
- **Contrast over a wallpaper.** What Home draws straight on the picture (the feed's tabs, the side
  boxes and the small print) sits on the widgets' glass on a desktop (`.desk-picture-glass`): pale
  text over a light picture, or dark text over a dark one, was unreadable.
- **The camera in a browser stops when it is put away** (owner): with the native apps for daily
  use, a browser no longer keeps the camera live for ten minutes to save a permission prompt;
  every open starts it again (`lib/camera-stream.ts`).
- "Your profile" under your name in the rail reads "Your portal" (owner).

## LP-265: Menu is never a page on a desktop; Home continues the widgets' grid (2026-12-07)

Owner, 2026-12-07, after trying it:
- **Menu has no page on a desktop.** The rail's Menu is a button that turns the rail into the menu
  (it stays so until its back arrow, wherever its items lead); `/menu` opened on a desktop goes
  Home with the rail open as the menu (`openRailMenu()`, remembered if the rail mounts later).
  The modules are the menu's last items: the cards on the Menu screen did nothing but link.
- **Scrollbars** are thin and show only while you hover what scrolls or scroll it
  (`lib/scrollbars.ts` marks the scrolled element for a moment; CSS cannot tell scrolling). The
  rail's list reaches its border, so its scrollbar is not set off by a gap. No `transition` on
  `*` for it: a rule on every element would override each element's own transitions.
- **Dropdowns from a header** (a chat's options, the coach's): the whole screen dims and blurs and
  only the tapped name (or the coach's header) stays sharp, as a copy where it was; a veil from the
  header down left the desktop's columns sharp beside it. On a desktop the list hangs from the name.
- **Home's feed continues the widgets' grid**: the feed under the first two widget columns, the side
  column under the third, with the same gap. A centred 640 px feed beside a fixed 300 px column
  lined up with nothing above it.
- **Wallpaper on a desktop** stays behind an open chat (the chats column is beside it, and the chat
  lets the picture through a little) and behind Activity, which is a rail screen there. Tool
  screens (Settings, Food, Training, a post) stay plain: they are for reading and editing.
- Activity, Create and Log food light only their own rail item and have no back arrow on a desktop.
- **A chat's background is its own layer on a desktop** (`DeskChatBackdrop`, owner, 2026-12-07):
  a moving screen's picture is filled with the page's colour, so the chat came in black and turned
  see-through after, and switching chats flashed the same. Now the background fades in on its own,
  the chat (see-through) slides in over it, and switching chats leaves the background still and
  crossfades the chat alone.

## LP-265: on a desktop the wallpaper lives in the rail only (variant B, owner, 2026-12-07)

The picture came and went between pages on a desktop (Home, Messages, Search and Activity had it,
tool screens did not), which read as something wrong. Five variants were tried on the real app
(everywhere, rail only, a cover band, an ambient blur, a floating page); the owner chose **B**:
the wallpaper is in the rail, the same on every page, and every page is plain. A tall, narrow rail
also suits pictures drawn for a phone. While someone's portal is on screen the rail shows their
picture (`lib/rail-wallpaper.ts`), so a portal still feels like theirs; otherwise yours.
`PortalWallpaperLayer` draws nothing full-screen on a desktop and never sets `html[data-wallpaper]`
there, so the desktop's wallpaper CSS (glass over the picture, the cropped strip) is inactive under
B; it stays in `global.css` because the owner may try C (a cover band) later, and an A/B test of
such choices is on the board for when there are users to measure. Phones are unchanged.

## LP-262: known child-abuse images are matched with PhotoDNA, and a match acts at once (2026-12-07)

Microsoft approved the PhotoDNA Cloud Service on 2026-12-07. It requires Edge Hashes, so the
server reads each photo once and only a hash leaves it: the one exception to "post media never
passes through the API", for checking only, held in memory. PhotoDNA runs before OpenAI's check
and a match ends it, so a known abuse image is sent nowhere else. A hash match is not a judgement
call, so the app does the runbook's first steps itself: the post is hidden for good (`match`
cannot be kept, and its photos are never shown, not even to the reviewer, who reports from
Microsoft's details), the account is suspended with the neutral reason, and the evidence is
recorded. Reporting stays the reviewer's step until NCMEC's ESP account exists (Microsoft
recommends NCMEC's own API over theirs). The record belongs to the account (deleted with it, never
exported, since an export would warn the person); a suspended account cannot sign in to delete,
which keeps it for the 90 days. The SDK is licensed and this repository is public, so it is never
committed: `PHOTODNA_SDK` says where the server finds it, and the key alone turns nothing on, so it
can be saved first.
- **The rail is wider** (owner, 2026-12-07): with the wallpaper in it, a 76 px icon strip and a
  244 px rail looked cramped. It now always shows names: 248 px from 1024 px, 300 px from 1280 px;
  the chats column is 320 px, then 360 px, and the open chat starts after both.

## 18 or older; adult nudity allowed in private chats; chat photos matched with PhotoDNA (2026-12-08)

Owner's decisions, after weighing the risks:
- **Minimum age 18** (was 16): the app holds health data, has an AI coach and payments, and now
  allows adult nudity between adults in private chats, which with teenagers would be a grooming
  risk. Every sign-up confirms it; Google and Apple sign-ups no longer create an account silently
  from the sign-in page (they skipped the health-information tick too) but stop at a "Create your
  account" step with both ticks. Accounts made before keep working under the terms they agreed
  to; the new `LEGAL_VERSION` asks them to accept the new ones.
- **Adult nudity in a chat between two adults** is their own business; in anything others can
  see (posts, comments, profiles, pages, group chats) it is not allowed, and sending it to someone
  who did not ask is harassment, acted on when reported. The OpenAI nudity check never looks at
  private chats: it would send private photos to an outside company to judge legal content.
- **Known child-abuse images in chats** (LP-268): PhotoDNA only, which compares a fingerprint with
  known illegal images and judges nothing else; what mainstream services do for messages that are
  not end-to-end encrypted. Behind `PHOTODNA_CHATS`, off until a lawyer confirms scanning private
  messages for people in the EU (the ePrivacy derogation for voluntary CSAM detection).


## Phone cards have no blur (LP-275, owner, 2026-12-08)

Over a wallpaper on an iPhone, the glass cards (widgets, the portal card, posts, the Messages panel)
kept losing their backdrop blur for seconds: after a tab switch, when a screen slid in, while the
page was pulled. They showed the picture sharp through a half-transparent fill. Several workarounds
(LP-271: no transformed ancestors, redrawing the blur after each switch) made it rarer but never
gone; it is a WebKit bug we cannot fix. The owner tried cards without blur and kept them: on a
phone (the app, or a browser under 1024 px) they are `surface-raised` at 88%, as on Android since
LP-148. The header and the tab bar keep their blur, since they do not scroll; the desktop browser
keeps its glass. The rule for widgets, the portal card and tab strips does not depend on
`html[data-wallpaper]`, because that mark is replaced on tab switches and the cards flickered with
it; the mark itself is released a frame late (`releaseChrome()`).

## The minimum age is 16, not 18 (owner, 2026-12-08, same day)

The 18+ minimum above was a misreading: the owner's "allowed between adults, 18+" was about what
adults may send each other in private chats, not about who may join. LifePortal stays **16 or
older** (also the EU's usual age of digital consent). What changes with minors on the app:

- **Private chats are not read or judged** (as on Telegram and most messengers). The Community
  Rules allow sexual content only between adults who both want it, and never to or of anyone under
  18: with 16- and 17-year-olds here, that is a crime as well as a breach of the rules, and the
  rule and the sign-up tick are what show we told people. Report and block stay.
- **PhotoDNA stays.** It has nothing to do with age: it only recognises copies of already-known
  child-abuse images, whoever sends them. On for posts and photos; on chats still behind
  `PHOTODNA_CHATS` and the lawyer's answer. Our chats are not end-to-end encrypted, so we hold the
  photos, which is why we keep this minimum.
- The sign-up tick, `users.adultConfirmedAt` and `ADULT_REQUIRED` keep their names and now mean
  "confirmed 16 or older". `LEGAL_VERSION` moves to 2026-12-26.

## Cookie consent on the website, before any tracking script (LP-290, owner, 2026-12-08)

The owner is adding Trybe's creator-attribution pixel (served from our own `track.lifeportal.one`)
to the public website pages for creator marketing: a creator is paid for the people their link
brings. In the EU a tracking script may load only after consent, so the consent comes first
(LP-290) and the pixel next (LP-287); LP-290 loads nothing. This is the one exception to the
roadmap's "no third-party trackers with cookies".

- **Only where the pixel will be**: the public website pages, signed out. Never on signed-in
  screens and never in the native apps (`NATIVE_BUILD`, `html[data-app]`, `html[data-native]`):
  the apps never load the pixel, so asking there would be a question with no purpose, and the
  stores have their own tracking rules.
- **Reject as easy as accept**: two buttons of the same style, "Only necessary" and "Accept",
  nothing pre-ticked, no "more options" layer. A bar, not a modal, so the page stays usable; a
  spacer under the page keeps the sign-up button reachable above it.
- **On the device only** (`localStorage['lp.consent']`, with a version and the day). A server
  record would need an account or an id for a visitor who has neither. A new purpose bumps
  `CONSENT_VERSION` and asks everyone again; a choice is asked again after a year.
- **One door for marketing scripts**: `onMarketingConsent()` in `lib/consent.ts`. Withdrawal is
  heard through `onConsentChange()`; the loader (LP-287) must remove what it set.
- The privacy policy gains section 3, "Cookies and similar storage", already naming Trybe and what
  it records (a random visitor ID tied to the creator link), and Trybe among the companies;
  `LEGAL_VERSION` moves to 2026-12-27. If LP-287 sends Trybe more than that (sign-up or purchase
  events), the policy changes with it.

## Creators are credited through Trybe: a visitor ID kept at sign-up, payments reported from the server (LP-287, owner, 2026-12-08)

Creators who link to LifePortal are paid a commission on the Plus subscriptions of the people they
send (Trybe pays them). Trybe's pixel can only see the browser, and most people will pay later, in
the iPhone app, where no pixel runs. So the link (`/join?trybe=<id>`) leads to a web page whose first
action is creating an account, the visitor ID goes with the sign-up and stays on the account, and
the server reports every Plus payment it already hears about (Paddle and RevenueCat webhooks) to
Trybe's Orders API with that ID. Spec 062.

- **No App Store link before sign-up**: an account made in the app could not carry the ID.
- **The ID only with consent** (spec 061), only at creation (an account is never re-attributed),
  dropped rather than refused when malformed, and never in any response or the export.
- **12 months from the first reported payment**, the commission's term; refunds and chargebacks
  are reported too. A top-up of coach credits is not Plus and is never sent. **No email** (owner):
  Trybe's matching works on the ID, and the email would be one more person-identifying field.
- **An outbox, not a call in the webhook** (`trybe_orders` and a two-minute schedule): a payment's
  handling must never wait on, or fail because of, an attribution partner. Idempotent by the
  provider's own charge id; 409 on an order is success.
- **A loaded pixel is dropped with a reload** when consent is withdrawn or the visitor moves into
  the signed-in app: a script cannot be unloaded, and the signed-in screens hold health and money.
- Privacy policy sections 3 and 6 say what Trybe receives; `LEGAL_VERSION` moves to 2026-12-28.

## Creator Plus is an admin grant with its own source (LP-279, owner, 2026-12-08)

Approved creators get Plus free while they are LifePortal creators. Until now only a provider's
signed webhook (and the developer's gift) could turn Plus on; this is a second deliberate door,
decided by the developer in Menu → Creators after a person applies on `/creators`. Spec 063.

- **Its own source, `creator`**, beside `comp` and the payment sources, so approving and revoking
  never touch a subscription the creator pays for, and a payment ending never ends creator Plus.
  The tier treats it exactly like a paid Plus (same allowances and credits); it is not revenue and
  not counted as paying on the economics page. `setPaidPlus()` cannot write it.
- **Not `comp`**: a gift is a tester's or friend's and is toggled from Menu → People; a creator's
  grant follows an application with a status, a reason the person sees, and an optional end date.
- **Nothing a visitor or applicant does grants anything**: only the developer's approval.
- **One application per account**, strict transitions (pending → approved/declined, approved →
  revoked), so the history the creator sees is the decision that was made.
- **Trybe's Brand API is read from the server only**, cached minutes, the key never logged or sent
  to the browser; ad-platform figures are never added to Trybe GMV. Without the key the page says
  why the figures are missing.
- **The notification is personal (`remind()`)**: the decision is the app's, not a member's, and the
  lock screen carries only the decision, never the reason.
- Privacy policy: the application and the Trybe figures; `LEGAL_VERSION` 2026-12-29.

---

## 2026-12-08 · Creators need not be on Trybe to apply (LP-294)

The application's Trybe name or email is optional, and `/creators` walks creators who are not on
Trybe yet into it ("Creating a creator account is free"), linking to our program there through the
public `NEXT_PUBLIC_TRYBE_PROGRAM_URL` (unset: https://jointrybe.com).

**Why:** the owner wants any creator to be able to join, not only those already on Trybe. Payouts
still go only through Trybe (free for creators, and it pays US creators through Stripe), so we
never handle creator payments. The developer links the Trybe creator by hand after approval, as
before, so a missing name only means finding them by the name they applied with.

**Cost:** a creator who will not use Trybe has no way to be paid; fallbacks (free Plus only,
direct payouts) are not built.

---

## 2026-12-09 · Imported workouts count in your own streak (LP-291)

Your own training streak (Home's card, Training's hero, the phone widgets) counts workouts imported
from a previous app; tapping it on Training says how many days and weeks came from this app and how
many from the previous one. What other people see (a portal and its copy of the card) still leaves
imports out, and levels, ranks, badges and challenges still never count them.

**Why:** the owner wants a streak brought over from another app to carry on, and the week's count
already included imports, so "2 Workouts" sat beside "0 Day streak". Explaining the split keeps it
honest without dropping the history.

**Cost:** your own streak and the one friends see can differ; the explanation says so.
(Replaced on 2026-12-12: friends see the same streak.)

---

## 2026-12-09 · The coach does what the connector does, still only on the person's tap (LP-306)

The owner found that Claude or ChatGPT, through the connector, could edit foods that the app's own
coach said it could not touch. The coach now has a card for every personal connector write it
lacked: changing or deleting one of their foods, correcting or deleting a logged meal, and the
profile; and it reads fibre and the refs it needs (`get_day`, `search_foods`, `get_food`).

- **Cards, not direct writes.** Spec 054's rule stands: the coach proposes, the person's tap
  writes, through the module's own service. A card is one tap, so the coach is not slower than a
  connector, and a wrong guess about which food or meal never changes the diary.
- **Correcting a day re-logs, it never refreshes.** The snapshot rule (`docs/modules/nutrition.md`)
  says a different food is a different meal: delete and log again. So the food card, when asked,
  logs that day's meals again with the corrected food and then deletes the old ones, which is
  exactly what the person would do by hand; `facts` is still never patched. Logged first, deleted
  second, the progress kept on the card: a failure can leave a meal twice for a moment, never lose
  one, and a retry finishes. Meals from a recipe, saved meal or cheat list are left alone, since
  logging them again would drop their links.
- **A bug found on the way:** `updateFood` ignored fibre, sugar, saturated fat and sodium unless
  kcal or a macro came in the same request, and the connector's `update_food` had no fibre at all.
  Both now take them alone.
- **Not included:** the page tools (spec 041) stay with page assistants; the coach is about the
  person's own diary and training.


---

## 2026-12-10 · Session tokens are readable after the first unlock, not only while unlocked (LP-314)

The owner was signed out of the iPhone app about once a day. The tokens sat in the Keychain with
the plugin's default, `whenUnlocked`. iOS starts the app in the background (Health deliveries are
`.immediate`, and the outbox has background tasks), often with the phone locked. The web view
boots there, the Keychain read comes back empty (the plugin drops the error), and the app opened
signed out. A refresh made there could not save the new refresh token either, so the next start
presented the old one and the server, rightly, ended the session as a replay.

**`afterFirstUnlockThisDeviceOnly`.** It is Apple's recommended class for items background work
needs. The tokens stay encrypted until the first unlock after a restart, and never travel to
another phone in a backup. Anyone holding an unlocked-once phone could already open the app, so
nothing is exposed that was not before; App lock still covers the screen.

**Empty is not signed out.** An empty vault is read again when the app comes back, and while it is
empty the Health key is not cleared. The cost is one extra Keychain read per return to the app while
signed out.

## 2026-12-11: The same read once per request, not a cache (LP-325)

A refresh was slow because each screen's call built its cards at once and every card asked the
database again for the same thing (the access check six times, the food profile and its privacy
baseline four, the training streak and lift history three or four). Passing the answers down
through every card's signature would have touched most modules. Instead `perRequest()` shares a
read within one GET request (AsyncLocalStorage, like the query counter of LP-156) and nowhere
else: nothing outlives the request, so nothing can be stale for another person or a later call,
and a write never shares, so a route that changes something and reads it back sees the change.
Shared answers are handed out as copies (`copyOf`, not `structuredClone`, which turns an ObjectId
into a plain object). The privacy baseline is the one thing remembered per process: once it has
run for an account it cannot need running again.

## 2026-12-11: Creators are paid for renewals by Manual Bonus through Trybe (LP-331)

Trybe credits a payment only within 7 days of the customer's last click, renewals included, so
with a 7-day free trial almost nothing we report would earn a creator anything. Trybe's answer is
the Manual Bonus: we work out the rest from our own tracking and send it through Trybe each month.
We keep the 7-day trial and the 12 months of commission. We considered shortening the trial to 3
days and paying a large share of the first payment only; both are unnecessary with bonuses, and
the second risked a month without income while retention is unproven. Paying creators directly is
not allowed by Trybe, so every payment goes through Trybe; bonuses are sent by hand after the
owner checks the list, never automatically. The details are in docs/modules/creators.md.

## 2026-12-11: How the Manual Bonus list is worked out (LP-331)

**From what was reported to Trybe, plus the click.** The list reads `trybe_orders` (so only accounts
that also have a visitor ID, and only payments `orderDecision` accepted: real Plus payments in the
first 12 months) and `users.attribution.trybeCode` / `clickedAt`. One source of payments for both
Trybe and the bonuses means the two can never disagree about which payments exist. An account with
a code but no visitor ID (the pixel never ran) has no reported payments and so no bonus; we accept
that rather than build a second payment ledger.

**Credited by Trybe = paid within 7 × 24 h after the click we kept.** We only see the click before
sign-up. A customer who clicks the link again later can make Trybe credit a renewal we list too,
which is why the list shows Trybe's own earnings for the same days beside each creator: the owner
checks before sending. Bonuses are sent by hand and marked by hand, never automatically.

**14 days before a payment counts**, so a refund in the first two weeks never has to be clawed back;
a later refund comes off the creator's next list, never below zero, and what does not fit waits.
Refunds are tracked per refund in the bonus row (`deductions`), so a carried remainder is derived,
not stored.

**The rate is basis points** (`creator_settings.bonusRateBp`, default 2000), not the constitution's
decimal, because the commission is integer arithmetic on cents and a bonus row keeps the rate it was
worked out at. **Nothing is ever converted**: one line per creator and currency.

**`creator_bonuses` is kept on account deletion**: it names Trybe's creator and the `trybe_orders`
row ids it covered, never an account, and it is the only thing that stops a payment being paid
twice. A multikey unique index on `paymentIds` makes two presses for the same payment impossible,
and `requestId` makes a retried press answer the same row.

**The Brand API path is assumed.** We could not reach Trybe from the build sandbox; List submissions
is called as `GET /submissions` with `limit`/`after` paging like `/creators`. If codes start showing
as unknown, check it against Trybe's "Endpoints: List submissions" page.

## 2026-12-11: Creator bonuses hold rather than guess when Trybe credited more (LP-333)

Trybe cannot tell us which orders it credited (support, 2026-12-11), so a payment made within 7
days of a click we never saw could be paid twice: once by Trybe, once as our Manual Bonus. We now
keep the clicks a signed-in person makes on creator links (marketing consent only, at most 20 spans,
about 13 months, never shown) and leave payments within 7 days of them to Trybe. What we still
cannot see is caught by comparing, per creator and the days listed, the payments we expect Trybe
credited with its own creator performance: when Trybe shows more, or cannot be read, the bonus is
held and sending it needs an explicit confirm. We chose holding over subtracting the difference
automatically because we cannot tell which payment Trybe counted, and the difference also includes
accounts we hold no click for. Replace with an exact exclusion if Trybe ships an order-level read.

## 2026-12-11: Creator link visits ride the public visit beacon (LP-332)

Counting opens of `/join?trybe=<code>` needs a write from signed-out browsers. Rather than a new
open route, the existing `POST /public/visit` beacon (already `@Public`, 204 to anything, bots
ignored) carries the code on `join`, and the count lands in its own `trybe_link_visits` collection
(day, code, count; no person, no TTL, at most 500 codes a day). It is counted whatever the cookie
choice because it holds no person and sets nothing on the device. Paying, revenue and retention
come from `trybe_orders`, our only per-payment record: an account with a code but no visitor ID
counts as a sign-up only, and retention counts a yearly plan as paying.

## 2026-12-11: Plus meal photos have no allowance, only a hidden hourly guard (LP-336)

The owner's rule: Plus and the free week get meal photos with no monthly or daily limit; Free keeps
3 a month. Cost stays bounded by what already existed (the tier's monthly budget, past which photos
use the cheaper fallback model; each provider's monthly cap) plus a new guard: at most
`photosPerHour` (10) photos in any rolling hour per account, every tier. Worst case is about 7,200
photos a month, roughly $5 an account, mostly on the fallback.

- **The guard is not an allowance.** It is never shown, counted down or named in a number; at the
  limit people read "Too many photos in a short time. Try again in a few minutes." It answers 429
  (it is a rate, not a verdict on the account), with `retryAt` for any client that wants it.
- **It counts photos read, not grants.** `GET /nutrition/meal-guess` runs `grant('photo')` to
  report status, so counting grants would spend the hour by looking at the camera. Times live in
  their own `ai_photo_times` rows (TTL two hours) because a rolling hour crosses the person's day,
  which `ai_day_counts` is keyed on. Parallel requests can overshoot by a few; that is acceptable
  for an abuse guard.
- **Every photo route is covered by putting it in `grant()`**: the camera, labels, progress
  analysis, a photo sent to the coach and the coach's second look at a scan or photo all grant a
  photo feature. Assistants (the page assistant) run no meal guess.
- **The abuse flag is derived, not stored**: days in `ai_day_counts` with more than 100 photos in
  the last 30, listed on the economics page. Nothing is blocked automatically; the developer looks.
- **"No limit" is `null`**, not 0 or a large number: 0 already means "none" (a tier without photos)
  and a large number would read as an allowance in the history and on the usage page.
- **Production's stored settings are changed once, at boot** (`migratePhotoLimits()`, marked in
  `ai_settings.migrations` and written to the settings history), so the owner does not have to set
  it by hand. Only Plus's and the trial's two photo allowances change; any save marks the row, so
  a limit set later is never overwritten.

## 2026-12-11: A hidden daily stop at 100 photos, and the assistant reserve at 300 (LP-336)

The owner approved two follow-ups. **The daily stop** (`photosHiddenPerDay`, default 100) bounds
the worst case at about 3,000 photos a month instead of the hourly guard's 7,200. It is counted
from `ai_day_counts` (the person's day, photos actually read) and answers exactly like the hourly
guard (429 `AI_RATE_LIMIT`, the same neutral message), so nobody can read a number off it; its
`retryAt` is the person's next day as `YYYY-MM-DD`, because the server does not know when their day
starts (`dayStartHour` lives in the browser). The developer's list now shows accounts that
*reached* the stop (`>=` the setting) instead of a separate "more than 100" flag, so the list and
the stop can never disagree.

**The assistant reserve** for Plus and the free week goes from 100 to 300 credits. The stored
production row is moved once at boot (`lp336-assistant-reserve-300`), and only where it still holds
the old 100: a value the owner chose is left alone, and every save marks the change done, so it
never overwrites a later save. A stored 100 that the owner saved on purpose between the two deploys
cannot be told apart from the old default and becomes 300; the history says so.

## 2026-12-11: The free week gets a quarter of Plus's month (LP-336)

The free week lasts 7 days but used to get most of a month's AI: 150 coach credits, Plus's
assistant reserve and Plus's $1 photo budget. A new account every week (trial farming) would then
cost almost what a paying month does. The owner's rule: a week is a quarter of a month, so the
trial's monthly amounts are a quarter of Plus's (100 credits, 75 reserve, $0.25 budget), and its
hidden daily photo stop is half (50, not 25, so a real first week of logging every meal never meets
it). Daily and hourly rates (chat messages, follow-ups, the 10-an-hour guard) stay Plus's: a trial
should feel like Plus day to day. Worst case is about $2.30 a trial account.

The daily stop therefore became **per tier** (`AiTierSettings.photosHiddenPerDay`) rather than a
trial override: every other amount the admin page edits per tier already lives there, and the page
shows it on each tier's tab. Free's stop is 100 and never matters (Free is capped at 3 a day). The
global value it replaces existed for a few hours; a stored or sent global value fills tiers that
have none. Production moves once (`lp336-trial-quarter`), each field only where it still holds a
previous default, with the same never-override-a-later-save rule as the other LP-336 changes.

## 2026-12-11: The creator link's code is kept without cookie consent; such sign-ups are paid in full by bonus (LP-341)

Until now a creator was credited only if the visitor accepted the marketing cookie before signing
up: the code was kept on the device under consent and Trybe's pixel needs consent for its visitor
ID. Most people dismiss or decline the banner, so creators lost most of the sign-ups they brought.

- **The code travels in the link, not on the device.** A `?trybe=<code>` in the address of the page
  a sign-up is made on is sent with it whatever the cookie choice, like a referral code typed into
  the form. Nothing is written to the device for it without consent: the emailed-code step is the
  same page (and the server's `signup_codes` row already holds it), and Google and Apple carry it in
  the API's own round-trip state (`oauth_flows`), next to `returnTo`. ePrivacy consent is about
  storing or reading information on the device; reading our own page's address and sending it with
  a form the person submits is neither. The legal basis for keeping it with the account is
  legitimate interest (paying the creator whose link the person chose to use), and the privacy
  policy says so. The pixel and its cookies still load only through `onMarketingConsent()`.
- **No visitor ID means Trybe credits nothing,** because an order is reported only with one. So for
  an account with a code and no visitor ID every Plus payment in the 12 months, the first week's
  included, is owed by Manual Bonus, and the cross-check expects zero Trybe credit for it. There was
  no record of payments in billing other than the Trybe queue, so billing now keeps these payments
  in `code_payments` (its own collection, read through `TrybeService`, never sent anywhere). A
  separate collection rather than unsent `trybe_orders` rows keeps "queued for Trybe" and "Trybe
  never heard of it" from being one flag away from each other.
- **Stable bonus ids:** `nv_` + 32 hex of a SHA-256 of provider, order and refund id. Not a Mongo id,
  so the `paymentIds` unique index can never confuse it with a `trybe_orders` row; stable across
  retried webhooks; and it does not put a provider's transaction id into the bonus record.
- **Not covered:** payments such accounts made before this change (nothing kept them), and a
  sign-up in the iPhone app's native Apple sheet (no page there carries a creator link).

## 2026-12-11: A creator sees their own numbers, unrounded, through the developer's code path (LP-343)

Trybe's dashboard shows a creator only what Trybe credited, so renewals and cookie-less sign-ups,
which we pay as bonuses, were invisible to them. Menu → Creator shows an approved creator their own
videos' counts (visits, sign-ups, trials, paying), their bonuses and Trybe's credit.

- **Same numbers as the developer's view.** `GET /creators/me/stats` runs
  `CreatorStatsService.creatorView()`, the code behind `GET /creators/admin/performance/:creatorId`,
  for the creator's own `trybeCreatorId`, then narrows it with the pure `myCreatorStats()`. A second
  aggregation would drift; a narrowing can be tested to drop every field that is not the creator's.
- **Counts and amounts, not rounded** (owner). Small counts can be one person, but a creator can
  work that out from the bonus amounts anyway, so rounding would only make the page wrong. No
  revenue, retention, views or anything per person; a video is the creator's only if Trybe lists
  the submission under their creator id (`ownSubmissions()`).
- **The menu asks `/creators/me`** rather than widening `/portal`: the portal stays free of the
  creators module, and the call is one indexed read.
- **No page-assistant tool**: a page is never a creator, and this is the person's own earnings.

## 2026-12-11: A creator links their own Trybe account straight away, with no confirmation (LP-344)

Linking was the developer's job, from Trybe's creator list, which is empty until the creator joins
the program, so new creators waited and did not know what to do next. Now the creator pastes the
link of one of their approved videos (or its code) on /creators or Menu → Creator, and
`POST /creators/me/trybe` links them to the Trybe creator List submissions names for that code.

- **No confirmation step** (owner, 2026-12-11; a first draft kept mismatches as suggestions for the
  developer). A link code is public, so anyone can paste someone else's. But the money always goes
  to the real Trybe creator through Trybe; a wrong link only shows the pasting person that
  creator's counts and bonus amounts, never a customer. The developer sees every self-made link in
  Menu → Creators with a hint (`nameMatches`: Trybe's name or a handle equals the applicant's Trybe
  name or a handle, lower case without `@`, spaces or punctuation, exact, at least 3 characters)
  and can unlink it; the creator can then paste again. No blocklist.
- **One Trybe creator, one application** for self-links: a creator id linked to another application
  is refused (`TRYBE_TAKEN`). The developer's own link stays an override and is not checked.
- **Limits.** 10 tries per UTC day per person (`linkTries` on the application), so codes cannot be
  probed; pending or approved applications only; allowed while pending because
  `GET /creators/me/stats` already answers only approved creators.
- **The server never opens the pasted address.** It reads a code or a `trybe=` parameter; a Trybe
  short link without one is refused with how to get the code, rather than fetched (it could point
  anywhere).
- **Handles from Trybe are read only when present** (`trybeCreatorHandles()`): Trybe documents a
  creator's `id` and `name` only, so the name is what normally matches.

## 2026-12-12: Creators are linked to Trybe automatically, by an exact and unique match (LP-349)

LP-344/345 asked the creator to paste a link, but a creator never sees their videos' `trybe_id` in
Trybe's app, and the `jointrybe.com/s/<id>` page Trybe's Share or Copy button gives carries an
internal id the Brand API never returns. So the normal path is automatic, and pasting a code is a
fallback.

- **Exact, never fuzzy.** Trybe's name against the application's Trybe name or name; Trybe's
  Instagram or TikTok against the applicant's handles; after lower-casing and dropping everything
  but letters and digits, at least 3 characters.
- **Unique or nothing.** Two matches (two "Max Power"s) or a match already linked to another
  account link nothing: the developer links by hand. A taken match still counts as a match, so a
  taken twin never makes the other one look unique.
- **An unlink sticks.** The developer's unlink is remembered on the application (`trybeUnlinked`),
  or the next page load would link the same creator again.
- **No confirmation**, as in LP-344: the money always goes to the real Trybe creator through
  Trybe, so a wrong link exposes only that creator's counts and bonus amounts to the applicant, and
  the developer sees every automatic link with what matched and can undo it.
- **Cheap.** Only while unlinked, through the Brand client's five-minute cache of `/creators`; a
  failure leaves the person unlinked and is never shown to them.

## 2026-12-12: Trybe's video links are allowed in `media-src` by host and folder path (LP-354)

A creator's video plays from the signed link in Trybe's Get a submission (`asset.url`, about 20
minutes). Checked against a real submission (2026-12-12), the link is path-style on Cloudflare R2:
`https://<Trybe's R2 account id>.r2.cloudflarestorage.com/<bucket>/brands/<our brand id>/submissions/…`.

- **The host is one account, not a pattern.** R2's S3 host is per Cloudflare account, so the
  32-hex subdomain is Trybe's alone and stable while Trybe keeps that account. A wildcard
  (`*.r2.cloudflarestorage.com`) would let any R2 account's files play here, ours and strangers'
  alike, so it is not used.
- **And only our brand's folder.** CSP source expressions take a path; one ending in `/` matches
  everything under it. `TRYBE_MEDIA_PREFIX` names the bucket and our brand's folder, so even other
  brands' files in Trybe's bucket cannot play here. The API applies the same prefix (after URL
  normalisation, so `..` cannot climb out) before it answers a link, from one constant in shared
  types.
- **Fails closed.** If Trybe moves storage, the API answers `NO_MEDIA` and the player says the
  video can't play here; updating the two constants restores it.
- **Never kept.** The route reads Trybe fresh each time and answers `no-store`; the detail cache
  keeps only the parsed fields, never a body with the link. The ids in the constant (Trybe's R2
  account, our brand) are not secrets: they are in every signed link and thumbnail Trybe hands out.
- A `.mov` that a browser cannot decode fires `error` on the `<video>`; the player then says so
  rather than showing a broken frame.

## 2026-12-12: The bio link is a 302 from a web route handler, through a narrow public read (LP-355)

`lifeportal.one/c/<name>` must leave the visitor on `/join?trybe=<code>&via=bio` with the code in
the address before Trybe's pixel, the visit beacon and the sign-up read it.

- **A server redirect on the website** (`apps/web/src/app/c/[name]/route.web.ts`, Vercel). A 302
  happens before any page loads, so nothing reads `/join` without its code; a client-side
  `location.replace` would load a page first and leave a history entry. `no-store`, because the
  newest video changes. The native build has no server, but `/c/` is not among the app's links, so
  it always opens on the website; no client fallback is needed.
- **One more open read**, `GET /public/creators/bio/:name`, because the route handler has no
  session. It answers a video code or nothing: the code is already public (it is in every link of
  that video), and no account, creator id, Trybe name or LifePortal name comes back. Not a page or a
  profile: `/public/portals/:username` and the post preview stay the only open reads of people's
  content.
- **Fails to `/join`.** An unknown name, a creator without an approved video, or an API that does
  not answer in 5 s still lands on the sign-up page, so a bio link is never a dead end.
- **Names**: the username by default, changed once, unique among current names and names left
  under 90 days ago, which keep redirecting, so a changed name does not break a bio for a while
  and cannot be taken over at once.
- **Counting apart, not twice.** A bio visit and a bio sign-up still count on the video they led to
  (the same row, `trybe_link_visits.bio` beside `count`; `users.attribution.via` beside the code),
  so totals stay one number and the bio figures are a part of them.

---

## 2026-12-12 · Friends see the streak with imported workouts too (LP-291)

The training streak on a portal (its widget, folder and copy of Home's card) is now the person's
own, workouts imported from a previous app included. One figure everywhere, so the streak without
imports is no longer worked out or sent. It amends spec 060's FR-007 for the streak only: a
portal's week, recent workouts and records still leave imports out (LP-303, LP-307, LP-311), and
levels, ranks, badges and challenges never count them.

**Why:** the owner's choice: a streak brought from another app is the person's, and they want
friends to see it.

**Cost:** a friend can see a streak longer than the workouts the portal lists, and an imported file
is taken at its word. The split (this app, previous app) shows only in the person's own popup.

## 2026-12-12: A save the phone cannot store is sent straight to the server (LP-359)

iOS can leave IndexedDB without an answer after the app comes back from the background, and every
save then failed with "This phone's storage is not answering" while the phone was online. The
outbox's rule was "kept on the device first, then sent". It now has one exception: when the store
stalls, `Outbox.enqueue()` sends the write once, immediately, with the same `Idempotency-Key`, so a
later queued copy (or the person trying again) is answered from the server's replay rather than
done twice.

- **It never overtakes.** Not when an earlier write is `pending`, and not when the write depends on
  one still held. Those throw the storage error as before, because sending them out of order is
  worse than asking the person to try again.
- **No answer means the old error.** Nothing is kept, so there is nothing to retry later. The
  message is right in that case (offline and stuck at once).
- **The page reloads itself** on coming back with the store stuck, only when `reloadIsSafe()`
  and at most once every five minutes, so it can never loop. A native restart of the web view
  (an App Store build) was the alternative. The `stuckAfterReload` count tells us whether a page
  reload is enough; if it stays above zero, that native step is next.
- **A silent store gets 3 seconds (LP-361).** Waiting for it to fail took the first save about 13.
  The store is still asked behind the direct send, so a phone that is offline with a slow store
  keeps the write as before. The limit is the save's alone: reads and the queue keep the longer one,
  because replacing the connection does rescue some of them (LP-166).
- **Counted per device, not per account**, in `sync_health_daily` under metric `storage`, the same
  content-free rule as issue #22.

## 2026-12-12: A refresh whose answer was lost is reissued, not revoked (LP-382)

The owner was signed out mid-workout: production logged `POST /auth/refresh` 401 with the
replay's query count. Refresh tokens rotate (#27) and the replaced token is accepted only within
30 s; after that it revoked the session as stolen. A phone that locks or is frozen by iOS while a
refresh is in flight never receives the new pair, and its next refresh, minutes later, sends the
replaced token: an honest device looked exactly like a thief.

- **How a lost answer is told apart:** the rotation stores `pendingPair`, and every access token
  names its pair (`pid`). The first request made with the new pair clears it. A device that sends
  the previous token while the pair is still unused cannot have received it, so it gets a new pair.
- **Cost:** one write per rotation. With LP-372's 30-second memory of live sessions, a rotation
  drops its session from that memory and an unused pair is not remembered, so the first request
  of the new pair still reads the row; at most one extra read per rotation.
- **What it gives up:** a thief holding the previous refresh token can use it after the grace
  window, but only until the owner's phone uses its new pair. The owner's next refresh is then a
  replay and the session ends for both, as before. Rejected instead: a longer grace window for
  everyone, which would let a stolen token work for that long whether or not the owner had moved on.
- **On the device:** a `REFRESH_SUPERSEDED` with no new tokens in sight no longer signs out; it
  counts as offline and tries later. The page's own reload for a stuck storage (LP-359) first
  waits for any refresh in flight and for the Keychain write of its tokens.

## 2026-12-12: A hidden tab reads nothing, forgets nothing, and a feed keeps its place (LP-364)

The performance audit (LP-357, PERF-045 to 047) found three faults in how tabs out of sight are
paused (LP-156):

- **A start on a screen that is not a tab paused nothing,** so all five tabs loaded and kept polling
  behind it. The first call of `setActiveRefreshScope()` now always counts, also with no tab.
- **A refresh could reach only a hidden tab.** SWR's `mutate` asks the component that read a key
  first. When that was Home, hidden behind an open post, it was paused and nobody read. Now a reader
  outside the tabs counts as on screen, and `isPaused` lets any reader of a key answer while the key
  is on screen somewhere. What is asked of a tab out of sight is remembered and read when it opens.
- **That memory is in `lib/mutate.ts`, not in `isPaused`.** We tried `isPaused` first: SWR also calls
  it on every render, so each redraw of a hidden tab looked like a request, and Home read everything
  again. A lint rule keeps SWR's own `mutate` out of the app. The audit's other idea, reading each
  key ourselves and writing it to the cache, would have put a second fetch path beside SWR's.
- **A feed stays still on return.** `useApi`'s `onReturn: 'feed'` (For You, Explore) keeps the posts
  and the reader's place for 15 minutes; after that it starts over from the top, as a pull does.
  `onReturn: 'keep'` (a post's counts) is never read only because the tab opened: there is one per
  loaded card, and cards in view refresh every minute. The price is that a hidden card's counts can
  be up to a minute old. Following keeps its 30 seconds: it is in date order, so reading its first
  page again moves nobody unless there are new posts.

## 2026-12-12: What every request asks is kept in memory for a moment (LP-372)

The audit (LP-357) showed that each request paid three to five database operations before its own
code ran, and that the same few answers were read again and again.

- **A live sign-in is remembered for 30 seconds** (`auth/live-sessions.ts`), in this process only. The
  rule of issue #27 stays: signing out, "sign out everywhere", a password change, a suspension and
  deleting an account count **at once**, because each of them forgets the account's sessions right
  after its write. A check that was already on its way when that happened is not kept (the
  `generation` counter), only a live answer is kept, and never past the session's own end. **What
  this costs:** with a second API instance, or a hand-made change in the database, an ended session
  could work for up to 30 seconds more. We run one instance. Whoever adds a second one must decide
  this again.
- **The groups' feature switches are kept for a minute**, and dropped when one is saved. The account's
  own row (its group, its own switches, a suspension) is still read on every request, so suspending
  someone never waits.
- **A write shares the access check too** (`perRequestAlways`), where before only a GET did: a like
  asked the same question five times. Code that changes an account's access calls `forgetAccess()`.
  Nothing is shared once a request is 10 seconds old, so work left running behind it reads fresh.
- **Training progress is shared, not copied.** Copying each answer was a quarter of the API's CPU. The
  type is read-only instead, so code that would change it does not compile.
- **Settings and the food profile are read, not upserted.** Only an account without one costs a write.

## 2026-12-12: A page of posts reads its people once (LP-373)

- **The facts are batched, the decision is not.** A page reads its authors' connections, switches and
  names together, and then asks the same `readable()` about every post. No list has its own shorter
  version of the rule, so a new audience or a new kind of hold still has one place.
- **Counts come with the feed.** A card shows what its page brought; a fresh page corrects the cards on
  screen. A like made here in the last 15 seconds wins over a page that was already on its way. A pull
  no longer asks for each card, and the cards in view refresh together on the whole minute.
- **Who engaged with a post is counted in the database** for For You's ranking; reading every like of
  400 posts grew with both. The rule is the same: each member once, never the author, the viewer or
  someone the viewer hid.
- **Pages' ids are kept in memory for a minute.** They are public. A page made a moment ago may be
  ranked as a person for that minute.

## 2026-12-12: A workout write puts its own answer on screen (LP-374)

- **The answer is the truth for its row, so nothing waits for a second read.** Before, each set read
  every training screen again, and "Syncing" lasted as long as the slowest of them. Now the answer
  goes into the copy the screens read and one read follows 1.5 seconds after the last write, for the
  records. A record badge can therefore appear a moment after the set. Records are still never worked
  out on the device.
- **The device's copy gets the write too.** Otherwise losing the connection in that moment would bring
  back an older copy without the set.
- **The live event goes to the sender as well.** The socket does not know which device wrote; both
  ask for the same delayed read, so it is still one.
- **No in-memory cache of progress.** The audit's third step (PERF-004) would keep each person's
  records in memory and drop them on every write. Narrow reads, and none for lifts without a set,
  already took most of the cost; a stale record mark is not worth the rest.
- **Pause, resume and a change of notes answer with what changed.** No screen read the whole workout
  from them.

## 2026-12-12: A portal builds what it shows, and an open one is kept for a minute (LP-375)

- **An open portal's copy is checked, not cleared.** Clearing it from every place that can hide
  something (settings, Food's and Training's switches, suspension, deletion) would one day miss one.
  Each visit reads the choices again, five small reads, and a copy made under other choices is never
  used. What a minute can make old is a figure, never what is allowed.
- **Only an answer for nobody in particular is kept.** Friends and signed-in people get a fresh one.
- **Our limit per address covers only the read the visitor's own browser makes.** Link previews and
  creators' links are asked for by our web server: limiting those by address would limit everyone.
- **One read of two years of workouts, with few fields,** replaces nine narrower ones in a portal:
  the streak already read those rows.
- **No timer on social reads.** A profile, a feed or a friends list changes when someone does
  something, and the live connection says so for what matters (messages, the bell, presence). Comments
  still ask once a minute, because their live event goes only to the people they notify.

## 2026-12-12: The bell and the unread number are counted in one go (LP-376)

- **A push may show an icon number whose Activity part is a minute old.** Counting it reads every
  source, and a lively chat paid for that with each message although a message never changes it.
  Anything that does change it drops the kept number. The app corrects it on opening.
- **Reading in bulk fills the request's memory, not a second code path.** `prepare(ids)` reads many
  accounts' features or settings at once and leaves them where `forUser()` and `get()` look. Each
  rule is still written once and asked per person.
- **`post_media`'s clean-up index was never there.** MongoDB refuses a partial index on an absent
  field. It is now a plain one on `createdAt`.

## 2026-12-12: The app's frame is one answer (LP-377)

- **`GET /shell` is made of the routes' own answers, not a new shape.** Parts are keyed by path, so
  the app hands them to whoever asked, the routes stay, and a test can say they are equal. What one
  route refuses is missing, never explained here.
- **The badge check on opening runs once a day per account and device.** It ran on every start, and
  again whenever the Food profile was read. Writes that can earn a badge, and opening the
  collection, still check at once.
- **The website's pages are made in Frankfurt (`fra1`)**, beside the API; Vercel's default was Washington.
- **The live connection's first "ready" still reads the counters again**, one request more: something
  may have arrived between the first answer and the connection.

## 2026-12-13: A food day and what it is chosen from are two reads (LP-378)

- **The foods, recipes and weigh-ins left the Food day** for `GET /nutrition/library`. They were two
  thirds of every answer and a meal changes none of them but a food's use count, which the app keeps
  itself. The old answer stays for apps installed before this and for the assistants.
- **The database adds up calories per day for badges and challenges**, with the app's rounding
  written out in the query. Two places now hold one formula; a test on real MongoDB keeps them equal.
- **Use counts still cover the whole diary**, not the last months: an index answers them without
  opening a meal (`{userId, foodId, day}`), so nothing a person sees had to change.
- **How a settled challenge came out is remembered for an hour, in memory only.** It is derived, so
  it is never stored; the cost is that a late correction can take an hour to count for a badge.
- **`GET /nutrition/entries` has a limit** (92 days). No screen asked for more.

## 2026-12-13: What the server does besides answering (LP-379)

- **Passwords are hashed by a native library on another thread**, not by `bcryptjs` on the one thread
  that answers everybody. Same algorithm, same cost (12), same stored hashes, nobody signs in again.
  The CPU it takes is nearly the same, so on a small server a sign-in still slows others a little;
  it no longer stops them. Lowering the cost to 10 would make it four times cheaper. That trades
  security for speed, so it is the owner's decision and was not made here.
- **The bank-message token is SHA-256**, like sign-in sessions: it is 32 random bytes, so a slow hash
  protected nothing. Old ones change at their first use.
- **Production builds indexes only when the schemas change.** 426 commands at every start became one
  read. The price: an index removed from a schema must be listed in `DROPPED_INDEXES`, and one
  dropped by hand in Atlas comes back only with `FORCE_INDEXES=true`. A test refuses an index that is
  only the beginning of another.
- **An answer to a write is sent before it is kept for a repeat.** If the server dies in between, a
  repeat of that write runs again; what protects the person there is the id the device chose, as
  before idempotency keys existed. A repeat while it is being saved waits for it.
- **No answer may be kept by a browser or proxy unless its route says so.** They are private, and an
  ETag on an answer nobody keeps was CPU for nothing.

## 2026-12-13: Photos, waiting and the phone's storage (LP-380)

- **The device makes the smaller photos, not the server.** It already re-draws every photo, and
  photos never pass through the API. A modified app could upload another picture as the small copy, so
  the automatic check looks at every size. That is three pictures checked per photo instead of one;
  the checks are free and the post waits a little longer before others see it. Older posts and the
  assistants' keep one size.
- **Chats keep one size.** A chat photo is checked while the sender waits, and three sizes would make
  that three times as long.
- **`Cache-Control` on stored photos was not added.** It must be a signed upload header, and the
  bucket's CORS rules may refuse a header they do not list, which would break every upload. The
  phones no longer need it (kept photos are drawn first). Worth doing with the bucket's settings open.
- **The kept photo is still saved by a second download in the apps.** Doing it natively needs a new
  app version and a real phone to test on.
- **A request is given up after 30 seconds**, more than the slowest real answer seen, not the 20 the
  audit proposed. Giving up too early would send a write twice as often, not save time.
- **The phone's cache writes are skipped, not gathered into one.** Gathering them for half a second
  could write one account's data after it signed out.
- **Payments are still added up in the API.** Adding in Mongo per day and currency would round once
  per sum instead of once per payment, so the page's figures could differ by a cent.
- **An assistant's call sets up one tool, not all of them.** The list of tools is the same for every
  account, so it is made once per process; who is asking is passed to a tool when it runs and is never
  kept in it. A tool whose fields or description depended on the person would break that, so don't
  write one (`mcp-protocol.ts`).

## 2026-12-13: Home asks for what it shares once, and accounts are kept for 15 seconds (LP-397)

Opening Home still cost 97 to 119 database reads and a pull 72. Now 42 to 64, and 36.

- **What decides an account's access is kept in memory for 15 seconds** (`access/kept-accounts.ts`). This
  changes LP-372's choice to read that row on every request: For You alone read it for every author. The rule
  that a change counts **at once** stays, and no longer depends on remembering to say so: the `users` schema
  drops the account after every write made through it (`common/watch-writes.ts`), whoever writes, and a read that
  was under way meanwhile is not kept. **What this costs:** a change made straight in the database, or by the
  old process during the seconds of a deploy, can wait up to 15 seconds. We run one instance; whoever adds a
  second must decide this again, with `live-sessions.ts`.
- **For You ranks from posts kept for everyone**, until any post is written or 30 seconds. They only say what
  to rank: a post is read again, with every check, when it is shown, so a kept row cannot show a post that was
  deleted, hidden, held or made private.
- **Cards and the open workout are in the frame's answer**, not in requests of their own. Shared reads can only
  be shared inside one request, and eight of theirs were the frame's. Screens other than Home do not ask for
  the cards.
- **The app does not read its counters twice when it opens.** The live connection says when something last
  happened to the account; only if that is after the frame was read does the app read again.
- **The tests keep nothing in memory** (`KEEP_IN_MEMORY`), because they change rows behind Mongoose's back;
  `integration/home-reads.integration.ts` turns it on and checks suspensions, switches, blocks, deletions and
  pages switched off.
- **Not done:** joining the badge check and For You to the same request. For You is the slowest part and would
  hold back the top of Home.

## 2026-12-13: A set and a finish answer with all they changed (LP-403)

Logging one set cost 22 database operations: 11 to save it and 10 to read the whole workout again for
records the server had just worked out. Now 8. Finishing went from 59 to 34.

- **The answer carries more instead of the app asking again.** Records are still computed only by the server
  (spec 028): the app copies them from the answer. They are worked out from the history read just before the
  save plus the new set, so two sets of one lift saved in the same instant from two devices may each miss the
  other in that answer. What is stored is right, and the other device's live event brings the read that shows it.
- **The database's unique indexes say whether a set is new**, not two reads before each save. The two reads
  answered "yes" every time but on a retry, and only the index was ever safe against two at once.
- **The history of a lift is not kept in memory between sets.** It would save three more operations and add a
  copy that every edit, import and deletion must remember to drop.
- **The key of a write travels in the live event** so the page that made it can ignore it. It is a random id
  that says nothing, and it goes only to the person's own apps.
- **The idempotency record stays** (two operations on every set): it is what keeps a set from being saved twice
  on a bad connection.

## 2026-12-14: Foods eaten together are saved together (LP-426, LP-427)

The photo review saved a plate one food at a time, and a failure in the middle was answered by pressing Log
again, which began from the first food: four foods became seven meals. "Repeat" had a smaller form of the
same fault, as a lost answer and a second tap would have logged the meal twice.

- **One request for the plate, not a memory of what was already saved.** Remembering in the sheet would be
  lost when it closed or the app was put away. With one write and ids chosen on the device, every retry is
  the same plate.
- **Through the outbox, like any meal.** The sheet closes at once, and a failure is the outbox's to retry. A
  refusal shows on the Food page with its reason, as for other meals.
- **No database transaction.** Foods are found or made first and the meals are one insert at the end. If the
  server stops in between, new foods may be in the list without a meal until the write is sent again, which
  uses them and makes no others.
- **Sent again, meals already saved are answered, not refused.** A single meal with an id in use is still 409
  `ID_TAKEN`, as is an id another person has.
- **The log sheet trusts the screen behind it** instead of a time limit: what keeps that screen up to date
  keeps the sheet up to date, and the two never show different totals.

## 2026-12-14: The API is reached at api.lifeportal.one (LP-437, LP-50)

Render gives each service its own `onrender.com` name and fixes its region when it is created. That
name was written into Google's and Apple's sign-in settings, Paddle, RevenueCat, GitHub, the MCP
connectors, the Shortcuts and the app binaries, so moving the API (to US East before the US launch,
or off Render) would have meant changing all of them at once.

- **One name of our own, a CNAME in Vercel DNS with a 60-second TTL.** A move is now one record.
- **`life-portal.onrender.com` stays on.** Installed apps have it built in until their next update,
  and Shortcuts people set up keep posting to it. Turning it off is a later decision, once those are gone.
- **The MCP issuer moves with it**, which ends existing MCP grants (a token is bound to its
  `resource`): each assistant connects once more. Accepting the old resource as well would have kept
  a second audience alive for good.

## 2026-12-14: The API and the database run in US East (LP-50)

Most people will be in the US after the launch, and Atlas Flex and Render Starter were being set up
anyway. Cluster0 moved to AWS us-east-1 in place (same address, about 10 minutes down), and a new
Render service `life-portal-us` in Virginia took `api.lifeportal.one`; the round trip from the API to
the database is 1.3 ms there. The two must always be in the same region: from Frankfurt to the US
it was 92 ms per query, and a page makes dozens of queries.

- **Only one service runs the schedules** (`DISABLE_SCHEDULES=true` on the other). Two services on
  one database would send every reminder twice.
- **The Frankfurt service was suspended the same day.** The apps get their screens from the
  live-update bundle, which every Vercel deploy builds with `api.lifeportal.one`, and no store
  release is public yet, so nothing still needed the old address.
- **No privacy text changed**: the policy already says data is stored in the EU and the US.

## 2026-12-14: After the move: an address phones had kept, and records kept in memory (LP-440, LP-441)

- **LP-50 said nothing still needed the old address. Something did.** A phone keeps the address it was given
  for sending Health weigh-ins in the background, and the app gave it only once. The app now remembers which
  address it gave and gives the new one, with a new key, at the next sync. Nothing can be sent to a phone that
  never opens the app again; its weigh-ins come with the next opening.
- **Website pages are made in Washington and in Frankfurt.** Washington is beside the API and near most readers
  after the US launch; Frankfurt stays for readers in Europe. Vercel runs each request in one of them and
  bills the time used, so two regions cost no more than one. The API and the database stay in one region:
  a second copy of either would mean a second server and slow queries across the ocean.
- **The recent records are kept in memory, the history is not.** LP-403 decided against keeping a lift's
  history between sets, because every edit must remember to drop it. Two things differ here: only a small
  finished answer is kept, and the schemas' own hooks drop it (LP-397), so no write has to remember. With
  5,400 sets the portal's processor time went from 66 to 14 ms, and with 900 from 23 to 11; the answer is the
  same byte for byte. Cost: a write straight to the database is not seen for a set older than the window, for
  six hours at most. The same holds for the seconds in which two servers run during a deploy.
- **An open workout costs Home two short reads more**, its own "last time", since the card no longer reads
  every lift's history for it to borrow from.

## 2026-12-15: The wishlist (LP-457)

- **The reservation lives on the wish, not in its own collection.** One reservation per wish is the
  rule, and a subdocument makes taking it a single conditional write, so two friends pressing
  Reserve together cannot both get it. The cost is a `custom` account-deletion rule (the claimer is
  another person in the row).
- **An anonymous reservation's lapse is derived, never written** (principle III): it holds through
  the end of its `giftBy` day and is simply not counted after. No schedule frees it, so a restart or
  a missed run cannot leave a gift stuck. The browser's day is trusted only within a day of the
  server's, because the date decides who may take the wish.
- **A wish's own audience overrides the list's, both ways.** The list's audience is the module's
  portal audience (`moduleVisibility.wishlist`); a wish without its own follows it. A public wish on
  a private list can still be shared by link or in a post; that is the point of a per-wish choice.
- **The wisher sees that a wish is reserved even when the reservation is anonymous**, without a
  name. Hiding it entirely keeps more of a surprise, but lets the wisher buy it themselves and
  double the gift, which is the thing the feature exists to prevent.
- **A post carries the wish's id, not a copy.** Unlike food and training snapshots, a wish is meant
  to change (reserved, received) and its audience must keep applying, like a post shared in chat.
- **Shop links are read by the server, with the socket's own DNS check**, and no image is kept or
  shown: the CSP has no outside image source, and loading a shop's picture in a friend's browser
  would tell the shop who looked. See `docs/modules/wishlist.md`.
- **Signed-out visitors never see it**, even a public wish: the public portal leaves the widget out.

## 2026-12-16: Wish pictures, order, a giver who cannot vanish, group gifts (LP-468)

- **A reservation's day is never moved, and letting go stops two days before it** (owner,
  2026-12-15). Someone who marked a gift and did nothing would otherwise keep it from everyone
  else until the last moment. On the day before and the day itself the giver can only give; a gift
  for the 30th can be let go on the 28th. The sheet warns before anyone picks a day.
- **A missed day is shown to the wisher alone.** The owner wanted everyone to see it, then chose
  the wisher only. Stored lapses (`lapses`) are facts of past reservations, written only when a
  reservation that lapsed is replaced; the current lapse is still derived from `giftBy`.
- **Letting go of a dated reservation, or letting its day pass, leaves you a visible, undated
  reservation only on that wish.** Without it, letting go and reserving again is a postponement,
  which the first rule forbids. A visible reservation without a day hides nothing.
- **A hidden giver who gave it is revealed to the wisher after the day, or on receipt.** The
  surprise is kept until then; afterwards the wisher may thank the right person.
- **Group gifts live on the reservation** (`reservation.group`), like the reservation itself, so
  joining, leaving and handing over are single conditional writes. The wisher never sees that a
  group can be joined: a hint would spoil the gift. A block with any member keeps someone out
  silently, as everywhere else. No money moves through the app; a pledge is only a number.
- **A gift's chat is a group conversation whose members follow the gift**, not friendship. People
  in a group gift reached each other through the wish (which checked audience and blocks), and a
  chat they could leave separately would drift from the group it is for.
- **Pictures are always our own copy.** A shop's picture is fetched once by the server and
  re-encoded; it is never loaded from the shop in anyone's browser (the CSP forbids it, and it
  would tell the shop who looked). The form's preview is a small data URL from the server for the
  same reason. `sharp` was already a dependency.
- **The wisher sees a reservation's day, not who** (owner, 2026-12-16). Knowing a gift is coming by
  a date lets the wisher wait rather than buy it, and it says nothing about who; the giver is
  revealed only by the rules above.

## 2026-12-20: Reading a shop on the phone when it turns our server away (LP-479)

- **The phone reads the page only after our server failed.** It keeps the promise that the shop
  usually sees our server, not the person, and the phone is used only where the shop would let the
  person in anyway (their own network, the page they just opened). The page is read on the device
  with the same pure function; nothing extra goes to our API, and the picture becomes a photo of
  one's own, so the existing upload path (re-drawn, `cleanJpeg()`) still decides what is stored.
- **Cloudflare's challenge is never worked around**, on the server or on the phone (no hidden web
  view, no faked browser). Alta answers every reader but a full browser with it, so its links get a
  name guessed from the address and an honest note.

## 2026-12-23: Progress photos are lined up, never generated (LP-501)

- **No image model.** The first idea was to have one redraw a photo to look like the last. It redraws
  the body too: it could take away real progress or invent it, in the one place that must be true. So
  photos are only moved, turned, scaled and relit as a whole, on the person's device, at no cost.
- **Tilt is corrected only from the phone's sensors.** Guessing it from the body would make legs longer
  or a waist narrower. Older photos have no reading and get turn, scale and place alone. Scale comes from
  the joints along the body's length, which do not move as a person gains or loses.
- **When it cannot be done honestly it says so** and shows the photos as taken.
- **The joints are stored, on the photo's row.** They are a measurement of the file, like its width, not a
  projection; finding them takes a 13 MB download and a moment for each photo. They go with the photo.
- **MediaPipe is pinned at 0.10.35**, the last checked version that reports nothing: from 1.0 the package
  sends usage to `odml.pa.googleapis.com`. A test refuses a version that names Google's servers. ML Kit
  (Android, already used for barcodes) may report how it runs, never pictures; the privacy page says so.
  LEGAL_VERSION 2027-01-13.
- **The background is left alone unless asked**: a bad edge at the waist looks like lost fat.
- **A timelapse cuts, never fades** (a fade shows a body that never was) and makes no file to share.

## 2026-12-23: Work goes straight to `main`

The owner wants no other branches: no `claude/<name>` copies and no pull requests for our own work.
`CLAUDE.md` says so for every session. (The note of 2026-12-02 describes how it was before.)

## 2026-12-23: The iOS push check runs on `macos-latest`, releases on `xcode-27` (LP-504)

GitHub has few `xcode-27` Macs: a job that gets none in about 15 minutes is cancelled ("not acquired by
Runner"). That happened to both push checks of the day, so a Swift error reached the 1.1.7 release. The
check only has to compile, and `macos-latest` (Xcode 26.6) starts in seconds. Something only Xcode 27
refuses still shows first at a release, and nothing may use an iOS 27 API without moving the check back.
A release cancelled this way uploaded nothing: start it again. Put the check back on Xcode 27 when
`macos-latest` has it.

## 2026-12-23: Node 26 LTS everywhere, and the Atlas hold on 22 is lifted (LP-503)

`.node-version` (CI, Render) is 26.15.1 and `engines` (Vercel, which picks the newest 26) is `>=26 <27`.

- **The reason for staying on 22 is gone.** The pin of 2026-08-18 blamed OpenSSL 3.5 for a failed TLS
  handshake with Atlas. Checked before lifting it: Node 26.15.1 (OpenSSL 3.5.10) completes a TLS 1.3
  handshake with every host of the cluster, the same as Node 22. If an SSL alert 80 ever returns, check
  the Atlas access list first: Atlas also answers an address that is not allowed with that alert.
- **`lib` is `es2022` in `tsconfig.base.json`.** The code already used `Array.at()`; it compiled only because
  the old `@types/node` pulled those types in. `@types/node` now matches the Node we run.
- **GitHub's own actions moved to versions that run on Node 24** (checkout 7, setup-node 7, upload-artifact 7,
  setup-java 6, google auth 3), since GitHub is removing Node 20. That is the actions' own runtime, separate
  from the Node our code runs on.
- **To go back**: `.node-version` and `engines` to 22, together.

## 2026-12-24: Exercise demos are our own renders, uploaded with a key that opens nothing else (LP-259)

- **Made by code, from CC0 figures** (`tools/exercise-demos/`), so nothing is bought and no licence can be
  withdrawn. The cost is render time: about seven minutes an exercise for both figures.
- **Clips are in the private bucket and signed per read**, like photos, not in the repository or the web
  bundle. Four files per exercise (each figure, light and dark), about 50 KB each.
- **All four or none.** `finish` checks that the four are stored before an exercise shows any, so nobody
  meets a missing figure. Each upload has its own version in its keys, so a phone never shows an old clip.
- **The upload key is a signature, not a stored row**: 12 hours, two routes, team access checked on every
  use. The storage keys stay on the server, and a session cannot upload.
- **The figure is the person's own** (owner, 2026-12-25, replacing a switch for everybody): the `sex` in the Food
  profile, read by the server and answered only to that person. LifePortal is one app that knows its person, so
  it does not ask twice. The Man / Woman switch shows only when the profile has no `sex`. Rank standards stay
  their own choice.


## 2026-12-25: The assistant coach answers first and passes on what matters (LP-516)

- **Why**: 77 messages used all 400 of the month's credits. About half of the recent answers were food
  searches and logging, done by the head coach at about 20 times the assistant's price a token.
- **The assistant decides, by a tool** (`ask_head_coach`), while reading the message with the whole
  conversation. A separate "which coach?" call would cost the same reading again on every message, and
  word rules would miss "four days, dumbbells only" as part of a plan. A message passed on costs one
  extra cheap reading and a second or two.
- **`@head` instead of a kept pick** (owner): a person who wants the head coach tags them for that
  message. A kept "always the head coach" is how the credits went.
- **Checked before release** with 29 made-up messages on GPT-6 Luna (the same price class as the
  assistant's default model): each went the right way, except one
  in one of two runs ("Can I ask the head coach about something" was answered; the rule was then tightened). Read the "passed on" log lines before changing the rules.

## 2026-12-25: The coach does what it was clearly asked, with Undo (LP-519)

- **Changes spec 054's rule** that only a tap logs. Owner: "if I asked it to do something I'm not
  expecting that I should press one more button."
- **The model says whether they had decided; the app decides what that may do.** Only frequent things that
  can be taken back exactly: a log, a weigh-in, a change to a logged meal. Plans, targets, profile,
  recipes and changes to a food still wait, because there is something to look over first.
- **A guessed amount does not wait**: a correction is applied just as directly.
- **Undo restores, it does not redo**: a deleted meal comes back from a copy with its frozen facts, not by
  logging the food again, which would re-price it.
- **Tried before release** on GPT-6 Luna (the assistant's price class): 42 of 42 replies told an order from a
  question.

## 2026-12-25: Progress photos can be shown to the coach, allowed once (LP-521)

- **Changes spec 055's "agree each time"** for the coach only (the two-photo comparison still asks each
  time). Owner: progress photos should be shareable with the AI. In a conversation, asking before every look
  would be one more button each time, so the permission is kept, per company, and can be taken back.
- **What stays**: paid Plus only, no free try; only when the person asks, never in the look-back; words, never
  figures or ratings; no copy of the photo in the chat, so deleting a photo deletes the only one.
- **Another company needs its own Allow**: changing the photo model's provider asks again.

## 2026-12-25: A chosen next workout is an event, not a pointer (LP-521)

- The coach had reordered a plan's workouts to put one first. A stored "next workout" would go stale with
  the next workout done; storing the choice and when it was made keeps what is next derived (principle III).

## 2026-12-25: Installs skip npm's security check (LP-524)

`NODE_OPTIONS` on the Render service, there for the 512 MB instance, also limits the build. On Node 26,
`npm ci` with its built-in audit needs about 400 MB, so two deploys in two days ended in "JavaScript heap
out of memory". Measured under Node 26.15.1: with the audit, 2 of 3 installs crashed at a 400 MB limit;
without it they pass at 250 MB. `.npmrc` turns it off for every install; run `npm audit` by hand.

## 2026-12-25: The dependency audit runs in CI, not on Render (LP-525)

- With the install's audit off (LP-524), the advisory count showed up nowhere. `check.yml` now runs
  `npm audit --omit=dev --audit-level=critical` on every push: a critical advisory in what the server or
  web app runs fails the check. Dev tooling is not gated, as it never reaches a person.
- First pass: Next 16.0 → 16.5, Mongoose 9.13, Nest 11.2.15, axios 1.23, sharp 0.35 (libvips, which
  decodes uploaded photos), Capacitor 8.7.2 (remote content at the app origin; the npm packages and the
  iOS Swift package pin move together, and the stores' builds pick it up with their next release) and the transitive ones `npm audit fix` reaches: 24
  production advisories (6 critical) down to 2 moderate (`qs` under express 4, from express-rate-limit).
- Use the repo's Node (`.node-version`) for lockfile changes: Node 24's npm 11.5 stops with "reading
  'edgesOut'" on this tree.

## 2026-12-25: Integration tests run Jest with `--experimental-vm-modules` (LP-526)

The MongoDB driver 7.9 (LP-525) loads `os` with a dynamic `import()`, which Jest refuses without this flag.
The driver then introduced itself to the database with an empty description and every connection failed with
"Missing required sub-document 'driver'". Only Jest is affected, never the running API.

## 2026-12-25: Next's `useOffline` is on for the website (LP-526)

- Next 16.5's router reloads the whole page when a tap cannot fetch its page; 16.0 kept the loaded screen,
  which is what our kept tabs rely on without a connection. `experimental.useOffline` keeps it and fetches
  the page when the connection is back. The apps carry every page, so their build leaves it off.
- **The native build overwrites the website's `.next`**: `next build` with `output: 'export'` uses that folder
  too. Build the website last, as Vercel does, or `next start` serves a mix that fails in misleading ways.
- **The apps' address mapping still fits 16.5** (`native-routes.ts` and its two native copies): it writes fewer
  `__next.*.txt` files, all under names 16.0 used. All screen tests were run against both copies.

## 2026-12-25: US barcodes come from USDA's Branded Foods, through a GitHub job (LP-528)

The owner wants US barcodes covered first. Open Food Facts was the only source for packets; USDA's
Branded Foods adds about 415,000 US labels, free and in the public domain.

- **The whole file, not USDA's API.** The API's short form leaves out the serving's unit, so a drink's
  figures per 100 ml would be shown as per 100 g, and the full form means thousands of requests.
- **A GitHub job makes a small list** because the server has 512 MB and half a processor, and the file is
  over 3 GB. The list is public data in a public repository; it holds nothing about anyone.
- **Found by barcode only.** Searching this many names would slow every food search on the current
  database plan. What people scan becomes searchable.
- **Cost:** no photos of its own, and nothing yet measures how many US scans are found.

## 2026-12-26: Scans are counted, not who scans (LP-529)

The owner's goal is to find 99% of US barcodes, and no supplier's own figure can be trusted for that, so we
measure ours. Kept: daily totals and the barcodes we lack, each with a count. Not kept: the account, the
time, or which codes were scanned together. Codes a shop prints itself are left out of the US share, since
they hold a weight or price. The missing codes are also what to test a paid database with before buying
one. Privacy policy section 2; `LEGAL_VERSION` 2027-01-16.

## 2026-12-26: One current training plan, derived from the last switch (LP-530)

The Workout tab offered up to three recently used plans, so after a switch the old one stayed beside the
new one for four weeks. Now only the plan last switched to is offered. It is derived from events (a
workout, "Use this plan", a chosen next workout) rather than kept as an "active" flag on plans: offline
starts count without another write, and two plans can never both be active. **Cost:** a one-off workout
from another plan makes that one current until the usual plan is trained or chosen again.

## 2026-12-26: Exercises are marked by a picture of the muscle, not an icon (LP-531)

The owner asked what the waves on back exercises meant: they were the "pull" group's icon and meant
nothing to anyone. The figure from the exercise clips, up close with the muscle lit, needs no
explaining, and one component now draws it everywhere. It replaces both the group icons and the drawn
muscle figures of issue #30, inside the rank emblem too: in a list the emblem moved to the end of the
row, larger the higher the rank. The sheets are in the repository, not the bucket: two files of 90 KB,
the same for everyone, needed offline. **Cost:** an exercise shows its first main muscle only.

## 2026-12-26: Rank emblems are pictures, not SVG (LP-532)

The owner wanted the higher ranks to look like luxury gemstones that glow more with every rank; cut stone
and polished metal need real light, so they are rendered in 3D by our own scripts (`tools/ranks`) and
shipped as nine small files, 200 KB in all, each loaded only when its rank is shown. Initiate became dark iron
because its stone looked like Challenger's silver, and no emblem mixes in gold trim. **Cost:** a colour
or shape change means a new render.

## 2026-12-26: Only friends who can open the post can be tagged (LP-541)

The owner's rule for tags in comments: friends only, or people who allow it. The server decides from the
text, never from ids a client sends, and checks each friend against the post's audience, so a tag never
points someone at a post they cannot open. Pages have no friends and there is no follower list to choose
from (nobody's following is shown anywhere), so a page tags nobody for now.

## 2026-12-26: A tag is a name with a place, and pages tag who is in the post (LP-544)

Many people never chose a username, so a tag by username read "@user-6afc…" while writing. The app now
writes the name and sends where it is; the server checks the name is that person's. Pages may tag the
post's author and commenters (the owner said yes), which reveals nothing about who follows them.

## 2026-12-26: The server checks what the coach reads, and a food correction is done when asked (LP-551)

A small model read the fat row of a Georgian screenshot as protein. Words in the brief make that rarer but
not impossible, so the arithmetic is checked by the server: fat has 9 kcal a gram and protein 4, so a swap
shows. A doubt sends the model back once, and `reread` gets past it, because fibre, alcohol and rounding move real
labels; but rows still swapped after that are turned round by the server, since the model that insisted was
wrong every time we tried. What arithmetic alone settles (kilojoules, a portion called "per 100") is fixed
without asking. Correcting a food's numbers when the person says they are wrong now follows LP-519 (done at once,
with Undo) like a logged meal; deleting a food still waits for a tap. **Cost:** a tall screenshot is about
2.5 times the image tokens it was.

## 2026-12-31: Payments come from Wallet's notifications, through a shortcut, with messages as the fallback (LP-570)

Apple's FinanceKit covers no Georgian card, and no iOS app may read another's notifications. A personal shortcut may
(iOS 27), so the app offers one action and keeps every rule on the server, where it can be tested and
changed without touching the phone. **Notifications that are no payment are not stored**, unlike unreadable bank
messages: this automation sees everything the app says, sign-in codes included, and those must never sit in a
database. **A message and a notification are paired, not merged by text**: they share no words, so amount,
currency, time and the absence of a contradicting card or bank decide, one partner per row. The cost: two different
equal payments minutes apart, one seen only by message and one only by notification, would count once. No new
feature flag: the Money module's own covers it.

## 2026-12-31: Home's widget strip runs off the screen (LP-571, supersedes the walls of 2026-11-17)

Friends of the owner read the rounded cut on a half-seen card as odd, and the 4 px margin as cramped. The strip now
reaches both edges of the screen and a card leaves it like anything else that scrolls; the "walls" and the
scroll listener that drew them are gone. Cards rest inside the page's own margin, in line with the cards below (the owner's call, after 8 px), so
the snap points, the sizes people chose and the "plain pager" rule are unchanged. The desktop grid is not a strip
and is untouched.

## 2026-12-31: One narrow side margin for every page (LP-572)

The owner wanted 4 px everywhere; seen side by side, plain text (titles, the For You tab) then almost touched the
screen's edge, and friends had already found 4 px cramped on Home. 8 px was chosen: a portal's margin, now
everyone's. It is one variable, `--page-gutter`, so changing it is one line; what bleeds to the edges is
written against it (`-mx-gutter`). Over a wallpaper the panels no longer reach past it. The desktop keeps 16 px.

## 2026-12-31: Bank texts that are no payment are kept, and the balance check is gone (LP-575)

The owner wants more than payments analysed later, and a dropped text cannot be analysed. They live in `bank_texts`, not as a
status on `spend_payments`, so no query has to remember to leave them out. Any hint of a code or password keeps a text
out, at the cost of losing some harmless notices. The check that chained one card's balance was right only for a single
account with every movement captured; the owner has several and moves money between them.

---

## 2026-12-31 · The AI is tested on answered payments before it decides anything (LP-577)

The spending doc says a merchant does not predict a purpose, and that is why the ladder only proposes. A model that sees
time, amount, weekday and the person's own habits may do better, but how often it is right decides whether a payment may
be confirmed without asking. So the first step only measures: past decisions are hidden, asked for, and compared, by
confidence, and next to a rule that needs no AI (the last answer at the same shop).

**What it costs:** real money per test, and spending data sent to Anthropic. It goes only on a tap, names no person or
card, and the privacy page says so. **Not decided here:** storing AI decisions, the level for confirming, and which model.

---

## 2026-12-31 · A transfer is not spending until the owner explains it (LP-576)

A bank's transfer text says neither who got the money nor why. Counted as spending, a move between the owner's own banks
would look like the biggest purchase of the month; left out for good, rent paid by transfer would vanish. So it is
recorded, shown, and counted only once it has a decision. Pairs that look like an outside exchange are only labelled: a
2% match on amount can be chance, and a label can be wrong without moving a figure.

**What it costs:** real spending by transfer or cash is missing from the totals until someone taps it.


---

## 2027-01-01 · A balance is counted from the last figure the bank stated, per account (LP-587)

LP-575 dropped the balance check because one text speaks of one account of several. With accounts, the same figure is
useful: each account and currency is counted from its last stated balance (a text or the person) and the movements after
it. Nothing is stored but what was stated. Where a bank prints no balance the figure is shown as "about".

**What it costs:** a card nobody placed on an account is in no balance, so Money asks about each new one.

---

## 2027-01-01 · A movement is an answer or a purchase, never both (LP-588, LP-589)

`spend_payments.move` says where money went when nothing was bought; `decision` says what a purchase was for. Setting
one removes the other, so no figure counts an amount twice. What an answer does elsewhere (a pot's moves, a loan's
payment) carries the payment's id and is undone with it. Spending cannot import Money (Money imports it), so Money
registers one watcher at boot.

---

## 2027-01-01 · The Money coach advises plainly and changes nothing itself (LP-592)

The owner wants real advice, not "this is not financial advice". So the prompt asks for a recommendation with amounts
and gives an order of priorities, and the one plain line about what it is sits in the terms. Every figure comes from the
same functions as the screens, so the chat and the screens cannot disagree. An offer is a card applied only by a tap,
claimed first so two taps do it once. It uses the strongest model and is not tied to a tier: Money is for the internal
cohort, with the provider's monthly cap and 40 questions a day as the limits.

**What it costs:** balances and shops go to Anthropic, only after Allow. Names of transfer partners stay here.

---

## 2027-01-01 · Overspending is money taken from savings because it ran out (LP-602)

The owner moved money from savings before payday and wanted it to show as overspending. Only the person knows why money
left savings (a trip that was saved for is no overspending), so it is one of two answers, never a guess. The flag sits on
the existing `savings` move instead of a new kind of move, so an older copy of the app on a phone still shows it.

**What it costs:** going over budget without touching savings is not in this figure; the spending ladder shows that.

---

## 2027-01-01 · The AI's sorting is stored as an estimate and approved in the evening (LP-605)

The owner wants to go through the day's payments once, at about ten, with the AI's answers already there. A model's answer
cannot be worked out again on read, so it is kept on the payment as `suggestion`, apart from `decision`: no figure counts
it until the person approves. Sorting runs when the review is opened, not on a schedule, so nothing is sent on a day nobody
looks. It uses Haiku; Opus stays for analysis. Model names are shown here, unlike in the food coach, because the owner asked
to choose.

## 2027-01-02 · A payment may be in any currency, an account may not (LP-614)

`PAYMENT_CURRENCIES` is what a card abroad can be charged in; `SUPPORTED_CURRENCIES` stays lari, dollars and euros, and
is what every picker, account, budget and setting uses. The rates of the other currencies are filed only for the days
somebody paid in them, asked for by the payment itself, however old it is.

**Why:** adding lira to the supported list would offer it in every form in the app, and storing all 42 rates every day
would grow the archive for nothing. What the bank really took is read from its own balance before and after the payment;
the official rate is used only when there is no balance to compare, and then the figure says "about".

**Costs:** for a moment after such a payment arrives, until the rate is read, it shows unconverted.

## 2027-01-01 · Payments are sorted by shop, and everyday spending is not budgeted (LP-615)

The waterfall (spec 002), the cash projection with its chart, budget proposals and the AI test (LP-577) are removed. A
payment's category comes from the person's answer for it, else for its shop, else the AI's guess for the shop, worked out
on read.

**Why:** the owner: guessing everyday expenses from timing only works for someone who always follows the plan, and people
want to be free in daily spending. What matters is where money really went, and a few big amounts.

**Why by shop:** most payments repeat a shop, so a history of thousands is a few hundred questions, one answer fixes them
all, and it costs cents. **Cost:** a shop that sells everything gets one category; "Differs each time" and splitting are
for those.

**Why a guess counts before it is approved:** it is labelled with its percentage everywhere, and a month that leaves out
the unapproved is a wrong month. Superseded: the evening review's estimates that counted nowhere (LP-605).

**Why transfers never go to the AI:** they name people. They are grouped by amount and asked about in the app.

Old answers were turned into categories on start, each kept as it was in `decidedBefore`. `cash_balances` stays registered
only so that deleting an account removes its rows.


## 2027-01-02 · Categories have groups, two levels deep, and a group is a category itself (LP-617)

`spend_categories.groupId` names another category that is in no group. Payments and shops name the category only.

**Why a group is a category:** "just Car" must be a valid answer, and any category can become a group later without moving
a payment. **Why two levels:** it answers "car against transport" and "what in the car", and more is work to keep.

**Why names stay unique across groups:** the AI, the coach and a typed new category find one by name. **Cost:** insurance
of a car and of a home need two names; the app says so.

**Why a bill link is not inherited:** a car loan on Car must not take fuel out of daily life.

**Mixed shops:** the bank's text has one total, so fuel with a coffee counts as fuel until it is split. Splits are never
guessed; the ones used before are offered.

## 2027-01-02 · A payment says what it is, what it is for, and whether it repeats, each on its own (LP-618)

Categories stay what was bought. `spend_projects` is a second, optional answer, and a subscription is worked out.

**Why:** the owner: "all of LifePortal" and "all subscriptions" cross each other, so neither can be a category.

**Why one project a payment, not tags:** projects then add up to what was spent. One for two is split. **Cost:** a trip in
one of two cars is for the trip or for the car.

**Why by amount at one shop:** a cloud company bills two projects from one name; its bills differ in size, and the bank's
text says nothing else. Within 10%, since prices and rates move.

**Why subscriptions are never stored:** they follow from the payments (principle III), so a late or cancelled one corrects
itself. They are estimates, labelled so, and the person's word on a shop wins.

**Why a mixed name is taken apart only on a yes:** it renames the person's own category.

## 2027-01-02: The AI that reads a receipt is not told what was paid (LP-623, spec 067)

It is asked for the products alone, and the app compares their sum with the payment. Told the amount, a model tends to
bend a line until the sum fits, and a wrong split would look checked. The cost: a list that misses a line shows a
difference the person has to correct. Receipts have their own yes, apart from the one for shop names, because a photo can
show a name or a card's last digits, which the other promises never to send.

## 2027-01-02: "Project" is not a word the app says (LP-622)

People, cars, trips and apps are all things money is for, and no one word covers them, so the app asks "Who or what is it
for?" and shows the names. No answer means **Me**. The code and the stored rows keep `project`, so nothing was rewritten.

## 2027-01-02: What friends pay back is said on the money in, not on the payment (LP-624)

A transfer from a friend is one fact, so it holds the answer: which payments it is for. The payment's own part is worked
out on reading. Writing it onto the payment (`notReallySpentCents`) would leave a wrong figure behind when the answer is
taken back or the transfer deleted. It lowers the month the payment was in, not the month the money came, because that is
when it was spent. The app keeps no list of who still owes what: nobody asked for one.

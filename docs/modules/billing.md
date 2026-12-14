# Billing: Plus on the web through Paddle (or Stripe) (LP-69)

**Paddle is the provider** (owner, 2026-12-01): Stripe would need a US company (Stripe Atlas,
$500), while Paddle sells as the merchant of record to an Individual Entrepreneur in Georgia.
When Paddle's keys are set it wins; the Stripe code below stays, off, for a US company later.
Rows record their `provider`, so both can run side by side during a move.

What Plus gives beyond the AI allowances (`docs/modules/ai.md`): ten pages instead of three
(`docs/modules/pages.md`) and the handwritten "Plus" on the header's wordmark (`Wordmark plus`,
LP-89), and being able to ask for the verified mark (`docs/modules/verification.md`, LP-90).
`/pricing` lists all of it.

## Paddle

### What the webhook believes (LP-98)

Three rules, each closing a way to have Plus without paying. Do not loosen them.

- **Whose subscription it is.** A subscription the row already holds is its owner's. A new one
  is adopted only when its `custom_data` carries the server's tag for an account
  (`accountTag`: an HMAC of the account id under `JWT_SECRET`, put there by
  `createTransaction`). Anyone holding the public client token can open a checkout with any
  `custom_data`, and with any customer's email, so neither the id nor the Paddle customer is
  proof. A subscription that is not paying never replaces the one that is.
- **Past due is three days, not thirty.** `plusUntil()`: paid up, Plus lasts to the period's
  end; `past_due`, to `PAST_DUE_GRACE_DAYS` after the unpaid period began. Paddle keeps retrying
  the card for up to 30 days, and a recovered payment makes the subscription `active` and Plus
  whole again. Before this, a card that passed the free week's check and then had no money
  bought a month of Plus.
- **Money back ends it.** `adjustment.created` / `adjustment.updated`: a refund Paddle has
  `approved` for the payment's whole amount, or a chargeback, cancels the subscription
  immediately (`moneyReturned`). A partial refund changes nothing. A refund alone does not
  cancel anything in Paddle.

### Two accounts: live for everyone, the sandbox for the team (LP-94)

Owner, 2026-12-01. `AppConfig.paddle` is the live account, `AppConfig.paddleSandbox` the sandbox
(`paddleConfigs()`): `PADDLE_LIVE_*` and `PADDLE_SANDBOX_*`, the same seven names each. The first
names (`PADDLE_*`, with `PADDLE_SANDBOX=true` meaning the sandbox) still work and fill whichever
account has no names of its own, so what was set before LP-94 is the sandbox without renaming.

- **Who pays where** is `billingEnvironment()`, asked on the server for every call
  (`BillingService.environmentFor`): everyone pays through live; the developer and the team
  (`AccessService.isTeam`) use the sandbox when it is set up, unless they chose real payments for
  themselves (`users.billingLive`, `POST /billing/environment { live }`, shown as a small line
  under the Plus card). With only the sandbox set up, nobody outside the team can pay: for them
  payments are off, and the free week is the one without a card.
- **A sandbox payment never gives Plus to anyone outside the team.** Both accounts post to the
  same webhook with their own secrets; the secret that verifies says which sent it
  (`PaddleGateway.verify`), the subscription is re-read from that account, and `syncPaddle`
  ignores a sandbox subscription for an account that is not in the team. Do not loosen this: in
  the sandbox a test card buys Plus for nothing.
- `billing_customers.environment` records which account a customer and subscription live in, so
  the portal, "Keep Plus" and cancelling before deletion go to the right one. Rows from before
  LP-94 have none and are the sandbox where there is one. A row holds one subscription: a tester
  who switches account cancels the old one first.
- `GET /billing` carries `tester: { environment, canSwitch }` for the team only, and
  `paddle.customerId` (the person's Paddle customer in that account) for Paddle Retain
  (`pwCustomer` in `Paddle.Initialize`).

`apps/api/src/billing/paddle.ts` (`PaddleGateway`, plain HTTP; `verifyPaddleSignature`, tested).

1. **Get Plus** (`POST /billing/checkout { currency, interval? }`, `interval` `month` (default)
   or `year`, LP-91) makes a Paddle transaction on the server
   with `custom_data.userId` (never from the browser) and the person's Paddle customer when they
   had one; it returns `{ transactionId }`. The web loads Paddle.js (`lib/paddle.ts`, only on the
   tap) with the public client token and opens the overlay checkout; Paddle returns to
   `/settings/ai-usage?checkout=done`, which only polls: it shows the welcome (`PlusWelcome`,
   LP-88) once the server says Plus is on, with the person's own allowance, and leads home.
   **The free week** (owner, 2026-12-01; LP-87): `{ currency, trial: true }` puts a trial of
   `trialDays` (AI settings) in front of the same price, with `requires_payment_method`: Paddle
   takes the card, charges nothing, and bills the first month when the week ends unless the person
   cancelled. Paddle keeps a trial on a price, so the gateway reads the catalogue price and sends
   a copy with `trial_period` added (a custom price): one catalogue price per currency, no extra
   env values. 400 `TRIAL_USED` once the account's free week is used; without `trial` the first
   month is charged at once, which stays open to everyone. The week counts as used when the
   webhook first reports `trialing` (`AiCoreService.markTrialUsed`), not when the checkout opens,
   so an abandoned checkout costs nobody their trial. While payments are set up,
   `POST /ai/plan/trial` (the week without a card) answers 400 `TRIAL_NEEDS_CARD`.
2. **Webhook** `POST /billing/paddle-webhook` (`@TokenAuth()`): `Paddle-Signature: ts=…;h1=…`, HMAC
   SHA-256 of `ts:raw body` with the destination's secret, at most 5 minutes old. `subscription.*`
   and `transaction.*` events re-read the subscription from Paddle; Plus is on while `active`,
   `trialing` or `past_due`, until `current_billing_period.ends_at`; a scheduled cancel shows as
   "ends on". The account comes from the stored customer, else `custom_data.userId`, and must exist.
   **Keep Plus** (`POST /billing/keep`, LP-92): for a subscription that was cancelled and has not
   ended yet, removes the scheduled cancel at Paddle (`PATCH /subscriptions/:id
   { scheduled_change: null }`) and follows its answer; nothing is charged, it renews on the day
   it would have ended. 404 without a subscription, 409 `NOT_ENDING` when it is not set to end.
   One that has ended cannot be brought back: that is a new purchase.
3. **Manage subscription** (Menu → AI this month) opens Paddle's customer portal (a portal
   session for the customer): card, receipts, cancelling. That is the one place to cancel, and the
   trial's terms name it before the person starts; do not move it deeper or hide it.
4. **Deleting the account** cancels the subscription immediately first.
5. Net revenue for the economics page: 5% + 50¢ (`netRevenueCents('paddle')`).

The CSP allows `https://*.paddle.com` for network and images and Paddle's checkout frames
(`buy.paddle.com`, `sandbox-buy.paddle.com`); the script itself is loaded by ours under
`'strict-dynamic'`. `/pricing` is the public price list and `/terms` section 7 names Paddle as
reseller, as Paddle's review requires. `/refunds` (LP-95) restates section 7 on a page of its
own, and the sign-in page (`components/landing.tsx`) says what the app is and links to all of
them and to the support address: what a reviewer sees first. Change `/refunds` with section 7.

### Setting up Paddle (owner)

1. Sign up at paddle.com as an Individual (the IE's registered name); the sandbox account
   (sandbox-vendors.paddle.com) works at once, live needs Paddle's review of lifeportal.one.
2. In the sandbox first: **Catalog → Products**: "LifePortal Plus", with four recurring prices
   (owner, 2026-12-01; LP-91): monthly USD 11.99 and EUR 11.99, yearly USD 79.99 and EUR 79.99,
   all with tax mode **inclusive** (`tax_mode: internal`): the price shown is the price paid,
   and Paddle takes the buyer's VAT or sales tax out of it. Keep `/pricing`, Terms section 7
   and the four prices in Menu → AI settings equal to them. The app shows what Paddle charges
   (`PaddleGateway.priceCents`, read from Paddle and kept ten minutes, LP-93); the settings'
   figures are the fallback when Paddle cannot be asked, and what the economics page uses.
3. **Checkout → Checkout settings**: default payment link `https://lifeportal.one/settings/ai-usage`;
   add `lifeportal.one` to the approved domains.
4. **Developer tools → Authentication**: an API key (server) and a client-side token.
5. **Developer tools → Notifications**: a destination `https://api.lifeportal.one/api/billing/paddle-webhook`
   with `subscription.created`, `subscription.updated`, `subscription.activated`,
   `subscription.canceled`, `subscription.past_due`, `transaction.completed`,
   `adjustment.created`, `adjustment.updated` (refunds and chargebacks, LP-98); copy its secret key.
6. On Render: `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_CLIENT_TOKEN`,
   `PADDLE_PRICE_PLUS_USD`, `PADDLE_PRICE_PLUS_EUR`, the yearly `PADDLE_PRICE_PLUS_YEAR_USD` and
   `PADDLE_PRICE_PLUS_YEAR_EUR` (optional: without them Plus is monthly only), and
   `PADDLE_SANDBOX=true` while testing.
7. Test: Menu → AI this month → Get Plus, card `4242 4242 4242 4242`, any future date, CVC 100.
8. Live: the same in the live account, without `PADDLE_SANDBOX`.

## Stripe (off; for a US company later)

`apps/api/src/billing/billing.ts` (`BillingModule`), web `components/plus-purchase.tsx` on Menu →
AI this month. Off until Stripe's keys are set (`stripeConfig()`: all or nothing, refuses to boot
half-configured). Decisions: `docs/DECISIONS.md` (2026-11-30, payments; and LP-69).

## How it works

1. **Get Plus** (`POST /billing/checkout { currency }`) makes the person's Stripe customer once
   (email, name, `metadata.userId`) and a Checkout Session: subscription mode, the configured price
   for the currency, `client_reference_id` and `subscription_data.metadata.userId` = the account,
   promotion codes allowed, Stripe Tax when `STRIPE_AUTOMATIC_TAX=true`. Refused with 409
   `ALREADY_SUBSCRIBED` while a subscription is active, trialing or past due.
2. Back from Checkout (`?checkout=done`) the page only says thanks and polls: **the browser never
   turns Plus on.**
3. **The webhook** (`POST /billing/stripe-webhook`, `@TokenAuth()`, checked with Stripe's
   signature over the raw body) takes `checkout.session.completed`, `customer.subscription.*` and
   `invoice.*`, re-reads the subscription from Stripe (so order and repeats do not matter) and
   calls `AiCoreService.setPaidPlus(userId, 'stripe', paid, until)`: paid while `active`,
   `trialing` or `past_due` (Stripe retries the card), until the item's `current_period_end`.
   `effectiveTier()` drops Plus by itself once `until` passes.
4. **Manage subscription** (`POST /billing/portal`) opens Stripe's customer portal: card,
   invoices, cancel. A cancelled subscription keeps Plus to the end of the period.
5. **Deleting the account** cancels the subscription first (`cancelForDeletion`); if Stripe
   cannot be reached nothing is deleted and the person is asked to try again.

`GET /billing` → `BillingStatus`: whether it is available, the monthly price per offered currency
and, where a yearly price is configured, the yearly one (`yearPrices`; the display prices from AI
settings, `plusPriceCents` and `plusYearPriceCents`; Stripe's price is what is charged, keep them
equal) and the subscription's state. All routes `@AsPerson`: a page has no plan.

## Collection

`billing_customers` (owned): `userId`, `customerId`, `subscriptionId`, `status`, `until`,
`endsAtPeriodEnd`, `currency`, `interval` (`month` or `year`, from the subscription's billing
cycle; absent before LP-91). No card data ever reaches the API.

## Setting it up (owner)

1. In Stripe (live mode, once the US company exists): a product "LifePortal Plus" with a monthly
   price in USD and one in EUR.
2. A webhook endpoint `https://api.lifeportal.one/api/billing/stripe-webhook` with
   `checkout.session.completed`, `customer.subscription.created/updated/deleted`,
   `invoice.paid`, `invoice.payment_failed`.
3. On Render: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PLUS_USD`,
   `STRIPE_PRICE_PLUS_EUR`, and `STRIPE_AUTOMATIC_TAX=true` once Stripe Tax registrations exist.
4. Customer portal settings in Stripe: allow cancelling and updating the card.
5. Terms (`/terms`) need a section on paid plans (price, renewal, cancelling, refunds and the EU
   right of withdrawal) before the first sale.

## More than one subscription (LP-246)

Plus is one entitlement with one `source`, so buying in a second place takes it over (`apple`
over `paddle`). When that source ends, `StoreBillingService.reconcile()` turns Plus back on from
whichever subscription still pays: a web row (`billing_customers`, paid status, `until` not
passed) first, then a store row (`store_subscriptions`, not expired). It runs after any source
ends (store sync, Paddle and Stripe syncs) and on `GET /billing`, which repairs accounts caught
before it existed. A gift (`comp`) is never ended by a payment source.

## Coach credits (spec 058, phase 4)

Top-ups for the AI coach, on paid Plus only (`CREDITS_PLUS_ONLY`), never in the Android app (it
sells nothing and does not point to the web). Packs live in AI settings (`topUpPacks`); the web
gets them in `GET /billing` (`creditPacks`). Credits are granted only by `AiCoreService.grantLot()`
from a provider's verified word, once per purchase (unique `provider` + `purchaseId`), and a refund
calls `refundLot()`.

- **Web (Paddle)**: `POST /billing/credits/checkout { pack, currency }` makes a one-off transaction
  with a non-catalogue item (name "N coach credits", product "LifePortal coach credits", tax
  category `standard`) priced from the pack, and the order (`userId`, `packId`, `credits`,
  `currency`, `cents`) signed into `custom_data` (`creditTag()`, HMAC under the server key). The
  webhook's `transaction.completed`/`transaction.paid` with `kind: credits` re-reads the
  transaction and grants only when it is paid, carries a valid signature, is in the order's currency
  and totals at least the order's cents. A refund or chargeback `adjustment.*` on a transaction
  without a subscription marks its lot refunded. The buyer ticks the EU withdrawal consent
  (digital content supplied at once) before the buttons work.
- **iPhone (App Store through RevenueCat)**: consumable products named in each pack's
  `appleProductId`. The app buys with `purchaseStoreProduct` and calls `/billing/store/sync`; the
  RevenueCat webhook (`NON_RENEWING_PURCHASE`) does the same for every id. `syncCredits()` reads the
  subscriber's `non_subscriptions` (`storeCreditPurchases()`, tested): each App Store purchase of a
  pack's product grants once by its store transaction id; one with `refunded_at`, or no longer
  listed, is marked refunded.

**Owner setup for the iPhone**: App Store Connect → the app → Monetization → In-App Purchases →
two **Consumable** products, `credits_150` ($4.99) and `credits_350` ($10.99), each with a display
name ("150 coach credits"), a description and a review screenshot of the "Get more credits" sheet;
RevenueCat → Product catalog → Products → add both (App Store app); no entitlement or offering is
needed. Submit them with the next app version. Paddle needs nothing: the items are made per
transaction.

## Creator attribution: Trybe (LP-287, spec 062)

Creators who link to LifePortal (`https://lifeportal.one/join?trybe=<id>`) are paid a commission
on the Plus subscriptions of the people they send, through Trybe. The account carries the visitor
ID Trybe's pixel gave the browser (`users.attribution.trybeVid`, `docs/modules/account.md`), so a
payment made later, on the web or in the iPhone app, is still credited.

**What is reported** (`apps/api/src/billing/trybe-rules.ts`, pure and tested; `trybe.ts`):

- **Orders**: a Plus payment the server already hears about, for an account with a visitor ID,
  within 12 months of its first reported payment (`orderDecision`, `TRYBE_WINDOW_MONTHS`).
  Paddle: the signed `transaction.paid` / `transaction.completed` of a subscription transaction
  (`paddlePayment`: order id = the transaction id, value = `grand_total`, the gross paid in the
  currency charged, time = `billed_at`). RevenueCat: `INITIAL_PURCHASE` and `RENEWAL` from the App
  Store or Play with the Plus entitlement (`revenueCatPayment`: order id = the store's transaction
  id, value = `price_in_purchased_currency`). The free trial's start pays nothing and is not sent;
  its first charge is a renewal and is. **Never**: a coach-credit top-up (Paddle `kind: credits`,
  RevenueCat `NON_RENEWING_PURCHASE`; the commission is on subscriptions), the sandbox, an
  account without a visitor ID. No email (owner, 2026-12-08), no name, no account id.
- **Refunds**: Paddle's approved refund or chargeback (`adjustment.*`, `paddleRefund`; refund id =
  the adjustment id) and RevenueCat's `CANCELLATION` with `cancel_reason: CUSTOMER_SUPPORT`
  (`revenueCatRefund`; refund id = the event id; without a price, the whole order), only for an
  order we queued, never more than it.

**Never in the way of a payment.** The webhooks only queue a row in `trybe_orders`
(`TrybeService.queueOrder` / `queueRefund`, which never throw); a repeated webhook is the same row
(unique `kind + orderId + refundId`). `@Cron('30 */2 * * * *')` sends what is due
(`POST https://jointrybe.com/attribution/v1/orders` and `/orders/refunds`, the key added at send
time and never stored) and follows `sendOutcome`: 2xx done; 409 on an order done (Trybe has it);
429 waits for `Retry-After`; 5xx, no answer, and 404 on a refund (Trybe has not processed the
order yet) back off from a minute, doubling, to six hours, 25 tries, then `failed`; 403 is a bad
key: logged once and nothing more is sent until the API restarts; any other 4xx is `rejected` and
logged. **Without `TRYBE_ORDERS_API_KEY`** nothing is sent (logged once at boot); rows wait and go
once the key is set.

`trybe_orders`: `userId`, `kind`, `provider`, `orderId`, `refundId` (`''` for an order),
`amountCents` (minor units of `currency`), `currency` (ISO 4217), `vid`, `orderTime` (ISO),
`status` (`pending`/`sent`/`rejected`/`failed`), `attempts`, `nextAt` (ISO), `lastStatus`. Owned
machinery: deleted with the account, not exported.

**Accounts with a link code and no visitor ID (LP-341).** A sign-up from a creator link keeps the
link's code (`users.attribution.trybeCode`) whatever the cookie choice, but the visitor ID only with
consent. Trybe hears nothing of such an account's payments, so `queueOrder` / `queueRefund` keep them
for the creator's Manual Bonus instead, in `code_payments`: `userId`, `kind`, `provider`, `orderId`,
`refundId` (`''` for an order), `paymentId` (`codePaymentId()`, unique: the id a bonus records),
`amountCents`, `currency`, `orderTime`; unique `kind + orderId + refundId`. Same rules as an order
without the visitor ID (`codePaymentDecision`: real Plus payments, not the sandbox or top-ups, 12
months from the first); a refund is kept only for a kept order, in its currency, at most its amount.
Never sent anywhere, never in a response; read only by `TrybeService.bonusFacts()` and
`codeAccounts()` (marked `notReported`). `TrybeService.order()` finds an order in either collection,
so a RevenueCat refund of a kept payment is priced from it. Owned machinery: deleted with the account,
not exported.

**Manual Bonuses (LP-331).** Trybe credits a reported order only within 7 days of the customer's last
click, so most of what is reported earns the creator nothing there. `TrybeService.bonusFacts()` (exported
read) hands the same rows, with each account's link click (`users.attribution.trybeCode` /
`clickedAt`), to the creators module, which works out what is still owed and the developer sends it
by hand in Trybe: `docs/modules/creators.md` ("Manual Bonuses"). Nothing here changes what is sent to
Trybe.

**The pixel** is the web's (`apps/web/src/lib/trybe.ts`, `components/trybe-pixel.tsx`): only
through `onMarketingConsent()`, only on `/`, `/login`, `/register`, `/pricing` and `/join`, only
signed out, never in the native apps; withdrawal deletes `ugc_vid` / `ugc_vid_<storeId>`, and a
loaded pixel is dropped with a reload (also when the visitor moves into the signed-in app). Pixel
code and store id are public (`NEXT_PUBLIC_TRYBE_PIXEL_CODE`, `NEXT_PUBLIC_TRYBE_STORE_ID`, our
values as defaults). The CSP lists `track.lifeportal.one` (script, image, connect) and
`prod-trybe-platform-6mi3j.ondigitalocean.app` (connect). `/join` is the creators' page: sign-up
first, the store links only after (LP-342): the App Store (`APP_STORE_URL`,
`NEXT_PUBLIC_APP_STORE_URL`) on an iPhone or iPad (iPadOS posing as a Mac counts when it has touch),
Google Play (`PLAY_STORE_URL`, `NEXT_PUBLIC_PLAY_STORE_URL`) on Android, both on a computer; each
only once its link is set, none in the native apps (`lib/store-buttons.ts`, decided after mount). With the same consent, `/join` also keeps the link's code and the visit's
time on the device for sign-up (LP-331, `rememberTrybeClick()`); withdrawal deletes it with the cookies.
Without consent the code still goes with a sign-up from the page's own address (LP-341,
`trybeUrlClick()`), carried through Google and Apple in `oauth_flows` (`trybe` / `trybeAt` on their
start address); no cookie or device storage.

### Setting it up (owner)

1. Trybe → Integrations: the tracking domain `track.lifeportal.one` (CNAME to
   `proxy.jointrybe.com` in Vercel DNS) is verified; the pixel code and store id are the defaults in
   `lib/trybe.ts`.
2. Render: `TRYBE_ORDERS_API_KEY` (the `sk_…` Orders API key). The API logs "Trybe orders are off"
   at boot while it is missing.
3. Vercel: `NEXT_PUBLIC_APP_STORE_URL` once the App Store page is live, and
   `NEXT_PUBLIC_PLAY_STORE_URL` (`https://play.google.com/store/apps/details?id=one.lifeportal.app`)
   once the Android app is public on Play (it is on internal testing now). Redeploy after setting.
4. Creator links point to `https://lifeportal.one/join?trybe=<trybe_id>`, never to the App Store.
5. Check: open such a link in a private window, choose Accept, and Trybe → Integrations →
   connection health should show the pixel's data. A real (non-sandbox) Plus payment of an account
   made there appears as an order in Trybe within a few minutes.

## Creator Plus (LP-279, spec 063)

The one way to Plus besides a payment and the developer's gift (`comp`), and deliberate: the
developer approves a creator's application in Menu → Creators (`docs/modules/creators.md`). It is
its own source, `entitlements.plusSources.creator { active, until? }`, written only by
`AiCoreService.setCreatorPlus()` (approve: on, with no `until` unless the developer set an end
date; revoke: removed). The tier (`effectiveTier`/`currentPlus`) treats it exactly like a paid Plus:
the same allowances and credits. The payment paths are untouched: `setPaidPlus()` cannot write
`creator`, a payment ending never ends it, and revoking never ends a subscription the creator pays
for. It is not revenue (`netRevenueCents` 0) and is left out of the paying count on the AI
economics page, like a gift. `GET /ai/plan` says `source: 'creator'`; Menu → AI this month shows
"Plus (creator)". Deleting the account deletes the grant with `entitlements`.

## The native apps: RevenueCat (LP-71)

Inside the iPhone and Android apps the stores allow only their own payments (App Store guideline
3.1.1; Google Play's payments policy), so Plus is sold there through **RevenueCat**, which runs
StoreKit and Google Play Billing in the app (`@revenuecat/purchases-capacitor`) and checks the
stores' receipts. Paddle's checkout and any link to buying on the web stay hidden in the apps.

### What the server believes

**Nothing a webhook or the app says.** Both only make the server read the person's subscriber
from RevenueCat (`RevenueCatGateway.subscriber`: `GET /v1/subscribers/:id` with the secret key)
and follow it, as Paddle's webhook re-reads the subscription. `storeState()` (`revenuecat.ts`,
pure, tested) turns the answer into our state:

- only the Plus entitlement (`REVENUECAT_ENTITLEMENT`, default `plus`), and only when the
  subscription behind it came from the App Store or Google Play (a RevenueCat promotional grant or
  a RevenueCat web purchase is ignored);
- Plus while the entitlement has not expired, a store's grace period (a failed renewal it is still
  retrying) included; a refund ends it at once;
- `status`: `past_due` (billing issue), `trialing` (the store's free trial), `active`, `expired`;
  `endsAtPeriodEnd` when the store reports the person cancelled; `interval` from the product id
  (`year`/`annual` in it means yearly);
- **sandbox purchases count.** App Review buys in the sandbox, and an app whose purchase does not
  unlock what it sold is rejected. TestFlight and sandbox subscriptions renew on an accelerated
  clock and stop after a few renewals, so a tester's free Plus lasts days at most; Play's test
  purchases are limited to the licence testers in Play Console. `sandbox` is stored on the row.

`store_subscriptions` (owned, one row per person): `store` (`apple`/`google`), `productId`,
`status`, `until`, `endsAtPeriodEnd`, `interval`, `sandbox`. `setPaidPlus(apple|google, …)` follows
it; ending one source never ends another's Plus (a Paddle subscription ending leaves the App
Store's alone, and the other way round). The store's free trial also marks the web's free week as
used (`markTrialUsed`), so one account never gets both.

### Routes

- `POST /billing/revenuecat-webhook` (`@TokenAuth()`): `Authorization` must equal
  `REVENUECAT_WEBHOOK_AUTH` (timing-safe). Every account id the event names is read again
  (`app_user_id`, `original_app_user_id`, `aliases`, and both sides of a `TRANSFER`, which is a
  restore under another account). Ids that are not accounts are skipped. A failure answers 5xx
  so RevenueCat retries.
- `POST /billing/store/sync` (`@AsPerson`): the app calls it right after a purchase or a restore,
  so Plus is on before the webhook arrives. Answers `GET /billing`.
- `GET /billing` carries `store: { apple?, google? }` (the public SDK keys, so the apps need no
  rebuild to start selling) and `storeSubscription` (the row above, without the product id).

### The app (`lib/store-purchases.ts`, `lib/plus-checkout.ts`)

- RevenueCat is started only in an app whose platform has a key, with `appUserID` = the account
  id, and `logIn` when another account signs in; sign-out calls `logOut`.
- Plans come from the **current offering**'s `monthly` and `annual` packages; prices and currency
  are the store's own (`priceString`). The store's free trial is offered only where the person may
  have it (Apple: `checkTrialOrIntroductoryPriceEligibility`; Google offers the free phase only to
  people who may have it). Without one, the free-week cards are not shown in the app.
- Buying opens the store's sheet; a cancelled sheet is not an error. Then `store/sync`.
- **Restore** that finds no active subscription (`customerInfo` has no active entitlement or
  subscription) still syncs, then says "No Plus subscription was found on this Apple ID" (or
  Google account). When the store's purchase belongs to another account (RevenueCat error codes
  `7` / `13`, receipt already in use), buying or restoring says so and asks the person to sign in
  to that account (`lib/store-messages.ts`, LP-450).
- **One Apple ID, two accounts.** Plus belongs to the account, not to the phone: signing in as
  another account calls `logIn`, so that account starts without Plus and without the store's trial
  (one per Apple ID). What a purchase or restore by the second account does depends on
  RevenueCat's **Restore behavior** (Project settings → General). The app assumes **Transfer to
  new App User ID**: the subscription moves to the account that restored, the webhook's `TRANSFER`
  reads both ids and the first account loses Plus. With "Keep with original App User ID" (or
  "Transfer if there are no active subscriptions" while one is active) RevenueCat refuses with
  error `7`, and the app shows the "belongs to another account" message. Top-ups are one-time
  purchases credited to the account that bought them and never move.
- Required next to every purchase button (`StoreFinePrint`, guideline 3.1.2): how it renews and
  where to cancel, links to the Terms and the Privacy Policy, and **Restore purchases**.
- A store subscription is managed in the store: "Manage in the App Store / Google Play" opens the
  store's subscriptions page; on the web it is described, never managed. A web (Paddle)
  subscription is described in the app, never managed or linked.
- **Deleting the account** asks RevenueCat to delete the subscriber (best effort), but cannot
  cancel a store subscription: the deletion page warns while one renews.

### Google Play: not possible from Georgia (2026-12-06)

Google Play supports **developer** registration in Georgia but not **merchant** registration
(Play Console Help, "Supported locations for developer and merchant registration"), so the
Android app, published by the Georgian IE, cannot sell anything through Play billing, and Google's
payments policy forbids pointing to the web purchase from inside it. The Android app therefore sells
nothing (no `REVENUECAT_GOOGLE_KEY`) and offers no free week (`trialOffered` is false in an app
that cannot sell: the server refuses the week without a card while Paddle is set up). Plus bought
on the web works in it. The way out is a company in a supported country holding a new Play
developer account, with the app transferred to it (DECISIONS 2026-12-06).

### Setting it up (owner)

1. **App Store Connect** (needs the Paid Apps Agreement with bank and tax details: Business):
   Monetization → Subscriptions → a group "LifePortal Plus" with two auto-renewable subscriptions,
   `plus_monthly` (1 month) and `plus_yearly` (1 year), priced like the web (11.99 and 79.99 in
   USD/EUR; Apple fills the other countries). Each gets an **introductory offer: free, 1 week, new
   subscribers**, and a display name and description. Then the **App Store Small Business
   Program** (15% instead of 30%). App Information → **App-Specific Shared Secret** is not needed;
   Users and Access → Integrations → **In-App Purchase** key (.p8) for RevenueCat.
2. **Google Play Console**: Monetize → Subscriptions → `plus_monthly` and `plus_yearly`, each
   with an auto-renewing base plan and a **free trial offer (7 days, new customers)**. A service
   account with access to the Play Developer API for RevenueCat (its guide lists the roles), and
   Play's 15% service fee for the first $1M a year applies by default.
3. **RevenueCat** (app.revenuecat.com): a project with an App Store app (bundle id
   `one.lifeportal.app`, the In-App Purchase key) and a Play Store app (package
   `one.lifeportal.app`, the service account JSON). Products: the four store products. An
   **entitlement `plus`** with all of them. An **offering `default`** (current) with the
   `$rc_monthly` and `$rc_annual` packages. Project settings → **Integrations → Webhooks**: URL
   `https://api.lifeportal.one/api/billing/revenuecat-webhook`, an authorization header value
   (a long random string, e.g. `Bearer` and 32 random bytes), all events, production and sandbox.
   Project settings → General → **Restore behavior: Transfer to new App User ID** (see "One Apple
   ID, two accounts" above).
4. **Render**: `REVENUECAT_SECRET_KEY` (API keys → a secret key, v1), `REVENUECAT_WEBHOOK_AUTH`
   (the header value from step 3), `REVENUECAT_APPLE_KEY` and `REVENUECAT_GOOGLE_KEY` (the public
   `appl_…`/`goog_…` keys). The apps start selling once these are set; no new build is needed for
   that, but the build must carry the plugin (from the LP-71 build on).
5. **Test**: on TestFlight with a sandbox Apple account (Users and Access → Sandbox → Test
   Accounts) and on Play's internal track with a licence tester. Buy, cancel in the store,
   restore on a second phone, and check Menu → AI this month and the deletion warning.
6. **App Review**: the in-app purchases are submitted **with** the app version (version page →
   In-App Purchases and Subscriptions), each with a screenshot of the Plus card in the app.

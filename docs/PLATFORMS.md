# Platforms and accounts

Every outside service the app depends on: what it is, why we have it, what it costs, and where
its settings live. Keep it current: **adding or dropping a service means editing this file in the
same change** (and, if it receives personal data, the privacy policy too).

**The accounts are moving from the owner's personal Gmail to `infra@lifeportal.one`** (LP-50).
Render, Cloudflare and MongoDB Atlas (organization owner) are there since 2026-12-14; the Google Cloud
project also has an owner on the domain. Vercel is still on the Gmail until Vercel's check of the new
account clears. For any other service, this file records no move: take it to be on the Gmail. That
address is not written here, on purpose: this file is in the repository. Move the rest before anyone
else needs access, or when a company takes over. No secret, key or password belongs in this file.

Last reviewed: 2026-11-22.

## Where the app runs

| Service | What it is | Why we have it | Plan | Set up in |
|---|---|---|---|---|
| **Vercel** | Web hosting | Serves the web app at `lifeportal.one` and forwards `/api` to the server. Pages are made in Washington (`iad1`, beside the API) or Frankfurt (`fra1`), whichever is nearer the reader (LP-441): one of the two per request, so the second region costs nothing by itself | Pro, in the LifePortal team, since 2026-12-14 (LP-50; from $20 a month). Hobby before, which does not allow commercial use. The GitHub repository is private, so Vercel blocks a deploy ("Deployment was blocked") when the commit's email belongs to no GitHub account: set this repository's `user.email` to the one of the owner's GitHub account. If Vercel's GitHub app misses a push to main (it did once, LP-469), `.github/workflows/vercel-fallback.yml` calls the project's deploy hook after 4 minutes; the hook's URL is the repository secret `VERCEL_DEPLOY_HOOK` | `apps/web/vercel.json`, `.github/workflows/vercel-fallback.yml`, `docs/runbooks/web-api-proxy.md` |
| **Vercel Domains** | Domain registrar and DNS | Owns `lifeportal.one` (and `life-portal.one`, if bought, as a redirect) and holds every DNS record | About $21 a year per domain, auto-renew on | Vercel → Domains |
| **Render API** | Deploy status | The team board asks Render every two minutes which commit is building or live (spec 049). An API key pasted in Menu → Team integrations, stored encrypted | Free | `docs/modules/team.md` |
| **Render** | Server hosting | Runs the API at `api.lifeportal.one`: a CNAME in Vercel DNS to the service `life-portal-us` in Virginia (since 2026-12-14, LP-50), plan Starter `0.5c-512mb`, health check `/api/health`. The old Frankfurt service (`life-portal.onrender.com`) is suspended since 2026-12-14, not deleted, and answers 503; when it is deleted, take its addresses off Atlas's access list. The apps' live-update bundle calls `api.lifeportal.one`, and no store release was public yet (LP-437); phones that send Health weigh-ins in the background get the new address the next time the app is opened (LP-440). Account: `infra@lifeportal.one`. All server settings and keys are in its Environment page. `NODE_OPTIONS=--max-old-space-size=400` lets Node use most of the 512 MB (its default stopped at about 256 MB, where it crashed on 2026-11-23) | Instance `0.5c-512mb` (Starter, about $7 a month), which never sleeps. Builds use pipeline minutes: 500 free a month, extra bought in blocks. A build filter (Settings → Build Filters: `apps/api/**`, `libs/**`, `package.json`, `package-lock.json`, `nx.json`, `tsconfig.base.json`, `.node-version`) skips builds for web-only and docs-only pushes | `render.yaml`, `.env.example` |
| **MongoDB Atlas** | Database | Every record the app stores. Cluster0, AWS us-east-1 (since 2026-12-14; Frankfurt before). Access list: Render's outbound addresses for each region in use | Flex (up to about $30 a month, daily backups) since 2026-12-14; M0 before. Organization owner `infra@lifeportal.one` | `MONGODB_URI` on Render |
| **Cloudflare R2** | File storage | Photos and videos, and the exercise demo clips (LP-259), private, read through expiring links | Free tier | `R2_*` on Render; the bucket's CORS rule lists the web addresses (`docs/modules/posts.md`) |
| **GitHub** | Code and checks | The repository, and the checks that run on every push. `native.yml` builds the Android and iOS apps on GitHub's Linux and macOS runners (macOS minutes count ten times) (`docs/modules/native.md`). A webhook sends pushes, workflow runs and deployment statuses to the team board (spec 049) | Free | `.github/workflows`; the webhook's secret is made in Menu → Team integrations |

## Email

| Service | What it is | Why we have it | Plan | Set up in |
|---|---|---|---|---|
| **Resend** | Sends email | Password resets, address confirmation, account-deleted and review notices, from `no-reply@lifeportal.one` | Free: 3,000 a month, 100 a day | `MAIL_PROVIDER`, `RESEND_API_KEY`, `MAIL_FROM` on Render; `docs/runbooks/email.md` |
| **ImprovMX** | Receives email | Forwards anything sent to `@lifeportal.one` (`support@`, `privacy@`, `hello@`) to the owner's inbox | Free | MX and SPF records in Vercel DNS |

## Signing in and safety

| Service | What it is | Why we have it | Plan | Set up in |
|---|---|---|---|---|
| **Google Cloud Console** | OAuth client | "Continue with Google" | Free | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` on Render; `docs/runbooks/google-oauth.md` |
| **OpenAI** | Moderation endpoint | Checks photos other people can see before they are shown. One restricted key that can only call moderation | Free endpoint | `IMAGE_CHECK_PROVIDER`, `OPENAI_API_KEY` on Render; `docs/modules/moderation.md` |

## Data sources

| Service | What it is | Why we have it | Plan | Set up in |
|---|---|---|---|---|
| **National Bank of Georgia** | Public exchange rates | One rate a day for each currency, and the day a payment abroad was made. Only a date is asked for, nothing about anyone. No account | Free | `apps/api/src/fx/nbg.provider.ts` |
| **Open Food Facts** | Public food database | Food search and barcode lookups; every product it returns is kept in the world catalogue (spec 050). No account; it asks for a contact address in the request header | Free (ODbL: attribution shown) | `OFF_CONTACT_EMAIL` or `OFF_USER_AGENT` on Render |
| **Anthropic API** | AI models | The meal guess (spec 052), when the developer chooses a Claude model: one meal photo per guess, nothing else about the person. The coach's web search (LP-205) runs through it too: general queries, $10 per 1,000 searches. Sorting payments (LP-615), only after the person allows it: each shop's name, number of payments, total, first and last day and the categories they gave it, with the names of their categories and bills, and the names they gave for who or what a payment was for (people included); never a transfer, a name, a card number, a balance or a bank text. Reading receipts (LP-623), only after a yes of its own and on a tap: the photos of one receipt with the names of their categories. The Money coach (LP-592), only after Allow on its screen: balances, income, budget, debts, pots, the plan, and spending by category, by who or what it was for and by shop, with the subscriptions found; never a card number, bank text, or who a transfer was with | Pay as you go from prepaid credit (a Claude app subscription does not cover it); spend limit set in its Console | `ANTHROPIC_API_KEY` on Render. Keyless sign-in (workload identity federation: `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID`, `ANTHROPIC_WORKSPACE_ID`, with `ANTHROPIC_IDENTITY_TOKEN_FILE` added by Render) needs a Render **Pro** workspace; on Hobby the token file never appears. A key wins if both are set |
| **OpenAI API** | AI models | The photo check (spec 039) and, when chosen, the meal guess (spec 052) and the coach's web search (LP-205) | Pay as you go; ChatGPT Pro/Business plans include monthly API credits, Plus does not | `OPENAI_API_KEY` on Render (one key for both) |
| **Apple Developer Program** | iPhone app publishing | Team SV43ML6496 (individual, enrolled 2026-12-05). TestFlight and the App Store (app "LifePortal: Life in One Place", `one.lifeportal.app`); Sign in with Apple and push through one .p8 key (`APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` on Render); CI uploads with an App Store Connect API key (`APP_STORE_CONNECT_*` GitHub secrets). Apple receives the sign-in and, on account deletion, a request to end the link; its push service (APNs, LP-186) carries each iPhone notification's text and badge to the phone | $99 a year | developer.apple.com, appstoreconnect.apple.com |
| **Paddle** | Payments (merchant of record) | Sells Plus on the web as our reseller (owner, 2026-12-01): checkout overlay, customer portal, a signed webhook that turns Plus on or off; it collects and pays VAT and sales tax everywhere and pays the IE out. Receives the buyer's name, email, country and payment details as the seller; from us only the account id | 5% + 50¢ a sale; payouts by bank wire or Payoneer | `PADDLE_*` on Render; webhook `<API>/api/billing/paddle-webhook`; `docs/modules/billing.md` |
| **RevenueCat** | In-app purchases (LP-71) | Plus bought in the iPhone and Android apps: its SDK in the app runs StoreKit and Google Play Billing, checks the stores' receipts and keeps the subscription. The app identifies the person by the account id only; RevenueCat also receives the purchase records, storefront and the phone's model, system and app version. The server re-reads a person's subscriber (`GET /v1/subscribers/:id`, secret key) on each webhook and after a purchase, and deletes it when the account is deleted. Apple and Google take the payment and their cut (15% under their small-business programmes) | Free up to $2,500 a month of tracked revenue, then 1% | `REVENUECAT_SECRET_KEY`, `REVENUECAT_WEBHOOK_AUTH`, `REVENUECAT_APPLE_KEY`, `REVENUECAT_GOOGLE_KEY` (and optional `REVENUECAT_ENTITLEMENT`) on Render; products in App Store Connect and Play Console |
| **Stripe** | Payments (off) | Plus on the web (LP-69): Checkout takes the card, the customer portal manages it, a signed webhook tells the server when Plus starts or ends. Receives the person's email, name and the account id (as metadata), never anything they log. Not live until its keys are set: the business is moving to a US company (Stripe Atlas) first | 2.9% + 30¢ a card payment (more for some cards); Stripe Tax 0.5% where used | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PLUS_USD`/`_EUR`, `STRIPE_AUTOMATIC_TAX` on Render; webhook `<API>/api/billing/stripe-webhook` |
| **Trybe** | Creator marketing (LP-287, spec 062) | Pays creators a commission on the Plus subscriptions of the people their links bring (the rate is set in the Trybe program; Trybe pays the creators). Two parts: a pixel served from our own `track.lifeportal.one` (CNAME to `proxy.jointrybe.com`, in Vercel DNS), loaded only with marketing consent on the public pages, signed out, never in the apps: it records a random visitor ID tied to the creator link (`trybe=<id>`) and reports to `prod-trybe-platform-6mi3j.ondigitalocean.app`. And the Orders API (`jointrybe.com/attribution/v1`), called from the server: for accounts that came with a visitor ID, for 12 months from the first Plus payment, the amount, currency and time of each payment and refund with that ID. Never a name, email, account id or health data | Free to the brand; creators are paid their commission through Trybe | `NEXT_PUBLIC_TRYBE_PIXEL_CODE`, `NEXT_PUBLIC_TRYBE_STORE_ID` (public; defaults in `apps/web/src/lib/trybe.ts`); `TRYBE_ORDERS_API_KEY` on Render (secret); Trybe → Integrations; `docs/modules/billing.md`. LP-279: the read-only Brand API (`api.jointrybe.com/v1`), called from the server for Menu → Creators: approved creators' Trybe earnings, conversions, GMV and submissions; LP-331: List submissions (`/submissions`), to name the creator behind each link code for the Manual Bonus list; nothing is sent; `TRYBE_BRAND_API_KEY` on Render (secret, Trybe → Integrations → API access); `docs/modules/creators.md` |
| **USDA FoodData Central** | US government food database | The world catalogue's basic foods, imported once by the developer (spec 050). Its US packaged foods (LP-528) are downloaded by the GitHub job `us-foods.yml`, and the server loads the resulting list from this repository's `us-foods` release. Receives nothing about anyone | Free, public domain; 1,000 requests an hour with a key | `USDA_API_KEY` on Render (free from api.data.gov); without it the demo key is used |
| **Wikimedia Commons** | Free photo library | Photos of the everyday foods (LP-261): chosen files ship with the API as 640 px copies, so nothing is fetched at run time; phones never load from Wikimedia. Receives nothing about anyone | Free; public domain, CC0, CC BY or CC BY-SA, the credit shown beside the food | None |
| **Finnhub** | Share prices | Daily quotes for the owner's money modules | Free, 60 calls a minute | `FINNHUB_API_KEY` on Render |

## Working tools

| Service | What it is | Why we have it |
|---|---|---|
| **Claude** (Anthropic) | AI assistant | Builds the app (Claude Code), and connects to it as an assistant through the app's connector (`docs/modules/mcp.md`) |
| **Apple Shortcuts** | On the owner's iPhone | Sends bank messages, and Wallet's notifications through the iPhone app's Log payment action (LP-570), to the app (spending). No account of ours; set up per phone. Apple Health no longer goes through a Shortcut: the iPhone app reads HealthKit itself (LP-132, `docs/APPLE_HEALTH_SETUP.md`) |

## No account, but worth knowing

- **Push notifications** go through Apple's and Google's push services with a key pair we made
  ourselves (`VAPID_*` on Render). Changing the pair signs every device out of notifications.
- **No keep-awake job any more.** A paid Render instance never sleeps (since 2026-12-14); the pinger
  that kept the free plan awake was switched off.

## Not yet, but expected

| Service | For | When |
|---|---|---|
| Microsoft PhotoDNA Cloud Service (LP-262; account `pdna_account@`, free for qualified services) | Matching photos others can see with known child sexual abuse material. Receives only PhotoDNA Edge Hashes made on our server, never a photo or anything about the person. `PHOTODNA_KEY` on Render; the Edge Hash SDK (`photoDnaEdgeHashS.js`, licensed, never in this repository nor shown to an AI assistant) is a Render Secret File, `PHOTODNA_SDK=/etc/secrets` | Approved 2026-12-07; on once the Secret File is in |
| Google Cloud project `lifeportal-play` | A service account that puts new Android builds on Play's Internal testing; GitHub signs in as it with no key (Workload Identity Federation; `PLAY_WIF_PROVIDER`, `PLAY_SERVICE_ACCOUNT` as repository variables) | With the native apps (LP-145) |
| Firebase Crashlytics | Crash reports from the Android app (LP-189): the failing code, phone model, Android and app version, a random installation id. Never an account, user id or custom key. Same Firebase project as messaging; reports in the Firebase console → Crashlytics, kept 90 days. Free | With the native apps |
| Firebase (Cloud Messaging) | The Android app's notifications (LP-134). The API sends through FCM's HTTP v1 API as a service account (`FCM_SERVICE_ACCOUNT_JSON` on Render); the app carries `google-services.json`. Google receives each notification's text and the phone's token, nothing else. Free | With the native apps; `docs/runbooks/android-push.md` |
| Google Play Console | Publishing the Android app. Organisation account, $25 once (no 12-tester closed test needed); live on Play as one.lifeportal.app, linked from /join through `NEXT_PUBLIC_PLAY_STORE_URL` on Vercel (LP-342) | With the native apps (LP-145) |
| Zoho Mail or Google Workspace | Replying *from* `support@lifeportal.one` | When forwarding is not enough |
| EUIPO and Sakpatenti | Registering the trademark | Once the app shows its worth |
| A video service (Mux or Cloudflare Stream) | Video that plays everywhere | Roadmap step 15 |

## If the owner's Gmail is lost

Every service still on it would be locked with it: Vercel, and so the domain and its DNS, and the
others not moved yet (see the top). `infra@lifeportal.one` depends on that DNS too, so losing Vercel
can cut off mail to it. Until those accounts move to a domain address: keep
two-step sign-in on that Gmail, keep its recovery codes somewhere safe, and add a second owner or
recovery contact wherever a service offers one (Vercel, Render, Atlas, Cloudflare and GitHub do).

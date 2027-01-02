# Roadmap

Where Life Portal is, where it is going, and in what order. Updated 2026-11-28. The admin sees this roadmap in the app (Menu → Roadmap); its content lives in
`apps/api/src/roadmap/roadmap.data.ts`, which must change with this file. Product
direction comes from the owner; the order and the architecture tiers are recommendations agreed
in conversation, not commitments. Costs are rough late-2026 list prices, order of magnitude only.

**The direction in one line:** a private-by-default life dashboard that grows into a
Strava-like social app for food, training and sports, where calories eaten and burned live on
the same day. The core stays free; AI is the paid part.

## Where we are (built and live)

| Area | What exists | Specs |
|---|---|---|
| **Money** | One screen for what there is to spend, save, invest and owe; savings pots, a payday plan that ticks itself off, the future, a money coach (spec 065); Loans with payoff scenarios, bills and salary, items to sell, shares and the ESPP plan, spending from bank messages, sorted into categories by AI, with who or what each was for and the subscriptions found (spec 066), receipts read into products (spec 067), shares friends pay back (spec 068), multi-currency with daily FX history | 002 |
| **Work and life** | EPAM boards, side projects, personal plans, a wishlist friends can reserve gifts from (internal accounts only, LP-457) | — |
| **Food** | Nutrition tracking, food profile and activity targets with a target weight, Apple Health sync with resumable batches, AI assistant connectors (MCP with OAuth: ChatGPT, Claude), brands with logos (public and own) and brand filters, logging several foods for several meals in one go, suggestions from recent meals, collapsible meals. Recipes with a method, servings, portions and one row per recipe in the day. Meal plans (days, "or" options, lines at several meals) with rules (amounts, per kg of weight or target weight, shares; on totals or on each food), followed several at a time: their daily rules become the targets everywhere, planned food sits in each meal, the diary is matched to them, past days too. Programmes (a meal plan and a training plan) followed in one tap | 001, 004, 010, 011, 042–044 |
| **Training** | Exercise catalogue and logging, ready-made and own plans, the workout flow (rest, supersets, pinned bar; an exercise's rows are its plan), levels, strength ranks, monthly tournaments, sharing and copying workouts, plans and exercises | 020, 023–025, 036 |
| **Social** | Friends, shared widgets, shared daily diary, posts (text, photos, 30 s camera video, food, training, or food and training together) with likes, comments with one level of replies (deep links to a comment) and Share, For You with real people first and unseen posts first, Following, endless scrolling, pages (spec 040), a camera-first new post page, a Share sheet with chats, reposts and app buttons, Story share images and public link previews, Home feed, link-only posts (sent to particular people, on no wall), portals at `/@username` with widgets on a grid that open like folders | 006–009, 014–017, 046 |
| **Assistants** | Assistants that run pages marked as run with AI, with the person's consent: everything a page can do in the app (library, posts with photos and drafts, reading feeds, reactions, replies, follows, messages, notifications, moderation), actions scheduled to the minute, caps per person, a 90-day activity log, an overview of all pages; a playbook and five worker instructions for 100 pages | 041 |
| **Offline** | Training, food and social writes work with no connection and sync later; conflicts are shown, never merged silently; sync health counters for the admin | 027–035 |
| **Look and feel** | Colour themes as data with an admin page (v0 and Crisp), glass surfaces, a floating tab bar that shrinks on scroll, resizable Home widgets, the Food page redesign | 037 |
| **Platform** | Onboarding and setup, feature flags per cohort and user, installable PWA, push notifications with Activity and icon badge, direct messages, tabs that stay alive with swipe navigation, CI running the checks on every push, its own address (`lifeportal.one`) with email sending, password reset and email verification, an error log, download-your-data and account deletion (038), photo moderation with a review queue and account suspension (039; the automatic check waits for its key) | 003, 005, 012, 013 |

**Infrastructure is the soft-launch step of Tier 0** (since 2026-12-14, LP-50; about $40–70/month):
Vercel Pro, Render Starter in Virginia and MongoDB Atlas Flex in AWS us-east-1, at
`api.lifeportal.one`.

**How the last weeks went:** almost all work since 2026-11-11 was polish and sub-features that
this list did not name (offline, themes, brands, widgets, sharing), in line with "the focus
until then is polish". Of the numbered steps below, only Training moved.

**2026-11-22:** the app got its own address and email, and the two things that stood between
it and open registration were built: leaving with your data (038) and photo moderation (039).
Terms, a privacy policy and community rules followed the same day. What remains before the
invite code goes is the owner's: a test on a phone with a second
account. The photo check is switched on and a lawyer has read the documents.

**Registration opened 2026-11-22.** Since LP-48 (2026-12-02) sign-up finishes with a code emailed
to the address and answers the same for a registered one, so it no longer reveals who has an
account. What a stranger meets now is the next concern: with no
friends and For You still off, their Home feed is empty. Pages (the app's own, with content)
and switching For You on are what fix that.

**2026-11-23: pages, assistants and plans.** Pages went into use (the owner runs them, several
with AI); assistants can now do everything a page can (spec 041); and plans became the centre of
Food: meal plans of days and of rules, followed several at a time, with their rules as targets
everywhere and their food inside each meal, programmes followed in one tap, and recipes logged in
portions (specs 042–044). CI now runs the API against a real database on every push. The plan for
day one is content: 100 AI pages by 1 January (`docs/playbooks/pages-assistant.md`). The biggest
gap a stranger meets is now in Food: there is no general food database, only their own foods,
public foods and barcodes.

**Next, in order (recommended 2026-11-23):** check on a phone what was built this week; start
the five page workers; a world food database; a barcode scanner; the AI meal guess; groups and challenges (with
"keep to this plan for 30 days"); what a plan's creator sees; your portal; paid hosting on
1 January.

### Known gaps to close before a public launch

No public launch is planned soon. These are a gate for the day launch is scheduled. The first
three have moved into the numbered steps, because friends already use the app.

- ~~**Account deletion and data export.**~~ Done 2026-11-22 (spec 038, `docs/modules/account.md`):
  Menu → Your data and account.
- **Terms, privacy policy and community rules:** written 2026-11-22 as pages in the app
  (`/terms`, `/privacy`, `/rules`), with an explicit tick for health information at sign-up.
  The operator is named as the owner's individual-entrepreneur registration
  (`apps/web/src/lib/brand.ts`); change it when a company takes over. A lawyer read the three pages on
  2026-11-22; have them read again before payments or a company change.
- **Screen tests are few.** CI runs `npm run check`, the integration tests (the real API against
  a real Mongo) and, since 2026-11-23, screen tests (`e2e/`, Playwright at phone size, with
  screenshots kept as an artifact) of sign-in, food, recipes, plans, training, posts and pages.
  Most screens are still checked by hand; `apps/api-e2e` is the unused generated stub.
- **No general food database:** see step 10a.
- **Real-device checks** of push, messages and swiping on an iPhone.
- **Tier 0 limits:** Atlas Flex has 5 GB and shared processors; Render Starter is one 0.5 CPU,
  512 MB instance. Many routes still make dozens of queries each (LP-325), which matters more than
  either.
- **Image moderation:** built 2026-11-22 (spec 039, `docs/modules/moderation.md`): photos others
  can see are checked before they are shown, reports hide a post, the owner reviews and can
  suspend an account. **Owner's steps:** set `IMAGE_CHECK_PROVIDER` and `OPENAI_API_KEY` on the
  API host (done 2026-11-22: the check is on), and decide on a service that matches known
  child-abuse images, which this check does not do. `forYou` stays off for production until
  the check is switched on.
- **Camera video plays only where the recording browser's codec does** (no transcoding yet).
- **The money modules are built for one person** (the seeded loan, ESPP plan and EPAM boards).
  Decide whether they stay owner-only behind a flag or become a product for everyone, before
  strangers see them.
- **Brand logos** are other companies' trademarks, uploaded by the admin. Check their use with
  an adviser before the app is commercial.

### Open decisions

- **Should a shared link open without an account?** Today every post needs sign-in, link-only
  ones included. A public page would make sharing to WhatsApp useful to people who have not
  joined, and is a deliberate privacy step.
- **AI meal photos or more polish first?** The AI step is the main paid feature and has not been
  started.
- **Money modules:** owner-only for good, or a product.
- **The name and its trademark.** "Life Portal" is kept (see DECISIONS, 2026-11-22). To do: file
  in the EU and Georgia once the app shows its worth, and get a specialist's view before
  marketing in the US, where two unrelated companies hold or have applied for the name.
- ~~**When does the invite code go?**~~ Gone 2026-11-22: registration is open to anyone, after
  the owner tested sign-up, reports, removal, suspension, export and deletion on a phone. Setting
  `REGISTRATION_INVITE_CODE` again closes it.
- ~~**Where does the AI mark show?**~~ Beside the page's name wherever it appears ("Page · AI").
- **What does a plan's creator see?** How many follow a plan is useful and harmless; how closely
  each follower keeps to it is health information about that person. Totals only, or nothing.
- **When do pages switch on for everyone?** After a phone check, the Georgian legal copy, and the
  open concerns in `specs/040-pages/tasks.md`.
- **What may a promoted post target?** The business model rules out ads targeted on health data,
  and in this app almost everything a person does is health data. Promotion would have to work
  from language, country and what a person chose to follow, not from their diary.

## Where we want to be (next, in order)

1. ~~**Photos in posts.**~~ Done in 014: R2 with signed links, EXIF stripped on the phone,
   plus 30-second camera video and text-only posts.
2. ~~**Safety net for the people already using it.**~~ Done and switched on (2026-11-22).
   - **Done:** password reset by email, email verification, sign-in rate limits, a security log,
     per-device sessions and Continue with Google (#27, #28, 2026-11-15); an error log for the
     admin, on the server and on people's pages (2026-11-22, `docs/modules/errors.md`).
   - **Switched on 2026-11-22:** the app has its own address, `https://lifeportal.one`. Email is
     sent through Resend from that domain, so password reset and email verification work in
     production (checked on the live address); mail to the domain is forwarded by ImprovMX.
   - **Ready for strangers (2026-11-22):** people can download their data and delete their
     account (038); photos others can see are checked before they are shown, reports hide a
     post, and the owner has a review queue and can suspend an account (039). The photo check is
     switched on, and terms, privacy policy and rules are written and read by a lawyer. What is
     left is the owner's test on a phone with a second account.
3. **Numbers: know how the app is used.** Asked for 2026-11-22, the day registration opened.
   Nothing measures use today beyond the For You measurement (off), sync health and the error
   log, so there is no way to tell whether a change helped.
   - ~~**First, from what is already stored.**~~ Done 2026-11-22 (Menu → Numbers,
     `docs/modules/usage.md`): accounts, new accounts, people active today and over 7 and 30
     days, how many new accounts did anything, who came back after 1, 7 and 30 days, and how
     many logged food, trained, weighed in, posted or engaged, with a table per day. Computed
     on read; totals only.
   - ~~**Then where sign-up loses people and where visitors come from.**~~ Done 2026-12-06
     (LP-45): our own counter for the public pages, no cookie and no person
     (`site_counts_daily`), and the sign-up funnel, in Menu → Numbers. An outside tool (Plausible,
     Umami) would still be a decision for the privacy page.
   - **Never:** a per-person history of what someone looked at, health information in
     analytics, or third-party trackers with cookies, with one exception the owner made on
     2026-12-08: Trybe's creator-attribution pixel on the public website pages only, only after
     cookie consent (LP-290 built the consent, LP-287 adds the pixel), never in the apps.
4. ~~**Switch on what is built.**~~ Done 2026-11-22: the owner switched every feature on for
   everyone, except the money, shares, debts, items to sell, personal plans and projects modules,
   which stay the owner's own.
5. **Your portal. Built 2026-11-26/27 (spec 046).** Done: the Portal tab and `/@username`,
   open without an account (public widgets and the two newest public posts, then a popup to
   join); widgets on an iOS-like grid of squares (1–4 wide and tall), arranged for the portal
   alone, in Home's look and read only; Food (today, the week, the diary in Food's own look) and
   Training (workouts, records, level, ranks, never body weight), each part behind its own
   switch; a widget opens like an iOS folder into the module's own screens; charts read by
   touch; a wallpaper behind the portal, ten presets or an own photo (spec 048, 2026-11-28). **Later:** one "Who sees my portal" screen (Privacy and sharing does the job today);
   labels for imported (Apple Health) versus typed-in figures, once more can be imported (a
   workout cannot be yet); money one module at a time, covered by the terms rather than a
   warning; pages' portals; collections. Was: make "portal" a real thing in
   the app, so "check my portal" is literally true (decided 2026-11-22; it is what the name
   promises). A person's profile becomes their
   portal: the same widgets and modules they see themselves, shown to others as far as they
   choose.
   - **One page for a life:** food and training today; later whatever else the person tracks.
     A friend who opens it finds how that person eats and trains, not only their posts.
   - **The person decides, per module:** private, friends or public. Private stays the default
     for everything. Sharing by module exists since 006 (`moduleVisibility`, shared widgets and
     the shared diary); this step turns it into the centre of the profile and names it.
   - **Money is the person's choice too,** later. No in-app warning (owner, 2026-11-26): the
     terms will say what sharing money means.
   - **Self-declared, and shown as such.** What a portal says is what its owner entered. Nothing
     is presented as checked unless it was (imported data, such as Apple Health's, is the one
     "verified" kind).
   - **The words follow:** "Profile" becomes "Portal" in the tab bar, the menu, sharing and
     links, and a portal has an address a person can send.
6. **Pages.** An account that is not a person: a page that one or more people manage, which
   publishes content and nothing else. Decided 2026-11-20; spec 040. **In use since
   2026-11-23** (the owner's pages, several run with AI): libraries (foods, recipes, meal plans,
   programmes, training), pages following people. **Done 2026-11-26 (spec 045):** the "By a
   person" mark, pages in Search, notifications per page (always or only while acting, and they
   now actually arrive), insights with views, a pinned post, co-managers. Still to build:
   collections (wanted, not yet designed) and verified businesses, later. **Paused 2026-11-26
   after spec 045.** Pages is an ongoing area, not a finished item: it will be picked up again in
   rounds once the owner defines areas of work.
   - **Built 2026-11-22, behind the `pages` switch (owner and internal group):** create a page
     and act as it; Follow and the Following feed; pages to follow; messages with pages;
     notifications to a page's manager; a page can block; the "run with AI" and official marks;
     Menu → People for the owner (page limit per person, suspend, official); terms, privacy
     policy and rules mention pages.
   - **Before the switch goes on for everyone:** a check on a real phone, the Georgian copy of
     the legal pages brought in line, and the open concerns at the end of
     `specs/040-pages/tasks.md` decided (all but per-identity offline stores are now closed). The
     Georgian legal copy is on hold by the owner's choice (2026-11-26).
   - **Content only.** A page cannot log food, workouts or weight, and stays out of ranks,
     tournaments, leaderboards and friend suggestions. It is not a person.
   - **The app's own pages come first** (kitchen, training, challenges), managed by the owner:
     meal ideas that can be saved, plans that can be copied, a weekly challenge. They are what a
     new person sees instead of an empty feed. Three to five, one or two posts a day each.
   - **A page can be marked as AI-managed** by whoever runs it. On such a page, something a
     human did is marked as human.
   - **Never fake people.** No invented meals "eaten today", no invented records. Undisclosed
     bot accounts deceive the people the app is for, are noticed quickly in a small network, and
     can fall under consumer-protection rules on fake engagement. Pages are always shown as
     pages, and as run with AI when they are. Pages of one person may follow, like, comment on
     and message each other, by hand or through an assistant (owner's decision, 2026-11-23):
     each such action carries the page mark, so nothing is presented as a person.
   - **Later uses of the same thing:** restaurants with verified menus, gyms and brands with
     challenges, coaches with plans (see the business model).
7. ~~**Assistant tools for pages, training and challenges.**~~ Done 2026-11-23 for pages (spec 041,
   `docs/modules/mcp.md`): an assistant can do everything a page can, schedule to the minute,
   upload photos, within caps, with a 90-day log. Challenges get tools when they exist. Open: a
   post's photos cannot be changed after it exists; photo upload not yet proven with ChatGPT.
   **7a. Content for day one: 100 pages by 1 January**, five ChatGPT workers
   (`docs/playbooks/workers/`), real people first in For You. Next: one worker run end to end,
   then all five. Was: the connector (MCP) handled food
   only. Add tools to act as a page: read the public and friends feeds, create a post, comment,
   react. Then the same for training, and for challenges once they exist. A tool acts as one
   named page, never as the person behind it, and what it did is visible in the page's history.
   This is what lets a scheduled job run an AI-managed page; its drafts are approved by the
   owner at first.
8. **AI meal guess from a photo (built, specs 052 and 053).** The Food
   camera's shutter. The model names the foods and amounts; the person's foods and the world
   database supply the numbers, and the model's own only where nothing matches, labelled. Anthropic
   and OpenAI behind one switch (Menu → Meal guess), compared on the same photo with each call's
   cost. Tiers (spec 053): Free 3 photos a month on the strong model, Plus every meal, an opt-in
   free week; the developer sets models and allowances per tier in Menu → AI settings. Label
   reading from a photo, and the AI coach in Messages (spec 054): answers from the diary with
   tools, proposes cards the person taps to log, remembers facts they can delete. Since then
   (LP-119–121, 197–199): it reads training and proposes and changes training plans, meal plans
   and their rules, on every tier. Next: a weekly look-back that adjusts plans (LP-123, Plus).
9. **Groups and challenges.** Streaks, protein-target days, logging streaks, staying within
   calories. A challenge sees only a computed score, never the diary. Group chat reuses the
   messages module (conversations already have a members shape). Ahead of search (2026-11-20):
   a small group of friends will use a challenge before it needs search. Groups are people's own
   and a page never joins one; challenges can be started by people and by pages, AI pages
   included (with assistant tools in the same change), and an AI page hosts but never takes part
   or posts a score (2026-11-23).
10. ~~**Plans.**~~ Done 2026-11-23 (specs 042–044, `docs/modules/nutrition.md`,
   `docs/modules/programmes.md`): meal plans of days and of rules, "or" options, rules on totals
   and on each food, following several, their rules as targets everywhere, conflicts warned,
   adherence matched from the diary, programmes followed in one tap, recipes in portions.
   **Next for plans:** what a creator sees (see the open decision), logging from a plan offline,
   a plan's updates reaching people who follow a copy, paid plans with payments (step 13).
   **10a. A world food database (built, spec 050).** One shared catalogue searched under the
   person's own foods: USDA FoodData Central's basic foods imported once, and every Open Food
   Facts product anyone searches or scans kept, so it grows with use. Tapping one makes it the
   person's food. Past a threshold of people, a paid database for wider coverage.
   **10b. A barcode scanner and the Food camera (built, spec 051).** The centre button opens the
   Food camera (Post is its other mode, remembered per device). A barcode is read on its own, on
   the device, and looked up in the person's foods, then the world database, then Open Food
   Facts; one nobody has offers to make the food with the code kept. The shutter is for the AI
   meal guess (step 8).
11. **The desktop version.** The app is designed for a phone and merely works on a wide screen.
    Making it good there is a long piece of work, done in parts (asked for 2026-11-22):
    - **Navigation in the header** instead of the bottom tabs, which belong to a thumb.
    - **A search bar in the header,** once search exists (the next step).
    - **Side columns** beside the feed and the modules: things worth seeing at a glance (today's
      numbers, friends, suggestions), and later a place for clearly labelled, controlled
      promotion (see payments and promoted posts).
    - **Layouts that use the width:** the Food day, a workout, a post and its comments side by
      side, tables where a phone has cards, hover and keyboard where a phone has long-press.
    - **Unchanged on a phone.** Nothing here may make the phone version worse; the wide layout is
      an addition, switched by width.
12. **Explore and search built around food.** Filter posts by macros ("600 kcal dinners, 40g+
   protein"). Diet tags (vegan, keto, high-protein) are computed from the facts, never stored
   by hand (the first six, high-protein to high-fibre, exist since #8: `postTopics()`). Image
   moderation exists since 039; matching known abuse images is still open. **Done (LP-38):**
   Explore on the Search tab, public posts as a grid of tiles (photo, a food's numbers, a plan's
   shape, a quote), and people and pages as rows; posts found by words (title, caption, food and
   exercise names) and filtered by type, diet tag, kcal and protein. Matching known abuse images
   remains.
13. **Payments, promoted posts and paid plans.** Anyone can pay to promote a post, or give a
    budget to several posts and let the system decide where it goes, the way the large networks
    do. It needs payments, a "Sponsored" label, a review of what is promoted, and enough people
    for promotion to mean anything; it can be built before launch and switched on later. Paid
    plans and the creator commission use the same payments.
14. **Training and sports, the rest.** Stored as events; personal records, distance and ranks
    are computed on read. Leaderboards are opt-in and friends- or group-only by default. Imported
    workouts count as "verified", manual ones as "self-reported".
    - **Done:** catalogue and logging (020), plans (023), the training UI and workout flow
      (024, 025), levels (#5a).
    - **Built, off for production** (step 4 turns them on): strength ranks (#5b, 287 exercises in
      frozen standards `v1`, personal and against fixed standards, never other members' data);
      monthly tournaments (#12, see `docs/modules/tournaments.md`); sharing and copying workouts,
      plans and exercises (036).
    - **Still to come:** friend leaderboards. GPS tracks need the native app (step 16).
    - **Later, not built:** ranks and levels may become a modest credibility signal for creators'
      training content in For You, with relevance and quality staying primary, no suppression of
      beginners, imported workouts weighted over self-reported ones, and resistance to gamed logs.
15. **Video through a service.** 014 records 30-second clips in the app and stores them as-is.
    Next: transcoding through Mux or Cloudflare Stream so every clip plays everywhere, library
    videos and 60 seconds. No reels scroller until people make video on their own.
16. **Native apps.** Wrap the web app with Capacitor and add HealthKit and background location.
    Started 2026-12-02: the Capacitor shell opens the live web app (LP-70, `docs/modules/native.md`);
    the plan and its order are LP-44 on the team board.
    Background GPS (skiing, rides) is the one thing a PWA cannot do. It would also drop the
    "from Life Portal" line iOS adds to every web app's notification.
17. **Post views and who liked a post.** Low priority (asked 2026-11-26). A view count on your own
    posts, and a list of who liked a post. Comment likes are done (counts only, nobody listed).
    The work is the privacy rules before any code: who may see the list on someone else's post
    (friends only? not across a block? never for a private profile?), whether a person can hide
    their own likes, what a page's managers see, and that a view is counted without storing who
    viewed. Settle these in a spec first.

Also wanted, unscheduled: more themes, real refraction for the glass (tried 2026-11-18: it works
in Safari only for small elements and looked poor; shelved), quote reposts (a repost with your
own text), a native Instagram Stories sticker with a link back (needs the Capacitor app), recipes
(done: spec 042), message requests from non-friends, reactions, typing
indicators, stories (the inbox's friend row is ready for rings).

## Architecture by tier

### Tier 0: now, under ~1k users, about $40–70/month

Provider-by-provider costs, free tiers and the one-cloud-vs-mix question: `docs/hosting-cost-comparison.md`.

Vercel Pro, Render Starter, Atlas Flex (the soft-launch step, taken 2026-12-14, LP-50), and
Cloudflare R2's free tier (10 GB, free downloads) for photos. Before that: free plans, about $0.

### Tier 1: 10k–100k active users, about $400–1,500/month before AI

| Piece | Choice | Rough cost |
|---|---|---|
| Web | Vercel Pro | $20–150 |
| API | 2–6 stateless NestJS instances behind a load balancer | $100–300 |
| Realtime | Socket.IO in Nest with Redis fan-out; the messages `sync` payload stays the contract | included |
| Redis | Cache, rate limits, fan-out, BullMQ queues | $20–100 |
| Workers | BullMQ: image resizing, notifications, feed building, search indexing, Finnhub/FX jobs | $25–100 |
| Database | Atlas M10 → M30 | $60–400 |
| Search | Atlas Search | included or small |
| Media | R2 + CDN + image resizing (R2 because downloads are free) | $20–100 |
| Email, errors, logs | Resend or Postmark, Sentry, Better Stack | $50–100 |

AI photo logging is the biggest variable: about 1–2 cents a photo, so 10k photos a day is about
$3–6k a month. Rate-limit it or keep it in the paid plan.

### Tier 2: millions of users, about $15k–80k/month (much of the range is video)

- Containers on one cloud, in the same region as Atlas. Separate services: core API, feed,
  chat gateway, media, ingest. The module-per-widget structure already splits this way.
- An event stream (Mongo change streams or an outbox, into Kafka/MSK or SQS/EventBridge) that
  search, feeds, notifications and analytics consume.
- Mongo sharded by `userId`; messages sharded by conversation.
- Feeds precomputed in Redis on write, built on read for very popular accounts.
- Dedicated search nodes or OpenSearch, plus vector search for "meals like this one".
- A separate analytics warehouse (ClickHouse or BigQuery).
- WAF, KMS-managed keys, field-level encryption for health data, and a data-residency decision.

**No SQL database at any tier.** Stripe is the record for billing and the warehouse handles
analytics.

### Decisions that keep the next tier cheap

- Images go browser → bucket via pre-signed URLs.
- Add Redis and BullMQ early (Upstash has a free tier), so background work has a home.
- Keep the API stateless.
- Give each new social write a domain event, so search and notifications can listen later.

## Business model

Free core: tracking, social, messages and connectors stay free. Paid:

0. **How people pay** (owner, 2026-11-30; LP-67; updated 2026-12-04, LP-127): Paddle on the web
   (live; the Stripe code is kept, off), tiers Trial / Free / Plus for now, then the native apps
   (Capacitor) with in-app purchase through RevenueCat once the Apple account exists. Order: AI
   tasks → entitlements → web payments → native apps.
1. **Plus, then Pro** (owner, 2026-11-29; LP-53). AI is priced by a **monthly AI allowance in
   money**, not by model: every meal guess and chat message deducts its measured cost, and past the
   allowance the cheap model takes over instead of stopping. **Free**: a taste of AI, the coach's
   plan suggestions included (they moved from Pro to every tier, 2026-12-04). **Plus**, $11.99 a
   month or $79.99 a year, tax included (LP-91): photos for every meal, daily coaching, memory,
   progress photos, ten pages. **Pro**, added only once people ask: the "Precise" model or a choice
   of models, weekly reviews. Sold on the web first (card fees about 3% + 30¢ against the App
   Store's 15–30%). Also: deeper trends, longer and HD video, more
   storage. Numbers are estimates until the model test (LP-37) gives measured costs.
2. **Company wellness:** per-seat team challenges.
3. **Sponsored challenges** from gyms, brands and ski resorts, labelled as sponsored.
4. **Verified restaurant menus:** restaurants pay to list dishes with checked nutrition.
5. **Coach marketplace, later:** paid programs, 10–20% commission.

**Ruled out:** ads targeted on health data, and selling data. Promoted posts (step 13) must
respect the first; see "Open decisions".

Rough numbers: at 100k monthly users infrastructure is about a cent per user; 4% paying $11.99 is
about $48k/month before tax and fees, less where people pay yearly ($79.99, about $6.67 a month).
Paddle on the web takes about 5% + 50¢ as the merchant of record; Apple takes 15–30% in a native
app, so web sign-up stays available.

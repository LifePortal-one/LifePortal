# AI: tiers, allowances, settings and economics (spec 053)

`apps/api/src/ai/` (`AiCoreModule`, exported `AiCoreService`). Every AI feature (the meal guess
today; chat and label reading next) asks this module **whether** a call may run and **on which
model**, then tells it what the call cost. Features never choose a model themselves.

## Tiers

`trial` · `free` · `plus` (`AI_TIERS`; Pro later). A person's tier is derived on read from their
`entitlements` row (`effectiveTier()` in `libs/shared/domain/src/lib/ai.ts`), never stored as a
tier:

| `entitlements` field | Meaning |
| --- | --- |
| `plusSources.<source> { active, until? }` | LP-247: Plus per source (`comp`, `creator`, `paddle`, `stripe`, `apple`, `google`); Plus is on while any is current (see "Plus from every source"). |
| `plus { source, active, until? }` | The last answer worked out from `plusSources` (older rows: the only Plus). Never decides on its own. |
| `trialStartedOn`, `trialEndsOn` | The opt-in free week. Once used, `trialAvailable` is false. |
| `trialOffersSeen`, `trialOfferSeenOn` | The gentle reminder: at most `TRIAL_REMINDERS` (3), `TRIAL_REMINDER_GAP_DAYS` (21) apart. |

Payment providers will write only through `AiCoreService.setPaidPlus()` (webhooks, LP-69/70);
nothing else turns Plus on except `comp()` and, for an approved creator, `setCreatorPlus()`
(LP-279, `docs/modules/billing.md` "Creator Plus").

## Settings (`ai_settings`, key `main`; history in `ai_settings_log`)

Developer-only (`GET/PUT /ai/admin/settings`, `@AsPerson`). Per tier (`AiTierSettings`):
`photoModel`, `photoFallbackModel`, `chatModel`, `chatFallbackModel`, `photosPerMonth`,
`photosPerDay`, `followUpsPerDay`, `chatMessagesPerDay`, `creditsPerMonth` and
`assistantReserveCredits` (spec 058, below), `maxReplyTokens`, `budgetMicros` (photos only since
spec 058), `photoEffort` and `chatEffort` (`low`/`medium`/`high`: how hard the model
thinks; settings saved before these existed read as `low`), `webSearchesPerMessage` (LP-205: 0–5
web searches the coach may run for one message; 0 = none; saved settings without it read as 3,
Free as 0), `lookupsPerAnswer` (spec 058: 1–30 tool calls the coach may make for one answer,
cards not counted; saved settings without it read as 10) and `features { mealGuess, questions,
chat, labels }`. Global: `providers.<p>
{ enabled, monthlyCapMicros }`, `trialDays`, `plusYearPriceCents { usd, eur }` (LP-91, shown to buyers), `plusPriceCents { usd, eur }` (for the economics page
only), `creditMicros` (spec 058: what one credit is worth, default 10,000 = 1¢) and `topUpPacks`
(`{ id, credits, priceCents { usd, eur }, appleProductId? }`, at most 6; a save is refused when a
pack gives more credits per dollar or euro than Plus's monthly credits, FR-015). Read through a 30-second cache, so a save applies within half a minute without a deploy.
Every save writes a readable diff (`describeChange()`, e.g. `free.photosPerMonth: 3 → 5`; `null`
reads "no limit").

**No-limit photo allowances (LP-336).** A tier's `photosPerMonth` and `photosPerDay` are a whole
number or `null`, which is no limit (0 stays "none"); `withinAllowance()` (domain) is the check.
The admin page shows an empty field as "No limit". Global `photosPerHour` (default
`PHOTOS_PER_HOUR_DEFAULT`, 10, from 1 to 1000; absent in an older save means the default) is the
hidden rate limit below; per tier `photosHiddenPerDay` (from 1 to 10,000; Plus and Free
`PHOTOS_HIDDEN_PER_DAY_DEFAULT`, 100, the trial `PHOTOS_HIDDEN_PER_DAY_TRIAL`, 50) is the hidden
daily stop. It was one global value for a few hours; a stored or sent global value fills a tier
that has none. `ai_settings.migrations` lists one-time changes applied
to the stored row at boot (`migrateSettings()`, each with a history line), and every save adds all
of them (`SETTINGS_MIGRATIONS`), so none ever overrides a value the developer saves later:
`lp336-no-photo-limits` set Plus's and the trial's two allowances to `null`
(`migratePhotoLimits()`); `lp336-assistant-reserve-300` set Plus's and the trial's
`assistantReserveCredits` to 300 where the stored value was still the old 100 (or absent), and left
any other value alone (`migrateAssistantReserve()`); `lp336-trial-quarter` set the trial's
`creditsPerMonth` 100, `assistantReserveCredits` 75, `budgetMicros` 250,000 and
`photosHiddenPerDay` 50, each only where the stored value was still a previous default (150; 300 or
100; 1,000,000; 100) or missing (`migrateTrialQuarter()`).

Defaults (`defaultAiSettings()`): Plus = photos on Sonnet (Claude Sonnet 5.6 since LP-492; or the
model chosen in the old meal-guess switch, carried over once), fallback Haiku, chat Haiku (Claude
Haiku 5.5, still the newest Haiku); photos with no monthly or daily
limit (LP-336; was 150 a month and 30 a day), a hidden stop at 100 photos a day,
30 follow-ups a day, 60 chat messages a day, 400 coach credits a month and an
assistant reserve of 300 (LP-336; was 100), replies up to 700 tokens,
3 web searches a message, $1 of AI a month. **Trial** (the free week, LP-336) = Plus with its
monthly amounts a quarter of Plus's, a week being a quarter of a month (against trial farming):
100 credits (was 150), a reserve of 75, a $0.25 photo budget, and a hidden stop at 50 photos a day;
its daily and hourly rates are Plus's. Worst case for one trial account (estimate): head coach $1 +
assistant $0.75 + photos about $0.45 + follow-ups about $0.10, about **$2.30**. Free = 3 photos a month (3 a day), 5 follow-ups, 5 chat messages, no credits (so no head coach) and
an assistant reserve of 20,
replies up to 400, no web search, 5¢ a month; same models. Each provider capped at $50 a month.

## The grant: `grant(userId, today, feature)` → `{ tier, settings, model, onStandard }`

1. Feature off for the tier → 403 `AI_NOT_IN_TIER`.
2. Daily allowance (`ai_day_counts`) or monthly allowance (`ai_usage`) used → 403
   `AI_DAY_LIMIT` / `AI_MONTH_LIMIT`, with a plain message.
3. Photo features (`photo`, `label`, `progress`; the camera, labels, progress analysis, a photo in
   the coach's chat and its `look_at_scan`/`look_at_photo` second look all grant `photo` or these)
   past `photosPerHour` in the rolling hour → **429 `AI_RATE_LIMIT`**, message
   `PHOTO_RATE_MESSAGE` ("Too many photos in a short time. Try again in a few minutes.") and
   `retryAt` (ISO time). LP-336: this is a guard, never an allowance: no screen shows the number, a
   meter or a countdown, and `GET /nutrition/meal-guess` reports it as `limitMessage` like the
   other limits. `photoRate()` (domain, pure, tested at the exact hour boundary) decides from
   `ai_photo_times`: one row per photo *read* (written by `record()`, not by a failed call or a
   status check), `{ userId, createdAt }` only, deleted by a TTL index two hours later. Two photos
   sent at the same instant can both pass; the guard is for abuse, not exact accounting.
   **The hidden daily stop** (LP-336 follow-up) is checked first: once `ai_day_counts.photos` (photos
   read on the person's `today`; failed calls are not counted) reaches `photosHiddenPerDay`, the
   same 429 `AI_RATE_LIMIT` with the same message and `retryAt` = the person's next day
   (`YYYY-MM-DD`, which starts at their own day start; `photoDayStop()`, domain). Never on the
   usage page, never a number.

   **Worst case (estimate):** with the defaults a Plus account can have at most 100 photos read a day,
   about 3,000 a month (the hourly guard alone allowed 7,200). On the owner's per-photo estimate
   (LP-336) that is about $1 on the strong model before the $1 budget is spent, then about $1.80 on
   the fallback: roughly $3 an account a month. Real use is far below.
4. Past the tier's `budgetMicros` this month, or the main model's provider off or over its cap →
   the fallback model, `onStandard: true` ("the standard reader").
5. No usable model at all → 403 `AI_OFF`.

Feature `progress` (spec 055, progress photo analysis): tier `plus` only, never `trial` or
`free` (the owner's rule: no free try), then the photo allowances; recorded as one photo. See
`docs/modules/training.md` ("Progress photos").

`record(userId, today, feature, model, usage, failed?)` is called after every call, never throws
and is not awaited by the caller's answer: it adds to `ai_usage` (photos, followUps,
chatMessages, chatTokens, cost in micros, failures, `capDays`), `ai_day_counts`, and the
person-free `ai_daily` (day × model × feature: calls, tokens, cost). A failed call costs the
person nothing. Follow-ups (answering the AI's questions) never count as photos (owner,
2026-11-30) but have their own daily bound and their cost is recorded.

## Coach credits (spec 058, phase 3)

The chat runs on credits, not tokens or the dollar budget. **Nothing is stored as a balance**
(FR-009a): `coachCredits()` (`libs/shared/domain/src/lib/coach-credits.ts`, pure, tested) derives it
on every read from

- this month's grant: the larger of `ai_usage.creditsGranted` (set with `$max` by `record()`, so a
  tier change within the month never takes credits away) and the tier's `creditsPerMonth`;
- every month's recorded chat cost (`ai_usage.chatCostMicros`, chat and summaries, both coaches),
  divided by `creditMicros`;
- the person's lots (`coach_credit_lots`).

Each month's cost is charged to the month's credits, then to the lots live that month (oldest
first), and what is left over was the assistant answering from its reserve. A lot bought during a
month only covers cost recorded after it (`startUsedMicros`, the month's cost at purchase), so
reserve answers from before a purchase never eat into it. Lots expire 12 months after purchase
(`creditLotExpiry()`); a refunded lot (`refundedOn`) keeps only what was used before the refund
(`refundedUsedMicros`, the month's cost at the refund, LP-515): later answers come out of the lots
that still count. Refunds from before that field get it at the next start (`closeRefundedLots()`).

`grant('chat')`: credits left → the head coach (unless the assistant was picked); none left → the
assistant while its reserve lasts (`headResting.until` = the 1st); neither → 403 `AI_CREDITS_OUT`
(`resetsOn`, `canBuy` on paid Plus), shown by the chat as the wall (`AiChatView.creditsOut`); on
Free the plain `AI_MONTH_LIMIT` with the Plus offer. `GET /ai/usage` → `credits: AiCredits`
(month left of grant, bought left, next expiry, the reserve as a share, `canBuy`); people never
see money or tokens. With no grant and nothing bought (Free) the card says credits come with Plus
and shows only the assistant's allowance, never a 0-of-0 meter (LP-299).
Warnings (`aiUsage`) count the month's credits only, and none while bought credits remain.
`chatTokens` is still recorded (metered tokens, spec 058 phase 1) for the developer but limits
nothing.

**Lots** (`coach_credit_lots`, owned): `userId`, `provider` (`paddle` | `apple`), `purchaseId`
(unique with provider: a purchase grants once), `packId`, `credits`, `boughtOn`, `expiresOn`,
`startUsedMicros`, `refundedOn?`, `refundedUsedMicros?`, `sandbox?`. Written only by `AiCoreService.grantLot()` /
`refundLot()`, called by billing from the providers' verified word (`docs/modules/billing.md`,
"Coach credits").

## Usage and warnings

`GET /ai/usage?today=` → `AiUsageMe`: photos used of the limit, the coach's credits (above; never
tokens, money or model names), `onStandard` (the photo budget), the plan. Shown in Menu → **AI this month**
(`/settings/ai-usage`). Warnings are notifications (`aiUsage`, a personal `remind()`), decided by
`usageWarning()` from pace, not a flat threshold: 70% used before 70% of the month has gone →
`pace`; 90% → `p90`; 100% → `p100`, each at most once a month (`ai_usage.warned`). No banners on
everyday screens.

## Plus from every source (LP-247)

`entitlements.plusSources` holds Plus per source (`comp`, `creator`, `paddle`, `stripe`, `apple`,
`google`), each `{ active, until? }` and written only by its own source: payments through
`setPaidPlus()`, the developer's gift through `comp()`, an approved creator's through
`setCreatorPlus()` (LP-279). **Plus is worked out on read** by `currentPlus()`
(domain, pure, tested): on while any source is active and not past its `until`; the source shown
is the longest-lasting (no end beats any date; ties: gift, creator, web, stores). `entitlements.plus` is
that answer stored at the last write, for reading at a glance; a row from before sources is read
through it (`plusGrants()` adds it as its source). So one source ending (a TestFlight sandbox
subscription expiring, a web refund) never ends Plus another still gives, whichever came first.
The billing side also re-checks its stored subscriptions (`reconcile()`, LP-246) for rows from
before sources.

## Plan and trial

`GET /ai/plan` → `MyPlan` (`tier`, `source`, `until`, `trialAvailable`, `trialDays`,
`offerTrialNow`). `POST /ai/plan/trial` starts the free week (400 once used); no card, nothing
renews. That is the free week only while payments are not set up: once they are, it is the start
of a subscription, taken with a card through the checkout, and this route answers 400
`TRIAL_NEEDS_CARD` (`docs/modules/billing.md`, "The free week"). A person on that week is `plus`
from the provider, not `trial`. Offered once in setup (step `plus-trial-v1`, only with Food on; "Not now" skips) and at the top
of Menu (`PlusInvite`, LP-92), which always shows what the person could take: the free week while
it is unused, the Plus offer once it is used and they are on Free, and "Keep Plus" when they
cancelled and still have time left. `offerTrialNow` and `POST /ai/plan/trial-offer-seen` (the
earlier, dismissable reminder) are no longer used by the web. The developer gives or
takes back Plus in Menu → People (`GET/PUT /ai/admin/plus/:userId`); only a gift can be taken back
there.

## Economics (developer)

`GET /ai/admin/economics?today=` (`/settings/ai-economics`): per tier people, people who used AI,
paying, estimated net revenue (`netRevenueCents()`: Stripe 2.9% + 30¢, stores 15%), photo and chat
cost, average and top-5% cost; spend per provider; quality (`ai_quality`: per model per month,
items shown / removed / amounts changed, sent by the review sheet with `POST /ai/feedback` when a
guess is logged, never the foods); and people worth a look, flagged for cost far above their
tier's average, many failures or days at a cap. Recorded costs use `MEAL_GUESS_MODELS` prices;
each provider's own bill is the truth. Cached input is priced at the cached rate (LP-126,
`aiCallCostMicros`): Anthropic's cache reads, cache writes and plain input are counted
separately; OpenAI's `cached_tokens` and `cache_write_tokens` are taken out of its
`input_tokens`. Rates are `CACHE_PRICES` per provider, with a model's own `cacheRead`/`cacheWrite`
where it differs, checked on `CACHE_PRICES_CHECKED_ON`; Anthropic's on 2026-12-25 (LP-516: a
cached read is 0.05× on the Sonnet and Opus 5.5 and 5.6, 0.1× on Haiku; it was counted at 0.1× on all). Token counts (`chatTokens`, the "chat used" share) still count every input token;
only the money changes.

## Collections (`ACCOUNT_PLAN`)

`entitlements`, `ai_usage`, `coach_credit_lots` owned (deleted with the account); `ai_day_counts` machinery;
`ai_photo_times` machinery (LP-336, two hours at most); `ai_settings`, `ai_settings_log`, `ai_daily`,
`ai_quality` hold no person.

**Accounts that reached the daily stop (LP-336).** The economics page (`GET /ai/admin/economics`,
developer only) carries `photoFlags`: from `ai_day_counts`, each day in the last 30 on which an
account had its tier's stop (`photoStopPerDay`, per tier; the tier is the one `ai_usage` holds for
that account and month, else its current one) photos read or more, newest first, with the
account's name, tier and the count (`flaggedPhotoDays()`, domain). Derived on read,
nothing stored; the stop paused their photos until the next day and nothing else is blocked. With no monthly
allowance the person's usage page shows the month's count and "No monthly or daily limit", no bar,
and photos never send a pace warning (`usedShare` counts them only against a limit).

## The AI coach (LP-54, spec 054)

`apps/api/src/ai/ai-chat.ts` (`AiChatModule`), `chat-providers.ts`. Routes under `/ai/chat`,
`@RequireModule('nutrition')`, closed to pages: `GET ?today=&before=` (30 messages a page,
memories, `enabled`/`limitMessage`, `provider`, `consented`), `POST consent { provider }`,
`POST messages { text }` → the person's message and the answer, `POST messages/:id/cards/:cardId/log`
and `/dismiss`, `DELETE memories/:id`, `DELETE` (clear the messages).

- **Running out on Free (LP-124).** `grant()`'s refusals carry the person's `tier`. On Free the
  chat's day and month limits say "or try Plus to keep talking", and the view adds `offerPlus`
  (also when Free has no chat at all); the coach then shows Menu's `PlusInvite` under the message:
  the free week while unused, else Plus. A Plus or trial person at a limit gets the plain message.

- **Collections**, all owned: `ai_chat_messages` (role, text, `cards`, `onStandard`),
  `ai_memories` (at most `AI_MEMORY_MAX` = 40, 200 characters each), `ai_chat_settings`
  (`consent.<provider>`: when the person agreed).
- **A turn**: `grant('chat')` → consent for that model's provider (403 `CONSENT_REQUIRED`
  otherwise) → the fixed instructions (cached on Anthropic) + this person's context (today, goal,
  targets, today's totals, memories with their ids) + the history window (`chatWindow()`: about
  8,000 characters, at most 24 messages, starting with the person's) → up to 5 rounds of tool
  calls → the answer. `record('chat')` with the summed tokens and cost; a failed turn stores
  nothing and costs the person nothing. Both messages are stored only after an answer.
- **Cost (spec 058, phase 1)**: on Anthropic, besides the fixed instructions, the newest user
  turn (the message or the tool results) carries a cache breakpoint each round
  (`withCacheBreakpoint()`), so the next round re-reads the conversation at the cache price.
  `chatTokens` counts **metered** tokens (`meteredTokens()` in the domain lib): plain input at 1,
  cache reads and writes at their price ratio, output at output/input price; the admin's
  "Chat tokens a month" is in those units. A tool call past the tier's `lookupsPerAnswer` is
  answered with `LOOKUP_LIMIT` (text, never an error); `propose_*` card tools are never counted.
  `record()` splits the chat's cost into `headCostMicros` (the tier's `chatModel`) and
  `assistantCostMicros` (anything else), shown per tier on the economics page.
- **Done when asked (LP-519)**: `propose_log`, `propose_food` (with an amount), `propose_weigh_in` and
  `propose_meal_change` take `decided`. True (they told the coach to, said they ate it, or corrected
  it; a guessed amount included) stores the card with `direct`, and `doDecided()` carries it out right
  after the answer is saved, through the same claim and writes as a tap. A failure leaves the card
  `proposed` and adds a line to the answer. False (still considering, or the coach's own idea), the
  weekly look-back and every other card wait for a tap. `POST messages/:id/cards/:cardId/undo` works on
  `direct` cards only and once: it removes the entries (and the food made for them), puts back the old
  weight or amount, or re-inserts a deleted meal from the card's `before` copy (frozen facts and id
  included, never sent to the browser); 409 when the person changed it since. The card becomes
  `dismissed` + `undone`. A decided log dismisses an older waiting card for the same food and meal.
  When a message plainly orders a log (`asksToLog()`) and the answer called no `propose_` tool, the
  model is asked once more.
- **Training days and next workout (LP-521)**: `propose_workout_plan` takes `trainingDays` (ISO weekdays;
  left out keeps the plan's, empty clears) and `nextWorkout` (a name or id, kept on the card as
  `plan.next`, its place in `workouts`). With `replacePlanId`, `workouts` may be left out: they are shown and
  saved as they are. Save writes the days with the plan and calls `PlansService.chooseNext()`.
- **Alternative exercises (LP-522)**: an exercise in `propose_workout_plan` takes `alternatives` (up to
  three, each a ref with optional own sets, reps, weight and rest) and `rotation` (`rotate` or `pick`).
  Left out, the plan's stay; an empty list removes them; a list of nothing but wrong refs changes nothing.
  A new alternative never takes the main exercise's weight. When another exercise takes a place
  (`slotBefore`), the alternatives stay under it with the sets they had, and so does the superset; when an
  exercise is taken out with its alternatives, the tool tells the coach. The card holds the outcome and Save
  stores that; a card from before this has no `alternatives` and leaves the plan's. All of it is pure, in
  `apps/api/src/ai/coach-alternatives.ts`.
- **Progress photos (LP-521)**: `get_progress_photos` lists days and angles; `look_at_progress_photos` sends
  up to four photos to the tier's photo model with one question and returns words (measures are stripped).
  It needs the person's permission for that provider (`ai_chat_settings.progressPhotos.<provider>`), given
  on a `progressAccess` card (its Log is Allow; the web then sends "You can look at my progress photos
  now.") and taken back with `DELETE /ai/chat/progress-photos`. Grant feature `progress`: paid Plus only,
  one photo per look. Never in the weekly look-back. Nothing is copied into the chat but the reply.
- **Food photos on cards (LP-519)**: `pictured()` adds `look` (signed photo link, brand, macros) to every
  food on a card each time it is shown; nothing of it is stored.
- **Amounts (LP-518)**: with no amount given, the coach proposes a common portion and says what it
  assumed; it copies an earlier meal's amounts only when asked for that meal again. A correction is
  answered with a corrected card, never a question about what was just said. `search_foods` gives the
  serving's label, and the rules call a serving of exactly 100 a default, not a portion.
- **Two coaches (spec 058, LP-516)**: the Head coach is the tier's `chatModel`, the Assistant coach
  its `chatFallbackModel`. On Plus (and its free week) **the assistant answers first** and passes on
  what deserves the head coach: `coachRoleLine({ mayPassOn })` tells it what to do itself (logging,
  finding or correcting a food, a quick fact) and what to pass on (plans, targets, trends, pain or
  illness, a decision that matters, or carrying on with something the head coach last answered,
  `lastAnswer`), and it does so by calling `ask_head_coach` (`PASS_ON_TOOL`, the turn's `endsTurn`):
  the provider stops there, the service drops anything begun and sends the same message to the head
  coach. When nothing in the message window mentions the head coach (`introduce`), the assistant ends
  a simple job with one line saying who does what. No extra call decides; reading a passed-on message is recorded as `passOn` (assistant's
  cost, not a message) and the answer as `chat`, with `passedOn` on the row (a line above the
  answer). The tool is offered only when the head coach can answer: not on Free, not while it rests
  (`headResting.until` is the 1st; no date when its provider is off), not without consent for its
  provider. When both coaches are the same model (as shipped) reading first saves nothing, so a
  message without a mention goes straight to the head coach and is booked as theirs (LP-517).
- **Asking one of them**: a leading `@head` / `@assistant` (`coachMention()`) is for that message
  only (stored as typed, sent without it): `@head` goes straight to the head coach, `@assistant` is
  never passed on. The header menu lists both; tapping one writes the tag, by name
  (`@Head coach`). Typing `@` offers them too (LP-547, `COACH_TAGGING`), tinted in the box like a tag in a
  comment (`tag-box.tsx`); chosen in the middle of a message, the tag still goes to its front
  (`tagCoachIn`), the one place it counts. There is no kept pick
  since LP-516 (`PUT /ai/chat/coach` is gone; an old `ai_chat_settings.coach` is ignored). The weekly
  look-back goes straight to the head coach. On Free there is one coach and mentions are ignored.
  The role line goes first in the context (not the cached instructions), never a model, token or
  cost; when @head found the head coach resting, the answer row carries `headResting` and the web
  shows a note above it. Each answer row stores `coach`; `record()` books its cost by that coach.
- **Providers**: `AnthropicChat` (official SDK, manual tool loop, strict tools, effort `low`) and
  `OpenAiChat` (Responses API, function tools, `store: false`, encrypted reasoning passed back
  between rounds). Anthropic takes at most 20 strict tools in a request (`ANTHROPIC_STRICT_TOOLS`,
  LP-309): past that, a tool is sent without strict, and the service checks its input either way. On the last round `tool_choice` is `none` (the tools stay defined, as a history with tool calls requires), so the model must answer.
- **Tools** (`runTool()`, never throws; an error is the answer): `get_day` (the last 120 days
  only), `get_recent_days` (1–14), `get_weight` (10 newest), `search_foods` (own foods, then the
  world catalogue without a live lookup, refs `own:<id>` / `world:<id>`), `propose_log` (checked:
  the person's own food or a catalogue row, 1–3000 g, a day in the last 14, at most 5 cards
  (`MAX_CARDS_PER_ANSWER`, LP-322) and 12 foods an answer), `remember`, `forget`.
- **Cards** are stored on the answer. Log claims the card (`proposed` → `logged`) before writing,
  so a double tap logs once, and puts it back if a write fails; world foods are added to the
  person's foods first (`addWorldFood`), then `createEntry` snapshots the facts as always.
- **What became of a card (LP-322)**: a logged log card, or a food card with a log, keeps the
  entries it made (`entryIds`). In the history the model reads each card's fate in words: tapped
  Log and in the diary as `entry:<id>`, not tapped (nothing saved), or Not now. The brief tells it to
  trust that and to swap a logged food with a `propose_meal_change` delete and a `propose_log` in
  the same answer. An answer with two or more cards still to do shows **Apply all N** on the web,
  which posts each card's own Log in order (stopping at the first failure, with a note saying how
  many were saved, which card failed and the server's reason, LP-323); each card keeps its
  own buttons.
- Earlier messages go to the model as text; a card becomes one line with its outcome.

### Web search in the coach (LP-205)

When the tier's `webSearchesPerMessage` is above 0, `ChatTurn.webSearches` adds the provider's
own search tool, which the provider runs (not `execute`): Anthropic `web_search_20260318` with
`max_uses`, OpenAI's Responses `web_search` with `max_tool_calls`. A paused Anthropic turn
(`pause_turn`) is sent back unchanged, in the same `container`, at most 3 times. Searches are
counted (`usage.server_tool_use.web_search_requests`; OpenAI's `web_search_call` items) and
charged at `WEB_SEARCH_MICROS` (1¢) each inside the call's `costMicros`, so they count in the
budget like tokens. The answer's citations (`web_search_result_location`, `url_citation`) become
`sources` on the assistant message, up to 8, http(s) only, url and title only
(`chatSources()`); the web lists them under the answer. The answer's text leaves out a cited Anthropic block that is
the page's own passage (`anthropicAnswerText()`, LP-319: 40+ characters found verbatim in its
citation's `cited_text`) when it stands as a sentence of its own: after a finished sentence, or
after one with no end mark when the passage starts with a capital (a full stop is added). A
passage the coach's sentence leads into ("According to the WHO, …", "says: …", "recommends that
…") stays, as does one that opens the answer or that the sentence before announces ("Here is
what the WHO says."), and the answer is never left empty. The line breaks around a left-out
passage are kept (up to a blank line), so lists and headings stay on their own lines, and a line
ended by a break (a heading, a list item) never gets a full stop. A copied passage the coach's
next block carries on, on the same line (". Aim lower", ", which is …", " (about 50 g)"), is
that sentence's subject and stays; a blank block between two left-out passages is part of the
gap, so both are judged alike. So the source's
sentence is not glued onto the coach's; the brief also asks for its own words. The system brief says when to search
(only what the diary and tools cannot answer) and that a query never carries the person's name,
body, intake or health: queries go to the provider's search engine. Summaries never search.

### Training and plans in the coach (LP-119, LP-120, LP-121)

`apps/api/src/ai/coach-training.ts` (`CoachTrainingTools`), reading only through Training's own
services (the person's own sessions, plans, exercises, records, rank), so the coach sees what the
person's Training screens show them and nothing of anyone else's.

- **Context**: one line each turn: workouts this week, days since the last, their plans' names,
  what is next.
- **Read tools**: `get_training { days }` (unit, level, this week, own plans with last done and
  next, finished workouts in the last 1–60 days with ids), `get_workout { id }` (every exercise
  and set, `60 kg × 8`), `get_exercise { name }` (closest match: last 8 sessions with sets and
  estimated 1RM, records, strength rank), `search_exercises { query, muscle, equipment }` (refs
  `ex:<id>` from the shared catalogue and their own).
- **Proposals**: `propose_workout_plan` (workouts of `ex:` refs with sets, reps or a range,
  seconds, a starting weight, rest and a cue → `AiTrainingPlanCard`, targets built like the plan
  editor's by `proposedTargets()`: 1–10 working sets, the weight only for weight×reps exercises);
  `propose_meal_plan` (days of `own:`/`world:` refs with grams → `AiMealPlanCard`, each day's kcal
  and protein shown). Up to 7 workouts or days; unknown refs are left out and said so.
- **On the card (web)**: a training plan offers **Save and start** (saves, then starts its first
  workout through `trainingWrites.start`, like Plans → Start, with the pick sheet and the one-open-
  workout rule) and, once saved, **Open plan** (Training's Plans tab at `?plan=`, `OPEN_PLAN_EVENT`);
  a meal plan offers **Save and follow** (saves, then `PUT /nutrition/meal-plans/:id/follow` from
  today). **Save only** and **Not now** stay.
- **Save** (the card's `log` route): claimed first, so twice is once; a training plan through
  `PlansService.create` (its own validation), a meal plan through `MealPlansService.create` after
  database foods are added to the person's foods (`addWorldFood`). The card keeps `planId` /
  `mealPlanId`; a failure puts it back to `proposed`.
- **Meal plan rules** (LP-199): `propose_meal_plan` takes `rules` (every day) and `days[].rules`,
  the spec 043 rule shape with numbers in grams (a macro's amount, per kg, per 100 g), kcal or
  percent; `coachRules()` turns grams into mg and checks each with `planRuleProblem()`, leaving out
  and naming any the app does not have. A plan may be rules alone (`days: []`). The card lists
  them with `describePlanRule()`. `get_meal_plans { id }` reads rules back as the sentence plus the
  fields in the same units, so a change can send them again. On a change, a rules list replaces
  the plan's (or that day's); left out, they are kept; a change with rules and no days keeps the
  plan's days as they are.
- **The other cards** (LP-122, LP-200; `coach-cards.ts`, web `coach-cards.tsx`). Every kind a
  person makes by hand now has a card, each saved only on their tap through the module's own
  service: `propose_programme` (a training plan and a meal plan under one name, each half new,
  built by the plan tools, or one of theirs by id; Save makes the new halves, keeping each id on
  the card as it goes so a retry never doubles a plan, then `ProgrammesService.create`; "Save and
  start" follows its meal plan from today), `propose_recipe` (`createSavedMeal`, database foods
  added first; ingredients in words and steps), `propose_weigh_in` (a weight the person said,
  today or the last 60 days, saying what it replaces), `propose_targets` (their own kcal, protein,
  fat, carbs and target weight as profile overrides, each beside today's figure) and
  `propose_exercise` (`CatalogueService.create`, muscles, equipment and measure from the app's
  lists). These kinds are stored in a message row as `{id, kind, status, payload}`
  (`AI_PAYLOAD_CARD_KINDS`). Logging a past workout has no card: the coach sends them to Training.
- **Changing what is there** (LP-306, `coach-edits.ts`): the coach can do what the personal
  connector can, still only as cards. Reads: `get_day` gives each meal's `entry:<id>`, its food's
  `own:<id>` and fibre (the day's fibre counts only foods with fibre filled in); `search_foods`
  shows fibre; `get_food` gives one of their foods in full (every number per 100, "unknown" when
  not filled in) and, for a day, its meals there. Cards: `propose_food_change` (`foodEdit`: only
  the fields that differ, per 100, salt turned into sodium ÷ 2.5, `before` beside them; or
  `remove`, which is `removeFood`, archiving a logged food). Save converts to the food's own basis
  (× serving / 100 for a per-serving food) and calls `updateFood`. Logged meals keep their snapshot;
  with `relogDay` (today back 14 days) the card also lists that day's plain meals of the food (not
  ones from a recipe, saved meal or the cheat list, which keep their links and are named to the
  coach), at most 12, and Save logs each again (`createEntry`, a fresh snapshot, same day, slot,
  amount, note and plan line) and then deletes the old one, keeping `relogged.<old id>` on the card
  so a retry only finishes the delete. LP-551: `relogAmount` corrects the amount in the same card (one plain
  meal only), and `decided` does the correction at once, never a delete of a food: `before` keeps the
  food's fields and the meals, and Undo puts both back, refused (409) when either was changed since.
  `propose_meal_change` (`entryEdit`: amount, slot or day,
  through `updateEntry`, which never re-prices; or `remove`; LP-308: Save follows the
  conversation's `relogged.<old id>` to the meal a food card logged again in its place, keeps the
  new `entryId` on the card, says "This meal is no longer in your diary" without an id when the
  meal is gone, and counts deleting one already gone as done), and `propose_profile` (`profile`:
  sex, height, birth date, activity level, goal, through `updateProfile`). World foods cannot be
  changed. The connector's `update_food` also takes fibre, sugar, saturated fat and sodium.
- **Weekly look-back** (LP-123, Plus and its free week): every Monday between 8 and 12 in the
  person's own time zone (`profile.timeZone`), an hourly cron (`weeklyReviews`) asks the coach for
  a look-back on whoever uses the coach (consent given), is not on Free and has not turned it off
  (`ai_chat_settings.weeklyReview`). The week is claimed first (`reviewWeek`, the Monday), so a
  restart or a second server never sends two. The request (`REVIEW_PROMPT`) is the app's: stored
  as a user row with `review: true` and shown as a "Weekly look-back" marker; the model uses its
  usual tools and proposes at most two changes as cards (targets, or the person's own plans with a
  replace id, small steps). Counted like any chat message; a turn that fails (allowance, consent,
  provider) is skipped until next week. `coachReview` is a personal reminder (`remind()`), generic
  on the lock screen. `PUT /ai/chat/review {on}` turns it off; `POST /ai/chat/review` runs it now.
  The hourly job asks nothing while it is Monday morning nowhere on earth, reads everybody's time
  zone at once, and has three answers on the way at most (LP-379).
- **Progress while waiting** (LP-198): each tool call adds a short label (`stepLabel()`: "Reading
  your training", "Finding bench press, row", "Building Push/Pull") to an in-memory entry for the
  person's turn, removed when the turn ends. Each step is told over the live
  connection (`coachStep`, to the person's own sockets only); while that is down the chat asks
  `GET /ai/chat/progress` (no-store, `{ steps }`) at 1 s, 2 s, then every 4 s (LP-380; it was every
  0.9 s always, as much work as the answer itself). Finished steps get a tick. No tokens are spent on it; with more than one server it would show
  "Thinking…" only. Labels hold tool names and the coach's own search words or plan name, never
  a tool's result.
- **A message outlives its screen** (LP-558). A message is saved only with its answer, up to a minute
  later, so until then: the app keeps the turn in `lib/coach-turn.ts` (in memory, gone at sign-out),
  not in the chat's screen, with its failure and photos; and the server keeps what it is answering in
  memory and gives it as `AiChatView.answering`, for a chat opened again after the app was closed (it
  then reads the chat every 4 s until the answer is in). Every send carries a `requestId`, saved on both
  rows: the same send again waits for the answer being written or gets the saved one, so nothing is
  logged or charged twice. The app asks once more by itself when the connection drops. A restart of the
  server still drops the answer being written; the app shows it as failed.
- **One answer reads once** (LP-380): the context and every tool run inside `readingOnce()`
  (`common/request-memo.ts`), so the plan, profiles and training they share are read once per answer.
  A tool that writes what another reads must not run there; cards write nothing until they are tapped.
- **Markdown** (LP-198): the coach's answers are parsed by `lib/chat-markdown.ts` (bold, italic,
  code, lists, headings, rules, small tables) into React elements by `ChatMarkdown`; never HTML,
  and links stay text. The brief allows bold, lists and a small table, no headings in short
  answers. The person's own messages are shown as typed.
- **Changing a plan they have** (LP-197): `get_training` lists plans as `plan:<id>`; `get_plan { id }`
  gives each workout's id and each exercise as `ex:<id>` with its sets, rest, note and rotation;
  `get_meal_plans { id }` lists meal plans (empty id) or gives one's days (with ids) and lines as
  `own:<id>` / `meal:<id>` with amounts. Both proposals take `replacePlanId` / `replaceMealPlanId`,
  `changes` (a short summary shown on the card) and the ids of kept workouts / days. The coach
  sends the whole plan as it should be; only their own plans can be changed (a ready-made plan is
  refused), and a `meal:` line must already be in that plan. The card says **Changes to <name>**
  and **Save changes**. Save replaces the plan (`PlansService.replace` / `MealPlansService.replace`)
  but keeps what the coach cannot see or does not touch: workout and day ids, an exercise's id
  and superset while it stays in its workout, its alternatives unless the card changes them (LP-522), a meal line's id, extra slots
  and options while the same food or recipe stays at that meal, and every rule. `planId` /
  `mealPlanId` is then the existing plan's id.
  One answer carries one card per changed plan (LP-318): proposing changes to the same plan again
  in the same turn replaces that card instead of adding another (`addPlanCard`).
- The instructions: look before speaking, never save, starting weights only from their history
  (else none), ask about days, equipment and goal when unknown, and send pain, injury or a heart
  condition to a doctor or physiotherapist.

### Scans in the coach (LP-81)

- **Context**: today's scans (up to 6) as one line each, from `MealScansService.line()`:
  `[scan <id> · <day>: 0 Khinkali 720 g (their food, 1260 kcal, logged); 1 Adjika 30 g (AI estimate, 24 kcal, not logged)]`.
  No photo is sent with a message.
- **Tools**: `find_scans { day, words, id }` (empty strings when unused; 10 at most);
  `look_at_scan { scanId, question }` reads the kept photo and asks the photo model one question
  (`MealGuessService.lookAgain`, `grant('photo')`: it costs a photo, so the instructions say only
  when the scan's text cannot answer); `propose_log` takes `scan:<id>:<item>` refs: the item's
  matched food, or for an AI estimate a card item `{ kind: 'estimate', per100 }`.
- **Log** on a card: an estimate becomes a food first (numbers labelled as the AI's), then the
  entry; the scan's items are marked logged.
- **Web**: the images button in the coach's header lists scans (thumbnails, by day; "Show older"),
  a scan opens to its photo (or a note that the 90 days are over), its items and what was logged,
  "Ask about this" (a draft naming `[scan <id>]`) and Delete.

### Recall (LP-82)

- `search_past { words }`: the person's older messages containing any of the words (filler
  dropped, `meaningfulWords()`), 8 newest, plus up to 3 matching scans. The instructions say to
  search before guessing, and to `remember` what the person asks to keep from before.
- **Running summary** (`ai_chat_settings.summary`, `summaryUntil`): after a reply, once at least
  16 messages have left the 24-message window since the last summary, one call with no tools folds
  up to 80 of them into the summary (at most 12 lines). Recorded as feature `summary`: the
  person's chat tokens and cost, never one of the day's messages. Shown to the model in the
  context as "Earlier in your conversation (a summary…)". Clearing the conversation clears it.

### Photos in the coach (LP-83)

`POST /ai/chat/messages { text, photo?, thumb? }`: a JPEG re-drawn on the phone (1024 px; a tall
screenshot keeps 768 px across, up to 2048 px long, LP-551, `coachPhotoEdge()`; no location) and a 256 px copy. Checked with `cleanJpeg()`; `grant('photo')` must pass as well as
`grant('chat')`, and a sent photo is `record('photo')` with no cost (its cost is in the chat
call). It goes to the model with that message only; later turns carry
`[photo <id> sent with this message; your reply after it describes it; look_at_photo can look again]`.
`look_at_photo { messageId, question }` re-reads it through `MealGuessService.lookAgain` (one more
photo). Files at `scans/<user>/chat-<messageId>.jpg` and `-t.jpg`, `photoUntil` = day + 90,
`expire-chat-photos` deletes them daily (`photoSent` stays for the placeholder);
`ai_chat_messages` is in `FILE_COLLECTIONS`; clearing the conversation deletes them first.

**Several** (LP-499, owner 2026-12-22): up to five in one message (`MAX_COACH_PHOTOS`), as
`photos: [{ photo, thumb? }]`; a single one is still sent as `photo`, `thumb`. Each counts as one of
the person's photos, and all of them must fit the month's and the day's allowance (`photosLeft()`;
403 `AI_PHOTOS_LEFT` says how many do). The first is stored in `photo`, `thumb` as before, the rest
in `morePhotos` (files `chat-<messageId>-2.jpg`…), with `photoCount`, which outlives the files.
Answers carry `photos` when there are several; later turns name each `photo <id>:<number>`, which
`look_at_photo` takes. The API takes 2 MB a request, so the phone draws them all smaller (1024, 768, 640,
512 px) when they would not fit (`lib/coach-photos.ts`). They open in the chats' full-screen viewer.

### New foods from the coach (LP-100)

`propose_food { name, brand, unit, energyKcal, proteinG, carbG, fatG, sugarG, satFatG, fibreG,
saltG, printed, basis, portionKcal, servingSize, source: label|estimate, reread, logAmount, day, slot }` (-1 for an unknown optional
value, 0 for no serving or no log). Checked: a name, kcal ≤ 900 and protein + carbohydrate + fat ≤
100 g per 100, and no own food with the same name and brand (the model is told to log that one).
It makes an `AiFoodCard` (`kind: 'food'`, stored in the same `cards` array with `food`, `log`,
`foodId`); salt becomes sodium (÷ 2.5). Nothing is saved until the person taps Add: the same
`…/cards/:cardId/log` route claims the card, `NutritionService.createFood()` makes the food (its
brand resolved by `BrandsService` as always; notes say "numbers printed in a photo" or "the AI's estimate"),
then logs `log.amount` when there is one. A failure puts the card back. Later turns read the
card as `[new food card: …; added as own:<id>]`.

**Numbers read from a photo** (LP-551, owner 2026-12-26: it swapped protein and fat and made up 200 g).
`label` means printed in any photo or screenshot. The model first copies every row with its own words
(`printed`, checked by nobody and not stored: writing it binds each number to its row). Then the server
checks, in `libs/shared/domain/src/lib/label-check.ts`:

- `labelDoubt()`: sugar above carbohydrate or saturated fat above fat; calories that fit (within 2.5%)
  only when protein and fat, or carbohydrate and fat, change places; or calories more than 25% away from
  4 × protein + 4 × carbohydrate + 9 × fat (fibre counted either way); or energy about 4.2 times that,
  which is kilojoules taken for kcal. Under 6% or 8 kcal off is never a doubt.
- `settleReading()` runs first and puts right what arithmetic alone settles, since sending a small model back
  made it give up: kilojoules become kcal, numbers "per 100" with more than 100 g of nutrients are a
  portion's, and a portion with no weight (or one lighter than its nutrients) gets a typical one, 230 kcal per 100 g.
- `portionWeight()` = portion kcal ÷ kcal per 100 × 100 (527 at 224 is 235 g). A serving or logged amount
  more than 10% from it is refused with the right weight; with none given it becomes the serving.

A menu that prints only a portion's numbers (often with no weight) is given as printed with `basis:
portion` and `servingSize`; `perHundred()` converts, and the card's `food.portion` tells later
turns so. The coach says when the weight is its guess; `propose_food_change` with `basis: portion`, a new
`servingSizeG` and no numbers corrects only the weight, and the portion keeps its printed numbers.
A food made this way carries `PORTION_NOTE`: a new `servingSizeG` alone is then read so by itself, with that
day's one whole-portion meal logged again at the new weight, and `propose_meal_change` on such a meal answers
with that instruction unless `ateOtherThanPortion`.

A doubt makes no card and tells the model to read the rows again; `reread: true` gets past it, for a label
that really is printed that way, but then the card waits for a tap and the coach says why. Swapped rows are the
exception for a new food: in trials a small model insisted on them, always wrongly, so the server puts them
the way the calories fit and the coach says it did. `propose_food_change` runs `labelDoubt()` too when `printed` is given. Told
it misread, the coach is briefed to call `look_at_photo` for every row and put everything right in one card.

### The Claude 5.6 models (LP-492, owner 2026-12-22)

Claude Sonnet 5.6 and Opus 5.6 replaced 5.5 at the same prices (`MEAL_GUESS_MODELS` lists both,
so a setting or a comparison naming a 5.5 model still runs). `migrateModels56()` moved the saved
settings once (`MODEL_SUCCESSORS`, `lp492-claude-5-6`, written in the history); a later choice of a
5.5 model stands. What changed for the code: with structured output or a strict tool, an answer that
never matched the schema now ends with `stop_reason: "schema_enforcement_failed"` (its JSON can be cut
off). The photo call (`AnthropicGuesser.ask`) discards it and asks once more, counting both attempts'
cost, then answers as an unreadable guess; the coach's loop runs none of its tool calls and resends
the request once. Thinking is always on and counts toward `max_tokens`, so the photo call has 8,000.
Effort is always sent (the 5.6 default is `medium`, ours `low`). The coach sends no thinking blocks
back across turns (history is stored as text), so 5.6's stricter history check does not apply.

### Which day a card is for (LP-561)

Today, unless the person names another day. The model once copied the day of its earlier cards, so
`propose_log`, `propose_food` and `propose_weigh_in` take `otherDayWords`: the person's own words for the
other day. `saysAnotherDay()` (shared-domain) checks that they are in this message, in what the person said
in the last 12 hours, or in the coach's question just before; if not, the card is made for today and the
coach is told so. Earlier messages reach the model as `[sent on <day>] …` when they are not from today.

### A card that was promised (LP-104)

An answer that tells the person about a card (`claimsCard()`: "card", "tap Log/Add", "I've logged", not "no
card", and LP-486: not in a question, since "Want me to make a card?" is an offer) when this turn
made none is sent back once, in the same message, with a note from the app: call the tool now, or
say no card was made; "OK" when it only meant earlier cards or only offered one. The first answer
is always kept (`afterRepair()`): when no card came of it and the second said more than OK, the
second is added under it (with "No card was made this time" when it still claims one). Before
LP-486 the second replaced it, and an offer once left the person with only "No card was made yet",
the suggestions they asked for gone. Both calls count as the message's tokens. Each turn logs the tool names it
used and how many cards it made: never an input, a result or the person.

### Meal photos in the chat (LP-102, LP-559)

Every meal photo the AI reads is in the chat by itself (LP-559): two messages with `scanId`, the
person's "My meal photo" and what the AI saw, written by the server (`scanText()`) with no AI call and
nothing counted. `MealScansService.watch()` tells the chat when a scan is kept or deleted. The answer
is worked out from the scan on every read, so a correction and what was logged show, to the person and
to the coach alike. When an item is logged the scan keeps the amount and kcal the diary took
(`items.n.loggedAmount` / `loggedKcal`, paired with the diary rows in the order they were sent): an
amount changed in the review is what the chat and `MealScansService.line()` say, with the AI's own
figure beside it. A later edit in the diary does not change them; undoing the log removes them.
These rows are `captured`: deleting the scan deletes them. Clearing the
conversation keeps the scans. Photos taken before LP-559 are not added.

`POST /ai/chat/scans/:scanId` ("Ask in chat instead" in the meal review, "Ask about this" on a
scan) returns the same two; when something was said after them they move to the end, where the coach
reads them, and then stay when the scan is deleted. The
photo bubble is the scan's own signed photo (the scan keeps the file, so clearing the chat never
touches it); later turns read `[the photo of scan <id>; refs "scan:<id>:<item number>" …]`.

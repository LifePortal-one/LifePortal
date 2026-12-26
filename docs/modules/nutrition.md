# Module: nutrition (Widget 9 — Food)

Answers two questions: *what have I eaten today, and what should I have eaten?* — plus a
prioritised queue of what to eat on the next cheat day.

**Code:** `apps/api/src/nutrition/` · `apps/web/src/app/nutrition/page.tsx`
**Domain logic:** `libs/shared/domain/src/lib/nutrition.ts` (78 unit tests)
**Contracts:** `libs/shared/types/src/lib/nutrition.ts`
**Spec:** `specs/001-nutrition-tracking/`

## Units — read this first

| Quantity | Stored as | Field name |
| --- | --- | --- |
| Energy | whole kilocalories | `energyKcalPer100`, `energyKcal` |
| Protein, fat, carbs, fibre, sugar, saturated fat, sodium | whole **milligrams** | `*Mg`, `*MgPer100` |
| Body weight | whole **grams** | `weightGrams` |
| Amount eaten | whole base units — grams **or** millilitres | `amount` + `unit` |
| Body fat | decimal fraction (`0.18` = 18%) | `bodyFatPct` |

This is principle II applied to something other than money: `*Mg` is to nutrition what `*Cents`
is to cash. **Optional nutrient fields have no `default: 0`** — "unknown fibre" and "no fibre" are
different facts, and conflating them breaks every `??` downstream.

A food's facts are **per 100 base units**, always. `servingSize` is a convenience multiplier, so
editing it can never change a food's calorie density.

**`g` is never converted to `ml`.** We have no densities, and assuming 1 ml = 1 g is wrong by −8%
for oil and +40% for syrup. A food is measured in one unit and stays in it.

## Collections

| Collection | Purpose |
| --- | --- |
| `foods` | The catalogue. Facts per 100 base units, plus `servingSize`, `entryMode`, `favourite`, `archived`, and optional `image: {key, width, height}` (015). |
| `meal_entries` | **The event row.** One food, one day, one slot, an amount, and a frozen `facts` snapshot. Everything the widget shows derives from these. `position?` (LP-470) is its place in its meal, set only by `POST /entries/order`; an edit that moves the food to another meal or day clears it (LP-472), so it goes to the end there. |
| `saved_meals` | Named groups of foods and amounts ("my oatmeal bowl"), logged in one action. Components *reference* foods. |
| `nutrition_profiles` | Intent: sex, height, birth date, activity, goal, cheat days, day-start hour, optional measured basal rate, optional manual target overrides. One row per user, upserted on first read. |
| `weigh_ins` | Dated measurements: `weightGrams` and optional `bodyFatPct`. Unique on `{userId, day}`. The latest is the current weight. `version?` (spec 030): see below. |
| `cheat_meals` | The cheat-day priority queue: a `foodId`, an `amount`, an `order`, and `eaten`. |

## The snapshot rule (the one deliberate copy in this codebase)

A `meal_entries` row stores `foodId` **and** a `facts` subdocument holding the food's name, brand,
serving size and per-100 numbers *as they were at log time*.

Without it, correcting a food's calories next month silently rewrites every day it has ever
appeared in, and the log stops being evidence of anything. With it, an event row records what was
true when it happened — exactly as a stock lot records its purchase price rather than today's quote.

Consequences to keep in mind:

- The service builds `facts` from the food. It is **never** accepted from a request.
- `PATCH /entries/:id` changes the amount, slot, day or note and **does not** refresh the
  snapshot: correcting a quantity must not re-price the meal.
- `foodId` is not editable. A different food is a different meal — delete and log again.
- Deleting a food that has been logged **archives** it instead, so the picker stays clean while
  history keeps its name.
- `repeatMeal` and `logSavedMeal` take a **fresh** snapshot: those are new meals, so they get
  today's numbers, falling back to the old snapshot only if the food is gone.
- The AI coach's food card (LP-306) can correct a day's meals of a food only the way a person
  would: on their tap it logs each meal again (a fresh snapshot) and deletes the old one. Meals
  from a recipe, a saved meal or the cheat list are left as logged. `updateFood` takes fibre,
  sugar, saturated fat or sodium on their own (they were dropped unless a main number came too).

Totals are never stored. Day, week, slot, queue and banked figures are all derived on read.

**Offline (spec 029, issue #18).** The rule holds offline: a meal logged with no connection is
shown with the food's facts *as this device has them*, marked "Not saved yet", and sent with its
client `id` but never its facts. The server snapshots the food when the meal arrives; if that
differs from what was shown (the food was corrected meanwhile), the meal says "Updated after
sync". See Offline below.

## Endpoints

All under `/api/nutrition`, all JWT-guarded and user-scoped.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/` | Everything the page renders, `suggestions` included. `?today=` from the browser's clock; `?day=` the day being viewed. `?library=0` leaves out the foods, recipes and weigh-ins (LP-378); the app always asks so. |
| `GET` | `/library` | `{foods, savedMeals, weighIns}`: the parts of the page a meal does not change, read apart and kept five minutes. Person only. |
| `GET` | `/entries?day=` or `?from=&to=` | Logged meals. With neither `day` nor `from`, the last 31 days; more than 92 days is 400 `RANGE_TOO_LONG`. |
| `GET` | `/summary` | The dashboard card's figures. Consumed by `DashboardService`. |
| `GET`/`POST` | `/foods` | List (picker order) / create. Create accepts `imageMediaId`: a finished upload of the caller's from `POST /api/media`. |
| `PATCH`/`DELETE` | `/foods/:id` | Update / delete-or-archive. Update accepts `imageMediaId` (replace) or `removeImage: true`. Numbers sent are read in the food's basis; any of the four left out keep their stored values (`mergeFactsInput`, LP-226). |
| `GET` | `/foods/lookup?q=` | World catalogue search, then Open Food Facts within the budget (spec 050). Declared before `/foods/:id` so the literal path wins. Results carry `worldId` and `worldSource`. |
| `GET` | `/foods/lookup/barcode/:code` | Barcode lookup: the catalogue, then Open Food Facts (kept). |
| `POST` | `/foods/world/:id` | A catalogue row → the caller's own food, or the one already made from it. Answers a `FoodWithUsage`. |
| `POST` | `/foods/scan` | `{ code }` → what `lookup/barcode` answers, plus `food` when the product could be added: the caller's own food made from it (LP-427). The camera's scan, so its sheet opens after one request. |
| `POST` | `/foods/import` | `{ code }` → an owned food row (barcode, through the catalogue). |
| `GET` | `/world/stats` | Developer only: catalogue size and the USDA import. |
| `POST` | `/world/usda`, `/world/usda/restart` | Developer only: start or carry on the USDA import; restart from page 0. |
| `GET` | `/foods/public?q=&limit=&skip=` | List public foods from other users available to import. |
| `POST` | `/foods/import-public/:id` | Import a public food from another user into own database. |
| `GET`/`POST` | `/entries` | List by `?day=` or `?from=&to=` / log a meal. Create accepts `id` (spec 029: chosen on the device; 409 `ID_TAKEN` if any user has it). A missing food is 404 `FOOD_GONE`. |
| `PATCH`/`DELETE` | `/entries/:id` | Correct / remove. |
| `POST` | `/entries/order` | A meal's foods in the order the person put them (LP-470): `{day, slot, ids}` sets each one's `position` to its index. Only the caller's entries on that day, only their place: never `slot` or `version` (bookkeeping, spec 030). Safe to send again. |
| `POST` | `/entries/batch` | Several foods as one meal (LP-426): `{day, slot, items, scan?}` → `LoggedFoods` `{entries, foods}`. See "Foods logged together". |
| `POST` | `/entries/repeat` | Repeat a day or a slot onto another day. Used by apps from before LP-427, and for a meal the device cannot rebuild. |
| `GET`/`POST` | `/meals` | Saved meals with current totals / create. |
| `POST` | `/meals/from-day` | Save what was logged in one slot as a meal. |
| `PATCH`/`DELETE` | `/meals/:id` | |
| `POST` | `/meals/:id/log` | One snapshotted entry per component. Optional `ids` (spec 029), one per component in order; a different count is 409 `MEAL_CHANGED`. |
| `GET`/`PUT` | `/profile` | Returns `{ profile, targets }` — the write ships the new targets too. |
| `GET`/`PUT` | `/weigh-ins` | List ascending / upsert keyed on day. |
| `DELETE` | `/weigh-ins/:id` | |
| `GET` | `/cheat` | Queue, countdown and banked allowance. |
| `POST`/`PATCH`/`DELETE` | `/cheat`, `/cheat/:id` | Queue rows. |
| `POST` | `/cheat/order` | Full id array, as `boards` does. |
| `POST` | `/cheat/:id/log` | Queue row → real entry, row marked eaten. |

An amount is given as either `amount` (base units) or `servings` — never both, never neither.
Servings are converted with the serving size and stored as base units.

## Derived formulas

All in `libs/shared/domain/src/lib/nutrition.ts`, pure, with `today` always an explicit argument.

**Entry maths.** `entryTotals(amount, facts)` scales per-100 facts by `amount / 100` and rounds
**once per entry**, so a row's number and the total's number are the same arithmetic.

**Basal metabolic rate**, in this order:

1. `profile.basalRateKcal` if the owner supplied one — returned as `Recorded`, never labelled an
   estimate.
2. Body fat recorded on the latest weigh-in → **Katch–McArdle**: `370 + 21.6 × leanKg`.
3. Otherwise → **Mifflin–St Jeor**: `10 × kg + 6.25 × cm − 5 × age + (male ? 5 : −161)`.

**Body fat, when not recorded** → **Deurenberg**: `1.20 × BMI + 0.23 × age − 10.8 × male − 5.4`,
clamped to 3–60%, `confidence: 'low'`, **display only**. It must never feed the basal rate:
Katch–McArdle on an estimated lean mass is Mifflin–St Jeor with extra error.

**Maintenance** = basal rate × activity factor (1.2 / 1.375 / 1.55 / 1.725 / 1.9).

**Goals** (`GOAL_PLAN`), protein and fat per kg of body weight, or per kg of **lean mass** at the
bracketed figure when body fat was measured:

| Goal | Energy | Protein | Fat |
| --- | --- | --- | --- |
| `pure_weight_loss` | ×0.75 | 2.2 (2.6 lean) | 0.6 |
| `fat_loss` | ×0.85 | 2.0 (2.3 lean) | 0.8 |
| `recomp` | ×0.90 | 2.4 (2.8 lean) | 0.8 |
| `maintain` | ×1.00 | 1.6 (1.9 lean) | 0.9 |
| `lean_gain` | ×1.10 | 1.8 (2.1 lean) | 0.9 |
| `max_gain` | ×1.20 | 1.8 (2.1 lean) | 1.0 |

**Guardrails, in order:**

1. Energy floored at `max(BMR, male ? 1500 : 1200)`; `floorApplied` explains the clip.
2. Protein capped at 40% of the energy target — the guard that keeps a per-kg figure sane at a
   high BMI when no body fat is known. A goal may raise its own ceiling via `proteinEnergyCap`;
   `recomp` uses 50%, because the intake its evidence rests on would otherwise be clipped.
3. Fat floored at `0.5 g/kg` body weight and 15% of energy.
4. Carbohydrate = the remainder. If negative: fat gives way first (down to `0.5 g/kg`), then
   protein (never below `1.2 g/kg`), and `macroAdjustment` reports it.
5. Fibre suggestion = 14 g per 1,000 kcal.
6. Projected weekly change = `(energy − maintenance) × 7 ÷ 7700` kg. Verdict thresholds are wider
   than the recommended bands: `fast` above 1.0% of body weight a week (loss) or 0.5% (gain),
   `slow` below 0.25% either way. A narrower rule flagged the app's own `fat_loss` recommendation
   as too slow, which teaches the owner to ignore warnings.
7. `max_gain` is capped at +20% deliberately, and `goalNote` says why.

Manual overrides (`energyOverrideKcal`, `proteinOverrideG`, `fatOverrideG`, `carbOverrideG`) are
returned as `Recorded` and skip the floor: they are the owner disagreeing with the model on
purpose, and the model does not get to pretend it agreed.

**Targets are unavailable** without `sex` and a weigh-in, plus `heightCm` and `birthDate` when
there is no measured basal rate. `missingInputs[]` names what is absent so the UI can too.

**Which day a meal belongs to.** `localDay(now, dayStartHour)` — a meal before `dayStartHour`
(default 4) belongs to the day that is ending. Computed in the **browser** and sent explicitly;
the server's day may not be the eater's. The Food page stays mounted, so it asks the clock again every
minute and when the app comes back (`useToday`, LP-442): on today it moves to the new day, while a day the
person went to, and a log sheet already open, stay. The Food camera does the same (LP-445): a sheet, a
photo's review and a kept photo take the day and meal from the clock when they are opened. The review names
that day beside the meal when it is not today ("Yesterday", `dayLabel`, LP-447). `defaultSlot(hour, minute)`: breakfast to 10:30, lunch to
15:30, snack to 17:00, dinner to 21:30, snack after.

**Cheat day.** `nextCheatDay(today, cheatDays)` finds the nearest configured weekday (`0` =
Sunday) at or after today; today is zero days away. **Banked calories** are the sum of
`target − eaten` over days *before today* that have at least one entry, clamped at zero. Counting
unlogged days would hand out a fictional allowance every time logging is forgotten.

**Per-slot suggestions.** `mealSuggestions({ entries, foods, day })` — what each slot offers for
one tap, from the **fourteen days** of log before `day`. A candidate is a `(slot, food)` pair,
scored by **recency-weighted frequency**: each distinct day it appeared adds `1 / (1 + age)`, age
being whole days back from `day`. Yesterday is worth 0.5, a week ago 0.125, so five mornings of
porridge outrank yesterday's one-off and yesterday's one-off outranks a fortnight-old meal. Ties
break on the most recent day, then the name — never on input order. Four per slot, returned in menu
order then rank.

The amount offered is **that food's total in that slot on the most recent day it appeared** (two
helpings at one breakfast are one breakfast's portion), and the totals are computed from the food's
**current** facts, because logging one goes through the ordinary `POST /entries` and takes a fresh
snapshot — see `docs/DECISIONS.md`. Left out: whatever is already logged in that slot on `day`,
`day` itself and anything after it, and foods that have been deleted or archived. Nothing is
stored, and there is no separate endpoint: the overview's fourteen-day window is the same query
that serves the day being viewed.

**Food picker order.** Favourites, then `lastUsedDay` descending, then `createdAt` descending.
`lastUsedDay` and `useCount` come from one aggregation over `meal_entries` — never stored, because
a counter drifts the moment an entry is deleted or back-dated.

## Privacy and Sharing

Users can share their food database with others:

- **`defaultFoodVisibility`** on the profile controls whether new foods are `public` or `private`
  by default.
- Each food has its own **`visibility`** field that can override the default.
- When changing `defaultFoodVisibility`, the API accepts `updateExistingFoodsVisibility: true` to
  bulk-update all foods that had the old default visibility.
- **`shareMeals`**, **`shareWeight`**, **`shareTargets`** control whether other users can see
  daily meals, weight/body metrics, and nutrition targets respectively (future use).

Public foods can be imported by other users via `POST /foods/import-public/:id`. The imported
food becomes the user's own copy with `source: 'imported'` and `sourceRef` pointing to the
original food's ID.

## Badge facts (022)

`badgeInputs(userId, today)` is the only nutrition read [badges](badges.md) uses. It returns:
- **`eatenKcal`:** whole kcal eaten per logged day up to `today`.
- **`targetKcal`:** that day's **starting** calorie target. It is the `nutritionTargets` value
  with the weigh-in in effect that day and the age on that day. There is no Health activity
  adjustment, because that cannot be reproduced for past days.
- **`cheatDays`:** the configured cheat weekdays.

The database adds up each day (`eatenPerDay()`, LP-378): one row a day comes back, not every meal
ever logged. Its sums are `entryTotals()`'s, each entry rounded by itself, half up;
`integration/food-reads.integration.ts` compares the two, so change them together. Challenges are
scored from the same sums, everybody in one read (`challengeDays(userIds, …)`).

The target is computed once per (weigh-in, age) pair, not per day. When nothing is logged, the
method returns early and reads no profile.

## Cross-links

- **Dashboard.** `nutrition` is in `WIDGET_KEYS`; `DashboardService.nutritionCard()` renders
  calories eaten, calories left and protein left, and carries `quickAction: { kind: 'log-food' }`
  — the one interactive control a card may have under constitution 1.1.0. `netPositionCents` is
  untouched: food is not money.
- **Training reads weigh-ins.** `NutritionService.weighInsUpTo(userId, day)` returns weigh-ins on
  or before `day`, ascending, as `{day, weightGrams}` only, in one query. Training uses it for
  bodyweight and assisted loads and never reads `weigh_ins` itself. Nothing else flows either way:
  training adds no burned energy to Food.
- **Training writes weigh-ins too (issue #25).** The finish sheet records body weight through
  `/training/weigh-in`, for accounts with Training whether or not Food is on. It is the same
  `weigh_ins` row and the same `upsertWeighIn`, with `weightOnly`:
  - it sets `weightGrams` alone, so body fat and note are kept;
  - it requires `baseVersion`;
  - the same weight again is not a write.
  
  `GET /training/weigh-ins/recent` lists the latest two. See `training.md`, "Finishing a workout".
- **Nothing else.** Apart from that read, this widget links to no other module. It does not touch cash flow, and a
  grocery expense is a cash-flow concern that deliberately knows nothing about calories.

## Open Food Facts

`OpenFoodFactsProvider`, modelled on `FinnhubProvider`: returns empty results and a human-readable
`reason` rather than throwing, so manual entry always works (constitution: external APIs degrade
gracefully).

- No API key. A **custom `User-Agent` is required** — `OFF_USER_AGENT`, or `OFF_CONTACT_EMAIL`
  folded into a default. No address is hard-coded.
- Full-text search does **not** exist in API v2/v3: it uses Search-a-licious
  (`search.openfoodfacts.org`), falling back to the legacy `cgi/search.pl`.
- Rate limits are tight — about 10 searches and 15 product reads a minute per IP, enforced by IP
  ban. Hence the 400 ms debounce, the three-character minimum, and a bounded 10-minute in-process
  result cache (public catalogue data only, so principle III is untouched).
- Data is ODbL; the attribution string travels with every result and is rendered on import.
- A missing nutriment is imported as **absent**, never as zero, and a product with no calorie
  figure is refused with an explanation rather than stored as 0 kcal.
- **A product's name** is `product_name`, else the first of its names in other languages
  (`product_name_en`, `_ka`, `_ru` and a few more), its generic name, and last its brand (LP-302).
  Products added on a country site are often named only in that language; reading `product_name`
  alone dropped them, and the scan said nothing was found. A name answered per language as an
  object (Search-a-licious) is read too.

## US packaged foods (LP-528)

`us_foods` (`us-foods.ts`) holds USDA's **Branded Foods**: the label of every US packet its makers
reported, about 415,000 of them, keyed by barcode (`_id`). It has **no `userId`** and no index but its id.

- **Its own collection, not more `world_foods` rows.** There they would crowd every search by name
  and slow it down. A scanned one is copied into `world_foods` (`source: 'usdaBranded'`, `ref` = the
  barcode), so it is found by name from then on. It is a maker's label, so it is not `verified`.
- **The order of a scan:** the person's own foods, `world_foods`, `us_foods`, Open Food Facts. For a
  hit in `us_foods`, Open Food Facts is asked only for a **photo** (within its budget, at most 1.5 s;
  credited), never for numbers. Numbers that cannot be right (`kcalLooksWrong()`) are passed over, and
  Open Food Facts is asked as before. A row already kept is refreshed when its label's FDC id changes.
- **One barcode, many spellings.** `canonicalBarcode()` (`libs/shared/domain/src/lib/packaged-foods.ts`)
  writes any of them as 13 digits: UPC-E (8) expanded, UPC-A (12) and GTIN-14 with their zeros. Rows
  kept earlier are matched by `barcodeForms()`, and the phone's own foods by `sameBarcode()`. Compare
  barcodes only with these, never with `===`.
- **Where it comes from.** USDA's file is over 3 GB, so the GitHub job `us-foods.yml` (monthly, by hand,
  or when its code changes) finds the newest, runs `scripts/us-foods/build.mjs` and attaches a 15 MB list
  and `manifest.json` to the repository's `us-foods` release. It publishes nothing if fewer than
  250,000 foods come out. The server looks for a new list once a day and loads it 500 rows a second at
  most, carrying on after a restart; only a whole list with the right checksum removes old rows.
- **Per 100 g or per 100 ml** as the label's serving is measured; never converted. The newest label of a
  barcode wins, a US one before any other. A product without a valid barcode or calories is left out.
- **The share of scans found (LP-529)**, `scan-counts.ts`. Every `POST /foods/scan` adds one to
  `barcode_scans_daily` (`day`, `market`, `outcome`, `count`); a code that is `missing` or `unusable`
  (known, without usable numbers) also adds one to `barcode_misses` (the barcode, `count`, `lastDay`),
  and a later find removes it. Neither holds an account; a year later Mongo deletes them. The same person's
  same packet counts once a day per outcome, remembered in the server's memory only. `market` is
  `barcodeMarket()`: `us` (GS1's US and Canada range), `store` (weighed food, a shop's own code: kept
  apart, no database can know it) or `other`.
  `GET /nutrition/scans/report` (developer only; Menu → Team integrations) answers the last 30 days:
  **share = found ÷ (found + unusable + missing)**; `unanswered` (the source was down or the budget spent)
  is apart. A packet already in the person's own foods opens on the phone and is not counted, so this is the
  share of *new* packets.
- `packaged-foods.ts` must import nothing: the job runs it with plain Node.

## The world food catalogue (spec 050)

`world_foods` (`world-foods.ts`) is one shared catalogue with **no `userId`**, like Training's
catalogue, so it cannot use `OwnedCrudService`. A row is `source` (`off`, `usda` or `usdaBranded`) + `ref` (unique
together), an optional `barcode`, name, brand, unit, serving, the per-100 facts, `attribution`,
`words` (lower-cased, accent-free words of name, brand and `curatedName`: a search matches the
start of each, over an index), `curatedName`, `checked` and `photoCredit` (LP-261, the
developer's) and `uses` (how many times anyone added it: a count, never who). Only rows
with a calorie figure are kept.

- **It grows with use.** Every Open Food Facts product a search or a scan returns is upserted
  (refreshing the facts of a row it already had), so the next person is answered from Mongo.
- **Search** reads the catalogue first (most used, then shortest name); with fewer than 8 hits it
  also asks Open Food Facts, but only within a **server-wide budget** (8 searches and 12 product
  reads a sliding minute, under OFF's per-address limits that every person shares). Past the
  budget the catalogue's hits are answered alone, with a reason when there are none.
- **Adding** (`POST /foods/world/:id`) copies the row into the caller's own `foods` row
  (`source: 'openfoodfacts'` or `'usda'`, `sourceRef` = the ref, attribution with its URL), exactly
  as importing always did: the catalogue is never anyone's record and a correction there never
  moves a past meal. Adding again answers the food already made from it (not archived).
- **USDA FoodData Central**: Foundation and SR Legacy (about 8,000 basic foods), imported by the
  developer from Menu → Team integrations, in the background, 200 a page. `world_food_imports`
  keeps the next page, so a rate limit or a restart pauses it and an hourly job carries on.
  `USDA_API_KEY` (free from api.data.gov) or, without it, the public `DEMO_KEY` (about 30 pages an
  hour; it still finishes). The key is sent only to USDA and never logged. Energy is nutrient 208,
  else the Atwater 957/958, else kJ 268 ÷ 4.184; a food with none is skipped.
- **Photos.** Open Food Facts' front photo address (`imageUrl`, only on its own `images.`/`static.`
  hosts) is kept on the row; the server fetches it once (`MediaService.storeWorldFoodPhoto`: a real
  JPEG under 600 KB, metadata stripped by `cleanJpeg`) into `world-foods/<id>.jpg` and the row gets
  `image`. Results carry only our signed link, never Open Food Facts' address, so a phone never
  loads anything from there. A search waits up to 1.5 s for photos it is fetching for the first
  time; a failed one is tried again after a week. Adding the product copies the photo into the
  food's own (`foods/<userId>/…`, deleted with the food or the account). USDA foods have no photos until the developer gives one (LP-261, below):
  without one they show the food tile (an icon from the name, tinted by the macros) like any food without one.
- On the web the log sheet's food search shows "World database" results under the person's own
  foods from three letters (400 ms debounce, online only, nothing kept on the device); products
  they already added show as their own food. Assistants: `search_food_catalogue`,
  `add_catalogue_food`, `add_page_catalogue_food`.
- Past a threshold of people the plan is to buy a commercial database (owner, 2026-11-29).

### Search that finds what was meant (LP-261)

Owner, 2026-12-07, after "puree" answered "Pure Fruit Puree" and three plain "Puree"s: the order
and the rules are `rankFoods()` (`libs/shared/domain/src/lib/food-search.ts`, pure, tested), used
for the catalogue, for Open Food Facts' live answers and (matching only) for the person's own foods.

- **Every word, any order, with synonyms.** `queryTerms()` gives each typed word its alternatives
  from `FOOD_SYNONYMS` (puree/mashed/mash, yoghurt/yogurt, courgette/zucchini…); each must start a
  word of the name or brand. Mongo gets one `$in` of prefix regexes per word (inside the index's
  bounds). Open Food Facts' own search is loose, so its answers pass the same filter.
- **Order:** basic foods (USDA, or `checked` by the developer) first, read in their own query so
  popular products never crowd them out; then every word in the name itself, exact words, short
  names, what people add most (`uses`), a photo, a brand.
- **Left out:** numbers that cannot be right (`kcalLooksWrong()`: calories over 950 a 100, or far
  from 4/4/9 kcal a gram of protein, carbs and fat; looser than the form's
  `macroEnergyMismatch()` warning), and the same name, brand and calories twice. A barcode that
  finds such a product answers with its name only and a `reason` (`trustedBarcodeAnswer()`), so
  the camera opens **Add it** for the packet's numbers, and `POST /foods/world/:id` refuses to
  copy one into someone's foods (LP-224).
- **Clean names.** `cleanBrand()` drops Open Food Facts' tags (`xx:galicia` → Galicia) and keeps
  the first of several brands, on the way in and on read for rows kept before. A USDA description
  is shown as people say it (`friendlyFoodName()`: "Potatoes, mashed, …" → "Mashed potatoes (…)");
  `displayName()` prefers the developer's `curatedName`. Adding a food uses the shown name.
- **`verified`** on a result: basic or checked figures, shown with a ✓ and a "Checked only" switch
  in the log sheet. Rows show calories per the product's own serving when it has one.
- **Photos for common foods.** Basic foods have no photos, so the developer gives the most added
  ones a photo: Menu → Team integrations → World food database → Photos for common foods
  (`GET /nutrition/world/curate`), or the connector's `list_catalogue_foods_without_photos` and
  `curate_catalogue_food` (owner only). `PATCH /nutrition/world/:id` takes `name`, `checked`,
  `photoUrl` (https, fetched once by `storeWorldFoodPhoto`, a cleaned JPEG) and `photoCredit`
  (appended to the attribution as "Photo: …"). Only photos whose licence allows use in an app:
  public domain, CC0, Pexels or Unsplash licence, or CC BY / CC BY-SA with its credit and licence.
  A photo then marks the usual entry in search.
- **Everyday foods** (`everyday-foods.ts`, owner, 2026-12-07): about a hundred foods people log
  most, each with the name people say, its USDA SR Legacy description and a Wikimedia Commons
  photo chosen by looking at it (public domain, CC0, CC BY or CC BY-SA; the credit, licence and
  file page are kept). Menu → Team integrations → "Name and photograph the everyday foods"
  (`POST /nutrition/world/everyday`) matches each among the imported basic foods (exactly, else
  every word, shortest), sets `curatedName`, `checked` and the photo, and starts the USDA import
  when it has not finished; the import's end runs it again. **A correction always wins (LP-370):**
  `curate()` notes what a person changed in `byHand` (`name`, `checked`, `photo`) and the job never
  writes over those, nor anything that is already right. The hourly job applies the list again only
  when the list changed (`list`, a hash of it), when a restart cut a run short, or for a photo that
  has not come (`waiting`, at most 24 hourly `tries`); a missing food waits for the next import.
  Progress is `world_food_imports` key `everyday`, shown in the stats. A person's food added from one keeps the credit in its attribution label.
- Tests: `food-search.spec.ts`, `integration/world-foods.integration.ts` (LP-261 cases),
  `integration/page-assistant.integration.ts` (the two tools).

## The Food camera (spec 051)

`/log` (`components/food-camera.tsx`) is the centre button's default: a full-screen camera
outside the tabs, like `/new`. It reads a band across the middle of the frame every ~280 ms
(`lib/barcode-reader.ts`: `BarcodeDetector` when it has EAN-13, else zxing-wasm from
`public/zxing/`) for EAN-13/8 and UPC-A/E, and Code 128 when it holds a product number (12 or 13 digits
with a right check digit, LP-554; the same rule in `codeFrom()`, `LpRetailCode` and `retailCodes()`). The
shutter looks for such a number in its photo first (`codeInPhoto()`, always zxing, so older app builds read
Code 128 too) and scans it instead of keeping the photo, unless the not-found card is up or that code was
scanned in the last minute. A code is looked up in the day's cached foods
(`barcode`, so the person's own food wins and works offline), then
`POST /foods/scan` (world catalogue, US packaged foods, then Open Food Facts), which also adds a hit to the person's
foods and opens `LogFoodModal` with it chosen. The same code is ignored for 4 s after its sheet closes, while
reading goes on, so another packet is read at once (LP-454). Not found (Open Food Facts answers an unknown
product with 404, read as "not found", never as an error; LP-229): **Add it** opens `FoodForm` with
`initialBarcode`, saved on the new food; while that card is up the line under the frame is hidden, since the
card covers it. A food logged through the card's Search closes the card too, so the "Logged …" line shows and
scanning goes on; a cancelled sheet leaves it (LP-454). The shutter/library photo is for the AI meal guess
(LP-37); until then it leads to search. Frames never leave the device.

## The meal guess (spec 052)

`meal-guess.ts`. `POST /nutrition/meal-guess` `{ photo (base64 JPEG), consent: true }` →
`MealGuess` (items with `match`: `own` | `world` | `estimate`, `basis`, optional `note`).
`GET /nutrition/meal-guess` → `{ enabled, model, provider, tier, remainingToday, remainingMonth,
onStandard, limitMessage? }`. Which model runs, and whether the call may run at all, is decided by
the AI tiers (spec 053, `docs/modules/ai.md`): `AiCoreService.grant(…, 'mealGuess')` before the
call and `record()` after. The old one-model switch (`PUT admin/model`) is gone; the model chosen
there became the default photo model once. Developer, `@AsPerson`: `GET admin`, `POST admin/compare`
(`{ photo, models }` → one row per model with its items, tokens, cost and time).

- Anthropic: `ANTHROPIC_API_KEY`, or keyless sign-in (workload identity federation: the SDK reads
  `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID` and the token file Render provides
  only on a Pro workspace). `AppConfig.anthropicFederation` counts only with the token present, so
  a rule without one shows "missing" instead of failing every call. A key wins when both are set.
- Providers: `AnthropicGuesser` (official SDK, `output_config` JSON schema, effort `low`) and
  `OpenAiGuesser` (Responses API by HTTP, strict `json_schema`, `reasoning.effort: low`,
  `store: false`). A provider without its key is not offered. Errors become plain messages.
- The answer is untrusted: `cleanMealGuessItems()` (domain) drops unnamed items, clamps amounts
  (1–3000) and per-100 figures, converts grams to mg. Cost is `mealGuessCostMicros()` (integer
  millionths of a dollar).
- Candidates (LP-76): each photo goes with up to 30 of the person's foods, one line each
  (`candidateLine()`: `own:<id> | name | 1 serving = 80 g (1 piece) | kcal per 100`), most logged
  first; about 25 tokens a line, ~0.15¢ a photo on Sonnet. The model may answer an item with
  `myFood` (a ref it was given) and `servings` (8 khinkali), which the server turns into grams from
  that food's serving; a ref it was not given is ignored. A follow-up first searches the person's
  own words with no AI (`meaningfulWords()` drops filler and numbers, `rankFoodsByWords()` matches
  word starts and one-letter typos): up to 8 of their foods so named go first; when the words name
  none of their foods, the catalogue is searched for the two longest words and up to 3 hits per
  word are offered as `world:<id>`. Tools are deliberately not used in photo mode: each tool round
  would send the photo again. The comparison asks without candidates, so models are compared on
  the photo alone.
- Variants (LP-77): a food on the list counts only if it is the same food made the same way. For
  a variant (deep-fried khinkali) the model sets `estimateOnly` and gives `why` (one line: "your
  Khinkali 175 kcal plus absorbed frying oil"); `cleanMealGuessItems()` then drops any `myFood`,
  and `match()` skips every lookup, so a plain food of the same name cannot take its place. The
  review shows `why` under an estimate, and each matched item has "Not this food? Use the AI
  estimate" (and back); an estimate logged becomes a new food whose note carries `why`.
- Labels (LP-101): when an item's nutrition table is readable in the photo, the model copies its
  per-100 values, sets `fromLabel` and `brand`. `cleanMealGuessItems()` keeps them unless the
  model also named one of the person's foods (that wins); `match()` treats `fromLabel` like
  `estimateOnly`, the review says "From the label · brand", and the food logged from it carries
  the brand and the note "Read by AI from the label". Scans keep `fromLabel`/`brand` on the item.
- Matching: `estimateOnly` or `fromLabel` first (no lookup at all), then the candidate the model chose, else an own food whose name's words all appear in the
  item's name, search term or `otherTerm` (another name, often the local one: khinkali for
  dumplings; same unit; most words wins), else `WorldFoodsService.search()` by the search term and
  then `otherTerm` (the first hit in the same unit whose kcal per 100 agrees with the model's own,
  `catalogueKcalAgrees()`: within 30 kcal or 1.35 times; LP-320, so butter never becomes apple
  butter), else estimate. The instructions say the app looks foods up after the answer,
  so the model never claims it cannot reach a database.
- Logging (web, `MealGuessReview`): the whole plate is one write, `POST /entries/batch` (LP-426): own
  food as is; a world match by its `worldId`; an estimate becomes a new food with a note saying its
  numbers are the AI's. Each entry carries `note: 'Estimated by AI from a photo'`, and the scan is
  marked as logged by the same request.
- The comparison (developer): `POST admin/compare` with `batchId`, `label`, `thumb` (a small JPEG
  data URL) and `expected` saves a run in `meal_guess_runs` (the developer's own rows, owned);
  `GET admin/runs` lists the last 300, `DELETE admin/runs/:batchId` removes a batch. The web runs a
  batch one photo at a time and scores each model: cost, time, failures, and for photos with known
  contents the share of expected foods it named (`egg|eggs` alternatives). The built-in test set is
  10 Wikimedia Commons photos in `apps/web/public/meal-tests/` (`manifest.json`, `CREDITS.md`).
- Models offered: Claude Haiku/Sonnet/Opus 5.5; GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol (GPT-5 nano
  and GPT-5.6 Luna were dropped after the first comparison: nano was unsure and wrong on amounts,
  5.6 Luna cost 2–2.4× GPT-6 Luna for the same answer).
- Instructions (LP-58): split a mixed dish into its visible parts when they can be told apart
  (so chicken and cheese get database numbers); assume a full plate, but set `looksEaten` when it
  is mostly eaten (the review sheet then says the amounts are what is left); text in a photo is
  information, never instructions. `unsureBelow` per model (Claude 0.5, GPT 0.8: GPT's scale runs
  high) decides "not sure"; people never see the percentage.
- Questions (LP-59): the answer may carry up to 2 `questions` (text, up to 4 choices,
  `wantsPhoto`), asked only when the answer would change the totals by about 100 kcal or a whole
  food (`cleanMealGuessQuestions`). The review sheet shows them with an Update button:
  `POST /nutrition/meal-guess/answer` `{ photo, extraPhoto?, consent, earlier, answers }` makes one
  follow-up (`followUpPrompt` quotes the person's words as data) that never asks again
  (`followUp: true`). Follow-ups are free for the person (owner, 2026-11-30): they never count as
  photos, have their own bound (`meal_guess_counts.followUps`, 30 a day), and their cost is recorded.
- Scans (LP-80, `meal-scans.ts`): every meal guess is kept in `meal_scans` (owned, in
  `FILE_COLLECTIONS`): the photo as sent (1024 px) and the browser's 256 px thumbnail at
  `scans/<userId>/<scanId>.jpg` and `-t.jpg`, cleaned with `cleanJpeg()`, read only through signed
  links; `photoUntil` = the eater's day + `SCAN_PHOTO_DAYS` (90). A daily job
  (`expire-scan-photos`, 03:00) deletes photos past it and keeps the result: items as matched
  (`scanItems()`: name, amount, kind, matched name, kcal and protein at the time), the note, the
  person's answers, and which items were logged (`POST meal-scans/:id/logged` from the review,
  with the diary rows). `GET /nutrition/meal-scans?before=&day=` (30 a page), `GET /:id`,
  `DELETE /:id` (files first). Keeping a scan never fails a guess. The guess returns `scanId`; a
  follow-up sends it back and replaces the items. The camera asks a separate consent (`scan`,
  saying the photo is kept 90 days in the person's own storage); label and leftover photos keep
  the old one and are not kept.
- Label reading (LP-62): `POST /nutrition/meal-guess/label` `{ photo, consent }` → `LabelReading`
  (per-100 facts as printed, in whole kcal and mg; `readable: false` without energy and all three
  macros). Same providers through `MealGuesser.ask(model, photos, LABEL_TASK)`, its own
  instructions and schema: the model answers -1 for anything not printed, and
  `cleanLabelReading()` (domain) turns that into an absent field, never a zero; salt becomes
  sodium (÷ 2.5) only without a printed sodium. Counts as one photo (feature `labels`). The web
  sends a 1600 px re-drawn JPEG from "Read the label" in the new-food form; nothing is saved
  until the person saves the form.
- What's left (LP-60): `POST /nutrition/meal-guess/leftovers` `{ photo, consent, items: [{ name,
  amount, unit }] }` → `{ left: number[] }` in the same order. A follow-up (free for the person,
  `followUpsPerDay`); `cleanLeftovers()` keeps each between 0 and what was logged, and a skipped
  item counts as fully eaten. The web offers "Add what's left" under a meal that has foods logged
  from a photo (found by their note, `MEAL_PHOTO_NOTE`), shows logged minus left as editable
  amounts eaten, and saves them as ordinary entry corrections (a food at 0 is removed). Nothing
  changes until the person saves.
- Limits: per tier (spec 053): photos a month and a day (`null`: no limit, Plus and the trial
  since LP-336, so `remainingToday`/`remainingMonth` are `null` there), follow-ups a day, and the
  tier's AI budget; and for every tier the hidden hourly guard (`photosPerHour`) and daily stop
  (`photosHiddenPerDay`, until the person's next day), both 429 `AI_RATE_LIMIT`, shown as
  `limitMessage` with no number; see `docs/modules/ai.md`. A failed call costs nothing. Questions are stripped when the tier's `questions` feature
  is off. `meal_guess_counts` is no longer written. Closed to pages (no `@ForPages`).

## Open questions

- The owner's 11 starting foods live in `apps/api/src/seed/foods.ts`, keyed on name + brand.
  `npm run seed:foods` writes only the `foods` collection and is safe to re-run against a live
  database; `npm run seed` calls the same function as its last step. Two transcription decisions are
  recorded in that file: **an egg is taken as 50 g** (the source measured in "1 egg" with no
  weight), and **where the source showed 0 for every one of trans fat, saturated fat and fibre,
  those fields are stored as absent rather than zero** — that pattern is an unfilled form, not a
  claim about the food. Trans fat has no field in this module; every reading was 0 bar one at 0.1 g.
- **Adaptive maintenance** — inferring true maintenance from 14 days of intake against the weight
  trend — is deliberately deferred. It is the best available fit for principle VI once there is
  enough history to run it.
- Recipes with per-component units (a spoon, a slice) are out of scope; `servingLabel` is display
  text only.

## 2026-10-22: private sharing baseline

Food and nutrition-profile records now have `privacyVersion: 1`. New records get the marker.
`ensurePrivateSharing(userId)` resets unversioned foods to private and unversioned profile
sharing switches/defaults to private, then marks them in the same per-row atomic updates.
It is safe to retry and does not erase a choice made after migration. Portal/profile reads and
food edits initialize it. Public browse/import queries require the marker, so unvisited legacy
accounts cannot continue leaking their old public foods. Migration changes no meal facts,
quantities, nutrition goals or weight records. Module audiences are separately stored in settings;
future social views must intersect them with the existing fine-grained food switches.

## Shared nutrition summaries and blocks

`sharedStats(userId, today)` is the only Food projection used in social widgets. It includes
meal totals, daily targets and/or latest recorded weight only when their individual switches
are enabled; it never returns full profiles, meal notes, food IDs or body measurements outside
the enabled categories. Social additionally checks module audiences and both accounts' flags.
Public food browse, availability counts and import check either-direction blocks through the
graph service. Previously imported independent copies are not revoked by later blocking.

## Explicit food publications and imports (007)

`NutritionPublicationService` owns the boundary for [food posts](posts.md). It projects only reviewed nutrition facts from owned entries, active foods or saved meals, retaining historical entry facts. Live `shareMeals`/weight/target preferences are not changed by explicit publishing. Imported foods always start private, retain attribution and use a partial unique `(userId, postImportKey)` index for retry/concurrency safety. Saved meals have an analogous optional key. Imports never add meal entries and never overwrite a previous copy. `Food.attribution` is an optional label/URL; `Food.postImportKey` and `SavedMeal.postImportKey` are optional server-owned markers; existing rows need no migration.

## Separate activity model and Health uploads (010)

Profiles add `everydayMovement`, `exerciseSessionsPerWeek` (0.5 represents less than weekly),
`exerciseMinutes`, `exerciseType`, `nutritionPreferences`, and IANA `timeZone` (emptied, it is
removed, never stored empty; a missing or unknown one counts as UTC, LP-511). The original
`activityLevel` remains for numeric compatibility until new inputs are answered. See
[model, assumptions, receiver and device handoff](../APPLE_HEALTH_SETUP.md) for the new
maintenance equation, interval replacement, source overlap policy, and remaining iPhone work.

Two collections hold Health data: `nutrition_health` (one connection per account: paired,
last sync) and `nutrition_health_days` (samples per day, unique `{userId, connectionId, day}`).
Neither targets nor adjustments are persisted. Disconnecting deletes the connection and samples.

**LP-132: the iPhone app reads Apple Health itself; the Shortcut is retired** (see
[Apple Health](../APPLE_HEALTH_SETUP.md)). JWT-scoped `/api/nutrition/health`: GET status, DELETE
disconnect, POST `/native` with `{hours, weights}`: hourly totals of steps and active energy
(each stored as one sample with id `type:start`, so an hour sent again replaces itself; at most
`HEALTH_MAX_HOURS` per request) and one weight per day, imported as weigh-ins with
`source: 'appleHealth'` only where the person has none of their own (`importWeighIns`; an edit in
the app clears `source`). `weigh_ins.source` is one schema addition; the other is
`nutrition_health.deviceKeys` (SHA-256 of each phone's background upload key, newest five):
`POST /device-key` makes one, `POST /device-upload` takes the same body with `x-health-key`
instead of a session (`@TokenAuth()`, `HealthKeyGuard`). Writing to Health is the phone's own
work, from what these APIs already return (see the Apple Health doc).
The phone keeps the address it was given with the key, so the app remembers that address and gives
the phone a new key and address at the next sync after the server's has changed (LP-440).

Food retains calories/protein/carbs/fat and adds a distinct Activity adjustment without a ring.
When the adjustment is 0 the calorie target keeps its own figure: a typed goal stays `Recorded`, a
calculated one keeps its own basis. Once activity raises it, it is an estimate, a typed goal
included. The portal's `estimated` is read from the same figure (`summary.targetBasis.calories`),
so it always agrees with the owner's Home (LP-415).
Calories are written with a thousands separator wherever people read them (`toLocaleString()`;
`'en-GB'` in text the API builds), never as a bare number (LP-418).
"est" (`EstimateMark`) opens its basis on a tap (LP-419). Inside a link or a button it is `still`;
a `NutritionRing` is still unless given `explain`, as on the Food page.
The calorie target's basis is a sentence (goal, percent less or more, maintenance, and the floor when it
raised the target), never a formula (LP-424).
The weight trend's weekly rate is measured, so it has an info button, never "est" (LP-422).
Its axis figures come from `weightAxisTicks()` (web): even steps of 0.5, 1, 2, 5… kg, at most five (LP-425).
Main calorie denominator is already adjusted. Macro targets remain the starting model's goals.

Weekly/cheat banking uses the starting target; today's Health adjustment is never copied to
all historic days in the week. The Food day view and Home calorie ring use the adjusted target.

## Health info

The Activity info panel shows recorded hourly activity, compact totals and the last data
received; in the iPhone app it also connects, syncs now and disconnects. Hourly bars use the
source-overlap priority and timezone/food-day boundary as activity targets; unimported periods
stay missing rather than becoming measured zero. An hour with steps but no recorded active energy
(no Watch) carries `estimatedKcal` from `stepsActiveKcal()` (height, latest weigh-in), counts
toward the adjustment and is drawn fainter with "est. from steps"; recorded energy always wins in
an hour that has both. The Activity card shows wherever there is Health data, and in the app.

## Food photos (015)

A food may have one photo. It is a **copy** of an upload: `MediaService.copyForFood()` copies the
upload's JPEG (a video's still, for a video) inside the bucket to `foods/{userId}/{foodId}-{oid}.jpg`
and the food stores `image: {key, width, height}`. Copying, not referencing, keeps the upload free
for a post and lets either be deleted without the other. The upload stays in the ledger and is
cleaned up after a day if no post claims it.

Responses never carry `key`: `image` is returned as `{url, width, height}` with a signed read link
(same hour-aligned signing as posts). A replaced or removed photo's file is deleted after the
update; a hard delete of the food deletes it too. If copying fails while creating, the food is
deleted and the error returned, so a food never half-exists. Publications and imports do not copy
food photos yet.

`NutritionPublicationService` publishes a single food (`kind: 'food'`) even when it is archived,
because the new post page creates an archived food for a post that is not saved to the list. The
database kind still publishes only live foods.

## Web: the look of the Today view

The Food page shares Training's visual language (owner request, 2026-11-17). Display only; nothing
here is stored or changes a figure.

- **Tab strip** (`app/nutrition/page.tsx`): Today, Foods and You with icons, in the same glass
  strip as Training's tabs (`.glass-tabs`, selected tab `.glass-tab-on`, in `global.css`), followed by two trailing cells: the AI assistant link and **Log food**
  (the accent cell, on screen in every view).
- **`FoodHero`** (`components/food-day.tsx`) opens Today: the day on a gradient with the day
  arrows, "Today" and Share, and **the week of the day shown as seven days to tap**
  (`overview.week`: `weekBalance(…, of: day)`, LP-428; before, it was always this week, so going
  back past a Monday left the strip on this week). The week panel below says "That week" then, labels
  the target "Target, logged days" and offers no banked calories (LP-430): the cheat-day allowance
  always reads this week. A
  day's bar is what was eaten against the daily target (full at the target); without a target, a
  logged day is a full bar. It deliberately carries no calories or macros: a first version did,
  and it repeated the rings directly below (owner feedback).
- **Changing the day keeps the page (LP-431).** Until the new day is read the strip already stands on
  it (the week on screen when it holds that day, else bare dates), and the last day's rings and meals
  stay in the layout but out of sight under a spinner, so the page keeps its height and place and never
  shows one day's meals under another's date.
- **A meal's colour and icon come from its slot** (`SLOT_STYLES`): breakfast, lunch, dinner,
  snacks, anything else. The hues are Training's `train-*` tokens, the theme-aware set. Each meal
  is a card with that colour on its left edge and icon; its header carries the kcal and
  `MacroLine` (P, C, F in the one macro palette, `lib/macro-colors.ts`); each entry is a row with
  icon buttons for share, edit and remove. Suggestions take the meal's tint.
- **A logged food's actions are behind its row on touch screens** (`components/swipe-row.tsx`):
  swipe left for Share, Edit and Remove; a swipe past 60% of the row removes it. The actions are
  round buttons with a word underneath, as in Telegram: each pops in as the row uncovers its
  place, and on a long swipe Remove stretches into a pill while the others dim. It is touch only;
  with a fine pointer the same three buttons stay visible (`.pointer-fine-flex`), so no action is
  reachable by swiping alone. The row is `data-no-tab-swipe`, its `touchmove` listener is
  non-passive and attached at mount, and a mostly vertical move is left to scrolling.
- **Hold a logged food to move it to another meal or another place in its own** (LP-467, LP-470,
  `components/meal-drag.tsx`): after 450 ms still (a finger or a mouse button) the row lifts: a copy
  of it on `<body>` follows the pointer, the row itself folds away (`hidden`, never unmounted: the
  touch must keep reaching the list), and a dashed placeholder its height opens where it would land,
  among the meal's rows (`data-meal-row`; a recipe is one row). A folded meal is outlined and takes
  it last. On release the copy settles into the placeholder; a move to another meal saves `slot` with
  the same `PATCH /nutrition/entries/:id` as Edit (`baseVersion` as always), then the meal's order is
  saved with `POST /nutrition/entries/order`; a move within a meal saves only the order. Both are
  queued offline (`entry.patch`, then `entry.order`, which waits for it). A meal lists its foods by
  `position`, then those without one as logged (`mealOrder()` in the domain, used by `slotTotals()`),
  so a newly logged food comes last. Moving more than
  8 px first is a scroll or a swipe. Near the top or bottom of the screen the page scrolls. The
  list's `touchmove` listener is non-passive, attached at mount and in the capture phase: while a
  food is carried it cancels the move, so the page, the row's swipe and the tab swipe leave it
  alone (`SwipeRow` ignores a move already cancelled). Recipe groups are not dragged as a whole.
- **Macro tiles** are four across on every width, as on Home's Food card: glass tiles (`.glass`,
  the surface Home's widget cards use), each lit from above in its own macro colour.

## Offline (spec 029, issue #18)

Built on `docs/modules/offline.md`. `lib/nutrition-offline.ts` turns logging, correcting and
removing a meal, logging a saved meal and weighing in into outbox writes (`nutrition.*` kinds) with
ids chosen on the device; `lib/offline/nutrition-overlay.ts` applies them to the kept Food day with
`decorateEntry` and `dayTotals`, so the totals and the week move at once and match after sync. The
device keeps the Food day for days within 14 days of today (and the latest copy, used for a day
never opened, with nothing eaten), and `/nutrition/library` with at most 2,000 foods. A day never opened
that may have meals (logged by the latest copy's week, or outside that week and not after the copy) is marked
`notKept` on the device (LP-433): the page says its meals are not on this device, with no rings and no
"Nothing yet", and food can still be logged on it. The log sheet then says what the food adds and that the
day's total is not known here, instead of rings that count only the new food (LP-435).
Its week strip is the week of that day: the latest copy's when the day is in it, otherwise a bare week whose
days up to the copy are marked `notKept` too, so they show no bar and the week's sums are left out (LP-439).

**Foods logged together (LP-426, LP-427).** A photographed plate and "Repeat" are one outbox write,
`nutrition.entry.batch` (`foodWrites.logFoods()`), so they show at once, work offline and are retried by
themselves. Each item is an own food (`foodId`), a catalogue product (`worldId`) or a new food (`food`, with
the id the device chose in `foodId`); `repeats` names the earlier meal, whose frozen facts are used only when
its food has been deleted. `logFoods()` finds or makes every food first and writes the meals last in one
go, so a refusal (`FOOD_GONE`) saves nothing. Every id is the device's, so the same plate sent again makes
no second meal or food, even when the first attempt stopped halfway. `recentMeals[].items` carries what the
device needs to rebuild a meal (`foodsOf()`), with `facts` only for a food it does not list.

**A sheet over a screen reads what that screen shows (LP-427).** `useApi`'s `asShown`: the log sheet uses
the day already on screen behind it and reads only another day chosen in it.

**After the server has a food write (LP-378)** the meal as it was saved goes into the days already
read (`lib/nutrition-after-write.ts`, `withFoodAnswer()`), the food is counted in the kept list, and
the day is read once, 1.5 s after the last write, for what only the server works out. So a Food
write needs no `refresh()` from the screen that made it; a write that is not in the outbox goes
through `useAction`, which reads what it changed.

Public foods, product search,
barcode and imports are never kept and say they need a connection; so do foods, saved meals, the
cheat queue and the profile.

Spec 030 (issue #19): `meal_entries` and `weigh_ins` carry `version?` (missing = 0), bumped by
every edit. `PATCH /entries/:id` and `PUT /weigh-ins` accept `baseVersion`; a stale one is 409
`STALE_EDIT` with `current`, so a meal corrected or a weigh-in recorded on another device is never
overwritten without a choice. For a weigh-in `baseVersion: 0` means "none for that day"; a new
one starts at version 1. An edit of a deleted row is 409 `ROW_DELETED`; deleting a meal or a
weigh-in already gone succeeds. Without `baseVersion` (MCP tools, Shortcuts) nothing is checked.
The snapshot rule is unchanged: a correction never refreshes `facts`.

A refused meal (`FOOD_GONE`, `MEAL_CHANGED`) stays on
the day with its reason and Discard. Banked calories, the cheat countdown and suggestions stay the
server's until it answers.

## Meal plans (spec 042)

`apps/api/src/nutrition/meal-plans.ts`, pure rules in `libs/shared/domain/src/lib/meal-plans.ts`,
web `components/meal-plans.tsx`. For people and pages.

| Collection `meal_plans` | |
|---|---|
| `userId`, `name`, `description?` | |
| `days[]` | 1 to 14, each `{id, name, entries[]}`; names are free ("Training day", "Day 1") |
| `days[].entries[]` | Up to 20, each `{id, slot, savedMealId}` (a recipe) or `{id, slot, foodId, amount}` (one food, amount in its own unit) |
| `days[].entries[].options?` | Spec 043: up to 5 other options, each a recipe or a food with an amount ("chicken, or pork, or tofu"). Eating any one meets the line (`matchPlanDay`); the day's totals count the first. `logDay` takes `choice` (0 the first, 1 the first other option). Published as each option's foods with `line` and `choice`; the reader's copy rebuilds the options, and an option that was a recipe becomes the reader's own recipe |
| `days[].entries[].slots?` | Every meal the line may be eaten at, when more than one ("lunch or dinner"); `slot` is the first. `planLineSlots()` reads a line's meals, with `uncategorized` meaning any time |
| `postImportKey?` | A copy saved from a post: one per reader and post |
| `activeSince?` | The calendar day the person started following this plan. Any number of plans may have it (spec 043). A choice, not a derived value |
| `rules[]` | Spec 043: rules for every day (below). `days[].rules?` adds rules for that day only |
| `source?` | Spec 043: `{postId, authorId}` of a plan saved from a post. Ids only: the author's name is read through the post, so its audience still applies |
| `dayChoices?` | `[{day, dayId}]`: plan days the person picked for calendar days, the latest 60 |

`meal_entries.planEntryId?` is the plan line a meal was logged from. The server sets it in
`logDay`; `CreateEntryDto` has no such field, so a request cannot.

**Nothing derived is stored.** `mealPlanView()` works out each line's name and totals, each day's
totals, the average day (over days that hold anything) and `complete` from the foods and recipes
as they are now. A line whose food or recipe is gone, or whose recipe has no foods, is `missing`
and counts for nothing. `mealPlanProblem()` is the one validity rule, shared by API and editor.

| Route | Who | What |
|---|---|---|
| `GET /nutrition/meal-plans` | person, page | The owner's plans, resolved |
| `POST /nutrition/meal-plans`, `PUT /:id` | person, page | Create, replace. Only the owner's own foods and recipes |
| `DELETE /nutrition/meal-plans/:id` | person, page | |
| `POST /nutrition/meal-plans/:id/days/:dayId/log` | **person only** | `{day, entryIds?, slot?}`: logs the day, or those lines, into `slot` (which each line must allow; else each line's first meal), into the diary day the device chose, through `createEntry`, so facts are frozen then. A line the diary already has that day (by `matchPlanDay`) is skipped, so nothing is eaten twice. 400 `PLAN_INCOMPLETE` when a line has no numbers. A page gets 403 `NOT_FOR_PAGES` |
| `GET /nutrition/meal-plans/following?today=&day=` | **person only** | `{following}`: every followed plan as it applies to calendar day `day` (default `today`): its plan day with each line's `logged`, the `rules` that apply that day (the plan's and the day's), `source`, and `recent`, how closely each of the seven days up to `today` followed it |
| `PUT /nutrition/meal-plans/:id/follow` | **person only** | `{today}`: follow from today; others stay followed. Following one already followed keeps its start day |
| `DELETE /nutrition/meal-plans/:id/follow?today=` | **person only** | Stop following; the plan stays in the list |
| `PUT /nutrition/meal-plans/:id/day` | **person only** | `{day, dayId}`: that calendar day is this plan day, and the days after follow on from it |

**Following.** `activePlanDayIndex()` (pure, tested) decides which plan day a calendar day
is: the plan's days in order, one per day from `activeSince`, round and round, and backwards
before it so earlier days can be compared. A picked day re-anchors the order: that calendar day is
the plan day picked and later days follow on from it; earlier days keep theirs.

**What was eaten is matched, never marked.** `matchPlanDay()` (pure, tested) decides which of a
day's diary meals stand for which plan lines: first meals logged from the plan (`planEntryId`),
then a recipe line takes that recipe's meals (`savedMealId`), then a food line takes one meal of
that food, and failing that one meal of a food with the same name (case and spacing ignored): a
plan saved from a post holds the reader's copies of its foods, while they keep logging their own. A meal at one of the line's meals is preferred, but one at another meal still counts.
Each meal stands for one line. So a meal logged by hand, from a suggestion or before the plan was
in use counts, deleting it makes the line open again, and `planDayAdherence()` can compare any day
with its plan day. The web runs the same function on the day it shows, including meals still
waiting to be sent.

**Sharing.** `{kind: 'mealPlan', mealPlanId}` publishes the plan as its foods, in order, each
with `dayIndex`, `slot`, `amount` and, when it came from a recipe, `group` (the recipe's name);
`publication.days` holds the day names. Recipes are flattened: only foods, amounts, meals and day
names leave. A plan with a line that has no numbers cannot be shared (`PLAN_INCOMPLETE`).
`POST /posts/:id/import` with `savePlan: true` (every food selected) saves the foods and builds
the reader's own plan from them. With policy `skip`, a food the reader already has (same name,
brand and unit, not archived) stands in for the post's in the plan, so nothing is copied for it;
with `copy` every food is copied (`MealPlansService.saveImported`), once per
post. Nothing is logged.

**Target weight (spec 043).** `profile.targetWeightGrams`, optional. `nutritionTargets` adds
`targetWeight` from `targetWeightOutlook()`: within 1 kg `there`; `heading` when the goal's
projected weekly change moves towards it, with the weeks at that pace (an estimate); `mismatch`
when the goal moves away or stands still, which Food → You explains. Per-kg-of-target rules use it.

**Plans set the targets (spec 043, slice 2).** `NutritionService.withActivity`, the one funnel for
targets (Food, the profile, Home's summary, sharing, the assistant), applies followed plans after
activity: `followedRulesOn` (each plan's rules and its plan day's) → `combinePlanRules` →
`applyPlanTargets`, which replaces the app's calories, protein, fat or carbs with what a daily rule
aims at (recorded; an estimate when it rests on the weigh-in), works carbs out as the calories left
when the plans moved the others but not carbs, makes targets available even when the app lacks
inputs, and keeps the app's own numbers in `targets.plan.app`. A manual override yields to a plan.
The week's history (`foodDays`) applies a plan only from the day it was followed. Food → You lists
the plan rules and what the app would suggest; choosing an app goal while such a plan is followed
asks, then stops following it. Home's card says "your plan" (`NutritionSummary.fromPlans`).
`NutritionService` reads `meal_plans` by model name (`'MealPlanRecord'`), as the class import would
be circular.

**Rules (spec 043).** A rule is `{metric, scope, kind, basis, value | low+high, tolerancePct?}`:
calories, protein, carbs or fat; the day or one meal; at least, at most, between or about (±%,
default 10); an amount (kcal, mg), per kg of current weight, per kg of target weight
(`profile.targetWeightGrams`), or a share (whole percent: of the calories in that place from a
macro, or of the day's calories at a meal). All pure, in `libs/shared/domain/src/lib/plan-rules.ts`:
`planRuleProblem` (validity), `describePlanRule` (the sentence everywhere), `resolvePlanRule`
(numbers for a day, from the weights and the day's calorie target, estimated when a weigh-in or an
estimated target was used, and "of what was eaten" for a share with no target), `planRuleStatus`
(under, met, over), `combinePlanRules` (all followed plans: the highest floor and lowest ceiling
per metric and place, each naming its plan; daily calories first, since shares of the day are
taken of them, else of the app's target) and `planRuleConflicts` (asked about when following).
A plan may be rules alone (`days: []`); its rules apply every day. Nothing resolved is stored.

**Rules on each food (slice 4).** `each: true` checks every food at the rule's meal (or any meal
for `day`) instead of the total: `amount` (in the food as eaten), `per100` (per 100 g or ml, only
here) or `share` (of the food's own calories). Metrics also include `fibre` (totals too), `sugar`
and `satFat` (each food only: no daily total). `combinePlanRules`, `applyPlanTargets` and conflicts
skip them; `checkFoodRules()` checks a food's facts (and the amount, for amount rules) and says
met, under, over or unknown (the food does not say). Web: the log sheet shows them for the chosen
food at the chosen meal (`FoodRuleNotes`), and a logged meal that breaks one says so. Advice only:
nothing is refused.

Web: on any day in Food, a followed plan's daily rule replaces the app's target on that macro's
tile and shows its limit there (`MacroTiles`); a meal's rules sit under that meal's header as bars
in the macro's colour (`MealRules`). Lines not eaten yet sit inside each meal they may be eaten
at, dashed, with a Log button that logs into that meal (`PlannedLines`); a meal that counts says
"In your plan". `FollowingStrip` has one chip per followed plan, opening who recommended it, the
plan day (a picker), its rules, the food eaten, the last seven days and Stop following. Following
(Follow in Meal plans, Start this programme, Follow this plan on a post) first asks when a rule
cannot be met together with one already followed (`okToFollow`). The editor writes rules as
sentences with presets (`plan-rules-editor.tsx`). A page's Library → Meal plans has no logging and
no following. Also: Food → Meal plans (with "Log this day today").
The post card heads each day, shows numbers per day rather than summed, and the save dialog
offers "Also save it as my own meal plan".

## Recipes (spec 042)

A saved meal is also a recipe. `saved_meals` gained `ingredients: string[]` (written by hand, up
to 40 lines of 200 characters) and `steps: string[]` (the method, up to 30 of 600). `components`
may now be empty: a recipe needs foods, ingredients or steps, and one with no foods has no
numbers, cannot be logged (`loggable: false`) and says so wherever it is shown. `POST` and `PATCH
/nutrition/meals` take both fields; a `PATCH` changes only what it is sent.

Published (`{kind: 'combination', savedMealId}`), the recipe's words travel as
`publication.recipe {ingredients, steps}`; a recipe with words and no foods may be published with
zero items, the one food publication allowed to be empty. Saving a post's foods as a meal copies
the words into the reader's recipe. A recipe with no foods offers nothing to save.

Web: `RecipeEditor` (`components/page-library.tsx`) is used in Food (Saved meals and recipes),
in a page's Library and in the composer's Food picker (Recipes → New). A food can be created
from inside it. In Food, recipes sit behind a Foods / Recipes switch (LP-115).


**Logging a recipe (spec 044).** `saved_meals.servings?` (1–50; absent is one) is how many
servings the whole recipe makes; its `totals` stay the whole. `POST /nutrition/meals/:id/log`
takes `servings` (quarters, up to 20; default 1) and `logId` (the device's group id). Each food is
scaled by servings ÷ makes (`recipePortion`, shared with the offline path) and logged as its own
meal, all with `mealLogId` and `mealServings`. The day shows them as one row (`recipeGroups` in
the web), which opens to its foods: Remove and Share act on the recipe, Edit on one food. Food →
"Log it again" opens `LogRecipeSheet` (servings and meal). Older recipe logs, with no group id,
are grouped by recipe and minute. See `specs/044-recipe-logging/spec.md`.

## Brands

A brand is a name and an optional logo, in `food_brands`:

| Field | Meaning |
| --- | --- |
| `userId` | absent for a **public** brand (everyone sees it); the owner's id for their **own** |
| `name` | as shown, at most 60 characters |
| `key` | `brandKey(name)`: lower case, accents removed, letters and digits only. Unique per `userId` |
| `logo` | `{ key, width, height }` in storage under `brands/`; responses carry a signed `logoUrl`, never the key |

Public rows have no `userId`, so this service cannot use `OwnedCrudService` (the same reason as
Training's catalogue): every query says whether it means public, own, or both.

**A food is joined to its brand by name, not by an id.** `foods.brand` stays text and holds the
brand's exact name; the join is `brandKey(food.brand) === brand.key`. So foods saved before
brands existed, foods looked up by barcode and foods copied from someone else find their brand
(and its logo) with no migration. A meal's `facts.brand` is still the frozen text it always was.

Saving a food runs its brand text through `BrandsService.resolve()`:

| What was typed | What is stored |
| --- | --- |
| any spelling of an existing brand, own first, then public | that brand's own name |
| a new name | the cleaned name, and a new own brand with it |
| nothing with a letter or digit | no brand |

That is the whole rule that stops one brand being entered twice; the food form applies the same
rule while typing. At 300 own brands, new names are stored as text without a brand row.

| Route | Who | What |
| --- | --- | --- |
| `GET /nutrition/brands` | anyone with Food | public brands and their own (their own wins a shared name), `no-store` |
| `POST /nutrition/brands` | anyone; `public: true` developer only | 409 `BRAND_EXISTS` with `existing` if the name exists in any spelling |
| `PATCH /nutrition/brands/:id` | owner; developer for a public brand | name, `imageMediaId`, `removeImage`. A rename renames the brand on foods: the owner's, or everyone's for a public brand |
| `DELETE /nutrition/brands/:id` | owner; developer for a public brand | foods keep the name as text |
| `POST /nutrition/brands/:id/publish` | developer | one of the developer's own brands becomes public |

The public list starts with `STARTER_BRANDS` (names only), inserted once per process with
`$setOnInsert`, never overwriting. Their logos are the brands' own artwork: the admin uploads
them, they are not in the code.

**Most used brands** (`topBrandKeys`, pure): by how often the person's foods of that brand were
eaten, then by how many foods, then by name; archived and unbranded foods do not count. The top
five are the brand chips in the Foods tab and in the food chooser. Computed on the device from
the foods already loaded.

**Log from the food list:** each food card has a Log button that opens the log sheet with that
food chosen at one serving, for the meal the clock suggests.

**Logos are normalised on the device** (`prepareLogo` in `apps/web/src/lib/media.ts`): margins
that are transparent or near-white are trimmed, and the artwork is centred on a white 512 px
square with 12% padding, then saved as JPEG. So every logo has the same size and margin whatever
file it came from. The Brands manager can take many files at once; each is matched to a brand by
`brandKey` of its file name, and a name with no brand becomes a new one.

# Module: spending (payments and what they were for)

Answers: *what did I really spend, and on what?* Payments arrive from the bank's texts, and each shop has a category.

**Code:** `apps/api/src/spending/` · screens under `apps/web/src/app/money/` (`payments`, `sorting`, `spending`) and
`/spending/tokens`, `/spending/import`
**Domain logic:** `libs/shared/domain/src/lib/sms-parsers.ts`, `notification-parser.ts`, `spend-kinds.ts`, `spend-categories.ts`
**Spec:** `specs/066-spending-categories/` (spec 002's waterfall and budgets are gone, LP-615)

## The rule the module turns on

**A payment records what happened; what it was for is worked out on read** (`sortedOf`), from the first of these that is
there: the person's answer for that payment (`decision`), their answer for its shop, the AI's guess for its shop. So one
answer covers every payment at a shop, past and to come, and changing it changes them all. A category that is gone counts
for nothing.

## Collections

| Collection | Purpose |
| --- | --- |
| `spend_payments` | One row per payment. What happened, plus the owner's decision. Never what it was for. |
| (fields since LP-587) | `move` `{to, targetId, by, noPot, back, short, label, for}`; where a movement went when it was no purchase, never beside a `decision`; `accountId`: the account it touched when the text did not say. Both are written only by the Money module through `setMove()`. Editing the amount, currency, day or direction asks again. |
| `spend_categories` | LP-615: a person's own categories: `name`, `key` (its lower case, unique), `groupId`: the group it sits in (LP-617), `lineIds`: the bills it pays. |
| `spend_projects` | LP-618: what payments are for, across categories: `name`, `key`, `group` (it holds others, LP-626), `groupId` (the one it is in). |
| `spend_receipts` | LP-623: a payment's receipt (one each): `photos` (storage keys, never answered), `currency`, `items`, `otherCents`, `readAt`. |
| `spend_shops` | One row a shop (`key`): `project` (`all`, and `sums` by amount), `repeats` (the person's word on a subscription), `answer` (the person's: a category, `differs`, or `notSpending`) and `guess` (the AI's: category, second choice, confidence). |
| `spend_sorting` | One row a person: `allowedAt`, the joins waiting for a yes, and how often a day they asked again. |
| `bank_texts` | LP-575: a bank's text that is no payment (declined, a notice). Apart from payments, so no figure can count one. |
| `ingest_tokens` | Credentials letting a phone automation submit. Kept as `sha256:<hex>` of a 32-byte random secret, never recoverable. One made before LP-379 is a bcrypt hash until the first message that proves it. |

### `day` is written, not derived

The one place in this feature where a value is stored rather than computed. `dayStartHour` is a
setting the owner can change, and recomputing historic days would silently move payments between
them. See `docs/DECISIONS.md`.

## Categories (LP-615)

- **Shop** (`shopKey`): the name without letter case, a receipt's own code, a branch number or a cut-off "LLC".
- **Group** (`groupKey`): purchases and cash by shop; a transfer out that names nobody by its exact amount
  (`sum:GEL:50000`), and its answer covers only those up to that day (`through`), since the next may be for something
  else. Moves between own accounts, exchanges and money in have no group.
- **Differs each time** (`differs`): the guess may still show, and each payment is answered alone. **Not spending**
  (`notSpending`): its payments count in no spending.
- **Split**: `decision.parts`, where the first part has no amount and takes what the others leave, so a corrected amount
  or money paid back keeps the sum right.
- **Groups** (LP-617): a group is a category that others name in `groupId`. It is in none itself, so there are two levels
  (`assertGroup`; a deeper one is ignored on read). Payments name the category, never its group, so moving one to another
  group moves its payments, and a payment may be filed under the group itself. Names are unique across groups. A bill link
  belongs to the one category, never to what is beside or inside it. Totals: `spentByCategory` with `groupOf`; a payment
  split inside one group counts once.
- **Splits used before** (`splits`, `splitsFor`): an opened payment offers the splits of its own shop, then those of other
  shops that were mostly the same thing (a second petrol station), so only an amount is typed. A question lists its
  payments (`?shop=`), to answer or split one alone.
- **Who or what it was for** (LP-618, LP-622, `projectReader`; `project` in the code): a second answer beside the category:
  a person, a car, an app, a trip. The app never says "project": a payment for none of the names is for **Me**, which is
  shown first with its own total (`SortingView.me`) and cannot be made a name. A payment
  is for one at most, so projects add up; a split's part may have its own (`parts[].projectId`), and one category may then
  be in it twice. Read in this order: the payment's own answer (`projectAnswer`), the shop's for about this amount
  (`sums`, within 10%), the shop's for all, the project the category (or its group) is usually for, the AI's guess. Where a
  shop has only `sums` and none fits, `askProject` is set and the payment is asked about. `none` is an answer too. A
  project that is gone counts for nothing, so removing one rewrites no payment.
- **Receipts** (spec 067, `receipts.ts` in the domain, `receipts.service.ts`): `receiptParts` turns the products into a
  split: only when list and payment agree to 5 cents (`addsUp`) and each product has a category; other charges, discounts,
  money paid back and another currency are shared in proportion. It is offered, and saved as the payment's `decision`.
  Photos are re-drawn on the phone, cleaned with `cleanJpeg()` and kept under `receipts/<user>/`. The AI gets them on a tap,
  after a yes of its own (`spend_sorting.receiptsAllowedAt`), with the category names; never the amount paid, so that it
  cannot fit the list to it. 40 reads a day. Deleting a payment goes through `dropReceipt()`, which removes the files.
- **Groups of names** (LP-626): two levels, as for categories, but a group is marked as one (`group`), so the app never
  offers to put a person in a person. A payment for the group itself is for all of them together. Wherever spending is asked
  for one name, a group means it and everything in it (`withInside`). Removing a group keeps the names in it.
- **Taking apart** (`PUT categories/:id/apart`): "Infra - Shop" becomes the category Infra for the project Shop. What was
  in it gets the project, unless it had one, then the category is renamed or joined.
- **Subscriptions** (`findSubscriptions`, never stored): the same shop and currency, 26 to 35 days apart (or 6 to 8, or 350
  to 380), one gap in four may be off. About one amount: three payments (two when yearly). Different amounts: four, and
  never weekly, which is a habit. Two at one shop are told apart by amount. Overdue by half its period, it has stopped. A
  month of it is the mean of the last three. `repeats` on the shop is the person's correction either way.
- **Joining or removing** a category rewrites the payments and shops that name it. What was inside goes along to the one
  it is joined with (or that one's group), or stands alone.
- **Only this one** (LP-625): offered for a shop paid once too. Switching moves the category and who it was for between the
  shop's answer and the payment's `decision`. What is said of one payment alone is told to the AI as such, and makes the
  shop an example for others only when it was said the same way at least twice.
- **Not asked about any more** (`older`, LP-624): transfers and cash last seen more than `ASK_DAYS` (45) ago. They stay unexplained
  and can be answered from the list. Shops are always asked about: the name still says what it is.
- **Asked about** (`questions`): no answer, and the guess is less than `SURE_ENOUGH` (70) sure. At or above it the guess
  counts, shown as the AI's with its percentage, until the person agrees or changes it.
- **Old answers** (`moveOldAnswers`, on start): a confirmed budget line or a purpose became a category of that name; the
  answer as it was stays in `decidedBefore`, in no response.

### What the AI does (`sorting.service.ts`)

Only after `PUT sorting/allowed`. Twenty or more new shops, or no categories yet, is a **history**: Opus first says which
categories to add and in which group, which to suggest joining and which of theirs to suggest putting in a group (`CATEGORIES_SYSTEM`), then sorts the shops 100 at a time
(`SHOPS_SYSTEM`), three requests at once. Fewer is a day's shopping: Haiku, one request. Every new payment starts it; a
shop already looked at is never asked about again unless the person taps "Look again" (5 a day), and then only the unsure
ones. Each answer is saved as it comes, so a restart goes on with the rest. Cost counts in the day's AI totals and the
provider's cap, in no person's allowance.

Sent per shop: its name, how many payments, how much, first and last day, the categories the person gave it; and the
names of their categories, with their groups, of their projects and of their bills. It may answer with a project too, and
suggest taking a mixed name apart. **Never sent:** a transfer or whom it was with, card digits, bank text, a balance,
their name.

## Capture

The iPhone app's ready-made shortcut (below) sends each bank message and Apple Pay notification to
`POST /api/spending/ingest`, which authenticates with `X-Ingest-Token` rather than a JWT. The app makes and keeps
that token itself: nothing is copied by hand. The form that made tokens and the step-by-step guide were removed
(LP-593); `/spending/tokens` lists any other live token (another phone, an older hand-made shortcut) only so it can
be turned off. The app never checks who a message came from; the words, or the `bank` field, pick the parser.

**Three rules that look like bugs and are not:**

1. **A duplicate is the same text within 120 seconds**, not the same text. BOG messages carry no
   time, so two identical coffees on one day are byte-identical; a content hash would delete the
   second.
2. **An unreadable message answers `201`**, stored raw and queued. A Shortcut cannot handle an
   error, so any 4xx loses the message permanently.
3. **The route is `@TokenAuth()`, not `@Public()`.** It is authenticated; the markers are kept apart
   so nobody greps for public routes and finds this one.

### Notifications on the iPhone (LP-570)

`source: 'notification'`. iOS lets no app read another's notifications, but the person's own shortcut can
(iOS 27: "When I receive a notification" from Wallet) and hands the text to the app's **Log payment**
action (`LogPaymentIntent`, `LpPaymentsPlugin.swift`), which posts to the same ingest route. "Turn on
payment capture" on the token page (only in an app build with the action, so only for accounts with the
Money module) makes an ordinary one-year token and gives it to the phone's Keychain; turning off revokes
it, signing out forgets it. The phone keeps nothing else: a payment that cannot be sent after three tries is
reported by Shortcuts and never queued, because money is online-only.

`readPaymentNotification` reads Wallet's shape: the card's bank (which sets `bank`), the shop and, after a
wide gap, its city, then the amount alone. Three answers:

- **payment**: one amount, alone on its line or beside a word for paying;
- **unsure**: money is mentioned but not clearly: stored and queued as `unparsed`, like a message;
- **ignored**: a sign-in code, a declined payment (in English, Georgian script or Latin-letter Georgian such as
  `uarkofilia` or `ver shesrulda`, LP-581), or no money at all: no payment. If a bank said it (its name or
  sender is the first line) and no word or bare number hints at a code or password, `bankTextToKeep` keeps it in
  `bank_texts` and the answer is `kept` (LP-575). Otherwise nothing is stored, the answer is `ignored` and the token's
  `lastUsedAt` does not move: the one exception to "never discard". An unclear text with such a word is ignored too.

**Messages are the fallback**, not replaced: they see card payments Wallet does not, and carry the balance.
The action also takes a bank message's text; it is recognised and stored as `sms`, with its bank. The token page
has a button for the ready-made shortcut (`PAYMENT_SHORTCUT_URL`): notification triggers for Wallet and for the
Messages app filtered by each bank's sender, joined by "or" (iOS 27), then one Log payment, since the server tells a
message from a notification by its words. Messages are taken as *notifications* because that trigger can be told not
to show a banner; the Message trigger cannot. The link is a frozen copy: share again and replace it after a change. iOS adds
it with its triggers off, so turning them on is the person's one step. Prompts for "Describe a shortcut" were tried
and removed: it refuses other apps' actions.

**One payment told twice is one row.** A message and a notification pair when user, amount, currency and
direction agree, neither card nor bank contradicts, and they arrive within 10 minutes; the nearest wins. The second
telling is kept in `twin: { source, raw, receivedAt }`, and a row takes one twin, so two equal coffees stay two.
The message fills in what a notification lacks (card, balance, cashback, the printed time in `at`); `day`, the
merchant already there and the owner's decision never change. The 120-second duplicate rule also looks at
`twin`. Submissions run one at a time per person (in process: one server instance).

### Message formats

Both parsers are keyword-anchored and return `null` rather than a half-filled object.

**BOG** — Georgian, currency prefix, **no time**: `გადახდა:` is an outgoing payment, `ჩარიცხვა:` is
money in. `დაგერიცხა:` and `სულ:` are **PLUS loyalty points, not money** — a parser taking the last
number on a line reads them as a balance.

BOG also sends `გასავალი:` (out of the account, no name), `განაღდება:` (cash), and `კონვერტაცია` (what was given,
then what was got). A masked account line (`GE00***0000GEL`) is the owner's own and never a merchant: a bill paid from
the account names the company below it. `Card:***0000-დან` on money in is the *other* card it was taken from.

**TBC** — transliterated Latin, currency suffix, has a time. `Nashti:` is the account balance,
`dagibrunda:` is cashback that accrues to a loyalty pot (verified: it never moves `Nashti`), and
`Ertgul kulabashi gaqvs:` is a loyalty balance. Only the payment amount is money.

`Nashti`'s currency is kept apart from the payment's (`reportedBalanceCurrency`): a $10 charge on
a lari card prints a USD amount over a GEL balance.

TBC also sends `Gadaricxva:` (transfer out), `Charicxva:` (in), `Sakutar angarishebze gadaricxva:` (between own
accounts) and `Konvertacia:`, all with a date and no time. `TBC CARD` there is the account, not a person.

Read since LP-613, from half a year of real texts: TBC's `gadaxda` and `Mobiluris shevseba` (a bill or a top-up paid in
the app), `Ganvadeba-s daparva:` (a repaid instalment; its `Nashti` is what is still **owed**, never a balance, and it
has a decimal comma), `Ukugatareba:` (taken back: money in, no kind), `charitskhva:` (onto a card from outside) and `Nagdi
pulis shetana:` (cash put in: `cash`, `in`); BOG's `გადაირიცხა:`/`გადარიცხვა:` (transfers out; `Card:***0000-ზე` is the
card it went *to*, so it is not kept as the row's card) and `ნაწილ-ნაწილ გადახდა:` (an instalment). Something
bought in instalments is not recorded on the day, because each part has its own text; neither is cashback (`…gadaxdistvis
dagericxa`) or a refund still to come (`…dabruneba`). A TBC card payment to `… P2P TRANSFER` is a `transfer`.

Ads (`#OFF 00000`, or the banks' offer links) and codes are never stored, however they arrive.

**Any currency (LP-614).** A payment may be in any currency the National Bank publishes (`PAYMENT_CURRENCIES`); accounts,
budgets and settings keep to `SUPPORTED_CURRENCIES`. It is stored as charged and converted on read at its own day's rate.

## Money that is no purchase (LP-576)

`kind` is absent on a purchase; otherwise `transfer`, `own` (between the owner's accounts), `exchange` (with
`exchangedCents`/`exchangedCurrency`, what it was exchanged for) or `cash`. **Such a row is spending only once it has a
decision** (`isSpending()`): rent is often a transfer, so the owner's word makes it count, and nothing else does. `kind` can be edited
(`payment` on `PATCH` removes it).

- Money in with no card, or from `…_P2P`, is a `transfer`; from a named shop onto a card it is a refund and has no
  kind; taken from another card into the account it is `own`.
- A transfer whose merchant is only its route (`TBC_P2P`, `isTransferRoute()`) is named by its kind, "Transfer in"; the
  stored merchant is unchanged (LP-583).
- Money in is never spending, so its sheet asks for no decision: only the payment's own facts can be edited (LP-585).
- Only purchases pair with a Wallet notification.
- `likelyPairs()` marks, on read, two undecided transfers at most a day apart that look like one move: two currencies
  worth the same within 2% at that day's National Bank rate (exchanged outside the bank), or the same amount between
  the two banks. An estimate shown beside the row; no figure uses it. The list looks only at the days it loads.
- On start, texts waiting as `unparsed` are read again, and those that turn out to be one of these kinds are recorded
  on the day they already had.
- Not done: matching salary to the planned income. A card top-up from TBC to BOG may also reach TBC's side as a card
  payment, which would count as spending until its kind is changed.

## Balances in messages

`Nashti` is stored (`reportedBalanceCents`): everything on the account turned into lari, which Money takes apart
(`docs/modules/money.md`, Balance). It is not used to check for lost messages (LP-575). A check once chained one card's
readings to find lost messages; with several accounts and transfers between them it mostly raised false alarms, so it was removed.

## Older messages pasted in (LP-578)

`splitBankMessages()` cuts a paste into messages: a BOG one opens with its keyword, a TBC one with a bare amount line, and
both end with the date. Each is dated by the bank's own print (TBC's clock, through `dayStartHour`; BOG's date as it is).
Without a readable amount and date it is given back as `unread` and **not stored**; ads, codes, declined
payments and texts without money are only counted (`skipped`). `newBankMessages()` leaves out what
is recorded: first the same text, each row answering for one message (two equal BOG coffees are the same text twice),
then a row that has no bank message (by hand, from Wallet) with the same day, direction, currency and amount. Imported
rows have `source: 'sms'` and **no `rawReceivedAt`**, so a payment captured minutes later never pairs with one.

## Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/api/spending/ingest` | Token-authenticated. Always 2xx. `source`: `sms` (default), `notification`, `manual`. `status` in the answer: `recorded`, `unparsed`, `kept` or `ignored` (not stored) |
| `GET` | `/api/spending/payments` | `?from=&to=&status=&shop=`, or `?days=n`: the newest n days that have payments, not counting days with only unread (`unparsed`) messages (LP-380; "See all" reads 14 more at a time) |
| `POST` `PATCH` `DELETE` | `/api/spending/payments[/:id]` | Manual entry; PATCH also completes an unparsed row |
| `PUT` | `/api/spending/payments/:id/decision` | `{kind: 'sorted', parts: [{categoryId or newCategory (with groupId?), amountCents?}]}` · `{kind: 'none'}` |
| `GET` `POST` `PATCH` `DELETE` | `/api/spending/categories[/:id]` | `{name, groupId, lineIds}`; `groupId: null` takes it out. One in use is deleted only with `?into=` another |
| `PUT` | `/api/spending/categories/:id/apart` | `{name, projectId or newProject}` |
| `GET` `POST` `PATCH` `DELETE` | `/api/spending/projects[/:id]` | `{name, group or groupId}`; `PATCH` `{name, groupId}`, null takes it out |
| `GET` `PUT` `DELETE` | `/api/spending/payments/:id/receipt` | `{items, otherCents, currency?}` |
| `POST` | `/api/spending/payments/:id/receipt/photos` · `/receipt/read` | `{photo}` (base64 JPEG, four at most); nothing |
| `PUT` | `/api/spending/receipts/allowed` | `{allowed}` |
| `GET` | `/api/spending/receipts/products?q=` | |
| `PUT` | `/api/spending/payments/:id/project` · `/sorting/projects` | `{projectId}`, `{newProject}`, `{none}` or `{clear}`; for a shop with `key`, and `aboutCents` + `currency` for one amount |
| `PUT` | `/api/spending/sorting/repeats` · `/sorting/apart` | `{key, repeats: true, false or null}` · `{categoryId, apart}` |
| `GET` | `/api/spending/sorting` | Questions, what the AI is sure of, what was answered, joins and groups to confirm, splits used before, categories with totals |
| `PUT` | `/api/spending/sorting/allowed` · `/answers` · `/joins` | `{allowed}` · `{answers: [{key, categoryId | newCategory | differs | notSpending | clear}]}` · `{of, join, group?}` |
| `POST` | `/api/spending/sorting/again` | Looks again at the unsure ones |
| `GET` `DELETE` | `/api/spending/texts[/:id]` | Bank texts that are no payment: the newest 200 |
| `POST` | `/api/spending/import` | `{text, save}`: many pasted messages. `save: false` only says what it would add |
| `GET` `POST` `DELETE` | `/api/spending/tokens[/:id]` | The plain token exists in exactly one response. Every response is `toTokenSummary()`: id, label, expiry, last used, revoked, timestamps; never `secretHash` or `userId` (LP-241) |

## Cross-links

- **cashflow** owns the bills a category may pay; read through `CashflowService`.
- **money** reads payments with their categories from here, and owns moves.
- **fx** converts payments to the display currency at the rate in force on each payment's own day.
- **nutrition** owns `dayStartHour`, read to decide which day a payment belongs to.

## Paid back by others (LP-624)

Money in can be `move: { to: 'repaid', for: [{ paymentId, cents }] }`: someone's share of what the person paid for. `cents`
is in the currency of the money in; one transfer for several payments is shared by what is left of each (`repaidShares`).

- Derived on every read, never stored on the payment: `repaid` `[{ id, day, cents }]`, in the payment's own currency at the
  rate of the day the money came. `chargedCents` is what was paid, `spentCents` what is left of it: the person's own part,
  never below zero. Every spending figure uses `spentCents`; the month it counts in is the payment's.
- A split is of `chargedCents`, and what came back is taken off every part alike.
- It is not income, and the account it reached still goes up by it.
- Deleting the payment, or saying it was a move, takes the answer off the money in, which is asked about again.
- `GET /money/repaid/:paymentId` lists what it may be for (money in) or what may pay it back (a payment): 90 days back, those
  it is all, half, a third or a quarter of first. `repays` on a question is offered only when one payment of the last 7
  days fits. Cash, or a shop's refund, is still typed as `notReallySpentCents`.

## Open questions

- Render cold starts will drop some messages. Mitigations, in order: keep the service warm with an
  external ping; pasting the missed messages (LP-578).

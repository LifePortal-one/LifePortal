# Module: spending (Widget 8 — the spending waterfall)

Answers four questions: *what did I really spend, what did I save, where did the money go, and is
my budget still the right shape?*

**Code:** `apps/api/src/spending/` · UI merged into `apps/web/src/app/cashflow/page.tsx` — see
DECISIONS; only the capture-setup page remains at `/spending/tokens`
**Domain logic:** `libs/shared/domain/src/lib/sms-parsers.ts`, `notification-parser.ts`, `spend-waterfall.ts`,
`spend-suggestions.ts`
**Spec:** `specs/002-spending-waterfall/`

## The rule the module turns on

**A payment records what happened, never what it was for.**

What it was for is *proposed*: the ladder of budgeted expenses is walked in order and the payment is
decomposed against it. That proposal is recomputed on every read (principle III), so reordering the
ladder or correcting a budget re-attributes the past correctly. The owner may leave it, confirm it
in whole or in part, or replace it with a custom purpose.

## Collections

| Collection | Purpose |
| --- | --- |
| `spend_payments` | One row per payment. What happened, plus the owner's decision. Never what it was for. |
| (fields since LP-587) | `move` `{to, targetId, by, noPot, back, short, label}`; `suggestion` is the AI's unapproved estimate (docs/modules/money.md): where a movement went when it was no purchase, never beside a `decision`; `accountId`: the account it touched when the text did not say. Both are written only by the Money module through `setMove()`. Editing the amount, currency, day or direction asks again. |
| `spend_sort_runs` | LP-577: a test of the AI: which payments were asked about and what it answered. Scores are worked out on read. |
| `bank_texts` | LP-575: a bank's text that is no payment (declined, a notice). Apart from payments, so no figure can count one. |
| `ingest_tokens` | Credentials letting a phone automation submit. Kept as `sha256:<hex>` of a 32-byte random secret, never recoverable. One made before LP-379 is a bcrypt hash until the first message that proves it. |

The ladder itself is **not** a collection. It is the cash-flow `expenses` grouped by
`recurrence.cadence` (principle IV) — there is no second copy of a budget anywhere.

### `day` is written, not derived

The one place in this feature where a value is stored rather than computed. `dayStartHour` is a
setting the owner can change, and recomputing historic days would silently move payments between
them. See `docs/DECISIONS.md`.

### Two notions of "when"

| Question | Uses |
| --- | --- |
| What did I really spend today? What does the cash projection see? | `payment.day` — when the money left |
| How much of today's allowance is left? What did this period save? | the allocation's `forDay`…`throughDay` |

They coincide for every unconfirmed payment. They diverge when the owner says tonight's shopping is
for tomorrow, or that one carton of milk covers four breakfasts.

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
decision** (`isSpending()`): rent is often a transfer, so the owner's word makes it count, and nothing else does. The
ladder uses the function; `CashflowService.readOutByDay` says the same in Mongo: change both. `kind` can be edited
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

## The waterfall

Confirmed allocations are placed **first**, regardless of clock order, and the projections fill in
around them. That is what makes confirming the morning payment re-propose the evening one against
the weekly allowance — and confirming the evening one push the morning payment there instead —
without either being touched, and without the result depending on which was decided first.

**A confirmation closes its rung to projections** for the period it names, while leaving it open to
further confirmations. If breakfast cost ₾7 of ₾10, no guess may absorb the other ₾3: the owner
earned that saving and must be able to see it. But a coffee and a dessert bought separately are one
meal in two payments, so both can be confirmed against breakfast.

The cascade skips any rung that is `settlement: 'manual'`, `kind: 'one_off'`, or closed by a
confirmation. That is what stops one expensive evening being charged against the loan repayment.

### The invariant

> **The total saved for a window does not depend on how its payments were decided.**

₾40 against a ₾30 daily and ₾130 weekly allowance saves ₾120 whether it reads as "daily used up,
₾10 from weekly" or "daily ₾10 overspent". Confirming moves attribution, never arithmetic. There is
a test named for it, and it is what makes the daily/weekly/monthly breakdown trustworthy.

### Verified against a running server

One day, four payments, a ₾78.38 daily allowance (a $30 budget at 2.6125) and a ₾130 weekly one:

```
all projected           Big evening 60.00 -> Lunch + Dinner 19.11 + Breakfast 26.13 + Fuel 14.76
                        daily consumed 78.38  saving   0.00 | weekly consumed 14.76 | saved 3475.95

confirmed as breakfast  Big evening 60.00 -> Breakfast 60.00
                        daily consumed 93.14  saving -14.76 | weekly consumed  0.00 | saved 3475.95

undone                  back to the first row exactly
```

Three things to read out of it. One payment splits across three rungs and two tiers, and the parts
sum to it. Confirming the evening payment pushed the *other* payments' proposals off the weekly
allowance entirely, without any of them being touched. And the total saved is identical in every
state — confirming moved which allowance bore the money and made the overspend visible, but not one
tetri of the arithmetic.

## Budget proposals

`spend-suggestions.ts`. What the owner's real spending says an allowance ought to be. Derived on
read, never applied: the endpoint returns proposals and a budget only changes when the owner
accepts one (FR-036).

The statistic is the **median of complete periods**, never the mean. A budget funds a routine, and
the statistic describing a routine has to survive the days that were not routine — one holiday, one
dentist, one broken phone. A single ₾500 evening inside a month of ₾20 days drags the mean to ₾37
and would propose nearly doubling the food allowance on the strength of one dinner; the median does
not move. There is a test asserting exactly that the mean would have proposed differently.

**Minimum history** before anything is proposed (FR-037): 28 complete days, 8 complete weeks,
4 complete months. Two reasons. A proposal is a claim about a habit, and three days of data is
evidence of three days; and capture is incomplete at the start, so early periods read as
under-spent for reasons that have nothing to do with behaviour. `observedFrom` — the first day
anything was captured — drops periods that predate capture entirely, for the same reason.

**Minimum deviation**: 15% **and** ~₾5 (500 minor units), both. One alone is wrong in one
direction each — 15% of a ₾10 daily line is ₾1.50, and ₾5 of a ₾900 rent line is noise. Without a
floor every line carries a permanent ±3% proposal, and a notification always present is never read.

**Never proposed on**: a `manual` line (the cascade never observed it, so its consumption reads as
zero and the loan repayment would be cut to nil), a planned one-off (an intention, not a habit),
and a line held in a currency other than the display one (its median is in lari and its
`amountCents` is in dollars).

**Dismissal** is stored on the expense row as `suggestionDismissedAt` + `suggestionDismissedCents`
rather than in a collection (research §10). It suppresses the *figure*, not the line: the proposal
returns as soon as the median has moved materially — the same 15%-and-₾5 test — away from what was
refused, so a habit that really is changing is put to the owner again.

**New lines** (FR-049). A custom purpose consumes no allowance, so a recurring one is invisible to
every budget. Once it has been paid at least 4 times, over at least 28 days, across at least 2
complete calendar months, it is proposed as a monthly line at the median of its monthly totals.
Months inside the span with no payments count as **zero** — dropping them would take the median of
only the months the owner spent, which is how a twice-a-year insurance bill becomes a monthly line.
Such a proposal carries a synthetic `expenseId` under the `purpose:` prefix (`isNewLineProposal`);
accepting it creates the expense, and it cannot be dismissed because there is no row to record the
dismissal on.

## Older messages pasted in (LP-578)

`splitBankMessages()` cuts a paste into messages: a BOG one opens with its keyword, a TBC one with a bare amount line, and
both end with the date. Each is dated by the bank's own print (TBC's clock, through `dayStartHour`; BOG's date as it is).
Without a readable amount and date it is given back as `unread` and **not stored**; ads, codes, declined
payments and texts without money are only counted (`skipped`). `newBankMessages()` leaves out what
is recorded: first the same text, each row answering for one message (two equal BOG coffees are the same text twice),
then a row that has no bank message (by hand, from Wallet) with the same day, direction, currency and amount. Imported
rows have `source: 'sms'` and **no `rawReceivedAt`**, so a payment captured minutes later never pairs with one.

## Testing the AI (LP-577)

`SpendSortService` asks a Claude model about the newest 100 payments the owner has already decided, each with at least 10
decided ones before it. They are asked about 20 neighbours at a time (`SORT_TOGETHER`): the history is most of the cost,
so it is sent once for all 20. `spendSortPrompt()` shows the budget lines and the newest 300 decided payments from
before the group; never a later one, and never an answer being tested. Sent: day, time, shop, amount,
what was paid back, and the owner's answers. Never sent: name, card digits, bank text, balance.

- `readSpendSort()` is strict: an unknown line, or parts that miss the amount by more than 2 cents, is no answer.
- `scoreSpendSort()`: **right** = same lines, same days, each line within a tenth of the payment; **close** = same lines
  only; two "something else" answers count as right. A row stores what the AI said; the score is worked out on read, so
  correcting an old decision corrects the result.
- `spendSortLevels()` counts, for each level of confidence, the payments at or above it and how many were right. This is
  what will set the level for confirming without asking.
- `sameShopAnswer()` is the comparison without AI: the last decision at the same shop, scaled. It
  sees up to the payment itself, so up to 19 more payments than the AI does.
- A test runs in this process, 3 groups at a time, 10 a day. A restart leaves it `stopped` (6 minutes of silence); starting the
  same model carries on. It writes nothing to payments. Cost counts in the day's AI totals and the provider's cap
  (`grantSpending`, `recordDaily`), in no person's allowance.

## Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/api/spending/ingest` | Token-authenticated. Always 2xx. `source`: `sms` (default), `notification`, `manual`. `status` in the answer: `recorded`, `unparsed`, `kept` or `ignored` (not stored) |
| `GET` | `/api/spending/payments` | `?from=&to=&status=`, or `?days=n`: the newest n days that have payments, not counting days with only unread (`unparsed`) messages (LP-380; "See all" reads 14 more at a time) |
| `POST` `PATCH` `DELETE` | `/api/spending/payments[/:id]` | Manual entry; PATCH also completes an unparsed row |
| `PUT` | `/api/spending/payments/:id/decision` | `confirmed` (a list, possibly partial) · `custom` · `none` |
| `POST` | `/api/spending/payments/:id/promote` | Custom purpose → budget line, via `CashflowService` |
| `GET` | `/api/spending/day` | `?date=` — the day read allowance-first: what it consumed, whichever day paid |
| `GET` `DELETE` | `/api/spending/texts[/:id]` | Bank texts that are no payment: the newest 200 |
| `POST` | `/api/spending/import` | `{text, save}`: many pasted messages. `save: false` only says what it would add |
| `GET` `POST` | `/api/spending/sort-tests` | The newest AI test of each model; `POST {model}` starts one, or carries on one that was cut off |
| `POST` | `/api/spending/sort-tests/:id/stop` | Stops it; what was answered is kept |
| `GET` | `/api/spending/suggestions` | Budget proposals, each an `Estimate<Cents>` showing its working |
| `POST` | `/api/spending/suggestions/:expenseId/accept` | Applies it through `CashflowService`; a `purpose:` id creates the line |
| `POST` | `/api/spending/suggestions/:expenseId/dismiss` | Records the figure refused on the expense row |
| `GET` `POST` `DELETE` | `/api/spending/tokens[/:id]` | The plain token exists in exactly one response. Every response is `toTokenSummary()`: id, label, expiry, last used, revoked, timestamps; never `secretHash` or `userId` (LP-241) |

## Cross-links

- **cashflow** owns the ladder. This module reads expenses through `CashflowService` and never
  touches that collection, exactly as `LoansService` does for `linkedExpenseAmounts`. The reverse
  read exists too, and is the one deliberate exception to service-mediated access:
  `CashflowService` reads `spend_payments` directly to feed real spending into the projection,
  because importing `SpendingModule` back would be a cycle. Writes keep one owner.
- **fx** converts payments to the display currency at the rate in force on each payment's own day.
- **nutrition** owns `dayStartHour`, read to decide which day a payment belongs to.
- **settings** owns `spendOrder`, `weekStartsOn` and `monthStartsOn`.

## Open questions

- Does the financial month start on payday or the 1st? `monthStartsOn` defaults to 1, which is
  today's behaviour. Collected by `003-onboarding`.
- Render cold starts will drop some messages. Mitigations, in order: keep the service warm with an
  external ping; pasting the missed messages (LP-578).

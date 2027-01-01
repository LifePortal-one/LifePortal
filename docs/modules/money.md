# Module: money (spec 065)

What there is to spend, save, invest and owe, on one screen; where the next salary goes; what the future looks like
living as now. Behind the Money feature, online only, never kept on the device.

**Code:** `apps/api/src/money/` · `apps/web/src/app/money/` · `apps/web/src/components/money/`
**Domain:** `libs/shared/domain/src/lib/money-accounts.ts`, `money-plan.ts`, `money-moves.ts` (tests: `money-in-one-place.spec.ts`)
**Spec:** `specs/065-money-redesign/`

## Collections

| Collection | Holds |
| --- | --- |
| `money_accounts` | Name, bank, role (`spending`, `savings`, `investment`), cards (last four), `figures`: what the person said it held, when; `yearlyRate` |
| `savings_pots` | Name, currency, `targetCents` or `targetMonths` (months of bills and daily life) or neither, `by`, order |
| `pot_moves` | Signed amounts in and out of a pot, with the `paymentId` that caused one |
| `payday_plan` | One row a person: their `lines` (absent: the starting plan) and `coachConsentAt` |
| `money_messages` | The coach's chat: words and offered cards |

What a payment was (`move`) and which account it touched live on `spend_payments` (`docs/modules/spending.md`).
Balances, pot totals, the split and the future are derived on every read.

## Formulas

- **Balance** (`accountBalances`), per account and currency: the account is replayed in order from what texts and the
  person stated. A TBC text's balance is the **whole account in lari**, dollars included (LP-611), so it is lari only
  when nothing else is held. Otherwise a payment comes off its own currency, and the sum is a check: within 4% of the
  other currencies' worth (the bank's rate is worse than the official one) the counted parts stand; beyond it, something
  was missed and lari becomes the sum less the rest, "about". A dollar price with too few dollars is taken from lari.
  A TBC card payment the lari do not cover is completed from the dollars, and no text says so (LP-612): the missing part
  at the bank's card rate, rounded up to a cent. The rate is read from that payment's own text,
  `(balance + missing) / dollars before`, when it is within 4% of the official one; else the last rate read, or 2.3%
  under the official, "about". Dollars go before
  euros; when they do not reach, euros pay. A price in a currency the account does not hold takes what the whole fell by since the
  text before, when that is within 10% of the official worth; else the official worth, "about" (LP-614). After a transfer lari may stay below zero until a `Konvertacia` text or a typed figure. Dollars
  first typed after a text are taken out of that text's sum. "About" when nothing stated it, when the bank prints none (Bank of Georgia), after a
  foreign price, or while a move between own accounts of that bank is unexplained. A savings or investment account with
  no figure counts every known move to it.
- **Which account** (`accountOf`): what the person said, else the card on the text, else that bank's only spending account.
- **Two cards, one account** (`cardsOnOneAccount`, LP-601): a text's balance that is exactly the previous text's, for
  another card of that bank and currency, and this payment puts both on one account. Only preselects; the person decides.
- **From savings** (LP-602): a text of a move between own accounts does not say which way it went, so the answer
  does: `move.back`. `move.short` says money had run out. Overspent (`overspentCents`) is the sum of those since the
  last salary, each at its own day's rate; savings used as planned are not in it. Never guessed.
- **Own categories** (LP-603): `decision.purpose` on spending, `move.label` on a move between own accounts or money in.
  The list to pick from (`usedCategories`) is read from the payments; nothing else stores it.
- **The plan's currency** (LP-604): `payday_plan.currency` says what its fixed amounts are in; they are converted on read,
  so changing the currency shown never changes the plan. A move counts as done within 1%, for one made in another currency.
- **You can spend** = all spending accounts. It divides into bills before the next salary, what the plan still moves,
  and daily life (the rest, also a day).
- **Bill or daily life** (`lineKind`): settled by hand, housing, utilities, subscriptions, yearly or once is a bill. A debt's line and a savings line belong to the plan.
- **Payday split** (`splitPayday`): salary minus bills minus daily life runs down the lines in order. `fixed`, `percent`
  (of what is left after bills and daily life), `byDate` (what is missing over the paydays left), `agreed`, `rest`. A
  full line passes its share on. Everything always adds up to the salary.
- **Starting plan**: agreed debt payments; one month of life safe; debts dearer than savings earn; dated pots; the safety
  fund; then half to stocks and the rest to pots with no limit.
- **Moves to make** tick off when a payment answers them; an amount equal to an open one is taken as it by itself (`by: 'plan'`).
- **Future** (`projectFuture`): month by month with interest on debts and savings, the plan re-run each payday. Exchange
  rates and share prices stay as today. Daily life is the real average of 90 days, or the budget until there are 21 days
  of payments. Shown with its `basis`.

## Endpoints

`GET /money`, `/money/questions`, `/money/savings`, `/money/payday`, `/money/future?life=&extra=` · `POST|PATCH|DELETE
/money/accounts`, `PUT /money/accounts/:id/figure` · `POST|PATCH|DELETE /money/pots`, `POST /money/pots/move` ·
`PUT|DELETE /money/plan` · `PUT /money/answers/:paymentId` · `GET|POST|DELETE /money/coach`, `PUT /money/coach/consent`,
`POST /money/coach/:messageId/cards/:cardId`. All take `?today=`.

## Cross-links

- A debt answer writes a loan payment; the loan's figures stay with Loans. Taking the answer back removes it.
- A debt answer in another currency than the loan's needs that day's rate; without one it is refused before anything
  changes (no move saved, an earlier answer's effects kept; LP-596).
- Stocks' value comes from `/stocks`; the texts only say money went there. A share order in a text is a hint, never a figure.
- Bills, daily life and the salary are the cash-flow lines.

## The evening review (LP-605)

`money-review.ts`, shown at the top of the coach (`/money/coach?review=1`). `GET /money/review` lists today's spending and
what is unsorted from the two days before. The AI's estimate is `spend_payments.suggestion` (answer and confidence): it
counts in no figure, and is ignored once there is a decision or when it no longer fits the payment (`fittingSuggestion`).
`POST review/sort` has Haiku sort the rest, in the background, only after `PUT review/consent` (`payday_plan.sortConsentAt`;
"Stop sorting with AI" and "Stop sharing my money" clear it). `POST review/approve {ids}` makes estimates the person's decisions; "Approve all"
covers those the AI is at least `SURE_ENOUGH` (70) sure of.

`moneyReview` is sent at 22:00 on the person's clock (their Food time zone, else UTC), once a day (`remindedDay`), only when
a payment of that day is unexplained. It is switched off under Menu › Notifications.

## The coach

The person picks who answers (`POST /money/coach {text, model?}`): Haiku by default, Opus for the starter questions and when
chosen. An app that sends no model gets Opus. `list_payments` and `propose_sorting` let it sort payments with a card.

`money-coach.ts`. Needs its own consent. The context (`coachContext`) and the tools `spending` and `look_ahead` use the
functions above; `propose_pot`, `propose_pot_move` and `propose_plan` make cards, applied only by a tap. Card numbers,
bank texts and the other side of a transfer are never sent: keep it so when adding a figure. The answer is written in the
background and polled; one cut off by a restart says so after four minutes.

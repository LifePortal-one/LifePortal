# Feature Specification: Money in one place

**Created**: 2026-12-31

**Status**: Approved by the owner 2027-01-01 and built (LP-587 to LP-592)

**Input**: Owner, 2026-12-31. Show the current spending balance as a bank would. Track savings apart
from it: a safety fund and named pots with a target, a date or no limit, filled from each saving by
settings the person controls. Recognise money moved to savings and to stocks from the bank's texts.
Let a salary feed debts, interest included. Make money, savings and debts very easy to use and to
understand, show the future of living as now, and let the person ask the AI how to do better and get
real advice.

## The idea

Every lari is in one of four places: **to spend**, **saved**, **invested** or **owed**. The Money
screen shows the four, what is free until the next salary, and one line about the future. Everything
else is one tap deeper.

## User stories

1. **Balance (P1).** I open Money and see what I can spend now, per bank, and what is free until salary
   after the bills that still come. *Test:* a text with a balance sets that account; a later transfer
   out lowers it; an account whose bank prints no balance says "about".
2. **Savings and pots (P1).** I see what I saved, where it sits, and what it is for. A bank text that
   says money moved to savings asks which pot, or follows my usual split. *Test:* pots plus "not in a
   pot" always equal the savings accounts.
3. **Payday plan (P1).** When the salary lands, I see it divided: bills, daily life, then debts, pots and
   stocks in my order. I get a short list of moves to make in my bank, and each ticks itself off when
   its text arrives. *Test:* the parts always add up to the salary; a full pot passes its share on.
4. **Debts in the plan (P1).** A debt takes a share like a pot does. Interest is shown in money, and the
   screen says the month I am free of debt.
5. **Stocks (P2).** A transfer to my investment account is suggested as invested, and counts as neither
   spending nor saving. A "share order done" text offers to add the shares.
6. **The future (P2).** I see where I will be in a year living as now, move two sliders, and see dates
   move: each pot full, no debts.
7. **Money coach (P2).** I ask, and get a direct answer with my own numbers, and a button that does it.

## Rules

- **FR-001 An account's balance is derived** from its last known figure (a TBC text's `Nashti`, or one the
  person typed) and every movement after it. Bank of Georgia payment texts print none, so its accounts
  are always "about" until corrected. A figure in a text belongs to that card's account only: this
  replaces LP-575's "used for nothing", which was right while there was one balance for everything.
- **FR-001a A bank can have many accounts, and an account many currencies.** Each currency keeps its own
  figure and is never merged; the one total is converted on read at the day's official rate. A text finds
  its account by the card's last digits. A transfer text names no card: it goes to that bank's only
  spending account with that currency, and asks when there are several. An unknown card asks once what it is for.
- **FR-002 An account has a role**: spending, savings or investment. Only spending accounts are in the
  balance.
- **FR-003 A pot's content is the sum of its moves**, never stored. What the savings accounts hold beyond
  the pots shows as "not in a pot". A pot has a name and, if wanted, a ceiling, a date, or both.
- **FR-004 The plan is an ordered list.** Each line gives to a pot, a debt or stocks: a fixed amount, a
  percentage of what is left after bills and daily life, "enough to be full by its date", or "the
  rest". A line stops at its ceiling and passes the remainder down.
- **FR-005 Starting plan**, which the person can change: one month of life in the safety fund; then debts
  that cost more than savings earn, dearest first; then pots with a date; then the safety fund up to
  three months; then stocks and pots with no limit. A debt without interest keeps its agreed amount.
- **FR-006 Moving money is never spending.** Savings, investments and moves between accounts stay out of the
  spending figures. A debt repayment is counted once, by its cash-flow expense (principle IV).
- **FR-006a Payments has its own screen**: every movement by day, with its label and who set it (You, AI, To
  review), and filters. Money shows only what waits for an answer, at most three.
- **FR-006b A move of the plan is done when its text arrives**: same kind, amount and currency, within the pay
  period. A transfer text does not say who got it, so another amount, or two moves with the same amount, asks.
- **FR-007 The app never moves money.** No Georgian bank offers that to us; the plan is a list to do.
- **FR-008 The future is a pure function** in `libs/shared/domain`, using what was really spent in the last
  three months, not the budget. It says what it assumes and gives shares no growth unless asked.
- **FR-009 The coach never does arithmetic.** Its tools call the same functions the screens use, and it
  proposes changes as cards with "show me the future with this". Nothing changes without a tap.
- **FR-010 The coach gives advice.** It names the action, the amount and the gain, biggest first, and says so
  when the person's choice costs them money. It covers spending, debts, saving, and how much to invest.
  It does not name a share to buy or sell, or promise a return: that is a licensed activity in many
  countries and no model can know it. One plain line in the terms, none in every answer.
- **FR-011 The money coach has its own conversation and its own consent**, apart from the food and training
  coach. Names, card numbers and raw texts are not sent.
- **FR-012** Today's "Saved" figure (budget not used) is renamed "Under budget", since it is not savings.
- **FR-013** An investment sign-in code is never stored. That one came may be noted, as a hint that the next
  transfer out is an investment; it does not always come, so past answers and a share order decide too.

## Words and colours (owner, 2027-01-01)

- **One colour per kind of money, the same on every screen**: bills grey, daily life green, savings violet (each
  pot a shade of it), stocks yellow, debts red. A card, a payment, a plan line and a bar all use it. Each is a
  theme role, checked in light and dark; a name always stands beside it, so colour is never the only sign.
- **A bank is shown by its logo**, never by colouring its money, or TBC's blue and Bank of Georgia's orange
  would read as kinds of money.
- **Plain words**: "Spend this month" and "Put away this month", not "stays to live on" and "goes to work". Each
  plan line says what it is first ("Savings: Japan trip") and why it stands where it does.

## New collections

`money_accounts`, `savings_pots`, `pot_moves`, `payday_plan`: all owned, all in `ACCOUNT_PLAN`.

## Order of work

1. Accounts and the balance. 2. Savings and pots. 3. Payday plan with debts, and the salary recognised.
4. Stocks from texts. 5. The future. 6. The coach. Each ships its own screen; today's Free money page stays
reachable under "Plan and budget" until nothing is missing from the new ones.

## Success

- The balance is within 1% of the bank's app on a card whose texts all arrive.
- After a salary, the plan is accepted or changed in under a minute.
- The person can say, without a tap, what is free, what is saved and what is owed.

## Not in this feature

Shared household money, bank connections, and other people's use of Money (still behind its feature flag).

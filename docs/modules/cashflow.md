# Module: cashflow (Bills and salary)

What comes in and what has to go out regularly: the salary, and the bills. Everything that plans with them (what is free
until payday, the payday split, the future) is Money's (`docs/modules/money.md`).

**Code:** `apps/api/src/cashflow/` · `apps/web/src/app/cashflow/page.tsx`
**Domain logic:** `libs/shared/domain/src/lib/recurrence.ts`, `income-days.ts`

The cash projection, its chart, the typed balance, the everyday budgets and sales as income were removed on 2027-01-01
(LP-615): they guessed everyday spending from a plan nobody follows, and Money reads real balances.

## Collections

| Collection | Purpose |
| --- | --- |
| `cash_balances` | No longer read or written. Kept registered so that deleting an account removes old rows. |
| `income_sources` | Recurring inflows. The salary: monthly, day 7. Plus `arrivalOverrides`, below. |
| `expenses` | Bills and one-off costs. Everyday lines from before LP-615 are listed as "Old everyday budgets", to remove; they stand for daily life only until there are three weeks of payments. |

### Arrival overrides — the salary paid early

The salary often lands before a weekend or holiday. `income_sources.arrivalOverrides` is a list of
`{ scheduledDay, actualDay }` pairs, each **moving** one scheduled occurrence to the day the money
really arrived (or is known to be arriving). Moving rather than adding is the invariant: captured
bank credits never feed the plan, so the planned occurrence is the only copy of
that payday, and duplicating it would double the month's income.

`incomeOccurrences()` in the domain lib expands the schedule and applies the overrides — the
expansion window is padded by the largest shift so an occurrence moved into the window from just
outside it is still found. `nextIncomeDay()` answers "when does money next arrive" the same way,
which is what stops a salary already received early from being reported as the *next* one. The UI is
*It came on another day* on each income row; saving PATCHes
the whole `arrivalOverrides` array, and `[]` clears every override.

## Recurrence

`occurrencesBetween()` expands a schedule inside a window. Two things it gets right:

- **Day-of-month clamping.** A 31st schedule yields 28/29 February, not a spill into March.
- **Fast-forward.** It jumps to the first occurrence on or after the window start rather than
  stepping from `startDate`, so a daily expense started in 2015 costs a handful of iterations,
  not four thousand. Capped at 5,000 occurrences as a backstop.

`endDate` is **inclusive**.

## Cross-links

- **→ loans** — `linkedExpenseAmounts()` returns `{ expenseId: amountCents }` for every active
  loan-linked expense. This is the source of truth for recurring repayment amounts.
- **← personal** — `syncPersonalPlanExpense()` creates/updates/deletes the one-off expense
  mirroring a personal plan. Called after every personal-plan write, so the two cannot drift.
- **→ money**: incomes and expenses; `lineKind()` there tells a bill from daily life. A bill added here is
  `settlement: 'manual'`, which makes it one.

## Endpoints

```
GET    /api/cashflow                      `{today, currency, incomes, expenses, fx}`
GET    /api/cashflow/incomes
POST   /api/cashflow/incomes
PATCH  /api/cashflow/incomes/:id
DELETE /api/cashflow/incomes/:id
GET    /api/cashflow/expenses
POST   /api/cashflow/expenses
PATCH  /api/cashflow/expenses/:id
DELETE /api/cashflow/expenses/:id
```

## Seeded state

A salary on the 7th **with `amountCents: 0`**, because the real figure is not known, and the loan repayment expense.

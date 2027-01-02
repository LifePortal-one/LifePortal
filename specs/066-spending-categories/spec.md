# Spec 066: Spending categories, sorted by shop (LP-615)

**Status:** built 2027-01-01. Replaces the waterfall of spec 002 and the AI test of LP-577.

## What the owner asked

Drop the "projected" everyday expenses, which guessed from timing. Drop the everyday budget made by hand: only the big
parts are planned (save, invest, debts, spend in a month), and people stay free in everyday spending. Have the AI sort
everything as well as possible and offer the best plan from what was really spent, better as the data grows. After a
history is uploaded: learn from the answers already given, allow new categories, ask as easily as possible with
suggestions, apply the answers in bulk, and go on by itself. An opened payment must show its category, to approve or change.

## User stories

1. **Sort a history (P1).** I allow it once, and my whole history gets categories. *Test:* every shop has a guess or is
   asked about; nothing is sent before the yes.
2. **Answer easily (P1).** One question at a time, its likely answers as buttons, undo beside them; what the AI is sure of
   I agree with at once. *Test:* one answer covers every payment at the shop, past and to come.
3. **A payment (P1).** It shows its category and who said so. I agree, pick another for the shop or for this one, make a
   new category, or split it. *Test:* parts always add up to the payment.
4. **Where it went (P2).** A month by category beside a usual month. *Test:* bills are told apart from daily life.
5. **Daily life is one amount (P2).** My real average, or what I set. *Test:* the payday split and the future use it.
6. **Groups (P1, LP-617).** Car holds fuel, parking and fines; Transport holds taxis and buses, to compare. I can stop at
   the group. *Test:* a group's total is its own payments and its parts'; moving a part moves its payments; no third level.
7. **Quick split (P1, LP-617).** Fuel and a coffee in one payment: the split I used before is one tap, then an amount.
   *Test:* it is offered at that shop and at others that are mostly the same thing.
8. **Projects (P1, LP-618).** Everything for one app, or one of two cars, across categories. *Test:* projects add up to what
   was spent; a shop billing two is told apart by amount, and a new amount is asked about.
9. **Subscriptions (P1, LP-618).** What repeats, by itself, all or for one project. *Test:* a habit is none; two at one shop
   are two; my word on a shop wins.

## Rules

- The AI is asked about **shops**, not payments: a year of payments is a few hundred shops, so the history costs cents.
- A payment's category is worked out on read: its own answer, else its shop's, else the AI's guess, else none.
- The AI adds categories but never renames or joins them: it suggests, the person decides.
- Transfers are asked about here on the server's own grouping and never sent.
- Old answers ("Which allowance") become categories of the same name, once, and the answer as it was is kept.

## Not in it

Statement files from the banks; location; planning by category.

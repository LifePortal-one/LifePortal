# Spec 067: Receipts on payments (LP-623)

**Status:** built 2027-01-02. Builds on spec 066.

## What the owner asked

Attach receipts to payments: when a receipt lists the products bought, that says far more than the shop's name.

## User stories

1. **Keep it (P1).** I open a payment, also from the evening review, and add a photo of its receipt. *Test:* it is stored
   without the AI; it is mine alone; it goes with the payment and with the account.
2. **Read it (P1).** After one yes for receipts, I tap and the products are listed with what each cost. *Test:* nothing is
   sent before the yes or the tap; what goes is the photos and the names of my categories.
3. **Split by it (P1).** The products make a split, saved when I tap. *Test:* no split is offered while the list and the
   payment differ; parts always add up; products for someone else are a part of their own.
4. **Correct it (P1).** I change, add or remove a line, or type it all in. *Test:* what the AI was unsure of is marked.
5. **Look it up (P2).** I search what I bought, when and for how much. *Test:* the plain and the printed name are found.

## Rules

- The AI is not told the amount paid, so it cannot make the list fit; the app compares them itself.
- The receipt is the payment's, not a payment: it changes no total until its split is used, which is an ordinary decision.
- A service charge, discount or rounding is shared over the parts in proportion.

## Not in it

Logging bought food as eaten; receipts from email; the coach reading products.

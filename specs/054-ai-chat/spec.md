# Spec 054: the AI coach (AI chat v1)

Board: LP-54, LP-61 ("Ask in chat"). Owner's shape of 2026-11-29; built 2026-11-30.

## What people get

- **AI coach**, pinned at the top of Messages for anyone with Food on (not when acting as a page).
- The first time, it says what goes to the provider with each message (targets, what was logged,
  weigh-ins when looked up, remembered facts; never the name or email) and asks to agree. The
  agreement is per provider: a change of provider asks again.
- It answers about the person's own diary using tools: one day, recent days, weigh-ins, and a
  food search over their foods and the world database.
- Saying what you ate gives a **card**: foods, amounts and calories, with **Log** and **Not now**.
  Nothing is logged until Log is tapped (changed by LP-519: what the person clearly asked for is done at once, with Undo); a card logs once, through the diary's own write (facts
  snapshotted by the server), each entry noted "Proposed in the AI chat".
- It **remembers** short facts (a diet, an allergy, a routine) and shows them under the brain
  button, where each can be deleted. "Clear the conversation" deletes the messages.
- It coaches and does not diagnose; it is careful with signs of disordered eating and never
  pushes intake below the app's targets.
- Limits come from the tier (spec 053): messages a day, tokens a month, the longest reply, the
  budget with a fallback model. Running out says so where the composer was.
- From the meal guess's review, **Ask in chat instead** opens the coach with what the AI saw as a
  draft (the photo itself is not carried over).

## Acceptance

`integration/ai-chat.integration.ts` (provider stubbed, tools real: consent, card from own foods,
a bad ref refused, a day outside the range refused, remember, log once, another person cannot log
it, history carries the card's outcome, usage recorded, forget, clear, the daily limit) and
`e2e/tests/09-ai-chat.spec.ts` at phone size, light and dark. `libs/shared/domain/src/lib/ai-chat.spec.ts`
for the history window and memory tidying. See `docs/modules/ai.md`.

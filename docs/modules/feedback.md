# Feedback (LP-256)

Anyone signed in can report a problem or send an idea from anywhere, and is told so (owner,
2026-12-07: "share feedback as much as possible, especially the bad feedback").

## How people report

- **Shake the phone.** On by default, with a switch in the report sheet (`lp.shake` on the device).
  Everywhere it is `devicemotion` (three sharp jolts within a second). The iPhone app also passes
  on UIKit's own shake gesture (`UIWindow.motionEnded` → `NativeChromePlugin` event `shake`),
  heard on the window because the view controller missed it (LP-260); the web listens to both,
  since an app built before LP-256 sends no `shake`. In the app, iOS still wants motion access
  asked from a tap: Capacitor grants it without a prompt, so the first tap asks. Safari on an
  iPhone shows a real prompt, so there shaking starts off until the switch (or the Home tip's
  "Turn on shaking") is tapped.
- **Menu → Report a problem**, for everyone.
- **Home says so once** (`ReportTip`, dismissed for good on the device).

**Include screenshot (LP-513)** adds the screen behind the sheet. `lib/screen-shot.ts` draws the page
again from its elements (`html2canvas-pro`, loaded only on the tap), leaving the sheet out; stored
photos in sight are read again with `fetchStoredFile()`. What the phone draws itself (the iPhone app's
tab bar) is not in it. The person sees the picture before sending and can take it off.

The sheet is `components/bug-report.tsx`. The team (developer and team cohort) keeps reporting
straight onto the board (`POST /team/bugs`, spec 049); everyone else's report goes to the inbox.

## Collection `feedback` (owned; deleted with the account)

`userId`, `kind` (`problem` | `idea`), `text` (up to 2,000), `context` (path with ids replaced by
`:id` and no query string, viewport, theme, standalone, user agent), `screenshot?` (`key`, `width`,
`height`, `by`), `createdAt`, `seenAt?`, `taskRef?`. Nothing else from the account.

A screenshot (`team/report-screenshot.ts`) is a base64 JPEG in the request, re-checked with
`cleanJpeg()` and kept in the private bucket under `reports/<userId>/`. Answers carry an expiring link,
never the key. A task made from a report gets its own copy. Both are deleted with the sender's account,
and a task's with the task. Assistants only see `hasScreenshot` on a task: it can show a member's records.

## API (`/api/feedback`, `@AsPerson`)

| Route | Who | |
| --- | --- | --- |
| `POST /feedback {kind, text, context?, screenshot?}` | anyone signed in | 201 `{id}`; 400 for empty text or an unreadable screenshot; 503 `NO_STORAGE` when screenshots cannot be kept; 429 `FEEDBACK_LIMIT` after 20 in 24 hours |
| `GET /feedback[?all=1]` | developer | Newest first, unseen only unless `all`; the sender's display name |
| `GET /feedback/unseen` | developer | `{count}` |
| `POST /feedback/:id/seen {seen}` | developer | File it, or mark it new again |
| `POST /feedback/:id/task` | developer | A bug (a feature for an idea) on the board with the text and context; idempotent; marks it seen |

## Web

Menu → Report a problem (everyone); Menu → People and content → Feedback inbox (developer,
`/settings/feedback`). The privacy page says what a report holds.

## Tests

`integration/feedback.integration.ts`, `e2e/tests/32-report-screenshot.spec.ts`.

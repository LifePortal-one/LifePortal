# Team board (spec 049)

The app's own development, tracked in the app. Only the developer (`DEVELOPER_USER_ID`) and
accounts whose `users.cohort` is `team` reach it (`AccessService.isTeam()` / `requireTeam()`).
The team group gets every feature the developer gets (`resolveFeatureAccess('team')`), and the
team's screens: Menu → Tasks, Roadmap, Errors, Sync health. Moderation, people, feature access,
Numbers, themes and Team integrations stay the developer's.

## Board

- Statuses `todo → inProgress → aiTest → toTest → testing → done`, and `blocked` (owner, 2026-12-04); kinds `feature | bug | test | chore`.
- `aiTest` is the column **To be tested by AI** (LP-217, owner, 2026-12-06): finished work goes
  there, never straight to To test. An assistant tests each task and records `aiVerdict`:
  `tested` (its checks held; the task moves to To test), `blocked` (it could test with a change to
  its environment or an answer; the task stays, with a comment saying what is needed) or `cannot`
  (nothing would let it test this; the task moves to To test). A task that fails gets no verdict:
  a comment says what failed and it goes back to To do. The verdict is a chip on the card and
  "AI test" in the sheet; it is unset when a task enters `aiTest` from another column (the last
  test was of older work), unless the same change sets one. Roadmap progress counts `aiTest` with
  the tasks waiting for a test.
- A task is `LP-<number>` (`team_counters`). Epics (`team_epics`) have a stable `key`.
- A bug found while testing a task names it (`foundInId`); the task lists its bugs.
- A blocked task names what it waits for (`blockedById`, shown as "Waits for LP-n" on the card and
  in the sheet; the blocker lists "Waiting for this"). Setting it moves the task to Blocked unless
  the same change gives a status. When the blocker is done (moved, edited or created done) or
  deleted, every task waiting for it loses the link, the blocked ones go back to To do, and each
  gets a comment saying what freed it. The connector's `create_team_task`/`update_team_task` take
  `blockedBy` (a ref, or `none`). A task cannot wait for itself, nor for a task that already waits
  for it, directly or through a chain (A → B → C → A): the link is refused with a 400
  (`closesLoop()`, `team/blocked-by.ts`; LP-219), since neither could ever free the other.
- `context` on a bug: path, viewport, theme, user agent, installed or not. Nothing from the account.
- `screenshot` on a bug (LP-513): when the reporter included one. See `feedback.md`.
- On an empty board the epics and 30 test tasks (`team/team-seed.ts`) are created, at boot and on
  the first board read (single-flight), as status `toTest`, kind `test`.

## Work, CI and deploys

`team_commits` holds one row per commit sha: `message`, `taskNumbers` (every `LP-<n>` in it),
`checks` (LP-174: each GitHub Actions workflow's newest run, by run id then attempt, with its
link, from `team/commit-checks.ts`), `ci` (derived from them: failed if any failed, pending if any
is running, else passed; a re-run or a later run of the failed workflow replaces its failure),
`webUrl` and `apiUrl` (the Vercel deployment's and the Render deploy's pages), `web` (Vercel's
production deployment status through GitHub: building/ready/failed) and `api` (Render: building/
live/failed). The webhook (`POST /api/team/github`) needs the events Pushes, Workflow runs and
Deployment statuses, content type JSON and the secret from Menu → Team integrations. Render is
polled every two minutes (`@Cron`) once a key and service are chosen there. Only deploys
that changed since the last look are saved (LP-379), and nothing is asked with `DISABLE_SCHEDULES`.

## Assistants

The connector (`docs/modules/mcp.md`) carries `list_team_board`, `get_team_task`,
`create_team_task`, `update_team_task`, `comment_on_team_task` and `create_team_epic` for team members; the board also has a **+ Epic** chip. An assistant
working on the app creates a task for its work, names `LP-<n>` in its commits, moves it to `aiTest`
with what to check, and comments with details. `update_team_task` takes `aiVerdict` (`tested`,
`blocked`, `cannot`, or `none` to clear it) and `list_team_board` returns it.

## Roadmap

`RoadmapStep.epic` names an epic key; `GET /api/roadmap` adds `progress` (total, done, testing,
in progress) from the board on every read.

## Dragging cards (2026-11-30)

A card is dragged with the mouse (press and move 5 px) or a finger (hold 350 ms, then move;
moving first is a scroll). `lib/board-drag.ts` follows the touch rules in CLAUDE.md: its
non-passive `touchmove` listener is registered at mount, and the card stays the element the finger
is on. Dropping calls `POST /team/tasks/:ref/move` `{ status, beforeRef? }`, which puts the card
before `beforeRef` (or at the end) and renumbers the column's `rank` in the order shown; only the
moved card's `updatedAt` changes. Cards never placed have no `rank` and sit at the top, newest
first. The board updates at once and re-reads after the server answers.

## Priority (2026-11-30)

Five priorities on a task, `priority` 1–5: Urgent, High, Normal, Low, Someday (owner). Absent
means 3, Normal, and stays unstored. Cards show a chip only when it is not Normal (1 red, 2 amber,
4–5 faint). Set in the task sheet, the new-task form, or by an assistant (`create_team_task` /
`update_team_task` take `priority`; `list_team_board` returns it).

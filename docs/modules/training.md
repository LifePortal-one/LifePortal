# Module: training (Widget 10 — Training)

Answers *what did I do in the gym, and what did I do last time?* Phase 1 of the training roadmap
item: an exercise catalogue and workout logging. Ranks, levels, sharing and programs are later
phases and must be computable from what this module records.

**Code:** `apps/api/src/training/` · `apps/web/src/app/training/page.tsx` ·
`apps/web/src/components/training/`
**Domain logic:** `libs/shared/domain/src/lib/training.ts`
**Contracts:** `libs/shared/types/src/lib/training.ts`
**Spec:** `specs/020-training-logging/` (spec, plan, research R1–R11, data model, API contract)

**Status (2026-11-12):** built: the catalogue, workout logging and history (MVP, T001–T021), and
search ranking and private exercises (US2, T022–T028; private machines were retired in #14), and progress: per-exercise
history, personal records and labelled 1RM estimates (US3, T029–T034), and the Home card (US4,
T035–T037), and units and effective loads (US5, T038–T040). Phase 1 is complete apart from the
polish tasks (T041–T044).

## Access

`training` is a `ModuleId`, so the existing policy applies with no extra code: on for internal
and developer accounts, off for production, overridable per cohort or user. Every route is
`@RequireModule('training')` and answers `Cache-Control: private, no-store`. Training is
**never shareable** in this phase: `UNSHAREABLE_MODULES` (with EPAM) removes it from profiles
and hides its audience control. A module released after an account's first Portal read is not
auto-selected; existing accounts add it from Manage modules.

## Units — read this first

| Quantity | Stored as | Field |
| --- | --- | --- |
| Weight, added load | whole **grams** | `weightGrams` |
| Assistance (assisted machines) | whole **grams** | `assistGrams` |
| Distance | whole **metres** | `distanceMeters` |
| Time | whole **seconds** | `durationSeconds`, `restSeconds` |
| RPE | 1–10 in half steps (a scale, not a quantity) | `rpe` |

Optional numbers have **no default**: "no added weight" and "weight not recorded" are different
facts. kg/lb is a display preference (`training_profiles.weightUnit`, set from the gear at the
end of `/training`'s tab strip); nothing converted is stored. Conversion is `gramsToDisplay` / `displayToGrams` in
`libs/shared/domain/src/lib/training-format.ts`: 1 lb = 453.59237 g exactly, a typed value is
rounded to whole grams **once**, and display shows two decimals (225 lb → 102 058 g → "102.06 kg",
and back to "225 lb"). Switching the unit rewrites nothing; a set form open during a switch
re-fills its weights from grams so a kg number is never sent as lb.

## Collections

| Collection | Purpose (and why it exists) |
| --- | --- |
| `exercises` | The catalogue. Shared rows have no `userId` and are written only by the seeder, except a rename by the developer (`renamedAt`, LP-270); private rows have one. One catalogue for everyone instead of a copy per account. |
| `training_machines` | **Legacy (#14), read-only.** Specific machines people added before #14. Nothing creates, edits or lists them; rows are kept because past `workout_exercises.machineId` point at them. |
| `training_profiles` | One row per user: `weightUnit`, `defaultRestSeconds`. Upserted on first read, seeding only fields the caller did not send. |
| `training_plans` | Workout plans (spec 023). An exercise may carry `superset` (spec 025). One document per plan with `workouts[] → exercises[] → targets[]` embedded, because a plan is read and saved whole. Shared (ready-made) plans have no `userId`, a `seedKey` and `seedVersion`, and are written only by `PlanSeeder`; own plans have a `userId`. Workout and exercise `id`s are stable strings (seed keys like `push-pull-legs:push` for shared plans) because sessions point at them. `archived` marks a shared plan dropped from the seed file. A workout (day) has `revision?` (issue #15), bumped whenever its exercises change; absent reads as 0. `trainingDays?` (LP-480): ISO weekdays it is trained on (1 Monday … 7 Sunday), sorted, once each; absent means no fixed days. |
| `workout_sessions` | One workout: `day`, `status`, `startedAt`, `endedAt?`, `notes?`, `requestId`, and `plan? {planId, planWorkoutId, planName, workoutName, revision?}` when started from a plan (frozen; `revision` is the day's at start, issue #15). Issue #15: `removedPlanExerciseIds?` (plan exercises removed during the workout on purpose) and `planUpdate? {requestId, planId, planWorkoutId, copied, at}` (written once, when the workout updated its plan day). |
| `workout_exercises` | An exercise within a session, in `order`, with a frozen `snapshot`; from a plan also `planned {planExerciseId, restSeconds?, note?, targets}` (frozen) and `skipped?`. Spec 025: `restSeconds?` (this workout's choice, 0–900) and `superset?` (copied from the plan, then editable). |
| `workout_sets` | **The event row.** One performed set. Everything about progress derives from these. |

Spec 030 (issue #19): sessions, workout exercises and sets carry `version?` (missing = 0), bumped
by every edit of what the person set (notes, day, rest, superset, skipped, a set's values), not by
reordering, finishing or plan bookkeeping. `PATCH` accepts `baseVersion`: a stale one is 409
`STALE_EDIT` with `current`, a missing row is 409 `ROW_DELETED` (404 without `baseVersion`). A
`DELETE` of a set, workout exercise or workout already gone answers `{id, deleted: true}`.
See `docs/modules/offline.md`.

Sessions, exercises and sets are three collections, not one document with arrays, so two devices
logging into one workout never overwrite each other, and per-exercise history is an index scan
on `(userId, exerciseId, loggedAt)`.

### Indexes worth knowing

- `workout_sessions` `one_open_session`: unique `{userId}` where `status: 'open'`. The database
  enforces "at most one open workout". `status` is stored beside `endedAt` only because Mongo
  cannot build a partial index on a field being absent.
- Unique `(userId, requestId)` on sessions, workout exercises and sets: retry safety.
- `exercises.seedKey` unique where present: the seeder's upsert key. Same for `training_plans.seedKey`.
- `workout_sessions {userId, 'plan.planId', day}`: plan progress (spec 023 US3).
- `training_plans {userId, 'workouts.exercises.exerciseId'}`: is an own exercise used by a plan.

## The snapshot rule (second instance, after `meal_entries`)

`workout_exercises.snapshot` holds `{name, equipmentType, measure, primaryMuscles}` as they were
when the exercise was added (rows from before #14 may also carry `machineName?`/`machineBrand?`). Renaming or correcting a catalogue row
never rewrites a past workout. The service builds it; DTOs have no field for it
(`forbidNonWhitelisted` turns one into a 400); `exerciseId` is not editable.

**No machine part since #14.** Before #14 a person could attach one of their private machines
(`machineId`, with its name and brand copied into the snapshot) and correct it with a PATCH. Now
an exercise names its equipment ("Butterfly (Machine)"), so adding is one choice and the API has no
`machineId` field (an old client sending one gets a 400). Rows logged earlier keep `machineId` and
the frozen machine name as history: shown read-only ("On Chest press · Technogym"), never written,
and still read by ranks (see Strength ranks). Nothing was migrated, because every history, record,
statistic, rank and tournament figure was already keyed on `exerciseId`. The exercise part is never
refreshed. A set's `exerciseId` is copied from its workout exercise at creation, as an immutable
reference for history queries.

### Third instance: a plan's targets (spec 023)

Starting a plan's workout copies each planned exercise's targets onto its workout exercise as
`planned`, and the plan and workout names onto the session as `plan`. Editing or deleting the
plan afterwards changes neither an open nor a finished workout. Same rules as the snapshot: built
by the server from the plan, no DTO field for either, never refreshed. `skipped` is the only
plan-related field a PATCH sets.

## Plans (spec 023)

**Ready-made plans** live in `apps/api/src/training/catalogue/plans.json` (our own content;
exercises named by catalogue `seedKey`, e.g. `fedb:Barbell_Squat`). `PlanSeeder` runs at the end
of `CatalogueSeeder.onModuleInit`, because it resolves those keys to exercise ids: when fewer
shared plans carry the file's version than the file has, it upserts each by `seedKey`; a plan
naming a missing exercise or a target its measure does not allow is logged and skipped; a shared
plan dropped from the file is archived, never deleted. `plan.seeder.spec.ts` checks the real file
against the vendored catalogue, so a bad plan fails the tests before it can be skipped in
production. Like the catalogue, shared plans bypass `OwnedCrudService` (`PlansService` writes its
`$or` filters itself).

**Own plans** (US2) are created, copied, replaced and deleted whole. `PUT` replaces the plan (last
write wins): a workout or exercise that carries an `id` keeps it, so sessions keep pointing at
their workout; an `id` not in the plan, or sent twice, is a 400; items without one get a new
ObjectId hex string; items left out are removed. Exercise ids must be shared or the caller's own
(archived own ones too, so a plan keeps working after its exercise is deleted); anything else is a
`validatePlan` problem at `workouts.N.exercises.M.exerciseId`. A 400 carries `problems: [{path,
message}]` as well as the messages. Copy works on any plan the caller can read, names it
`<name> (copy)` within 80 characters, gives every item a new id and records `copiedFrom {planId,
name}`, which is never followed (the original may change or go). A person keeps at most 100 own
plans (409 `PLAN_LIMIT` on create or copy). Deleting a plan leaves sessions alone: they carry their
own frozen `plan` names. Deleting an own exercise that one of the person's own plans uses archives
it instead (`CatalogueService.remove`), as a logged one is.

**Targets** carry the same fields as a set, plus `repsMax` for a range and `type`
(`warmup`/`working`). `validatePlanTarget` requires reps for rep measures, time for `duration`
and distance or time for `distance_duration`; weight is optional (the person fills it in).
`validatePlan` checks `PLAN_LIMITS` (name 80, description 1000, 14 workouts, 30 exercises a
workout, 1–20 targets, rest 0–900 s). Both live in `libs/shared/domain/src/lib/training-plans.ts`.

**Progress** (US3) is derived on every read from the caller's sessions that carry `plan` (or were saved into a plan afterwards, see "Saving a workout as a plan workout"), open
ones included, and never stored, so deleting a session simply stops it counting
(`planProgress` in `training-plans.ts`). Each workout's `lastDoneDay` is the latest `day` of a
session for it; the next workout is the one after the most recent session from that plan (by
`day`, then `startedAt`), wrapping, or the first when none was done or the latest one names a
workout no longer in the plan. `PlanListItem` carries `lastDoneDay` (the plan's latest) and
`nextWorkout {id, name}`; `PlanDetail` workouts carry `lastDoneDay` and `isNext`.
`GET /plans/suggested?today=` lists the **current plan** alone (LP-530, below), or nothing;
the Workout tab shows it, with nothing open, as "Start <next workout> · <plan>", above the
"Ready when you are" card (Start empty, Choose a plan; with a current plan's next workout shown it
says only "Or start an empty workout…" and offers Change plan, LP-557). Queries use
the `{userId, 'plan.planId', day}` index.

**Suggestions** in a started workout are derived, never stored as sets:
- `openTargets(planned, loggedSetCount, skipped)` = `targets.slice(loggedSetCount)`: logged sets
  use targets up in order, whatever their values; deleting a set brings its target back.
- `prefillFor(measure, target, previousSets, position)`: last time's set at the same position,
  else last time's last set, else the target (low end of a range, planned weight if any). The web
  carries a weight logged earlier in the same workout into a target without one, so the second
  set of a new exercise is still one tap.
- **The set table** (`components/training/set-table.tsx`): one row per set, inputs in the row, a
  tick at the end. Logged sets, then sets still in the queue, then open rows, then rows added with
  "Add set". An open row is never data; ticking it sends the set, un-ticking a logged one deletes
  it and keeps its numbers in an open row. A logged row's numbers save (`PATCH /sets/:id`) when
  the row is left. Type and RPE sit behind the set number. Any row can be
  deleted: swipe it left (`SwipeRow`, a long swipe deletes at once,
  and the phone taps back where it would; LP-567), or tap the set number.
  Deleting a logged set takes its row away too (`extra` goes down by one), where un-ticking leaves
  it open; the open rows below move up with what was typed into them.
- **What an exercise starts with (issue #32): last time wins over the plan.** Domain
  `startingRowCount(previousSets, targets)` and `startingSet(measure, position, previousSets,
  target)`. An exercise with `previous` (planned, unplanned or added) starts with **exactly**
  last time's sets: their count, numbers (only the fields its measure allows) and type, by
  position, so a warm-up stays a warm-up. The plan's targets (`prefillFor`) are used only when
  there is no history; neither gives one empty row. Rows beyond those carry the row above down.
  **The rows are the plan.** There is no separate planned count on screen (only the plan's
  note). Every exercise, planned or added during the workout, is done once it has as many sets
  as it has rows: as many as it started with, **plus the rows the person added in this workout,
  minus the ones they removed** (`setGoal` in `lib/training-workout.ts`, which reads the kept
  draft's `extra`). Adding a fourth set to a three-set exercise makes it a four-set exercise: it
  stays current, and its chip reads 3/4, until the fourth is ticked; an exercise added with three
  rows reads 0/3 and is done at three. Whatever shows this re-reads when a draft changes
  (`useDraftsVersion`); the header's "x of N planned sets" and the finish sheet's "N planned sets
  are not logged" are one count, `plannedSetCount` (domain) over `setGoal` (LP-232).
  `openTargets` still counts the plan's targets, for the API alone.
- **Open rows are kept on the device until the workout ends (issue #32)**,
  `lib/training-drafts.ts`: per workout (`training:draft:<sessionId>` in the training cache, plus
  memory), per workout exercise, the typed fields by row position and `extra` (rows added minus
  removed relative to the starting count). Leaving the tab, a reload or closing the app keeps
  them. Untouched rows stay derived, so `previous` arriving later fills them; a typed row or a
  draft touched in this visit is never replaced by one read back from the device. Cleared by
  `trainingWrites.finish` and `.remove`, and on sign-out with the rest of the device's data. Never
  sent anywhere.
- **Focusing a set's number selects it** (`selectOnFocus` in `set-row.tsx`), so typing replaces
  it. The pointer-up of the tap that focused the field is swallowed (it would put the caret
  back); later taps place the caret normally. Keyboard focus selects too.
- **No previous-values column.** Last time is already shown in the exercise's header; the owner
  chose not to add a PREV column or per-input hints (#32).
- **One signed load field for `bodyweight_reps`** (web only; storage is unchanged): below zero is
  `assistGrams`, above is `weightGrams`, zero or empty is neither. The field has a sign switch,
  because the iOS decimal pad has no minus key. The carry-over above never adds assistance to a
  target that names added weight, or the reverse.
- **Swap** (`POST …/exercises/:weId/swap`) replaces a workout exercise that has no sets with a new
  row in the same `order` (409 `HAS_SETS` otherwise): `exerciseId` stays immutable. Targets carry
  over when the measure matches; otherwise the same number of empty targets of the same types.
- **Finish** deletes workout exercises with `planned` and no sets (skipped or not), after the
  `EMPTY_SESSION` check, so a workout with nothing logged keeps its suggestions.
- A plan start's exercise rows get `requestId = <session requestId>:<planExerciseId>`, so a
  retried start fills in what is missing and never doubles. Starting while a workout is open
  returns it with `resumed: true` and adds nothing. A workout with no exercises answers 400
  `EMPTY_WORKOUT`.

### The plan editor (LP-176)

The editor shows one day at a time (tabs, `+ Day`), with Cancel and Save under the plan's name and
again at the end, and `+ Add exercise` after the day's list (LP-177: the sticky bar was dropped).
Exercises are collapsed to a summary line until opened; a new one opens and scrolls into view.
Problems from `validatePlan` are listed beside the Save that was pressed, and each one switches to
its day and opens its exercise. A plan and its editor are history steps (`?plan=`, `?editPlan=`,
pushed with `history.pushState`, which Next's router keeps in step), so the header's back arrow,
iOS's swipe and Android's back go editor → plan → list instead of leaving Training. Either
address opens Training on Plans, so a reload keeps the plan or editor on screen (LP-231). Leaving the
editor with unsaved changes (back, Cancel, reloading, or another Training section, LP-230) asks "Discard your changes to this plan?";
`Plans` asks on back (`hasUnsavedPlanEdit`) and on "no" pushes the editor's step back. A save or a
confirmed Cancel never asks twice.
The plan view lists a slot's options under it (`PlanOptions`) with "Next" from `nextOption` on
`lastDoneExerciseId`, or "You choose each time" for pick slots.


### The chosen next workout (LP-521)

`training_plans.nextUp` (`{workoutId, day, at}`) records that the person set which workout comes next
(the coach's plan card, or the skip button below, `PlansService.chooseNext()`). What is next stays derived:
`planProgress(ids, sessions, chosen)` answers the chosen workout until any workout of the plan has started
since `at`, then the order carries on from what was done. Choosing counts as using the plan, so a plan not
trained yet can be the one Home offers (`readSuggested`); `training_profiles.planChosenDay`, the last day of
any choice, saves everyone else that read. A workout removed from the plan stops counting.

**Skip (LP-556).** The icon beside Start on the Workout tab passes over the next workout:
`PUT /plans/:id/next {workoutId, skip: true}` chooses the one after the named workout
(`workoutAfterSkip()`, wrapping), so a request sent twice skips once; without `skip` it chooses the named
one, which is Undo. The skipped workout comes round again in its turn. A ready-made plan has no row of the
person's, so its choice is kept as `planChoice.workoutId` in their profile, until they switch plans.
Hidden for a plan of one workout. Needs a connection.

### The current plan and when plans were used (LP-530, owner 2026-12-26)

One plan is current at a time: the one last **switched to** in the 28 days up to today. A switch is a
workout started from the plan, "Use this plan" on its page (`PUT /plans/:id/use`, any plan the person can
see, stored as the event `training_profiles.planChoice {planId, day, at}`), or a chosen next workout
(above). The newest of these wins, so nothing has to be switched off and there is no "active" flag to go
stale. If the current plan is deleted, the one used before it is current again.

`uses` on `PlanListItem` and `PlanDetail` says when a plan was trained: `{from, to, workouts}`, newest
first, derived by `planUses()` from the workouts. A period ends after a break of more than 28 days, or of
more than 14 days in which another plan was trained; a one-off from another plan does not end it.
`planUseText()` words it ("Since 3 Nov 2026 · 8 weeks · 21 workouts"). Workouts of a deleted plan stay in
history, but its periods are no longer listed.

### Training days (LP-480, owner 2026-12-20)

A plan may have **training days** (`trainingDays`, ISO weekdays, chosen as M T W T F S S chips in
the plan editor, shown on its card and header as "Mon, Wed, Fri"). They do not tie a workout to a
day: the workouts keep **rotating in order** (`planProgress`, unless one was chosen as next, below), and a missed training day waits for
the next one, so nothing is skipped. A plan without them is done whenever the person goes. They
travel with the next workout (`NextPlanWorkout.trainingDays`) and decide when Home's card and the
small widget show it in place of the record, `nextWorkoutDue(workoutDays, today, trainingDays)`
(shown when `today >= due`):

- **No training days**: the day after the last workout. The record shows only on the day it was set;
  every other day shows the next workout.
- **Training days**: the first of them after the last workout and not before today. A training day
  not trained yet shows the next workout; a day off, or the day of a workout, shows the record.

The page assistant's `create_page_plan` / `update_page_plan` take `trainingDays`. Copying a plan
(ready-made, from a post) does not bring days: the person picks their own. This replaced LP-476's
guess from the person's rhythm.

## Exercise rotation (spec 056)

A plan exercise (a *slot*) may have `alternatives`: up to 3 other exercises, in order, each with
optional own `targets` (required when its measure differs from the slot's) and own `restSeconds`
(the slot's when absent, `optionRest`), and a `rotation`:
`rotate` (default) or `pick`. The slot's options are its own exercise first, then the
alternatives (`slotOptions`, `libs/shared/domain/src/lib/training-rotation.ts`).

- **Which option a start uses** is `chosenOption(slot, {choice, lastDone})`: a choice that is one
  of the options, else the option after the one last done, wrapping; the first when nothing counts.
- **Last done is derived, never stored**: `PlansService.lastDoneOptions` reads the slot's rows
  (`planned.planExerciseId`) in finished workouts, newest first, and takes the first with a set
  logged on one of the options (`lastDoneOption`). A skipped slot, and a swap to an exercise that
  is not an option, do not count. Plan detail carries it per slot as `lastDoneExerciseId`, so the
  device decides the same offline.
- **The device decides and says so**: `trainingWrites.start` computes the rows from the cached plan
  and sends `choices: {planExerciseId: exerciseId}` with `POST /sessions`; the server freezes that
  option when it is one of the slot's, else applies the rule itself. Pick slots are asked first in
  one sheet (`StartPickHost`, registered with `setStartPickPrompt`); backing out throws
  `StartCancelled`, which callers ignore. Where nothing can ask, pick slots rotate.
- **Frozen into the workout**: `planned.targets` and `planned.restSeconds` are the chosen option's,
  and `planned.options` lists every option with its name, targets and rest, copied at start and never
  refreshed (the snapshot rule). The workout's "2 of 3" chip reads it; a swap to an option takes
  that option's targets and keeps the list.
- **Not a plan change**: after the workout, a row on one of the slot's options is not proposed as
  "replaced", and `planDayUpdate` keeps `alternatives` and `rotation` as they are. A swap outside
  the options is still a replacement.
- **Everywhere a slot is copied**: plan copy, `planInputOf` (web), post snapshots and copies
  (`PublishedPlanExercise.alternatives` by dictionary key; `lastDoneExerciseId` is never published)
  and the page assistant's plan tools.

## Workout flow (spec 025)

**Supersets.** A plan exercise and a workout exercise may carry a `superset` key
(`[A-Za-z0-9_-]{1,40}`, opaque; the web makes 8-character ones). Only **neighbours** with the
same key form a superset (`supersetRuns`), labelled A, B, … by position and numbered A1, A2. So
moving an exercise away takes it out without touching the others, and a stray key on a lone
exercise means nothing. `linkWithNext` and `unlinkFromNext` (domain) compute the new keys; the
plan editor sends them with the plan, a workout PATCHes each exercise whose key changed
(`superset: null` clears). Starting from a plan copies the key; swap keeps it. Sets are still
logged per exercise, so history, records and 1RM are untouched by supersets.

**Rest.** The rest after a set is `workout_exercises.restSeconds` (chosen in this workout), else
`planned.restSeconds`, else the profile's `defaultRestSeconds`. `planned` is never edited; "Also
save to plan" in the web PUTs the person's own plan with the new rest. `restAfter` (domain): 0
mid-way through a superset round (the current exercise is a later member of the last set's
superset), else the superset's last member's rest, else the exercise's own. The timer's −15 s,
+15 s and Skip change the current rest only, in memory (`useRestControls`, shared with the bar).

**Done and current** (`workoutFocus`, derived on every render, sets still being sent included):
a planned exercise is done once its starting sets are logged (last time's count when it has
history, else the plan's, `setGoal`; extra sets keep it done); one added
by hand is done once it has a set and the last set was in another exercise outside its superset.
Skipped exercises are neither. Current: in the last set's superset, the next member not done,
round and round; else the last set's exercise while not done; else the first neither done nor
skipped. Done exercises collapse to one green line and expand on tap; finished workouts are
shown expanded. The collapse animates and keeps the page still; see "Collapsing without a jump"
under Web.

**Entering an open workout scrolls to the current exercise (issue #32)**,
`lib/workout-entry-scroll.ts`: on mounting the open workout and each time its tab comes back
(the tab panel losing `inert`), two frames later, the window glides (instantly under reduced
motion) so the `aria-current="step"` card sits under the header and rest timer. Not after a
tick, not when the person touched, wheeled or typed in between, not when nothing is current
(everything done or skipped), and not when it is already within 4 px.

**Rest over push** (`rest-alarm.service.ts`). The browser alone knows when a rest ends (the
superset rule, ±15 s, Skip), so `RestAlarmSync` (mounted with the workout bar, on every page)
sends `PUT /sessions/:id/rest-alarm {at}` whenever that time changes, and `{at: null}` when the
rest is skipped or is 0. The server keeps **one in-memory timer per person** and sends the
`restOver` reminder through `NotificationsService.remind()` when it fires. `at` must be at most
20 minutes ahead; a time already past sets nothing; the session must be the caller's open one
(404 otherwise). Finishing or discarding the workout clears the timer. Nothing is stored: a
restart loses a pending alarm, and the next set sets a new one. Several open devices send the
same time, which just replaces the timer.

**Updating a plan day from a workout (issue #15).** A finished workout started from a plan may
offer to update that day with what was done differently. `planDayUpdate` (domain,
`training-plan-update.ts`) is a **patch onto the day as it is now**, not a copy of the workout:

- *added*: an exercise added during the workout (no `planned`) with at least one logged set;
- *removed*: only a plan exercise **removed on purpose** (`DELETE` of a planned row records it in
  `removedPlanExerciseIds`). Finishing also drops not-done planned rows, so without that record a
  skip and a removal would look the same; skipped and not-done exercises stay in the plan, and
  workouts from before #15 never propose removals;
- *replaced*: a swap. Same measure keeps the plan's targets; another measure gets targets from
  the logged sets;
- *moved*: the fewest plan exercises that changed place (longest increasing run). Exercises the
  workout did not do keep their slot; added ones follow the exercise done before them;
- *rest* / *superset*: the workout's own choice differs from the plan's.

**Prescriptions never come from performance.** A kept exercise keeps its planned sets (4 sets
done instead of 3 changes nothing); a derived target is one per *logged* set, with its type
(warm-up, else working) and reps, time or distance, **never a weight** (`targetsFromSets`, capped
at 20). Anything the workout did not touch, including edits made to the day after it started, is
left exactly as it is; `editedSince` (frozen `plan.revision` ≠ the day's, or for older sessions the
plan's `updatedAt` after `startedAt`) says so in the review.

**Concurrency.** `GET /sessions/:id/plan-update` returns the day's `revision` with the changes;
`POST` applies at that revision with a conditional update of **that day only**
(`workouts.$[day]`, `$elemMatch` on the revision) and answers 409 `PLAN_CHANGED` when it moved.
`PUT /plans/:id` bumps a day's revision when its exercises change and, when the client sends the
revision it loaded (the plan editor and "Also save to plan" do), refuses with 409 `PLAN_CHANGED`
to change a day edited since; without it, last write wins as before. A rename is not a change.

**Once per workout.** `planUpdate` is written when it applies; any later `POST` (same or new
`requestId`) returns that first result, and the preview says `applied`. A ready-made plan cannot
be edited, so applying first copies it (`copy()` with the same `requestId`, ids mapped by
position) and updates the copy's day; the ready-made plan is untouched. A deleted plan or day is
`missing`; a change that would leave the plan invalid (a split superset, an exercise no longer
available) is `invalid` with the reason; neither offers anything. Nothing else is written: the
workout's snapshots, `planned`, sets, records, ranks and tournament entries stay as they were.

**Saving a workout as a plan workout.** A finished workout that was **not** started from a plan
can be kept as a plan workout, since a workout is not a reusable thing on its own: the plan is.
The same preview (`GET /sessions/:id/plan-update`) answers `saveable` with the day in `after`
when the workout is finished and has logged sets; `POST /sessions/:id/plan-save` adds it as a new
workout at the end of one of the caller's **own** plans (`planId`) or makes a new plan holding it
(`planName`), exactly one of the two. The day is `workoutAsPlanDay` (domain): every exercise with a
logged set, in the order done, with the workout's own rest, and planned sets from `targetsFromSets`,
so **never a weight**; a superset key survives only where two neighbours still share it. Nothing is
copied from the plan side and nothing about the workout changes: it gets no `plan` and is not
offered a plan-day update. It **does count as that plan's progress**, for the workout it became:
`PlansService.sessionRefs` reads sessions with `plan`, plus those with `planUpdate` and no `plan`
(index `{userId, 'planUpdate.planId', day}`, partial), so the new workout shows the day as last
done and the plan is the one Home's Play continues. A plan workout that updated its day (#15)
still counts only for the plan it was started from, never for a copy. It is once per workout, recorded
in the same `planUpdate` field (`copied: false`); any later `POST` returns the first result and the
preview says `applied`, with the plan's and workout's names read live (absent once deleted). Retry
safety does not depend on `planUpdate` being written: the new day's id is the session's id
(`PlansService.addDay` does nothing when the plan already has it) and a new plan's `requestId` is
`workout:<sessionId>`. A ready-made plan cannot be chosen (404, like any plan that is not the
caller's); a full plan (14 workouts) or the plan limit refuses as usual. Online only: it is not
queued in the outbox, and the prompt stays available from History.

**The workout bar.** `components/training/workout-bar.tsx`, inside the app header (so
`--header-offset` counts it and the rest timer still sticks under it), on every page while a
session is open: current exercise, time, rest countdown. A workout without any exercise says "No
exercises yet", and "Ready to finish" only once every exercise in it is done (LP-398), over "Every
exercise done" and then the plan's workout name, which is what a narrow phone cuts (LP-401). It reads `sessions/current` (revalidated
on focus) and hides while the Training page's Workout tab shows (`setWorkoutOnScreen`); tapping
it opens `/training`, or switches the tab there (`OPEN_WORKOUT_EVENT`).

## Measures

Each exercise has one `measure`, which decides the fields a set carries (`setFieldsFor`, shared
by the API, the form and the tests). Fields that do not apply are rejected, not ignored.

| Measure | Required | Also allowed |
| --- | --- | --- |
| `weight_reps` | reps, weightGrams | |
| `bodyweight_reps` | reps | weightGrams (added load) **or** assistGrams (machine assistance), never both |
| `assisted_reps` | reps, assistGrams | |
| `duration` | durationSeconds | weightGrams |
| `distance_duration` | distanceMeters, durationSeconds | |

A body-weight set is body weight plus a **signed external load** (#5): added weight, assistance,
or neither (weight 0 is the same as none). Both at once is refused ("Use added weight or
assistance, not both."), for sets and for plan targets alike; switching an assisted set to added
weight clears `assistGrams` in the same edit. Older body-weight sets carry no assistance and read
exactly as before.

Limits (`SET_LIMITS`): reps 1–1000, weight 0–1,000,000 g, assistance 1–500,000 g, time
1–86,400 s, distance 1–1,000,000 m.

## The catalogue

Seeded from **free-exercise-db** (Unlicense), **facts only**: name, muscles, equipment, category,
force, mechanic, level. Its images have no stated source and an open copyright dispute, and its
instruction text has the same unknown origin, so neither is in the repository (research R1). The
vendored file is `apps/api/src/training/catalogue/free-exercise-db.json` (876 exercises).
Shared rows show a credit (`CATALOGUE_CREDIT`).

`CatalogueSeeder` runs at boot (`onModuleInit`): production needs the catalogue and the free tier
has no job runner. It costs one count query when the stored rows already carry the file's
`version`; otherwise it bulk-upserts by `seedKey`. It never writes a row with a `userId` and never
deletes. **To change the catalogue, edit the file and bump `version`.**

**Names say the equipment (catalogue v3, #14).** With no separate machine choice, the name alone has
to tell variants apart. The dataset already does for most rows ("Machine Bench Press", "Cable
Crossover", "Leverage Iso Row"); the 19 machine and cable rows whose names do not are listed in
`CATALOGUE_EQUIPMENT_SUFFIX` and shown as "Butterfly (Machine)", "Pallof Press (Cable)"
(`catalogueName`), with the dataset name kept as a search alias. Equipment stays an attribute for
the picker's filter and label. Renaming moves nothing: rank standards and plans are keyed by
`seedKey`, and past workouts keep their snapshot name. Look-alike rows such as *Leverage Chest
Press* (plate-loaded) and *Machine Bench Press* (selectorised) are **not** merged: merging shared
rows would move people's history and rank standards between exercises.

**Names people search by (catalogue v4, #23).** Search only finds words a row carries, and the
dataset's *Machine Bench Press* (the selectorised, weight-stack chest press) never matched
"chest press". `CATALOGUE_DISPLAY_NAMES` renames it **Seated Chest Press (Machine)**, with
aliases *Machine Bench Press*, *Machine Chest Press*, *Chest Press Machine* and *Selectorized
Chest Press*. *Leverage Chest Press* keeps its name and gains the alias *Plate-Loaded Chest Press*.
Same row, `_id` and `seedKey`, so history, ranks and plans stay where they were. Workouts logged
before v4 still show "Machine Bench Press" (frozen snapshot).

**Liftoff's names, and Life Portal's own rows (catalogue v5, LP-270).** Twenty exercise names
from a Liftoff export matched nothing. Rows that existed under another name are renamed in
`CATALOGUE_DISPLAY_NAMES` to Liftoff's name, the dataset name kept as an alias: *Dumbbell Lateral
Raise* (Side Lateral Raise), *Pull Ups* (Pullups, alias *Assisted Pull Ups*), *Side Plank* (Side
Bridge), *Machine Chest Fly* (Butterfly, alias *Pec Deck*), *Dumbbell Row* (One-Arm Dumbbell Row),
*Dumbbell Bulgarian Split Squat* (Split Squat with Dumbbells), *Sled Leg Press* (Leg Press),
*Machine High Row* (Leverage High Row), *Machine Row* (Leverage Iso Row), *Machine Reverse Fly*
(Reverse Machine Flyes) and *Barbell Preacher Curl* (Preacher Curl). Exercises the dataset lacks
are Life Portal's own, in `catalogue/life-portal-exercises.json` (facts only, `origin:
'life-portal'`, seed key `lp:<id>`): Hanging Knee Raise, Captain's Chair Knee Raise, V Squat,
Belt Squat, Bulgarian Split Squat, Dumbbell Romanian Deadlift, Single Leg Romanian Deadlift,
Bodyweight Calf Raise, Half Squat Calf Raise, EZ Bar Preacher Curl, One Arm Machine Reverse Fly.
Catalogue v6 does the same for the rest of a real Liftoff export: *Bench Press*, *Squat*, *Chest
Press* (the selectorised machine, formerly *Seated Chest Press (Machine)*, which stays an alias),
*Dips*, *Dumbbell Curl*, *EZ Bar Curl*, *Hammer Curl*, *Incline Dumbbell Bench Press*, *Incline
Hammer Curl*, *Lat Pulldown*, *Lying Leg Curl*, *Seated Cable Row*, *Seated Calf Raise*, *Seated
Dumbbell Shoulder Press* and *Tricep Rope Pushdown*, plus a new *Hack Squat Calf Raise*.
Catalogue v7 (LP-312) adds Strong's names, which put the equipment in brackets, as aliases:
*Overhead Press (Dumbbell)* (and *Dumbbell Overhead Press*) on Dumbbell Shoulder Press, *Romanian
Deadlift (Barbell)*, *Lat Pulldown (Cable)*, *Face Pull (Cable)* and *Triceps Pushdown (Cable -
Straight Bar)* on the rows of those names.
Catalogue v8 (LP-562): *Leverage Chest Press* is shown as **Iso-Lateral Chest Press (Plate-Loaded)**, and
the other plate-loaded machines gain their *Iso-Lateral*, *Plate-Loaded* and *Hammer Strength* names as
aliases. Same rows, so history and ranks stay. A search whose words stand nowhere in a row finds the rows
with all of them in any order. The coach's `search_exercises` shows other names, and the closest names
when there is none by that name.
Catalogue v9 (LP-563): *Leverage Incline Chest Press*, *Leverage Decline Chest Press* and *Leverage Shoulder
Press* are shown as **Iso-Lateral Incline Chest Press (Plate-Loaded)**, **Iso-Lateral Decline Chest Press
(Plate-Loaded)** and **Iso-Lateral Shoulder Press (Plate-Loaded)**; the Leverage names stay as aliases.
Same rows, so history and ranks stay.
`fullCatalogue()` joins both files under the dataset file's `version`.
`catalogue-liftoff.spec.ts` asserts each Liftoff name, and each of those Strong names, finds its row first.

**Renamed by hand (LP-270).** Menu → People and content → Exercise names
(`/settings/exercise-names`, developer only; `GET /training/catalogue-admin/exercises?q=`,
`PATCH /training/catalogue-admin/exercises/:id {name, aliases}`, `CatalogueAdminService`) renames
a shared row. The old name joins the aliases, `searchName` is rebuilt, and `renamedAt` is set: the
seeder then leaves that row's name, aliases and search text alone on later versions. Own
exercises cannot be renamed there (404). Past workouts keep their snapshot name.

Mapping (`catalogueMeasure`): cardio → distance and time; stretching or a static hold → time;
no equipment or "body only" → bodyweight reps; the 16 pulls and dips in
`BODYWEIGHT_CATALOGUE_IDS` (weighted pull-ups, bar and ring dips, muscle-ups, suspended rows…,
tagged "other" in the dataset) → bodyweight reps; everything else → weight × reps.

**Catalogue v2 (#5)** moved those 16 from weight × reps to bodyweight reps. Shared rows are
updated in place on the next boot (same `_id`, so logged sets still point at them). A workout
exercise keeps the measure in its snapshot, so sets logged before v2 stay weight only: they read,
edit and validate as logged, are never reinterpreted as added load, and are left out of the new
measure's history, records, ranks and tournaments. The progress view returns
`earlierMeasureSets` and the statistics page says how many were left out. Plan targets are not
snapshotted: a planned weight on one of these exercises now reads as added load.

`CatalogueService` does not extend `OwnedCrudService`: its `scoped()` would hide shared rows.
`visible()` is the one place the shared-or-own filter is written; writes go through `own()`
(`{_id, userId}`), so a shared row or someone else's answers 404 to PATCH and DELETE.

### Search

`searchName` is the name and every alias, each normalised (`normaliseSearch`), joined by ` | `
(`searchNameFor`). Mongo filters by a contains-regex plus the muscle and equipment filters; the
service then ranks every match in memory (`rankExercises`, capped at 2,000 rows, so paging with
`skip` happens after ranking):

1. a name or alias that starts with the query,
2. one with a word that starts with it ("bent over **row**"),
3. one that merely contains it ("th**row**");

within each tier, exercises the caller logged in the last 90 days first (`recent: true`, from
`workout_sets.distinct('exerciseId')` on `(userId, exerciseId, loggedAt)`), then by name.

**Highest rank first (LP-537).** `sort=rank` (needs `trainingRanks`, 403 otherwise) puts the caller's
ranked exercises before all others, by `rankPlace`: tier, then division, then a current rank before
the same one held once (inactive counts by its highest ever, as its emblem shows). Exercises without a
rank follow in the order above. It is sorted on the server, before the limit, because a ranked exercise
may be far down the list; the ranks are the ones `/ranks` answers. The picker offers it ("Sort by",
beside the equipment filter) once the person has a rank, online only, and the choice is remembered on
the device (`lp.training.exerciseSort`), for every picker.

Offline, the picker searches the device copy with `matchesExerciseSearch`: every word of the
query must appear in the row's `searchName`, which `/exercises/offline` includes since #23, so
aliases work offline too. A copy saved before that has no `searchName`, so its name is searched
instead. The device copy holds only own, recent and planned exercises, not the whole catalogue.

### How an exercise is done: demo clips (LP-259, spec 064)

A shared row can have `demo.version`: its four clips (man and woman, each for light and dark) are in storage at
`exercise-demos/<row id>/<version>/<figure>-<mode>.mp4`. `GET /training/exercises/:id` answers `demo` with four
signed links, never the version or a key; lists do not carry it. Own exercises have none.

The clips are made by `tools/exercise-demos` and sent by its `upload.py`: the connector's
`get_exercise_demo_upload_key` (team only) gives a signed key for 12 hours, `POST /training/exercise-demos/links`
answers four one-time upload links, and `POST /training/exercise-demos/finish` shows them once all four are
stored, deleting the set they replace. Both routes are `@TokenAuth()`, with the key in `x-demo-upload-key`; team
access is checked again on each. The seeder never touches `demo`.

The About tab (`exercise-demo.tsx`) plays the clip for the theme on screen, silent and looping, with a Pause
button. The figure is `demo.figure`: the reader's `sex` from their Food
profile (`NutritionService.sexOf`). When that is not set, and for a page, `demo.figure` is absent and a Man / Woman
switch shows, kept in the browser (`lp.demo.figure`, man at first). With reduced motion it waits on its
first frame. Offline, or when the clip cannot load, it is left out and the rest of the tab stays.

### Own exercises

A person can create exercises (private rows in `exercises`). One may carry a photo, copied by `MediaService.copyForTraining`
from an upload under `training/<userId>/exercises/`, exactly as a food's; responses carry
a signed `image.url`, never the key. If the photo cannot be copied on create, the new row is
removed again so a retry starts clean.

- **Delete** removes the row (and its photo) when no workout refers to it, and **archives** it
  when one does (`{id, archived: true}`): hidden from search, still readable by
  id for the history that names it.
- **Measure is locked** once an exercise is in any workout: changing it is a 409
  `MEASURE_LOCKED`, because past sets were validated against the old measure.

## Endpoints

All under `/api/training`. Full contract: `specs/020-training-logging/contracts/api.md`.

| Method | Path | Notes |
| --- | --- | --- |
| `GET`/`PUT` | `/profile` | Upserted on first read. |
| `GET` | `/exercises?q=&muscle=&equipment=&limit=&skip=&own=&sort=&today=` | Shared + own, not archived, by name. `sort=rank` (LP-537): highest strength rank first, see Search. `own=1` (LP-115): only the caller's own, for the post composer's Training picker. |
| `GET` | `/exercises/offline` | Spec 028: up to 1000 exercises for the device copy — own, used in the last 90 days, and in visible non-archived plans; recent first. Declared before `/exercises/:id`. |
| `GET` | `/exercises/:id` | Includes attribution on shared rows, signed `image.url` on own ones. |
| `GET` | `/exercises/:id/history?before=` | Sessions newest first, 20 a page, each with sets (with record marks), best set, volume, 1RM; `records` over every set. |
| `GET` | `/exercises/:id/progress?range=3m\|1y\|all&today=` | The statistics view (issue #6): one point per session in the range, up to `today`, thinned to 200; `metrics`, `sessionsInRange`, `totalSessions`, `lastDay`, `trend`, `nextRecord`, `records`. Range defaults to `3m`; anything else is a 400. |
| `POST` | `/exercises` | A private exercise. |
| `PATCH`/`DELETE` | `/exercises/:id` | Own rows only (shared → 404). Measure locked once logged (409). Delete archives a logged one. |
| `POST` | `/sessions` `{requestId, day, id?, startedAt?}` | Returns the open session with `resumed: true` instead of a second one. With a client `id` (spec 028) it is 409 `SESSION_CONFLICT` `{openSessionId}` instead, and 409 `ID_TAKEN` if any user has that id. `startedAt` is kept as recorded within 14 days (only a future time is moved to now); one older than 14 days is refused with 422 `CLIENT_TIME_TOO_OLD` `{recordedAt}` and never moved (spec 034). The sync sheet then shows the recorded time and the proposed one, and on confirmation the whole workout is moved so it ends now, its sets keeping their spacing. Plan rows get ids derived from `requestId` (see Web). |
| `GET` | `/sessions/current` | 204 when none is open. |
| `GET` | `/sessions?cursor=` | 20 a page, newest day first. |
| `GET`/`PATCH`/`DELETE` | `/sessions/:id` | Detail includes each exercise's `previous` sets and `loadNote` (how its weight is meant, "per dumbbell"; derived, never in `snapshot`). PATCH answers only `{id, version?, day, notes?}` (LP-374); a 409 `STALE_EDIT` still carries the whole workout. Delete removes its exercises and sets. |
| `POST` | `/sessions/:id/pause`, `/resume` `{at?}` | Answers `{id, version?, status, pauses}`, not the workout (LP-374). |
| `POST` | `/sessions/:id/finish` `{at?: now\|lastSet, endedAt?}` | 409 `EMPTY_SESSION` when it has no sets. `endedAt` (spec 028) is clamped to ≥ the start and the last set, ≤ now. Answers `FinishedWorkout`: the workout, with `recap` and `planUpdate` as their own routes say them (LP-403); one that could not be made is left out. |
| `POST` | `/sessions/:id/exercises` `{requestId, exerciseId, id?}` | Builds the snapshot. No `machineId` since #14. `id`: spec 028 client id. |
| `POST` | `/sessions/:id/exercises/order` `{ids}` | The complete id array. |
| `PATCH`/`DELETE` | `/sessions/:id/exercises/:weId` | `{notes?, restSeconds?, superset?}` (`null` clears the rest or superset; spec 025); delete removes its sets. |
| `POST` | `/sessions/:id/exercises/:weId/sets` | Optional `id` and `loggedAt` (spec 028; clamped between the workout's start and now). Validated against the snapshot's measure. Returns `SavedSet` `{set, records, lift}`; bodyweight and assisted sets carry `effectiveLoad` when a weigh-in exists. `lift` (LP-403): the records and loads of every set of that exercise in this workout, and their best estimate. |
| `PATCH`/`DELETE` | `/sets/:setId` | `null` clears an optional field. PATCH returns `{set, records, lift}`, as above. |
| `GET` | `/plans` | `{shared, own}`; shared in seed-file order, archived left out (spec 023). |
| `GET` | `/plans/suggested` | `?today=YYYY-MM-DD` (400 otherwise): the current plan as a list of one `PlanListItem`, or `[]` (LP-530). Declared before `/plans/:id`. |
| `PUT` | `/plans/:id/use` | `?today=`: makes a readable plan the current one → `{id}`. Not for pages (LP-530). |
| `PUT` | `/plans/:id/next` | `?today=` `{workoutId, skip?}`: sets the next workout, or skips the named one → `{id, nextWorkout}`; 404 for a workout not in the plan. Not for pages (LP-556). |
| `GET` | `/plans/:id` | Workouts with each exercise's name, measure and targets. Archived shared plans still readable. |
| `POST` | `/plans` | `{requestId, name, description?, workouts}` → the new own plan; a retried `requestId` returns it. 409 `PLAN_LIMIT` at 100. |
| `PUT` | `/plans/:id` | Replaces an own plan whole, keeping sent ids (see Plans). Shared or someone else's → 404. |
| `POST` | `/plans/:id/copy` | `{requestId}` → an own copy of any readable plan, with `copiedFrom`. |
| `DELETE` | `/plans/:id` | Own plans only. Sessions started from it are unchanged. |
| `POST` | `/sessions` `{…, planId, planWorkoutId}` | Spec 023: both or neither; copies the workout's exercises and targets. |
| `PATCH` | `/sessions/:id/exercises/:weId` `{skipped}` | Only for an exercise with `planned` (400 otherwise). |
| `POST` | `/sessions/:id/exercises/:weId/swap` `{requestId, exerciseId, id?}` | 409 `HAS_SETS` once a set is logged. |
| `GET` | `/sessions/:id/plan-update` | Issue #15: `{status, revision?, changes, before, after, shared?, editedSince?, applied?, message?}`. Status `available`, `no_changes`, `applied`, `open`, `not_from_plan`, `saveable` (ad-hoc, finished, with sets: see `plan-save`), `missing`, `invalid`. |
| `POST` | `/sessions/:id/plan-save` `{requestId, workoutName, planId? \| planName?}` | A finished workout not started from a plan, as a new workout of an own plan or of a new plan → `{planId, planWorkoutId, copied: false}`. 400 unless exactly one of `planId` / `planName`; 409 `NOTHING_TO_APPLY` for a plan workout, an open one, or one with no sets; once saved, returns the first result. |
| `POST` | `/sessions/:id/plan-update` `{requestId, revision}` | Issue #15: applies to that day only → `{planId, planWorkoutId, copied}`. 409 `PLAN_CHANGED` (day moved on) or `NOTHING_TO_APPLY`; once applied, returns the first result. |
| `PUT` | `/sessions/:id/rest-alarm` `{at: ISO \| null}` | Spec 025: 204. Sets, moves or cancels the person's rest-over push (in memory). |
| `GET` | `/exercises/:id/rank?today=` | Issue #5b, needs `trainingRanks` (403 otherwise): `ExerciseRankView`, current and highest-ever strength rank. See Strength ranks. |
| `POST` | `/posts/preview`, `/posts`, `/posts/:id/training-copy` (posts module) | Spec 036: sharing and copying, behind `trainingPosts`. See Sharing and copying. |
| `GET` | `/ranks?today=` | Issue #5b, needs `trainingRanks` (403 otherwise): `ExerciseRankBadge[]` (`{exerciseId, status, tier, division}`), one per exercise the caller holds (`ranked`, current) or has held (`inactive`, highest ever) a rank on. For marking rows in the exercise list. Empty until standards are chosen. |
| `GET` | `/summary?today=` | The Home card's figures (`TrainingSummary`, with `weightUnit`, read without creating a profile); also in `GET /api/dashboard`. |
| `GET` | `/sessions/:id/recap` | Issue #25: `WorkoutRecap`, recomputed on every read as of that workout. See Finishing a workout. |
| `GET` | `/weigh-ins/recent` | Issue #25: `{weighIns}`, the two latest, newest first (`{id, day, weightGrams, version?}`). For anyone with Training, Food or not. |
| `PUT` | `/weigh-in` `{day, weightGrams, baseVersion}` | Issue #25: Food's weigh-in row, **weight only**, against a required version (`STALE_EDIT` otherwise). Body fat and note are kept; the same weight against the current version is not a write. |

## Finishing a workout (issue #25)

**The finish sheet** (`finish-sheet.tsx`). Finish opens it, and nothing is saved until **Confirm &
finish workout**. It shows the workout's numbers (`workoutTotals`), one optional body weight for
the whole workout, and the workout's note. "Finish at last set", for a workout left open, still
finishes at once.

**Body weight:**
- It is the same `weigh_ins` row as Food's, one per day. The sheet uses Training's own routes
  (`/training/weigh-ins/recent`, `/training/weigh-in`), so an account with Training and without
  Food can record one. The owner decided this on #25. The routes reuse
  `NutritionService.upsertWeighIn` with `weightOnly`: same validation, same daily upsert, same
  versions. No Food UI is shown and no data model is duplicated.
- **Today's weigh-in exists:** the field shows it. It is written only if the number is changed,
  labelled "Replaces today's measurement of …". Unchanged is never a write, and the server agrees:
  the same weight against the current version returns the row untouched.
- **No weigh-in today:** the field is prefilled from the latest one. It is saved only when "Save as
  today's weigh-in" is ticked (typing a number ticks it).
- **Writes** go through the outbox: `training.weighin.put` with the version the sheet saw (0 if
  none). A clash with a weigh-in made elsewhere is a `weighin` conflict in the sync sheet, never
  an overwrite. A retried confirm is one write, because each write has its own idempotency key.

**The recap** (`workout-recap.tsx`, `GET /sessions/:id/recap`, `workoutRecap()` in
`libs/shared/domain/src/lib/workout-recap.ts`). Recomputed on every read, never stored
(principle 3):
- **Totals:** duration; exercises with a set; sets; working sets; reps over working sets; volume
  (load × reps over working sets, with bodyweight sets only when body weight is known, and no
  volume for timed or distance work); working sets per primary muscle.
- **Records** (`recapRecords`): the marks the server puts on this workout's sets (see Progress and
  records), cut to the ones that stand at its end: per exercise, the best of each kind (for most reps,
  a tie goes to the heavier load). Four climbing sets keep four marks on the sets but are one
  "heaviest" here (LP-406). The sheet shows one line per exercise and counts the records it lists. A
  shared workout's records (`showRecords`) are this same list.
- **Strength rank-ups** (`trainingRanks` only): for each exercise, `exerciseRank` without and with
  this workout's sets.
  - Counted: sessions finished by then, on or before its day, excluding later ones that day.
  - Benchmark: the one that applied on the workout's day.
  - A rank-up is a higher best-ever (`highest`) milestone, or a first rank. A kept or recovered
    `current` rank is not one.
- **Level** (`trainingLevels` only): `trainingLevel` without and with the workout, as of its day.
  The recap reports the XP gained, and a level-up when the level rose. It is shown apart from
  strength ranks and labelled "Overall training, all exercises".
- **When features are off:** `rankUps` and `level` are absent, not empty. An open workout gets
  totals only.
- **From History** ("Summary"), the same recap is shown still, with a note: it is worked out
  again now, as of that workout, with today's weigh-ins and rank settings. So correcting a set or
  a weigh-in can change an old recap.

**Motion:**
- On finishing, the check mark and the numbers animate in (`.recap-in`, `.recap-pop`: opacity and
  transform only, so nothing shifts).
- Achievements animate only when the server's recap arrives within 8 seconds while online.
- A workout finished offline shows its numbers and "waiting to sync". What it earned appears later
  in History, without a delayed animation.
- `prefers-reduced-motion` turns all of it off.
- #15's plan-day prompt comes after the recap, inside it, and never covers it.

**Not here:** sharing a workout or posting it to the feed. The owner deferred that to its own
issue on #25.

## Derived values (computed on read, never stored)

- `sessionDurationSeconds`: to `endedAt`, else to the last set, **never to now**, so an
  abandoned session does not keep growing.
- `isStaleSession`: open and no activity for more than 12 hours. The UI then offers *Finish at
  last set* or *Discard*; nothing finishes silently.
- `previous`: per exercise, the person's sets of it from their most recent session that started
  before this one.
- Set counts and exercise names in the history list.

### What a workout costs (LP-374)

- **The number of database commands does not depend on the number of exercises** (9 cost what 2 do):
  `integration/training-reads.integration.ts` holds the limits. Last time's sets are one aggregation
  (the latest earlier workout per exercise) and two finds; a start reads the plan's exercises at once
  and adds them with one `insertMany`; a set is checked in one round. The *decisions* keep their
  order: a retry first, then an open workout, a taken id, the plan.
- **Progress is loaded only for exercises with a set in the workout shown**: only a set can hold a
  mark. The recap and its ranks use the progress the workout itself was read with.
- **A read that already has the lifts answers for fewer** (LP-397): when Home's Training card has read the
  history of the last two weeks' lifts in the same request, the open workout's records and "last time" come
  from it (`ProgressService.readBefore()`, `previousFrom()`), as the portal's frame does. Elsewhere the open
  workout still asks for last time's sets alone, so logging a set does not read every lift's history.
- **Recent records are kept in memory until training is written** (LP-441, `kept-records.ts`, `recordsIn()`).
  A set is a record only against every set before it, so the figure on Home, on a portal and in the phone's
  widgets read whole histories each time. Only the answer is kept (a few records per person, 1,000 people,
  six hours), never the rows. Every write to a workout, its exercises, its sets or a weigh-in made through the
  models drops that person's; what the recent workouts hold (number of sets, the last one, the last change)
  is part of the key as well. Code that writes those collections directly must call `keptRecords.forget(userId)`,
  as account deletion does. While they are kept, Home's card reads no history, so an open workout asks for
  its own "last time".
- **A workout's outline is read once per GET** (`workoutOutlines()`: its exercises' names, how many sets, when
  the last was): the week, the records and the portal's list each used to read their own days' sets.
- **`summary()` is one read for both readers** (`figures()`, once per GET): for a portal the imported
  workouts drop out in memory, so "never imported" (LP-291) is decided from the same rows.
- **The web puts a write's answer on screen** (`lib/training-after-write.ts`) and the device's copy,
  which ends "Syncing"; 1.5 s after the last write it reads the open workout once, for what only the
  server works out (not after a set or a finish, see below). Starting also reads the summary, whose week counts an open workout (LP-400);
  finishing reads the summary, level, History and plans. A new kind of write
  needs its case there, or it reads every training screen again.
- **No ten-second poll.** Every workout write publishes the live event `training`
  (`WorkoutChanged`), and the app reads the open workout then; once a minute only while the live
  connection is down.

### A set, and a finish, say all they changed (LP-403)

- **Saving a set reads the lift's history once, before the save** (`ProgressService.beforeSet()`): its
  workouts' rows, its sets and those workouts. That says which records the new set holds (`after()`
  works them out with the set added, in memory), the set's number and the workout it goes into. Whether
  the id is free or the set was already saved is not asked: the unique indexes refuse the insert, and
  then the saved one is answered, or 409 `ID_TAKEN`.
- **The answer carries `lift`**, because a new set can take a record from an earlier one. The app puts it
  on every set of that exercise (`withLift()`) and reads nothing. An answer without it (an older server),
  or one that does not speak of exactly the sets held (another device's set, a write sent again that got its
  first answer), is followed by the read, as before (`coversLift()`). Removing a set, and every other edit, still is.
- **The app does not answer its own echo.** The live event `training` carries the write's key (`by`); the
  page that sent it has its answer. Another device, another tab and the lock screen read the workout as before.
- **Finishing reads the workout once** (`close()`): what is dropped, when it ended and the answer come from
  the same rows. The recap and the plan's changes are built beside the answer inside `readingOnce()`
  (`TrainingRecapService.finish()`) from the same workout, history and exercises. Nothing after the
  save can make a finish fail. The web hands them to the recap and the plan card when they ask
  (`lib/given-answers.ts`): once, within 30 seconds, and not after another write.
- **The Training tab's figures are parts of `GET /shell`** (plans, suggestions, summary, level, the offline
  exercises), so what is wanted together is one request that reads the plans and their workouts once.
- `workout-rows.ts` holds what several readers of one workout share within a request. These rows are
  shared: never change one. In a write nothing is shared, so a write always sees what it wrote.

| | Database operations before | After |
|---|---|---|
| Log a set | 22 | 8 |
| Log three sets | 46 | 24 |
| Finish, with the sheet before and the screens after | 59 | 34 |
| Start from a plan | 35 | 25 |
| Open Training from Home | 27 | 21 |

### Progress and records (US3)

Pure functions in `libs/shared/domain/src/lib/training.ts`; `ProgressService` only gathers rows.
Nothing is stored, so correcting or deleting a set moves every figure at once.

- **Done order.** An exercise's sets are ordered by session `day`, then session `startedAt`, then
  `loggedAt`. The workout comes first because a set added to an old workout later still happened
  then. Inside one workout it is the time, not the set's `order`, which is its place in its own
  block only: the same exercise may be in a workout twice (LP-405). Sets with the same time go by
  their block's `order`, then their own. Only sets whose workout exercise's snapshot has the exercise's current measure count.
- **Effective load** (`effectiveLoadGrams`): weight × reps → the weight; bodyweight reps → body
  weight + added load − assistance, floored at 0; assisted → body weight − assistance, floored at 0; none for timed or
  distance work. Body weight is the weigh-in **on or before** the session's day
  (`bodyWeightOn`), read from `NutritionService.weighInsUpTo` (Training never reads `weigh_ins`).
  Without a weigh-in a bodyweight set has no load, so no volume, heaviest or 1RM: no figure
  rather than a wrong one. Load-based figures carry `bodyWeightDay`.
- **Estimated 1RM** (`estimateOneRepMax`): Epley, `load × (1 + reps / 30)`, one rep = the load,
  whole grams rounded once, only from working sets of 1–12 reps. Always returned as
  `{valueGrams, basis: {formula: 'epley', fromSetId, weightGrams, reps, bodyWeightDay?}}` and
  shown as "est. 1RM 116.67 kg · Epley, from 100 kg × 5".
- **Volume**: load × reps over working sets with a known load.
- **Records** (`personalRecords`), warm-ups never count. Kinds per measure: weight × reps →
  heaviest, best est. 1RM, most reps; bodyweight and assisted → most reps, heaviest, best 1RM
  (the last two need a weigh-in); time → longest time; distance → longest distance, longest time,
  fastest pace (seconds per km, lower is better).
  - A set is **marked** (`records` on the set) for a kind when it strictly beats every earlier
    working set, and only once an earlier *session* exists, so a first workout is not a page of
    "PR"s. Later sets never change an earlier set's marks.
  - **Most reps** on weight × reps means more reps than any earlier set **at this load or
    heavier**: 10 × 80 kg after 8 × 80 kg is a record even if 12 × 60 kg came before. The
    current best of that kind is simply the most reps in one set, with its load.
  - **Current bests** (`records` in history) are over every set ever, the earliest on a tie.
- **Effective load on a set** (`WorkoutSet.effectiveLoad`, US5): bodyweight and assisted sets
  in a session detail, a set response and history carry `{grams, bodyWeightDay}`, shown as
  "85 kg load · from weigh-in 1 Nov". Without a weigh-in on or before the day it is absent and
  only the reps show. Weight × reps sets never carry it (their load is their weight).
- **Session figures**: `bestSetOf` (highest 1RM, else load, reps, distance, time) and
  `sessionVolumeGrams`; `SessionExercise.oneRepMax` is the best estimate in that session.

### Exercise statistics (issue #6)

Pure functions in `libs/shared/domain/src/lib/exercise-progress.ts`, served by
`ProgressService.progressView` and shown by `components/training/exercise-history.tsx` in both the
workout's history modal and the library's exercise sheet.

- **Metrics per measure**, primary first: weight × reps → est. 1RM, heaviest, volume;
  bodyweight and assisted → most reps, volume (when a weigh-in gives a load); duration → longest;
  distance + time → distance, pace, duration.
- **One point per session**: the best working set's value for each metric (warm-ups never count;
  a session of only warm-ups has no point). Pace keeps the lowest; the chart flips its axis so up
  is still better.
- **Range** `3m` / `1y` / `all` counts back from `today` with `addMonths(-3)` / `addYears(-1)`;
  sessions after `today` are left out. Over 200 points are thinned evenly, always keeping the first,
  the last and the session holding the best of the primary metric.
- **Trend**: the best of the primary metric in the last 28 days (today inclusive) against the 28
  before. Absent unless both windows have a session, so a gap never reads as a fall.
- **Next record**: for weight × reps, the fewest reps (up to 10) at the last session's heaviest
  working weight whose Epley estimate beats the best 1RM, going up in plate steps (2.5 kg, or 5 lb
  for a pound profile) when 10 reps would not do it. Labelled an estimate. Otherwise one more rep,
  5 more seconds or 100 more metres than the record.
- **Strength rank** (#5b, with `trainingRanks`): `StrengthRank` in `strength-rank.tsx` under the
  key figures shows the current rank, the highest ever and progress to the next division, with what
  the score came from. See Strength ranks.
- **Training level** (#5a, with `trainingLevels`): one line at the bottom links to Training, marked
  account-wide, so it never reads as a figure of this exercise.

### Training levels (issue #5a)

An uncapped level for how much you have trained, not how strong you are (strength ranks are #5b,
below). `GET /training/level?today=` returns
`TrainingLevel {level, xp, xpIntoLevel, xpForLevel, countedWorkouts}`. The route needs `training`
(as every route here does) and the **`trainingLevels`** flag (on for internal and developer, off
for production). `TrainingLevelService` reads the caller's finished sessions up to `today` and one
grouped count of their non-warm-up sets per session; `trainingLevel()` in
`libs/shared/domain/src/lib/training-levels.ts` does the rest. **Nothing is stored:** editing,
deleting or backfilling a workout changes the result on the next read, and history is recalculated
every time under the current rules.

- **Meaningful workout:** finished, ≥ 3 non-warm-up sets (working, drop, failure), ≥ 10 minutes
  (`sessionDurationSeconds`), dated on or before `today`. Open workouts don't count until finished.
- **XP per workout:** 100, plus 2 for each non-warm-up set beyond 3, at most +20 (13 sets). Effort
  counts a little. Kilograms don't, because they would favour heavy lifters and units over
  consistency.
- **Diminishing returns**, by position among workouts that earned XP:
  - Weekly (Monday-start): the first 4 earn full XP, the 5th and 6th half, any more nothing.
  - Daily: a second workout on one day earns half, a third nothing.
  - A workout that earns nothing doesn't use up a weekly slot.
  - No hard daily or weekly cap on training itself, and no incentive to do more than about six a week.
- **Rest is never penalised.** There's no decay, streak or missed-week cost; deloads and breaks
  simply earn nothing.
- **Curve:** going from level L to L+1 needs `17 × L` XP, so reaching L takes `17 × L(L−1)/2`. A
  first workout is about level 4, a month at three a week about level 12, a year about 45. 780
  workouts (five years at three a week, 8 sets each, 110 XP) give about level 100, ten years about
  142. There is no maximum. `TRAINING_LEVEL_CONFIG` holds every constant, and the tests pin the
  calibration (95–105 at 780 workouts).
- **Shown** in Training's header (`training-hero.tsx`) as "Level N" with XP to the next level and
  a progress bar, own view only. Not on profiles or in leaderboards yet. #6's exercise statistics
  will link to it, never show it as an exercise metric.

### Strength ranks (issue #5b)

Personal, per exercise, against **fixed, versioned published standards**: never against other
members, and no other member's data is read (owner decision on #5, 2026-11-13, which replaced the
earlier live-percentile idea). `GET /training/exercises/:id/rank?today=` needs `training` and
**`trainingRanks`** (on for internal and developer, off for production pending review).
`TrainingRankService` reads the caller's own sets of that exercise in finished sessions up to
`today`, their weigh-ins (Nutrition's `weighInsUpTo`) and their chosen standards;
`exerciseRank()` in `libs/shared/domain/src/lib/strength-ranks.ts` does the rest.

**Ranks in the exercise list.** `GET /training/ranks?today=` (`TrainingRankService.badges`) is the
short form for lists: it reads all of the caller's own sets once and runs the same `exerciseRank()`
per shared catalogue exercise, so a badge always agrees with that exercise's rank panel. Nothing is
stored. The read is not kept on the device: offline, rows show no rank.

**Exercise pictures and ranks in lists (LP-531).** `exercise-tile.tsx` is the one mark of an exercise
wherever one is listed (the Exercises tab and every picker, the workout card, posts, the composer):
the figure from the exercise clips, up close, with the first main muscle lit, on the group's tint; a
runner for cardio, a dumbbell when there is no muscle. The pictures are two sheets of 18
(`apps/web/src/assets/muscles-{male,female}.webp`, 6 across and 3 down in the order of `MUSCLES`,
then cardio), rendered by `tools/exercise-demos/muscles.py`. Whose body it is comes from `figure` in
`GET /training/profile`: the sex in the Food profile, read each time and never stored by Training;
without one, what the person picked under a clip, else the man. Nothing is drawn until it is known.
A ranked exercise's row ends with its rank emblem, larger with each tier (`rankSize`) and reaching
out of the row at the top; an inactive rank shows the highest ever, greyed.

**Tiers.** Initiate, Explorer, Challenger, Achiever, Veteran, Elite, Master, Legend, each in
divisions III → II → I: 24 milestones. Each tier's score range is split into thirds; Legend is as
wide as Master, and Legend I is the top. Shown as a hexagon in the tier's colours with 1–3 pips,
always next to the name as text.

**Score.**
- `e1rm` method (every load lift and pull-ups, chin-ups and dips): the set's Epley estimate (1–12
  reps; `estimateOneRepMax`), with body weight in the load for bodyweight lifts
  (`effectiveLoadGrams`), scaled to the reference body weight with a 2/3 exponent:
  `strength = round(1000 × e1RM × (ref ÷ bw)^(2/3) ÷ ref)`, so 1250 means 1.25× the reference.
  Reference: 80 kg (men's standards), 60 kg (women's). Twice the body weight needs about 1.59× the
  load, not 2×; plain load ÷ body weight would get both light and heavy lifters wrong.
- **Work capacity (owner direction, 2026-11-13).** Scored per *workout*: the workout's best set,
  raised by 1% for every further hard set in that workout (at least 75% of the best set's
  strength, `RANK_HARD_SET_FRACTION`), at most +5% (`RANK_WORK_CAPACITY_MAX_PERCENT`). Sets past
  the cap, light sets and sets in other workouts add nothing, so volume cannot dominate; at most
  it moves a rank about one division (tested). Tier starts are strength alone; the basis carries
  `strengthScore`, `hardSets` and `bonusPercent`, and the panel explains it.
- `reps` method (push-ups): the most reps in one set; no work-capacity part.
- **Height and age are not used.** Height is a poor proxy for limb lengths and leverage, and age
  standards would need data we don't have; neither is asked for.

**Which sets count.** Working, drop and failure sets (not warm-ups) of 1–12 reps for `e1rm`, any
reps for `reps`; in finished sessions on or before `today`; logged under the measure the standard
assumes. A **free-weight** standard does not count sets with a specific machine attached
(`workout_exercises.machineId`, only on workouts from before #14, which stay unranked as they
were); a **machine or cable** standard does (`machine: true`), since that is the exercise. For `e1rm`, a **weigh-in on or before the set's day and at most 90 days
older** (`RANK_BODY_WEIGHT_MAX_AGE_DAYS`); without one the set is not ranked and the view asks for a
weigh-in. A set more than 1.5× where Legend starts is taken as a logging error and left out
(`excluded.implausible`). Only the exact catalogue rows below (by `seedKey`) are ranked; own
exercises and everything else say so (`no_benchmark`). Units don't matter: everything is grams.

**Coverage and thresholds (v1).** 287 catalogue exercises, each with its load convention
and evidence label. Isolation, dumbbell, kettlebell, machine, cable and endurance standards are
**provisional**: ratios to a main lift, not tables of their own, and the UI says so. The full table
and the reasons for each excluded group are in [rank-standards.md](rank-standards.md). The main
lifts below kept their v1-draft-2 values:

| Lift | Men (Explorer → Legend) | Women |
|---|---|---|
| Barbell Squat | 0.75 · 1.10 · 1.50 · 1.85 · 2.20 · 2.50 · 2.85 | 0.59 · 0.86 · 1.17 · 1.44 · 1.72 · 1.95 · 2.22 |
| Barbell Deadlift | 0.90 · 1.30 · 1.75 · 2.15 · 2.55 · 2.90 · 3.25 | 0.70 · 1.01 · 1.37 · 1.68 · 1.99 · 2.26 · 2.54 |
| Barbell Bench Press - Medium Grip | 0.55 · 0.85 · 1.10 · 1.40 · 1.65 · 1.90 · 2.15 | 0.39 · 0.60 · 0.77 · 0.98 · 1.16 · 1.33 · 1.51 |
| Pullups | 0.85 · 1.05 · 1.20 · 1.35 · 1.55 · 1.75 · 1.95 | 0.72 · 0.89 · 1.02 · 1.15 · 1.32 · 1.49 · 1.66 |
| Pushups (reps) | 5 · 12 · 22 · 30 · 40 · 55 · 75 | 3 · 6 · 12 · 18 · 25 · 35 · 45 |

**Load convention while logging.** `ExerciseListItem.loadNote` (from `rankLoadNote`, the newest
standard's note, shared rows only) is shown under an exercise in a workout, so a set is entered
the way its rank reads it.

**How v1-draft-2 was set** (research report, 2026-11-13). Evidence is labelled (R) research, (C)
coaching standards, (E) elite competition, (S) self-reported app users:
- **Exponent 2/3**: theory and lab data support 0.67 (R: Jaric 2002; Markovic & Jaric 2004).
  Elite lifting data often fit lower (0.47–0.60, R/E: Batterham & George 1997; Dooman & Vanderburgh
  2000), i.e. 2/3 slightly favours lighter lifters and penalises heavier ones, mostly above about
  100 kg; between 60 and 100 kg the effect is within a few percent. Competition formulas (Wilks,
  DOTS, IPF GL) are curves fitted to elite totals, not suited to gym users.
- **Men's base lifts** (back squat, deadlift, bench, pull-up, dips) are rounded from the levels of
  a coaching standards model (C: Symmetric Strength) and checked against app-user percentiles
  (S: Strength Level, self-selected, inflated, used as a sanity check only) and a measured norm
  (R: Cooper Institute bench ratio for ages 20–29, median ≈ 1.06× body weight). Explorer ≈ an
  untrained adult who can do the lift; Achiever ≈ 1–2 years of training; Master ≈ a top few
  percent of gym-goers; Legend is kept at about 65–80% of IPF raw world records scaled to the
  reference weight (E: OpenIPF, 2025–26), and a test asserts it stays under 85%.
- **Variants** are a base lift times a ratio from the literature or coaching consensus: front
  squat 0.80 of back squat (R, small sample: ≈0.78), incline 0.80 of bench (R: ≈0.78 at 30°),
  close-grip 0.90, decline = bench (no data), overhead press 0.65 of bench (C/S), barbell row 0.85
  of bench (C/S), Romanian and stiff-legged deadlift 0.75 of deadlift (C 0.60–0.70, S ≈0.8), hip
  thrust 1.3× back squat (poorly established), dumbbell bench **per dumbbell** 0.40 of bench
  (S/C), incline dumbbell 0.34, dumbbell shoulder press 0.32, one-arm dumbbell row 0.45 (C).
- **Machines** (S only; no cross-machine study exists): leg press 1.75× back squat, leg extension
  0.78×, seated leg curl 0.63×, lat pulldown 0.86× bench, seated cable row 0.89×, chest press 0.90×.
  Sled weight, cams and friction differ between brands, so a machine rank is rough and the panel
  says so.
- **Women's standards** are the men's times a factor per movement family
  (`RANK_WOMEN_FACTORS`), each at its own reference weight: pressing 0.70, rowing and pulldowns
  0.72, squat and hinge 0.78, hip thrust 0.80, pull-ups/chin-ups/dips 0.85. Research puts women at
  50–60% of men's upper-body and 60–70% of lower-body strength in absolute terms (R: Miller 1993;
  Nuzzo 2023), closer after scaling for size; the tables give women/men ratios of about 0.63–0.86
  (S, C) and the records 0.77–0.90 (E). Bodyweight pulls are higher because the women's reference
  body is lighter and the lift moves it.
- **Push-ups**: men from fitness-test norms (R/C: Canadian/ACSM, ages 20–29, "good" ≈ 22–28,
  "excellent" ≥ 36, tables conflict); women's full push-up norms don't exist (tests use knee
  push-ups), so women's thresholds are coaching judgement.

**Stress profiles** (from the code; the test file asserts the invariants):

| Lifter | Lift | Set | Score | Rank |
|---|---|---|---|---|
| Man 60 kg, 1× BW | Barbell Bench Press - Medium Grip | 60 kg × 1 | 0.91 | Challenger III |
| Man 80 kg, 1× BW | Barbell Bench Press - Medium Grip | 80 kg × 1 | 1.00 | Challenger II |
| Man 100 kg, 1× BW | Barbell Bench Press - Medium Grip | 100 kg × 1 | 1.08 | Challenger I |
| Man 130 kg, 1× BW | Barbell Bench Press - Medium Grip | 130 kg × 1 | 1.18 | Achiever III |
| Woman 50 kg, 1× BW | Barbell Squat | 50 kg × 1 | 0.94 | Challenger III |
| Woman 60 kg, 1× BW | Barbell Squat | 60 kg × 1 | 1.00 | Challenger II |
| Woman 90 kg, 1× BW | Barbell Squat | 90 kg × 1 | 1.15 | Challenger I |
| Untrained man 80 kg | Barbell Bench Press - Medium Grip | 50 kg × 5 | 0.73 | Explorer II |
| 1–2 yr man 80 kg | Barbell Squat | 120 kg × 5 | 1.75 | Achiever I |
| Advanced man 90 kg | Barbell Squat | 180 kg × 3 | 2.29 | Elite III |
| Advanced man 90 kg | Barbell Deadlift | 220 kg × 3 | 2.80 | Elite I |
| Beginner woman 60 kg | Barbell Squat | 40 kg × 8 | 0.84 | Explorer I |
| Intermediate woman 65 kg | Barbell Bench Press - Medium Grip | 45 kg × 5 | 0.83 | Achiever III |
| Intermediate woman 65 kg | Barbell Deadlift | 85 kg × 3 | 1.48 | Achiever II |
| Man 75 kg | Pullups | body weight × 8 | 1.24 | Achiever III |
| Man 75 kg | Pullups | 20 kg × 5 | 1.45 | Veteran II |
| Woman 60 kg | Pullups | body weight × 3 | 1.10 | Achiever II |
| Man 80 kg | Dumbbell Bench Press | 32 kg × 8 | 0.51 | Achiever II |
| Woman 60 kg | Leg Press | 100 kg × 10 | 2.22 | Achiever II |
| Man 85 kg | Wide-Grip Lat Pulldown | 70 kg × 8 | 1.06 | Achiever II |


**Known limits.** No percentile is claimed for anyone. The 2/3 exponent's bias for very heavy
lifters remains (a 1× body-weight bench is Challenger III at 60 kg and Achiever III at 130 kg).
Dumbbell weight is read per dumbbell, but the set logger doesn't say so; a member logging the pair
would rank too high. Machine ranks are rough. Hip thrust, RDL and all women's push-up thresholds
rest on the weakest evidence. Epley is less accurate near 12 reps.

**Standards choice.** `training_profiles.rankStandards` (`men` / `women`), the member's own private
choice, asked for in the rank panel the first time and changeable there; never inferred from the
Food profile or anything else. Without it nothing is ranked (`needs_standards`). It exists because
the standards differ substantially; a member who prefers not to choose is not ranked.

**Current and highest ever.**
- **Current**: the best valid set in the last 90 days (`RANK_WINDOW_DAYS`, today inclusive) under
  today's benchmark. With none, the exercise is **inactive**: no current rank, never a lower one.
  A new valid set ranks it again from that set. `currentUntil` is the last day the current rank
  holds without a new set.
- **Highest ever**: the best milestone any valid set reached **under the benchmark version that
  applied on that set's day** (`benchmarkFor`), so a later, stricter version never takes it away,
  and inactivity never does.

**Nothing is stored.** Both ranks are recomputed on every read (principle 3), which is also the
answer to edits, deletions, backfills and corrections: an edited set, a deleted workout or a
corrected weigh-in changes the rank on the next read; a backfilled workout counts on the day it is
dated (and, if within 90 days, for current). Wrong or fraudulent data is corrected by fixing or
deleting the set; nothing earned from a set survives the set. A legitimate achievement can only be
lost by changing the data it came from, never by a benchmark change.

**Benchmarks and versions.** `RANK_BENCHMARKS` lists every version with the day it starts
applying. Stable by default: a version that is not a draft is never edited; any recalibration is a
new version with a later `from`, reviewed and manual, and earlier sets keep the version of their
day. **v1 is frozen** (`draft: false`, applies to all history): release candidate `v1-rc1` promoted
unchanged on the owner's approval (#5, 2026-11-13), after `v1-draft`, `v1-draft-2` and
`v1-draft-3`. A test pins v1's fingerprint, so an edit fails the build. The thresholds are not
measured from LifePortal members and are not competition records, and the UI says they are fixed
standards. `v1-rc1` resolves to `v1` (`canonicalRankVersion`).

**Tournaments (#12, in progress):** opt-in **monthly** tournaments among members with a similar
current rank, in separate men's and women's categories, behind the `tournaments` flag. Entries,
the lock snapshot, groups, scoring (strength without the work-capacity bonus, plus up to 5% for
improvement) and reminders are built. See
[tournaments](tournaments.md). The lock uses `TrainingRankService.rankFor`, which computes a rank
for any standards and only from sets saved before a given instant; scoring uses `strengthBest`. Population-based calibration is optional future research.

**Emblems and the rank journey (#13, display only).** `rank-emblem.tsx` draws the eight tiers
as our own 3D pictures (`tools/ranks`, kept in `apps/web/src/assets/ranks`; redrawn in LP-532 on the
owner's draft): metals, then gemstones, each in one colour with its own silhouette (Initiate iron
coin, Explorer bronze diamond, Challenger silver shield, Achiever gold hexagon, Veteran emerald,
Elite sapphire, Master amethyst, Legend diamond). The glow is part of the picture and grows with
every tier, and the pictures are drawn 1.6 times the emblem's box to hold it, so tiers differ without colour. The division is the number
of filled pips (III one, II two, I three, empty slots outlined), and the rank is always also
written as text, so an emblem is decorative unless labelled. Locked tiers are greyed, faded and
carry a lock. Only Legend's glow turns (a file of its own), only on the one large emblem, and only under
`motion-safe`. `rank-journey.tsx` is the "All ranks" view: opened from an exercise's rank card
(it names the exercise, shows the current or highest rank, progress, an "est"-labelled 1RM still
needed from `oneRepMaxToNextGrams`, and every tier's III · II · I thresholds from `rankLadder`,
Legend first and scrolled to the member, each emblem larger than the one below it, 28 to 56 px) or from the training level ("All strength ranks": the
tiers alone, since thresholds belong to an exercise), plus how ranks differ from levels and, with
`tournaments`, from tournaments. Both helpers are pure readings of the rank view: no scoring,
threshold or tournament rule changed.

### The Home card (US4)

`weekSummary` (domain) over what `TrainingSummaryService` gathers; nothing stored.

- **Workouts** and **time** (the subtitle says "this week"): sessions whose `day` is from this Monday to
  `today`, open ones included, timed with `sessionDurationSeconds`. Weeks start on Monday.
- **Third figure**: the newest record **set** (a marked set, not a current best) within the last
  14 days, e.g. "PR · Bench press: 100 kg". When one set holds several, the first in
  `RECORD_KINDS` order is shown (heaviest before an estimate). With no recent record: days since
  the last workout ("today", "yesterday", "N days ago"; amber after a week).
- **One action**: *Resume workout* when a session is open (opens `/training`), else *Start
  workout* (starts one for the browser's day, then opens `/training`).
- **Play starts your plan (issue #7).** With nothing open, `TrainingSummary.nextPlanWorkout` is
  `PlansService.nextUp`: the next workout (the usual `planProgress` rule, wrapping the cycle) of
  the first `suggested()` plan, i.e. the plan used most recently in the last 28 days, deleted and
  archived ones left out. There is no stored "active program": see "The current plan" (LP-530). The card's action is then `start-workout` with `plan {planId, planWorkoutId}` and
  the label "Start <workout> · <plan>", and Play sends both to `POST /sessions`, which copies the
  exercises and targets. With no such plan the action has no `plan` and Play starts an empty
  workout, as before. If the plan start answers 404 or 400 (deleted after Home loaded, or a
  workout with no exercises), `startWorkoutFrom` (`lib/training.ts`) starts an empty one with a
  fresh `requestId`; any other error is shown. `useStartWorkout` ignores taps while a start is in
  flight, and the API already answers a second start with the open session.
- The dashboard calls the summary only when the account has `training` and selected it. Card
  `order` 30, icon `dumbbell`. Formatting (`formatRecordValue` and friends) lives in
  `libs/shared/domain/src/lib/training-format.ts`, so the server-built card reads like the page.

## Day and time

A session's `day` is decided in the browser from the local clock and the Food profile's
`dayStartHour`, exactly like meals, and sent explicitly. `startedAt`, `endedAt` and `loggedAt` are
real instants set by the server, because durations need them.

## Cross-links

- [badges](badges.md): `SessionsService.finishedDays(userId)` exports the `day` of each finished
  workout for the training badges. Badges never read training collections directly.

- **Food / Apple Health:** none in this phase, on purpose. Training produces **no burned-energy
  figure** and never changes Food's targets or activity adjustment, which Apple Health's Active
  Energy owns. Who owns burned energy when Health is not connected is a later decision.
- **Weigh-ins:** bodyweight and assisted loads read Nutrition's weigh-ins through
  `NutritionService.weighInsUpTo(userId, day)` (one query per request; `TrainingModule` imports
  `NutritionModule`), never a copy, so a corrected weigh-in corrects every figure.

## Web

`/training` has four tabs: Workout (the open session, or Start empty workout and Choose a plan),
Plans (ready-made and own plans; a plan's workouts each with Start; Copy on every plan and Edit /
Delete on own ones, with `plan-editor.tsx` editing a whole plan and reordering by up/down buttons,
never drag, because the tabs swipe; spec 023), History (past sessions,
each opening for reading and editing) and Exercises (the catalogue with filters and a detail view,
where own exercises can be edited or deleted).

**No title row, anywhere in Training (issue #30, correcting #26).** `/training` shows no
"Training" title row in any tab (Workout idle or open, Plans, History including an opened past
workout, Exercises). The tab strip already says where you are, and the row cost about 60 px at the
top on a phone and on a desktop. A screen-reader-only `h1` keeps the page's heading, and the strip
stays a `tablist` labelled "Training". Training's settings gear (weight unit, default rest) is at
the **top right of the hero**. Where the hero is hidden (the Workout tab during a workout) it is the
**last cell of the tab strip** instead: a button outside the `tablist`, inside the same rounded
strip. Either way exactly one is on screen, one tap away in every tab and state, and it adds no row.
The page owns the settings modal, outside the hero. It is the only Training gear: #26's gear
beside Finish on the workout card is gone, and Finish still opens the confirm sheet (#25). App-wide
Settings is unchanged. Nothing about the sticky rest timer or the scroll anchoring (#24) changes.

Adding an exercise to a workout is one choice (#14):
the exercise, searched and filtered by muscle and equipment, with "Create exercise" for what the
catalogue lacks. A workout from before #14 shows its machine on the card, read-only. A finished
plan workout (right after Finish, and opened from History) shows `PlanDayUpdate`
(`plan-day-update.tsx`, issue #15) under its header when there is something to update: Review opens
the changes, the day after and the day now; "Not now" hides it on this device only (localStorage,
wrapped in try/catch) and changes nothing. Once applied it says so in one line. A finished workout
that was **not** started from a plan shows `SaveWorkoutToPlan` (`save-to-plan.tsx`) in the same two
places instead: "Save this workout to a plan?" opens a sheet with a plan select (own plans, most
recent with room first, then "New plan…"), the workout's name and the exercises as they will be
planned; "Not now" shares the same device-only list. It needs a connection. **Workouts work offline (spec 028, issue #17).** Every workout write goes
through `trainingWrites` in `lib/training-offline.ts`, which puts it in the durable outbox
(`docs/modules/offline.md`) with the ids it creates, chosen on the device. What the screen shows is
the cached server copy with the outbox's writes applied (`lib/offline/training-overlay.ts`, pure),
so a set appears as logged at once, a reload shows the same workout, and the server's copy replaces
it without a flicker or a double. Starting a plan uses the cached plan; its rows' ids are derived
from the start's `requestId` exactly as the API derives them. A refused write is listed in the sync
sheet; "Discard changes not accepted" on the workout drops them (confirmed). Two open workouts are
resolved in the sync sheet ("Finish the other, send this", or Discard), never merged. Records,
ranks, levels and 1RM are never computed on the device; the workout says they update once synced.
The exercise picker falls back to `GET /exercises/offline`'s device copy and says the rest are
unavailable offline. A plan-day update (#15) confirmed offline is sent later with its revision; a
`PLAN_CHANGED` refusal shows "Review again". Weight fields use `Input` with
`inputMode="decimal"`, so a comma from a Georgian keyboard works.

**Colour system (spec 024, display only).** Training is colourful by derivation, never by stored
data. `lib/training-colors.ts` maps each muscle to a group (push: chest, shoulders; pull: back,
traps, neck; legs; core: abdominals; arms; cardio for any `distance_duration` exercise; `other`
when there is no primary muscle) and each group to literal Tailwind classes (`text`, `tint`,
`border`, `solid`, `gradient`, `edge`); a group has no icon of its own. Exercise tiles, workout exercise cards,
muscle filter chips and History all use these. A plan's colour comes from its position among the
ready-made plans (so the four seeded plans are always distinct) or, for own plans, a hash of its
id: stable on every device, nothing stored. `usePlanStyle(id)` reads the cached plan list so a
plan's workout header matches its card. The colours are `--train-<hue>` (text, themed in all
three theme blocks of `global.css` for 4.5:1 contrast) and `--train-<hue>-solid` (fills that carry
white text in both themes). Class strings must stay literal, because Tailwind only generates
classes it finds as text. The page opens with `training-hero.tsx`, this week from
`GET /training/summary` (hidden on the Workout tab while a workout is open, by this device's copy or
the summary's, whichever says so first; the workout's own gradient
header shows time, sets and a progress bar of planned sets logged over planned, skipped exercises
left out). History is grouped by Monday-start week with totals summed from the loaded sessions.

**The rest timer sticks under the header (issue #4, display only).** `rest-timer.tsx` counts down
from `lastSetAt` on the client; nothing about it is stored. It is a direct child of the workout's
list (below the header card, above the exercises), because a `position: sticky` element only
sticks within its parent, and it is one element that changes position, never a second copy, so
its countdown and controls keep their state and there is never a duplicate. It sticks at
`--header-offset`, which `ScrollHeader` publishes (its height while shown, `0px` once hidden), on a
solid `bg-surface` band. With no header showing it pads itself by `--header-band`
(`var(--top-chrome)`), so it fills the iOS status-bar band instead of leaving it hollow. It
renders nothing when there is no rest to show, so no empty bar stays pinned.

**Collapsing without a jump (issue #24, display only).** A done exercise's body is wrapped in
`components/collapsible.tsx`. It folds away over 220 ms: a grid row from `1fr` to `0fr` with a fade,
so nothing is measured. It stays mounted until it has closed, and a tap mid-way reverses it.
`prefers-reduced-motion` makes it instant. That alone does not stop the jump, because Safari has
no CSS scroll anchoring, and Chrome's may anchor to a node inside the card that is shrinking. The
rest timer appearing above the list moves everything too.

So the workout list sets `overflow-anchor: none` and anchors itself with `useScrollAnchor`
(`lib/scroll-anchor.ts`), the same in every browser:
- **The anchor** is the card last touched while it is still on screen, else the first card
  visible at the top. Cards are marked `data-scroll-anchor`.
- **Correcting:** after each commit (layout effect) and each size change of the list
  (`ResizeObserver`, which covers the animation frames and the rest timer), the window is scrolled
  by however far the anchor moved, before paint.
- **The reader's own scroll** only re-picks the anchor; it is never undone.
- **Near the bottom of the page**, shrinking content would make the browser clamp the scroll and
  pull everything down. So the list keeps a `min-height` floor: the height the current scroll
  needs. The floor is set before anything shrinks and follows the reader as they scroll up.
  When following the anchor down would scroll past the end, the floor first grows by the
  shortfall (`shortfall`).

The maths (`pickAnchor`, `correction`, `floorHeight`, `shortfall`) is pure and unit-tested.

## Sharing and copying (spec 036)

Behind `trainingPosts` (off for production), with `training`. Posts stores a Training attachment;
this module is the only place it is built from, and copied back into, training data
(`training-publication.service.ts`). See `docs/modules/posts.md` for the post side.

**The snapshot rule, a fourth instance.** `TrainingPublicationService.snapshot(userId, selection)`
reads the caller's own finished workout, own plan or own exercise and returns a
`TrainingPublication`. It is never accepted from a request and never refreshed: editing or
deleting the original changes no post. A ready-made plan, a catalogue exercise, an open workout,
and anyone else's rows are refused.

**What a snapshot may hold.**

| Part | Always | Only when asked | Never |
|---|---|---|---|
| Workout | name, day, duration, each exercise's name and muscles, how many sets and whether each was a warm-up, rest, superset | weights and reps (`includeSets`); records and their values (`showRecords`) | body weight, a bodyweight set's effective load, a record that depends on a weigh-in, rank, level, XP |
| Plan | name, description, the chosen workouts in plan order with their targets (the author's plan weights included: they wrote them), "N of M workouts" | | the workouts left out, even their names |
| Exercise | name, muscles, equipment, measure, instructions, photo | | history, records, ranks |

The opened post lists the records under the exercises, one line per exercise with each kind once, and
the card in a list counts the same ones (`recordsByLift` in `training-post.tsx`, LP-408). A post shared
before LP-406 may hold several steps of one kind; the last is shown and counted.

An exercise from the shared catalogue is referenced by id (`exerciseId`); one that was the author's
own carries its details (`own`, `sourceId`), so the post is readable and copyable without access
to their private exercises. Names in a workout are the workout's own frozen snapshot.

**Photos.** At publish, each own exercise's photo is copied to `posts/<author>/training/…`
(`withOwnPhotos`, all or nothing), so a later change to the exercise does not change the post;
the hash is computed before the copy, from the author's own key. Reads sign the post's copy.
Deleting the post deletes the copies.

**Copying** (`copy()`), for a viewer the post service has already checked:

- A whole plan (two or more workouts) becomes a new own plan: `PlansService.importFromPost`,
  marked `postImportKey = <post id>` and `sharedBy`.
- A single workout (a workout post, or a plan post holding one) goes into an own plan the copier
  names (`planId`) or a new one (`planName`), exactly one: `importDayFromPost` adds a day whose id
  is the post's id, which is what makes a repeat find it and `addDay` refuse to add it twice.
- An exercise post becomes an own exercise.
- Each of the author's own exercises is created once per copier and source
  (`exercises.postImportKey = <author id>:<their exercise id>`), with its own photo copy, and
  reused by later copies from the same author.
- A copied **workout** takes its number and type of sets, never a weight. If the author shared
  their sets, the reps, time or distance are theirs; if not, a placeholder (`COPY_PLACEHOLDER`: 10
  reps, 60 s, 1 km), because a planned set must say how many. The copier edits it.
- `copyOfPost` / `importedFrom` find an existing copy, which is returned (`reused: true`) instead
  of making a second. Deleting the copy frees the post to be copied again.
- All or nothing: if the plan cannot be made, the exercises created for it are removed.
- It never starts a workout or logs a set.

`sharedBy {label, postId?, authorId?}` is on a copied plan, plan workout and exercise, and shown
there. `label` is the author's name as it was, so it survives the post's deletion.

Pure parts are in `libs/shared/domain/src/lib/training-posts.ts`: `validTrainingSelection`,
`canonicalTrainingPublication` (the hashed form), `copiedTargets`, `publishedPlanWorkouts`,
`copyNeedsPlanChoice`, `canCopyTrainingPost`.

## Workout photos (LP-116)

One photo per workout, the person's own: `workout_sessions.photo` and `thumb` (`{key, width,
height}`) in private storage at `training/<user>/<session>-<stamp>.jpg` (`-t` for the 400 px copy).
`PUT /training/sessions/:id/photo {photo, thumb?}` takes JPEGs re-drawn on the phone (1600 px, so
no location), checked and stripped by `cleanJpeg()`; a new stamp each time, so a replaced photo is
never served from an old link, and the old files are deleted. `DELETE …/photo` removes it;
deleting the workout or the account deletes the files (`workout_sessions` is in
`FILE_COLLECTIONS`). Reads sign per read: the list carries `photo.thumbUrl`, the detail
`thumbUrl` and `photoUrl` (`WorkoutPhotosService.signed`). Closed to pages.

**Never on a portal.** `TrainingPortalService` builds "recent workouts" from the history list and
drops `photo` by name; a test proves it. A photo is shared only by posting the workout, and the
post gets its own copy through the post media path.

**The finish sheet** offers "Add a photo" and "Post this workout" (with `trainingPosts`): the
audience starts at the person's post default and can be changed there, "Include the photo" (the
workout photo, on by default when there is one), "Show weights and reps" (off by default) and
a **caption** of its own (LP-461). The workout's note (`notes`, on the workout screen and in the
finish sheet) is private: it is never a post's caption, and both places say "only you see it, in your history". Progress photos (spec 055) never go with a post. Both are carried to the recap
(`lib/after-finish.ts`), which runs them once the server has the workout (its recap answered), so
a workout finished offline is photographed and posted when it syncs, while the recap is open. A workout
shared later (its summary's "Share this workout", or the composer's Training picker) offers its
photo in the composer: "Add the workout photo?" fetches it from its signed link and adds it like
any chosen photo, so the post gets its own copy. A
failed step says so and can be tried again; a post whose photo cannot be uploaded is posted
without it and says so.

**History** has List, Tiles (a grid of photos) and Calendar (months, a day with a photo shows
it), remembered on the device. A workout's page shows its photo (tap for full size, Change,
Remove) or "Add a photo".

## Progress photos (spec 055)

Private photos of the body over time; `specs/055-progress-photos/spec.md` has the owner's
decisions. `progress_photos` (`{userId, day, angle?, sessionId?, photo, thumb}`, files at
`progress/<user>/<id>.jpg` and `-t.jpg`) and `progress_settings` (`{userId, consentAt?,
angles[]}`), both owned, the photos in `FILE_COLLECTIONS`.

- **Consent first**: `POST /training/progress/consent`; `PUT …/photos` answers 403
  `CONSENT_REQUIRED` without it. Body photos are health information.
- **Slots**: a day has one photo per slot. Free has one slot (no `angle`); Plus (or the free week,
  `AiCoreService.tierOf`) chooses angles (`PUT …/angles`, from `PROGRESS_ANGLES`, ten) and has a
  slot per angle. Plus starts with `DEFAULT_PROGRESS_ANGLES` (front, side, back) until the person
  chooses (`anglesSetAt`); choosing none is kept as none (the single slot). A new photo in a taken slot replaces it and deletes its files. A day after
  today is refused. Angles in Free are 403 `PLUS_REQUIRED`.
- **Moving to Plus**: photos with no angle are counted (`unassigned`) and the screen asks which
  angle they were: `POST …/assign {angle}` gives them all that angle; `PATCH …/photos/:id
  {angle}` moves one (the slot it moves into keeps one photo).
- **Older photos (LP-505)**: `ProgressImport` takes up to 100 files at once. `shared-domain/photo-date`
  reads each one's day on the device: the camera's EXIF date is trusted; the file's name, EXIF's changed
  date and the file's own date are guesses and marked; a file dated today says nothing, so the person is
  asked. Each is sent as its own `PUT …/photos` with `keepExisting: true`: a taken slot is then 409
  `SLOT_TAKEN` instead of replaced. Two in one batch for the same slot: only the first is sent. Free too
  (no angles). The files are re-drawn first, so no EXIF (date, place) is sent.
- **Reads**: `GET /training/progress?angle=&before=` (60 a page, newest day first; `before` is the
  page's `nextCursor`, `<day>_<id>`: an id alone would skip old days added later; small links
  only; `summary=1` for the finish sheet: no photos), `GET …/photos/:id` (both links). Signed per
  read; `no-store`. Closed to pages. Never on a portal, in a post or sent anywhere.
- **Web**: the finish sheet's "Progress photos" slots (uploaded by the recap with the workout's
  day and id, `lib/after-finish.ts`); `/training/progress` (from History): today's slots, angles
  (Plus), the assign question, one grid like the iPhone's library (`ProgressGrid`, LP-507: newest first, square, edge to edge, nothing written on a photo; the days of the top row float over it), and a full-size viewer that swipes through what is
  shown (one angle at a time in Plus). The first tap on a slot asks for consent; the picker opens
  on the next tap (iOS blocks a picker opened after a dialog).
- **Camera with a guide (Plus, LP-118)**: every slot on Plus opens `ProgressCamera`; the single
  "Progress photo" slot (no angles chosen, LP-245) is framed like the front and guided by the last
  photo without an angle (`?angle=none`). Free gets the phone's own picker. The camera is (the shared
  `camera-stream`, front camera first, 3 or 10 s timer, flip, "choose from your photos"). The guide
  is the last photo of that angle at adjustable opacity, mirrored with the preview, or a drawn
  outline of the pose (`OUTLINES`, nothing shipped). The frame is captured unmirrored and re-drawn
  like any photo.
- **The guide is ready early (LP-568)**: `lib/progress-guide.ts` reads the last photo of every empty
  slot when the slots show (the finish sheet, Progress photos), one after another, picture included,
  in memory only. Never read it through `useApi`: the app keeps that answer on the phone, link
  included, and a signed link works for two hours, so the camera got a dead one and showed no photo.
  A photo that is not there when the camera opens is asked for every 3 s and shown when it comes.
- **Lining up (LP-501)**: a row may hold `pose` (the joints, `PROGRESS_POSE_POINTS` × x, y, visibility
  as fractions of the photo; empty: nobody found) and `camera` (`{down, focal}`: gravity in the
  photo's axes and the focal length over its longer edge, from the app's camera only, sent with the
  `PUT`). The person's device finds the joints the first time they are needed and keeps them with
  `PUT …/photos/:id/pose`. `GET …?full=1` signs the full photos of a page too (the timelapse).
- **Enhance (Plus, LP-501)**: `shared-domain/photo-align` (pure). Tilt first, a homography from both
  photos' `camera` when both have one and they differ by 20° or less; then one similarity (turn, one
  scale, move) fitted to the middles of ears, shoulders, hips, knees and ankles. The later photo is
  the reference. Refused (`alignPhoto` null, photos shown as taken) with fewer than two levels in
  common, a joint more than 15% of the body's length off, a turn over 25° or a scale outside 0.4 to
  2.5. Then a common crop that never cuts the body, and one gentle gain per colour. Drawn on the
  device (`lib/photo-enhance.ts`); nothing made is stored or sent, and the AI analysis still reads the
  originals. Remembered on the device (`lp.progress.enhance`), off at first.
- **Finding joints and people (`lib/photo-pose.ts`)**: MediaPipe's pose model in WebAssembly, from
  `/pose/` on this site: the model is in `public/pose`, the WebAssembly is copied there from the
  pinned package by `next.config.js`. The apps leave both large files out of their bundle and fetch
  them from the website (`vercel.json` allows it). **Do not upgrade `@mediapipe/tasks-vision` past
  0.10.35 without reading `photo-pose.spec.ts`**: from 1.0 it reports to Google.
- **Backgrounds (LP-501)**: as taken (default), plain (the theme's surface), either photo's (the gap
  where the person stood is filled softly from around it) or the person's own picture, which is only
  read on the device. A cut-out's edge is approximate, and the screen says so.
- **Timelapse (Plus, LP-501)**: `shared-domain/photo-timelapse`. The playhead counts days, so gaps
  last as long as they were; cuts, never fades. At most 120 frames (thinned by day). No file is made.
- **Automatic shutter (Plus, the apps, LP-501)**: see `native.md`, "The native camera".
- **Comparing (Plus, LP-118)**: from a photo, Compare with another day of the same angle (the
  earliest first): side by side, or a slider that wipes between them, with the days apart.
- **AI analysis (paid Plus only, no free try, LP-119)**: `POST /training/progress/analyses
  {beforeId, afterId, consent: true}` for two photos of one angle (or both without one). Grant
  feature `progress` (`AiCoreService.grant`): tier `plus` only (not the free week), within the
  month's and day's photos, and recorded as one photo. Both photos are read from storage and sent
  once to the tier's photo model; the brief asks for words only (`bodyFat`, `muscle`: lower,
  similar, higher or unclear; a summary; up to five areas; photo notes) and never a number,
  rating or comparison with others, with the coach's care for disordered eating. `cleanAnalysis`
  bounds the text and strips any number with a unit. Kept in `progress_analyses` (owned), deleted
  with either photo. `GET …/analysis` says whether it is available and which company would see the
  photos; the web asks each time, naming it. `GET/DELETE …/analyses`.
- **The AI coach (LP-521)** may look at up to four photos at a time when the person asks, once they allowed
  it for the company named (`ProgressPhotosService.lookAt()`; `docs/modules/ai.md`).

## Deletion

There is no account deletion feature yet (as for messages and notifications). When one is added,
it must remove the user's `workout_sessions`, `workout_exercises`, `workout_sets`,
`training_profiles` (including the rank standards choice), own `training_plans`, private `exercises` and the legacy `training_machines`, and the photos those two
reference in storage. Shared catalogue rows and ready-made plans have no `userId` and stay.

## Verification

`libs/shared/domain/src/lib/training.spec.ts` (measures, validation, durations, staleness,
catalogue mapping), `apps/api/src/training/sessions.service.spec.ts` (one open session including
the race, retries, snapshots, measure validation, finish rules, history paging, cascades, 404s for
other users) and `catalogue.seeder.spec.ts` (idempotent seed, user rows untouched, version bumps,
facts-only file) `catalogue.service.spec.ts` (ranking tiers, recent use, filters, aliases,
privacy, 404 on shared rows, measure lock, delete-or-archive, photo rollback, no machine part in a
new snapshot, a pre-#14 machine row kept as it was, renamed rows found by their dataset name).
`npm run training:machines-audit` is a read-only report of what still refers to a machine, split
by `legacyMachineCase`: `same_exercise` (a machine or cable exercise; nothing to decide) and
`free_weight_on_machine` (e.g. a barbell squat logged on a Smith machine; kept unranked as before,
listed for an explicit decision). Progress: the domain spec (Epley bounds, loads per measure,
weigh-in on or before, records per kind, warm-ups, fallback after removal, pace) and the
`ProgressService` block in `sessions.service.spec.ts` (marks in set responses and detail,
history paging, deletion and lowering moving records, weigh-in loads, other users). The specs run on `fake-model.testing.ts`, an in-memory stand-in for the query
shapes these services use. Manual checks: `specs/020-training-logging/quickstart.md`.

## On the portal (spec 046, slice 3)

Training is shareable since 046 (no longer in `UNSHAREABLE_MODULES`): its audience is chosen like
any module's, and four switches on the training profile decide what shows, all off until turned
on: `shareWorkouts` (this week's workouts and time, the training streak, this week from Monday to
Sunday in minutes with the days still to come marked `upcoming` (LP-362), the twenty newest finished workouts as History's rows — `SessionListItem` without `id`,
`startedAt` or `endedAt` — and Training's own week summary for the hero, its `latestRecord` only
with `shareRecords` and never one from a weigh-in), `shareRecords` (the five newest records of the last 60 days, newest first across every exercise: by day, then by when the set was logged; LP-326),
`shareLevel` and `shareRanks` (each ranked lift's tier and division, current or past).
`TrainingPortalService.portal()` builds it (`PortalTraining`); the streak is the
summary's own (`ownStreak()`) and the week `portalTrainingWeek()`. `prepare()` reads what the parts share once
(the workouts, their outlines, the records); the portal's Home card waits for it (LP-441).

**The training streak (LP-273, owner 2026-12-08).** It stays alive while every Monday-to-Sunday
week has at least one finished workout (rest days never break it, and a week with nothing yet
*this* week does not break it until it is over), and its number is the **days trained** in those
weeks, each day once: `trainingStreak(days, today) → {weeks, days}` (`trainingWeekStreak()` is its
`weeks`, still used by the phone widgets and the consistency badge). Other apps' workouts (LP-153)
count. **Imported workouts count in the streak (LP-291, owner 2026-12-09), for friends too (owner,
2026-12-12)**: `trainingStreakWithImports(own, imported, today)` gives the streak with them and
`imported` (the streak's days that only an imported workout trained, and its weeks with no workout
from this app). `TrainingSummary.streak` (`TrainingSummaryService.ownStreak()`) carries both, and
`TrainingPortalService.streak()` (the portal and the phone widgets) is the same figure without the
split. The consistency badge still leaves imports out. Tapping the streak on
Training's hero opens "Your streak": what keeps it alive and, when imports are in it, the days and
weeks with this app beside those from the previous app. The streak is on **Home's Training card** (`trainingCard`:
"Day streak" is the second figure and the week's time moves into the subtitle, "this week · 1 h
30 min"; the phone widgets show the same card), on a portal's copy of that card, on a visitor's
Training widget and folder ("12 days trained, 5 weeks in a row") and on Training's own hero.
On the person's own Home (LP-477), from the next workout's day (`nextWorkoutDue()`, the widget's
rule, see "Training days" under Plans) the card's third line is the plan's next workout ("Upper A",
"Next up · Upper / lower") in place of the record or the last workout, unless a workout is open. A
portal's copy and the widgets' card never get it.

**History pages end on a whole month (LP-274).** `GET /training/sessions` returns 20 workouts and
then the rest of the oldest one's month (at most 200 more), so the calendar view never shows a
month half loaded; `nextCursor` is set only while older workouts exist. **Body weight never appears**: a record resting on a weigh-in
is left out and a rank is only its tier. Web: Privacy and sharing → "Training on your portal";
the portal's Training widget and its folder (`portal-grid.tsx`), which renders Training's own
`TrainingHeroView` and `HistoryRow` (`components/training/history-row.tsx`) read only, and the
rank emblems. Tested in
`integration/portal-training.integration.ts`.

## Other apps' workouts (LP-153)

Workouts other apps saved to Apple Health (the Watch's Workout app, Strava, Garmin…) are read by the
iPhone app (`LpHealthPlugin.readWorkouts`, an `HKAnchoredObjectQuery` whose anchor the phone keeps,
so deletions in Health arrive too; never LifePortal's own) and sent to `POST
/training/external-workouts/sync` (`{provider, upserts, deletes}`, keyed by Health's id, so a sync
is idempotent). Collection `training_external_workouts` {userId, provider, healthId, activity (one
of `EXTERNAL_WORKOUT_ACTIVITIES`), sourceName, startedAt, endedAt, day, durationSeconds,
energyKcal?, distanceMeters?}. `GET /training/external-workouts?from&to` lists the person's own;
`DELETE ?provider=` (Disconnect) removes them. Closed to pages.

`mergeExternalWorkouts()` (shared domain) decides which are really ours: one that overlaps our
workout for more than half its own time (an open workout runs until now) is the same workout and is
shown on ours ("⌚ Apple Watch · 310 kcal"); the rest are listed in History beside ours, dashed,
read only. They count in `TrainingSummary.otherWorkoutsThisWeek` (Home's card and the Training hero
show "2 +1", never a sum) and keep the portal's week streak going; nothing else of them reaches a
portal, a post, ranks, records, levels or badges, and their energy is never added to food targets
(it is already in Health's active energy).

## Pausing a workout

`workout_sessions.pauses` holds paused stretches (`{at, until?}`; open while `until` is absent).
Nothing derived is stored: `sessionDurationSeconds` and `workoutElapsedSeconds`
(`libs/shared/domain`, tested) leave paused time out, everywhere a duration is computed (detail,
history, levels, the portal, the live clocks).

- `POST /training/sessions/:id/pause` and `/resume`, body `{at?}` (a client time, clamped like the
  others). Pausing a paused or finished workout, or resuming a running one, changes nothing, so an
  outbox retry is harmless. Offline they are outbox writes (`session.pause`, `session.resume`,
  applied by the overlay) and do not hold back the recap.
- A set logged while paused ends the pause at the set's time; finishing while paused ends it at the
  finish.
- The lock screen (LP-135/136) counts from the start moved later by every pause already over, and
  while paused shows the time standing still with "Paused" and no Set done.

## Importing workouts from another app (spec 060, slice 1)

Menu → Your data and account → Import workouts (`/settings/import`). Liftoff, Strong (one format)
and Hevy exports; the file is read on the device by `parseWorkoutFile()` and never uploaded.

- **Parsing** (`libs/shared/domain/src/lib/workout-import.ts`, tested): columns by name; a weight
  without a unit is read in the unit in which most weights are round (Liftoff writes kilograms
  converted to pounds); sets with nothing done are dropped; timed sets keep their seconds.
  A workout longer than `MAX_IMPORTED_WORKOUT_SECONDS` (5 hours) had its timer left running
  (Liftoff wrote 51 hours); its length is read as unknown, so the server gives it an hour,
  rather than the whole import being refused (LP-272).
- **Matching** (`exerciseNameScore`, `rankImportMatches`): words in common with plurals and
  spellings evened out, extra words cost, other equipment costs most, a bare lift is the barbell
  one; below 0.72 nothing is offered and the name is kept as the person's own exercise
  (`guessImportedExercise` for its equipment, muscle and measure; the person picks a muscle if
  none is guessed). `POST /training/import/match {names}`.
- **Writing**: `POST /training/import {source, tzOffsetMinutes, workouts}` (50 a batch), finished
  sessions with `imported: {source}`, `requestId` `import:<source>:<start>` (a repeat adds
  nothing), snapshots built by the server, sets fitted to the exercise's measure
  (`fitImportedSet`).
  An exercise whose name says it was assisted (`isAssistedName`, "Assisted Pull Ups") is sent
  with `assisted: true`, and a bodyweight exercise's weight is then kept as assistance
  (`assistGrams`), not as added load (LP-270).
- **Never compared** (`NOT_IMPORTED`): levels, ranks, badges (`finishedDays`), challenges and the
  portal (`TrainingPortalService`, and the portal's Training card: this week's workouts and
  minutes and the last workout come from `summary(…, { withoutImports: true })`, LP-303; its recent
  workouts leave imported ones out and never carry `importedFrom`, LP-307; its records and latest
  record are only sets logged in the app's own workouts, though an imported set still counts as
  earlier history to beat, LP-311), usage counts; an imported workout cannot be posted. The
  training streak is the one exception: it counts imports everywhere it shows, the portal included
  (LP-291, above). History,
  records and charts include it, marked `importedFrom`.
- Tests: `integration/workout-import.integration.ts`, `e2e/tests/20-import-workouts.spec.ts`.


# Widgets (LP-143)

The phone's home-screen and lock-screen widgets, laid out like the app's Home cards:

- **Food**: the four rings (calories, protein, carbs, fat) in the theme's macro colours (narrow:
  the calories ring and three bars, like the half-width card), **+** to open the app's log sheet,
  and one-tap **quick-log** buttons for the foods most logged at the current meal.
- **Training**: with no workout open, Home's Training card (`trainingCard()` in
  `dashboard.service.ts`, sent as `training.card`: "this week", workouts and time, then the newest
  record or the last workout; the medium size has all three and the next workout. LP-476, LP-480:
  the small size puts "<workout> next up" in place of the record line from `training.next.due` on
  (`nextWorkoutDue()`: the day after the last workout, or with the plan's training days the next of
  them, see `docs/modules/training.md` "Training days"). With `training.next.trainingDays` it shows
  it on those weekdays only, so days drawn after the snapshot (the rollover) stay right; app 1.1.3
  has only the `due` part. With no `due` (an older server) the record line stays) and **Start** (opens the app,
  which builds the workout's sets and starts it, then the widget takes over). While a workout is
  open: the exercise and the workout's time on one line, the set, two steppers (− weight + and
  − reps +, 36 pt keys) for the next set (2.5 kg / 5 lb), and **Set done**; while resting, a bar
  that drains with the time left, **−15 / +15 s**, and **✓**, which logs the next set before the
  rest is over. The small size shows the set, the rest and ✓ (no steppers or ±15).

## Data flow

```
GET /widgets/today?today=  →  web app (lib/native-widgets.ts)  →  LpWidgets plugin  →  widget
                                                                   iOS: App Group defaults
                                                                   Android: SharedPreferences
```

- **The widgets never call the API.** They hold no token and draw only what the app last handed
  over (`WidgetSnapshot`, `libs/shared/types/src/lib/widgets.ts`). The app refreshes them when it
  opens or comes back and they are over 15 minutes old or from another day, and a few seconds after
  a write to food, training, programmes or a coach card (`onSuccessfulWrite`). A set or a pause in a
  workout waits for the finish or for the app to be left, and leaving asks only when something was
  saved since the last read (LP-380).
  Signing out (and a revoked session) clears them.
- **The day rolls over in the widget.** The snapshot carries `day` and `dayStartHour`; once the
  diary day has moved on, the food part shows an empty day (yesterday's streak kept if yesterday
  was logged) until the app refreshes it. iOS schedules an entry at the rollover; Android redraws
  every 30 minutes (`updatePeriodMillis`).
- **`GET /widgets/today`** (`apps/api/src/widgets/widgets.module.ts`) is `@AsPerson()`: a widget is
  the phone owner's, so acting as a page never changes it. Each part is present only when its
  module is on. Food: `NutritionService.summary()` plus `loggedDays()`, with the streak counted to
  today, or to yesterday while today is empty (an empty morning does not break it). Training:
  `TrainingSummaryService.summary()` (open workout, next plan workout, this week),
  `TrainingPortalService.weekStreak()` and `TrainingSummaryService.workoutDays()` (the days trained,
  for `next.due`). No collection of its own. The quick-log buttons are counted
  in the database, one row per food and meal (`quickLog`, LP-375).
- Taps open `https://lifeportal.one/nutrition` or `/training`, which the app routes like any link
  to its own site (`appUrlOpen`, `inAppPath`).

## Buttons

- **Quick log** sends `POST /nutrition/entries` from the phone with the offline outbox's key (a
  token that may only write Food, Training and Social), with a device id and an idempotency key.
  The widget adds the food to its numbers at once; a send that fails is kept and sent again when
  the app opens or on the next tap, never twice. The app is then told (`widgetLogged`) to refresh.
  The foods come from `GET /widgets/today`'s `quickLog` (`NutritionService.quickLog()`: the three
  most logged per meal in 30 days, the amount last logged, archived foods left out); the meal is
  picked by the time of day like the app's `defaultSlot`.
- **Workout buttons** reuse the Live Activity / workout notification machinery (LP-135/136):
  Set done logs the next planned set with the workout's key; ±15 s moves the rest end and is
  passed to the page (`restMore` / `restLess`) so its own timer agrees. **− / +** never reach the
  page: the phone keeps the chosen weight and reps per workout exercise (`overrides`) and applies
  them to the planned sets the page sends, and to what the lock screen says, until the workout
  ends. The planned sets and the workout's key are kept in the App Group (LP-202), so the buttons
  work after the system closed the app and in whichever process iOS runs them; the key only logs
  sets of that one workout. Set done moves the widget on at once (the rest and the next set) and
  sends the set after; if it cannot be sent from the phone, the widget goes back and the app logs
  it when it next runs.
- **Start** and **+** open `/training?start=<planId>.<planWorkoutId>` and `/nutrition?log=1`.
  Training and Food are mounted tabs, so the shell also sends `WIDGET_START_EVENT` /
  `WIDGET_LOG_EVENT`. On iOS 17+ they are an `openAppWhenRun` intent (`LpOpenIntent`, which also
  works in the small size); the app hands the path over with `widgetOpen`.
- **Feedback**: widgets cannot vibrate on iOS; what a button changes (the countdown, the set, Set
  done, the rings) is marked `invalidatableContent()`, which iOS 17 dims until the redraw, and the
  rest buttons return without waiting for the page so the redraw comes at once. On Android the
  receivers give a light tick (`LpWidgetData.tick`, `VIBRATE`) and the buttons darken while pressed.
- **Colours** come from the theme on screen (`WidgetColours`, read from the CSS roles and sent
  with the snapshot by the app, never by the API).

## Native

- **iOS**: the widgets live in the existing `LiveWorkout` extension's bundle
  (`LiveWorkout/LpHomeWidgets.swift`); `App/LpWidgetData.swift` (both targets) holds the snapshot
  and open-workout types, the App Group store `group.one.lifeportal.app` (entitlement on the app
  and the extension) and the intents; `App/LpWidgetsPlugin.swift` writes the snapshot and sends
  quick logs (`LpQuickLog`). Buttons are `LiveActivityIntent`s so they run in the app's process,
  which holds the keys; `AppDelegate` wires them. Buttons need iOS 17; on 16 the widgets show
  without them. Food: small, medium, large and the three lock-screen families; Training: small,
  medium and the lock screen. The timeline adds entries when a rest ends and when the meal
  changes.
- **Android**: `LpTodayWidget` and `LpWorkoutWidget` (`AppWidgetProvider`, `RemoteViews`); the
  rings and bars are drawn as one bitmap, the clocks are `Chronometer`s the system ticks, colours
  in `res/values(-night)/lp_widgets.xml` follow dark mode. `LpWidgetData` stores the snapshot and
  sends quick logs (`LpWidgetReceiver`); the workout buttons go to `LpLiveWorkoutReceiver`, with
  `LpWorkoutAdjust` for − / + and ±15 s; the workout notification's state is kept in preferences
  and redraws the widget on every change. − / + show from two columns wide. Android phones have
  no lock-screen widgets.

## Privacy

The widgets show today's calories, protein, the streak and the next workout wherever the person
puts them, the lock screen included; the privacy policy says so. Nothing else is handed over, and
nothing about money or other people.

**The Android rings' place (LP-569).** Android draws the Food widget's rings as one picture;
`RingsLayout.kt` says where they go: whole (a ring's line reaches 8% past its radius) and in the
middle of the height under the title. `RingsLayoutTest.kt` holds it at every widget size, on each push.

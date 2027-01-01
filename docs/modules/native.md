# Native apps (LP-44)

The iPhone and Android apps are a Capacitor shell around the web app (`apps/mobile`). The map of
the work is LP-44 on the team board: foundation (LP-145 builds and releases, LP-70 the shell,
LP-130 speed, LP-140 native feel, LP-142 secure session), what review requires (LP-139 Sign in
with Apple, LP-71 in-app subscriptions, LP-74 store listings), native replacements (camera, push,
glass chrome, wallpaper, links), health and training, offline, then widgets and the watch.

## Opening the projects

On a fresh checkout (Node 26, `npm ci` first), the native projects lack what Capacitor generates
and git ignores (the bundled web app, `android/capacitor-cordova-android-plugins`, the copied
config), and Android Studio fails with "Could not read script … cordova.variables.gradle". Run:

- `npm run mobile:sync`: builds the bundle into `apps/mobile/www` and runs `cap sync`;
- `npm run mobile:android` / `npm run mobile:ios`: the same, then opens Android Studio / Xcode.

Open `apps/mobile/android` (not `apps/mobile`) in Android Studio. Run `mobile:sync` again after
pulling changes to the web app or the native plugins.

## The shell (LP-70)

- **`apps/mobile`** is an Nx project (`project.json`, so the Capacitor CLI accepts the monorepo)
  holding `capacitor.config.ts`, the generated `android/` and `ios/` projects, `www/` and
  `assets/`. Run the CLI from that folder: `npx cap sync` after changing the config or a plugin.
- **Capacitor 8.3.7**, not 9: 9.0.0 came out on 2026-11-30, and plugins (RevenueCat, health)
  have not caught up. Upgrade once they have (its CLI needs Node 24 or newer, which we have since LP-503). iOS uses Swift Package Manager (`ios/App/CapApp-SPM`), no CocoaPods.
- **iOS starts with a window scene** (`SceneDelegate.swift`, `UIApplicationSceneManifest` in
  `Info.plist`): Apple's current SDK refuses to launch an app without the scene life cycle, which
  Capacitor 8's template predates ("UIScene life cycle is required", first run on an iPhone,
  2026-12-03). The storyboard still builds the window; links that open the app are handed to
  Capacitor from the scene.
- **App id `one.lifeportal.app`**, name LifePortal, iOS 15+, Android 7+ (minSdk 24), targetSdk 36.
- **It carries its own copy of the web app** (LP-130, below), so it opens without the network.
  `LP_APP_URL` at `cap sync` instead opens a running website, for trying a change from a laptop;
  never in a build for the stores. Other hosts (Paddle, Google, links in posts) open in the system
  browser.
- **Plugins now:** App, LiveUpdate (Capawesome, MIT, used without its cloud), Keyboard (`resize: 'none'`: the web app already handles the keyboard the
  way the browsers show it, LP-110), SplashScreen (hidden by the web app once drawn, else after
  4 s), StatusBar. Haptics and the rest come with LP-140.
- **Icons and launch screen** come from `assets/` (the web icon's mark on `#0C0E14`):
  `npm i --no-save sharp && node apps/mobile/assets/make-icons.cjs` rewrites every size in both
  projects.

## The bundled app and live updates (LP-130)

The app's pages are on the phone; only data comes over the network.

- **The native build.** `LP_NATIVE_BUILD=1 next build` (`next.config.js`) makes the web app as
  plain files (`output: 'export'`) into `apps/web/.next-native`. `apps/web/scripts/build-native-bundle.mjs`
  runs it with the API's full address (`LP_NATIVE_API_URL`, default `https://api.lifeportal.one/api`, the API itself: the website's `/api` is served from the US first, LP-147)
  and either copies it into `apps/mobile/www` (`--mobile`, before `cap sync`: the copy each store
  build ships with) or zips it into `public/app-bundles/<id>.zip` with `latest.json`
  (`{id, url, sha256, minNativeBuild}`), which is how the website's own Vercel deploy
  (`buildCommand` in `apps/web/vercel.json`) publishes every bundle. The bundle is the app's code,
  as public as the website's scripts; `latest.json` is served `no-store` with CORS open, zips as
  immutable.
- **Server-only files** end in `.web.ts(x)` and native-only ones in `.native.tsx`
  (`pageExtensions`): the CSP proxy (`proxy.web.ts`), `/app-version`, a post's metadata and preview
  image (`posts/[id]/layout.web.tsx`, `preview-image/route.web.tsx`) are the website's alone. Root
  layout reads the CSP nonce only on the website.
- **Pages with an id in their address** (posts, portals `/u` and `/@`, people, chats, boards, page
  settings) are built once with the id `_` by a `layout.native.tsx` (`templateParams`), and the
  page reads its id with `usePathParam()` (`lib/path-param.ts`), which takes it from the address
  in the native build. On the website that file does not exist: a static-params function would make
  the page static, and the per-request nonce forbids that (it failed with `DYNAMIC_SERVER_USAGE`).
- **Which file answers an address** is `resolveBundlePath()` (`lib/native-routes.ts`, tested): a
  page is `<path>.html`, `/@name` is `/u/name`, and an unknown segment is tried as `_` (keeping
  `.txt` for Next's data files, so client navigation to `/posts/66a1…` loads `/posts/_.txt`). The
  native copies are `BundleRouter.swift` (Capacitor's `Router`, via `MainViewController` in
  `Main.storyboard`) and `BundleWebViewClient.java` + `BundleRoutes.java` (Capacitor's Android
  server only ever passes `/index.html` to its own route hook, so the request is rewritten before
  it). Change all three together.
- **Signing in** uses the API's body mode: the bundle calls an absolute API address, so there is no
  first-party cookie; access and refresh tokens are kept by the page (localStorage in the app's
  own sandbox for now; the Keychain / Keystore is LP-142). The API allows the apps' origins
  (`NATIVE_APP_ORIGINS`: `capacitor://localhost`, `https://localhost`).
- **Updates** (`lib/live-update.ts`): once the page has stayed up for 4 s it calls
  `LiveUpdate.ready()` (a bundle that does not within 10 s, such as one that crashes its page at
  start, is rolled back and blocked; calling it at once let a crashing bundle stay). If the copy
  built into the app is newer than the one running (`NativeChrome.builtInBundle()` reads
  `public/lp-bundle.json`; a download kept from before an Xcode build, which keeps its build
  number), it goes back to the built-in copy (`builtInIsNewer()`), and it never downloads a
  bundle older than the one running. Then it reads `latest.json`; a bundle that is not
  the one running and that this native build can run (`minNativeBuild`, from
  `apps/mobile/min-native-build.json`, against the store build number) is downloaded, checked
  against its SHA-256 and set for the next start. It is applied at the next start, or on returning
  after 30 minutes away when nothing is being typed; while nobody is signed in, at once unless a sign-in sheet is open (LP-510; LP-315:
  `applyNowAllowed()`, not while typing or on `/auth/…`), so a fresh install never signs up on its
  store release's older screens. Raise `minNativeBuild` in the change that makes
  the web need something new from the native layer.
- **A page the running copy does not have** (LP-594). The server can link to a page newer than the
  copy on the phone, and rule 4 of `resolveBundlePath()` answers it with Home. `MissingPage` notices
  (the page's `.txt` comes back as HTML), covers the screen, puts the newest copy in at once
  (`updateNow()`, after `ready()`) and opens the page after the reload, which always starts at `/`.
  Once per page: if it is still missing it says why. A copy from before this cannot do it, so a
  server change that links to a new page still strands those until their next start.
- **Links people share** use `publicOrigin()` (the website's address) because the page's own origin
  is the phone.

Checked on 2026-12-02 by serving `.next-native` with `resolveBundlePath()` against a local API:
the home screen drew in about 270 ms; a post, a portal by `/@name` and a profile opened from their
addresses; a reload on a post kept it; moving from a profile to a post stayed in the same document.
Not yet run on a device.

## What the web app does inside it

`lib/native.ts`: `nativePlatform()` / `isNativeApp()` read the bridge Capacitor injects before
the page's scripts; the shell also appends `LifePortalApp` to the user agent for servers and screen
tests. `NativeShell` (mounted by the root layout) sets `<html data-native="ios|android">` and
hides the launch screen. Inside the app:

- **No service worker**, no `VersionGuard` (bundles are replaced whole) and **no web push**: `pushSupport()` answers `'native'`, the "get
  notified" offer never opens and Settings says notifications come with an app update (LP-134).
- **No Google button**: Google refuses OAuth in an app's web view (`disallowed_useragent`);
  native Google and Apple sign-in are LP-139.
- **No Paddle checkout**: both stores allow only their own payments in an app. Plus is sold
  there through RevenueCat (`@revenuecat/purchases-capacitor` 15.0.0, LP-71) where `GET /billing`
  carries the platform's key; without one `usePlusCheckout()` reports billing unavailable. The
  free week in the app is the store's own trial (`docs/modules/billing.md`).
- In the app there is no iOS 26 Home Screen blur, so `--top-chrome` is just the safe area (the
  `display-mode: standalone` rule does not match a native web view).

### Native feel (LP-140)

- **Haptics** go through `lib/haptics.ts` (`haptic('select' | 'tap' | 'success' | 'warning')`):
  the system's haptics in the app (`@capacitor/haptics`, the only way to reach an iPhone's
  Taptic Engine), `navigator.vibrate` in a browser. Never call `navigator.vibrate` directly. Used
  for: a card lifted (long press), a pull armed, a set ticked, a photo taken, rest over (on
  screen), a confirmed workout recap.
- **Back**: on iOS the web view's edge swipe is on (`MainViewController`); it is a `popstate`, as in
  Safari. On Android `NativeShell` takes the back button: it closes the top dialog (an Escape
  to the `aria-modal` on top), else `history.back()`, and with nothing behind it puts the app in the
  background (`androidBack()`).
- **Status bar**: `ThemeSync` also calls `applyNativeStatusBar()` with the colour it gives
  `theme-color`: dark icons over a light colour, light over dark, and Android's bar background.
- **Keyboard**: the accessory bar above the iPhone keyboard is hidden. The web view still is not
  resized (`resize: 'none'`): the LP-110 composer layout handles the keyboard as in Safari.
- **Icons**: `make-icons.cjs` also writes the iOS 18 dark and tinted icons and Android 13's themed
  (monochrome) icon.
- Not done: following the system text size (Dynamic Type / font scale). Everything is in `rem`
  from a 16px root, so a larger root would scale whole layouts, not only text; it needs a pass
  per screen first.

### Native chrome (LP-73)

The tab bar is drawn by iOS in the iPhone app: `NativeChromePlugin.swift` (registered in
`MainViewController`) puts a floating capsule over the web view, Liquid Glass (`UIGlassEffect`,
interactive) on iOS 26 and the system blur before. React stays the source of truth:
`components/native-tab-bar.tsx` sends `setTabBar({items, hidden, compact, dark})` from the
shell's own tab list (address as id, SF Symbol names from `TAB_SYMBOLS`, the open tab, badges, the
Portal photo, the centre camera as an `action`), and the plugin answers `tabBarTap`,
`tabBarDoubleTap` (identity switch) and `tabBarLongPress` (with the cell's rect, for "Using the
app as"). So tabs, names, icons and badges change with a web update; only drawing needs a build.

- How it looks is also the web's: `NATIVE_TAB_STYLE` (only the open tab's name, the capsule's
  widths and heights, full and compact, the centre button's size and its compact scale) plus the
  theme's ink and surface for the centre button and the pill, read from the CSS roles and sent
  again when the theme changes. Colours inside the glass are drawn as given (`alwaysOriginal`),
  or the glass tints them with what is behind the bar.
- The web `<nav>` is `hidden` while the plugin is there (`nativePluginAvailable('NativeChrome')`):
  Android until LP-129, older iPhone builds and the website keep the web bar. Page padding stays
  the same, the capsule is the same height (64 pt, 52 compact).
- The bar hides while a dialog is open (any `aria-modal` under `<body>`, watched by a
  `MutationObserver`), in a chat, on setup, and while the keyboard is up (native).
- Only the capsule takes touches; the band beside it passes them to the page (`hitTest`).
- A swipe between tabs moves the native pill with the finger: `tab-host.tsx` emits
  `TAB_SWIPE_EVENT` with the same progress as `--tab-swipe` (and the settle's duration), sent as
  `setTabSwipe` at most once a frame. The end of a swipe moves nothing; a tab change clears it.
- The header stays the web's (owner, 2026-12-03); its back button and bell are iOS glass buttons
  (`UIButton.Configuration.glass()`) through `NativeGlassButton`: an invisible stand-in holds the
  place in the header, its rect is sent (`setButtons`) for a moment after anything that can move
  it (scroll, touch, resize, a dialog, the header's own `style`), never on an idle page, and a tap
  comes back as `buttonTap`. Hidden while a dialog is open. The same component makes the camera
  screens' fixed buttons glass (Food camera: close, Search with its text; Post camera: switch
  camera; the composer's close), dark over the camera (`dark`). Not the shutter (a custom ring,
  held to record) and not the photo-library buttons: iOS opens the photo picker only from a tap in
  the page itself. A stack view's `isHidden` is set only when it changes: repeated `true` inside an
  animation is counted, and the tab names stayed hidden after a scroll.
- "…" menus (a post's options, `DropdownMenu`, a message's options) open as iOS action sheets
  (`showActions`, `chooseNativeAction()`); the web menu stays everywhere else. Confirms
  (`window.confirm`) were already native: Capacitor shows them as iOS alerts. Dialogs holding web
  content (forms, pickers) stay web: a native sheet cannot hold web content.

### Workout on the lock screen (LP-135, LP-136)

An open workout shows outside the app: a Live Activity on iPhone (lock screen and Dynamic Island),
an ongoing notification on Android (a Live Update chip on Android 16). One JS plugin,
`LpLiveWorkout` (`lib/live-workout.ts`): `update(state)` on every change, `end({})` when the
workout closes (gone at once, finished or discarded), `status()` / `requestPermission()` for
Settings → This app, and the event `liveWorkoutAction` `{action, sessionId}`.

- **The web app decides what it says.** `liveWorkoutState()` (pure, tested) builds the exercise,
  "Set 3 of 4", the start time and the rest's end; `LiveWorkoutSync` in `workout-bar.tsx` sends it.
  The phone ticks the clocks itself, so nothing is sent every second.
- **Cleared when none is open (LP-324).** `LiveWorkoutSync` ends the activity and the widget's
  workout when the workout it shows closes; `LiveWorkoutClear` also calls `end()` whenever the
  server answers that no workout is open, so one left behind (app closed mid-workout, finished
  elsewhere) does not stay on the home screen.
- **Set done is logged by the phone, not the page.** iOS keeps the page asleep while the phone is
  locked, so a press handed to it did nothing until the app was opened. The page asks
  `POST /training/live-workout/key` for its open workout's key (an HMAC over person, workout and
  expiry, 12 hours, nothing stored) and sends, in `state.lockScreen`, the URL, the key and the next
  sets worked out ahead (`lockScreenSteps()`, pure and tested: the set as planned with
  `nextPlannedSet`, and what to show after it). The phone posts the first one to
  `POST /training/live-workout/sets` (`@TokenAuth()` with `x-live-workout-key`; it adds a set to that
  one open workout and opens nothing else; idempotent by `requestId`), draws the next exercise and
  the rest it starts, and tells the page `setLogged`, which only fetches the workout again. A page
  update whose first step this phone already logged is ignored until the page catches up. With no
  key (offline, a workout started offline) or a failed post, the press goes to the page as `setDone`
  and is queued through the outbox. A set's ids come from `stepIds()`, stable on the page.
- **What it shows:** the app's icon, the workout, the exercise, "Set 3 of 4" and what Set done will
  log ("60 kg × 10", in the person's unit; numbers typed into the row and not ticked come first,
  from the workout's drafts), a bar emptying through the rest, and the brand colours: green while
  working, blue resting, amber paused (iOS `LiveWorkout/Assets.xcassets/LpMark`; Android the
  launcher icon and `setColor`).
- **+30 s** only while a rest runs; the phone lengthens it on screen at once and the page adds the
  same 30 s to its own rest.
- **The open workout is fetched every 10 s while the page is visible**, so a set logged on another
  device (or from the lock screen) shows without a pull to refresh.
- **iOS:** `LpLiveWorkoutPlugin.swift` and `LiveWorkoutShared.swift` (attributes, the
  `LiveActivityIntent`, `LiveWorkoutBridge.logSet` and the rest alert; compiled into both the app
  and the `LiveWorkout` widget extension, which only draws). Buttons need iOS 17; the activity
  iOS 16.2. "Rest over" is a local notification, asked for the first time a rest runs.
  `NSSupportsLiveActivities` is on. The extension has its own bundle id
  (`one.lifeportal.app.LiveWorkout`) and needs the team picked under Signing in Xcode.
- **Android:** `LpLiveWorkoutPlugin.kt` posts the notification (channel "Workout in progress",
  low, silent, so it sits in the shade and status bar without popping up) with a chronometer and the
  buttons through `LpLiveWorkoutReceiver`, which logs Set done on a background thread. Android's
  countdown does not stop at zero, so when the rest ends (`restEnded`) the clock goes back to
  counting up from the start and "Rest over" posts on its channel: from the app's own timer while
  its process lives (on time), else from an alarm, which Android delays unless "Alarms & reminders"
  is allowed (`SCHEDULE_EXACT_ALARM`, off by default from Android 13; Settings → This app links to
  it). `POST_NOTIFICATIONS` is asked the
  first time a workout is open.

### Android back (LP-129)

A Material look for Android was built and reverted the same day (owner, 2026-12-03): the app
keeps one design on both platforms, like Instagram, with the same glass capsule and pill. What
stayed is behaviour: predictive back. `android:enableOnBackInvokedCallback` is on, and
`NativeShell` turns the app's back handler off on Home with no dialog open
(`App.toggleBackButtonHandler`), so Android shows its back-to-home preview there; everywhere else
back works as before (LP-140).

### A field the keyboard covers

The web view is not resized for the keyboard (`Keyboard.resize: 'none'`), so the chat and the post
composer can follow it themselves (`data-kb-frame`, LP-110/111). Everywhere else
`lib/keyboard-reveal.ts` (started by `NativeShell`, in the apps only) gives the page and dialogs
room at the bottom while the keyboard is up (`--kb-inset`; `body` and `[data-modal-scroll]` in
`global.css`) and scrolls the focused field just above the keyboard (`revealBy`, tested). A new
screen that follows the keyboard itself marks its frame `data-kb-frame`.

### Text size (LP-152)

The app follows the phone's text size by scaling the root font size (`--text-scale`,
`lib/text-scale.ts`), so whole layouts grow with the text, as Dynamic Type does. On iPhone (app
and Safari) it is measured from `font: -apple-system-body` (17px at the default size), so it
needs no native code; in the Android app `LpDisplay.textScale()` reads the system font scale and
sets the web view's own `textZoom` to 100 so nothing is scaled twice (`fontScale` is in
`configChanges`, so changing it does not restart the app; it is read again on return). Capped to
0.85–1.6 (LP-207 raised it from 1.3; see `docs/accessibility.md`): every main screen was checked at phone width at both ends (no screen wider than the
phone; Home's widget row is in rem since). Settings → Text size can set "Standard" on a device.
Fixed `px` heights on text containers break this; use rem.

### Camera (LP-131)

The cameras stay the web's (`getUserMedia`): Capacitor's web view grants the page the camera and
microphone itself once the system has said yes (iOS: `requestMediaCapturePermissionFor`; Android:
`onPermissionRequest` → the runtime permission), so the system asks once and remembers. That is
why `lib/camera-stream.ts` stops the camera the moment it is put away in the app (the indicator
goes off), while the website keeps it paused for 10 minutes to spare iOS Safari's prompt. The
permission texts are in `Info.plist` (camera, microphone, adding to Photos) and the Android
manifest (`CAMERA`, `RECORD_AUDIO`). Still the web's: barcode reading (zxing WebAssembly) and
the photo size the browser gives; a native capture and Vision / ML Kit barcodes are a later step.

### Links and sharing (LP-141)

- **Links into the app**: `lifeportal.one` links (posts, portals, sign-up and email links,
  conversations: `APP_LINK_PATHS` in `lib/app-links.ts`) open in the installed app. Android: an
  `autoVerify` intent filter in the manifest, verified against `/.well-known/assetlinks.json`; iOS:
  `/.well-known/apple-app-site-association` plus the Associated Domains entitlement
  (`applinks:lifeportal.one`, `webcredentials:lifeportal.one` in `App.entitlements`; team
  SV43ML6496, LP-188). Both files are served by the website (`route.web.ts`) from
  `ANDROID_CERT_SHA256` and `APPLE_APP_IDS` (`SV43ML6496.one.lifeportal.app`).
  `NativeShell` turns an opened link (and the launch link) into a router push (`inAppPath()`).
- **Share out**: `lib/share.ts`: the system sheet in the app (`@capacitor/share`; Android's web
  view has no Web Share API), a share image written to the app's cache first
  (`@capacitor/filesystem`); the Web Share API on the website. Post, portal and share-image
  sharing go through it.
- Not done: **share in** (a photo from Photos to LifePortal). It needs an iOS share extension (a
  second target with an App Group, paid team) and an Android `ACTION_SEND` target.

### Session and app lock (LP-142)

- **Tokens in the Keychain / Keystore**: `lib/token-vault.ts`, through
  `@aparajita/capacitor-secure-storage`. `AuthProvider` awaits `openVault()` before restoring the
  session; from then on `api.ts`'s `storage` sends `lp.accessToken` / `lp.refreshToken` to the
  vault (in memory, written through in order). Tokens from an earlier version move in on the first
  start and are deleted from web storage. If the plugin is missing (an older app build running a
  newer bundle), the tokens stay in web storage rather than signing the person out.
- **Readable while locked (LP-314)**: the tokens are stored `afterFirstUnlockThisDeviceOnly`, not
  the plugin's default `whenUnlocked`. iOS starts the app in the background (HealthKit deliveries,
  the outbox's tasks) with the phone locked, and the plugin answers a locked read with *no token*,
  not an error: the app came up signed out. Tokens saved before are written once more on the first
  start that reads them (`lp.vault.access` marks it). A vault that still opens empty is read again
  when the app comes to the foreground signed out (`reopenEmptyVault()`, `AuthProvider`), and if
  tokens are there the app reloads into the session; while it is empty the Health key is not
  cleared, since that is not a sign-out.
- **App lock** (Settings → App lock, only in the app on a phone with a lock):
  `@aparajita/capacitor-biometric-auth`, Face ID / Touch ID / fingerprint with the passcode as
  fallback. Device-only (`lp.appLock` in web storage: `{on, after}`), never sent to the server,
  forgotten on sign-out. `AppLockScreen` covers the app at start, on return after `after` seconds
  (`lockOnReturn()`), and while the app is in the background (best effort for the app switcher:
  the cover is a web layer). Turning it on asks once first, so nobody locks themselves out.
- Not done: a lock for only some modules (money, health, progress photos). Money stays
  online-only whatever the lock says (constitution; `docs/modules/offline.md`).

### Hardware shutter (LP-162)

`LpShutter` (`lib/hardware-shutter.ts`, `useHardwareShutter(enabled, onPress)`) turns the volume
buttons into the shutter while one of the app's cameras is open (progress, food, post). Android:
`MainActivity.dispatchKeyEvent` consumes `VOLUME_UP`/`VOLUME_DOWN`/`CAMERA` only while the plugin
is started, so the volume does not change. iOS has no button events: `LpShutterPlugin.swift`
watches `AVAudioSession.outputVolume`, counts a change as a press and puts the volume back through
a hidden `MPVolumeView` (which also hides the system's volume overlay); a volume at 0 or full is
moved to the middle while the camera is open and restored when it closes. The iPhone 16 Camera
Control is asked for with `AVCaptureEventInteraction` (iOS 17.2+), but iOS delivers it only to an
app running its own capture session, and the web view's camera is not one, so it may not fire;
that would need a native camera screen. Presses within 400 ms are one.

### Stored photos read by the app (LP-167)

A page that needs a stored photo's bytes (the workout photo added to a post, the share image, the
wallpaper's top colour) reads it with `fetchStoredFile()` (`lib/stored-file.ts`): a CORS fetch in
a browser, `CapacitorHttp` in the app, whose page origin the bucket's CORS rule may not list. The
link is the same signed, expiring one. Uploads still go from the page, so the bucket's CORS rule
must list the app origins (`docs/modules/posts.md`).

Native glass buttons are drawn only when at least half of the button is on screen and inside
every container that clips it, so a button in a folded panel (the new post page's camera) is not
drawn over the page.

### Barcodes read by the phone (LP-150)

In the app the food camera's barcode reader is `LpBarcode`: the web keeps its own camera on screen
and hands the middle band of a frame (a JPEG, every 280 ms while scanning) to Apple's Vision
(`LpBarcodePlugin.swift`) or Google's ML Kit with its bundled model
(`com.google.mlkit:barcode-scanning`, `LpBarcodePlugin.kt`, so no Play services download and it
works offline). Retail formats only (EAN-13, EAN-8, UPC-A, UPC-E); Vision's UPC-A comes back as a
13-digit EAN with a leading zero and is returned as 12 digits, the form zxing gives, so a food
saved from either reader is found by the other. Nothing leaves the phone. Builds without the plugin
and the website keep `BarcodeDetector` / zxing (`lib/barcode-reader.ts`).

### The native camera (LP-179)

Progress photos use the phone's own camera screen in the app: `LpCamera` presents
`LpCameraViewController` (AVFoundation, `LpCameraPlugin.swift`) or starts `LpCameraActivity`
(CameraX). It takes a real photo (not a frame from the web's video stream), focuses where tapped,
zooms with a pinch, and the volume buttons take the shot; on iPhone the Camera Control does too
(`AVCaptureEventInteraction`, which iOS honours while the app runs its own capture session). The web
still decides the content: title, hint, the last photo of the angle as a guide (a signed https link,
fetched natively) or the example outline drawn as a PNG (`outlinePng`), and the timer. The library
opens inside the camera (PHPicker, Android's photo picker: no library permission). The answer is a
JPEG data URL, never mirrored, at most 2400 px long; Android writes it to the cache first (an Intent
cannot carry it). It then goes through `workoutPhotoDraft` like any photo, which re-draws it (and so
drops its metadata). The website and builds without the plugin keep the web camera.

On iPhone, the post camera's glass library button and the composer's "Add photos" open the photo
library with `LpCamera.pickPhotos` (PHPicker) instead of the web file input (LP-180): the input's
"Photo Library / Take Photo / Choose Files" menu, anchored over the native glass button, left the
button's pressed glass on screen beside it. Photos come back as JPEG data URLs (≤ 2400 px) and go
through `addFiles` like chosen files. Android keeps the file input, which opens its picker directly.

**The guide may come late (LP-568).** `capture` also takes `guide`, the last photo itself when the page
had it ready. With only `guideUrl` the camera fetches it, again every two seconds while it is open
(a 4xx ends it: the link ran out). `setGuide({guide?, guideUrl?})` gives it to a camera already open,
when even the link was not known in time; the page checks for that method (`nativePluginMethod`), since
older builds have neither. When the photo arrives, Auto turns on, also if the timer was tapped before:
Auto could not be chosen then.

**Automatic shutter (LP-501).** With `auto` and a last photo that shows enough of the body, the timer
starts on Auto. The camera reads the body's joints about six times a second on the phone (Vision's
`VNDetectHumanBodyPoseRequest`; ML Kit `pose-detection`) and compares them with the last photo's, read
the same way, both as they lie on screen. `LpPoseMatch.swift` and `PoseMatch.kt` are the same rules and
must change together: distance (7%), place (5% of the body's length), pose (9%), then three seconds
without moving (2%), a little looser once holding. Then three photos, of which the sharpest is kept
(variance of the Laplacian). The button and the 3 and 10 s timers still work; a close-up has too few
joints and keeps the timer. `PoseMatchTest.kt` holds the rules. The answer also carries `camera`
(gravity from CoreMotion / the gravity sensor, turned into the photo's axes, and the focal length); an
older build ignores `auto` and sends no `camera`, so `minNativeBuild` is unchanged. An iPad sends none.

### The camera behind the page (LP-182)

The food camera (and next the post camera) keeps its web screen but shows the phone's own camera:
`LpCameraPreview` puts the live picture in a native view *behind* the web view (iOS: below
`WKWebView`, which is made non-opaque; Android: a `PreviewView` in `COMPATIBLE`/TextureView mode at
index 0 of the web view's parent, which is made transparent). The page marks the camera screen
`data-native-camera` and sets `native-camera-on` on `<html>` (`seeThrough`): body and html become
transparent and hidden, the camera screen alone stays visible with a clear background where the
picture is. Rects are CSS pixels (points on iOS, dp on Android) and follow the page (`setRect`).
Photos come from the camera itself (`takePhoto`, JPEG ≤ 2400 px); barcodes are read from the live
picture (Vision / ML Kit, every 250 ms, `barcode` events); a tap focuses (`focus`). On iPhone the
volume buttons and the Camera Control arrive as `shutter` (`AVCaptureEventInteraction`), so the
`LpShutter` volume trick stays off there; Android keeps `LpShutter`'s key events. While a sheet
covers the camera the picture pauses and the page is solid again. Builds without the plugin and the
website keep `getUserMedia`.

Close-ups on iPhone (LP-527): the main lens of recent iPhones cannot focus nearer than about 15 to
24 cm, so a barcode held close was blurred. While the camera reads barcodes, iPhones whose
ultra-wide lens can focus open the back cameras joined as one (`closeUpCamera`:
`.builtInTripleCamera`, else `.builtInDualWideCamera`) at the main lens's zoom, and iOS moves to the
ultra-wide when the subject is too near, as the Camera app does. An ultra-wide with a fixed focus is no
sharper up close, so those iPhones keep the main lens. A tap to focus now keeps focusing on that spot
instead of locking the distance. The post camera keeps the main lens; Android is unchanged. The page
needs nothing new, so `minNativeBuild` is unchanged.

The post camera (LP-183) uses the same view with `video: true`: photos, `flip` between the cameras
(the front photo mirrored with `mirrorFront`, as the screen showed it), and video recorded by the
phone (`startRecording`/`stopRecording`, at most 30 s; iOS `AVCaptureMovieFileOutput` to a
QuickTime file, the microphone joined only while recording so the volume buttons keep working;
Android CameraX `Recorder` to MP4). The file path is read back with `Capacitor.convertFileSrc` and
`fetch`, then goes through `prepareVideo` like a browser recording; Android's
`BundleWebViewClient` lets `/_capacitor_file_` through to Capacitor. Start and stop are queued in
the page so the food camera's stop never lands after the post camera's start (Food → Post).

## Logging payments from a shortcut (LP-570)

`LpPaymentsPlugin.swift` (`LpPayments`: `status`, `setToken`, `clear`, `openShortcuts`; web side
`lib/native-payments.ts`) keeps one spending capture token in the Keychain, readable after the first unlock.
`LogPaymentIntent` ("Log payment" in Shortcuts, iOS 16+) reads it and posts a notification's or bank message's
text, running in the background and with the phone locked. iOS reads actions from the app itself, so **every** build
shows it in Shortcuts whatever the account may use; without a token it only says capture is off. See
`docs/modules/spending.md`.

## Notifications on Android (LP-134)

`LpPush` (`LpPushPlugin.kt`) asks for `POST_NOTIFICATIONS` from a tap (`register`), answers the
Firebase token (`token`, never asking), forgets it (`unregister`), and emits `token` when Firebase
replaces it and `tap` (with the path) when a notification is opened; a tap that started the app
is kept until the page listens. Its four channels are created at load. `LpMessagingService`
draws every data message the API sends (`docs/modules/notifications.md`), with a Reply action on
messages (`LpReplyReceiver`) and a summary per channel when two or more show; `clear` removes one
by tag when the page opens what it is about. Firebase starts only
when `app/google-services.json` is in the build (`docs/runbooks/android-push.md`); without it
`status` answers `configured: false` and the page shows notifications as not available yet.

## Notifications on the iPhone (LP-186)

The same `LpPush` interface (`LpPushPlugin.swift`), so `lib/native-push.ts` serves both apps. Our
server sends straight to Apple's push service (APNs, `PushSender`), signed with the Apple .p8 key
(`APNS_*`, or the Sign in with Apple key by default: `docs/modules/notifications.md`); there is no
Firebase on the iPhone. `register` asks for alerts, sounds and the badge from a tap, then
`registerForRemoteNotifications()`; the app delegate hands Apple's token to `LpPushCenter`, which
answers the call (and emits `token` when it changes). The token goes to the API with platform
`apns` and `sandbox: true` for a Debug build from Xcode (`#if DEBUG`: its token belongs to Apple's
development service; TestFlight and the App Store use production; the server tries the other once
if Apple calls a token bad). `App.entitlements` has `aps-environment` (Xcode sets production for
App Store signing).

iOS draws each notification from the push's `aps` part, so nothing of ours runs to show it. The
notification's identifier is its tag (or its hash past 64 bytes, `apnsCollapseId`), so a newer one
about the same thing replaces it and `clear({tag})` removes it when the page opens it. Messages
have the "message" category: **Reply** posts from the notification with the stored sign-in
(`LpOutboxSender.accessToken()`), with an idempotency key, like Android's. `LpPushCenter` is the
notification centre's delegate, and stays so only because `ios.handleApplicationNotifications` is
`false` in `capacitor.config.ts` (otherwise Capacitor's bridge takes the delegate when it loads and,
with no Capacitor push plugin, drops every tap and Reply: LP-210): a tap emits `tap` with the path (kept until the page listens); our
server's notifications show as banners while the app is open, the app's own local ones (rest over,
an offline write refused) only in the background, as before. `badge({count})` sets the icon's
number from the page's count (`setBadge` in `lib/push.ts`). A rest-over reminder is never sent to
an iPhone: the app rings its own (LP-136). Taking a notification back (LP-196) is Android only.

## Crash reports (LP-189)

Android: Firebase Crashlytics (`firebase-crashlytics`, with its Gradle plugin applied whenever
`google-services.json` is in the build, outside the `try` so a failure fails the build instead of
an app that stops at launch without its build id). Reports carry no account: the app never sets a
user id or custom keys. Read them in the Firebase console (project `lifeportal-b2688`) →
Crashlytics. Errors in the web part keep going to our own error log (`docs/modules/errors.md`).
The iPhone needs the Firebase SDK and the project's `GoogleService-Info.plist`; that is LP-189's
second half.

## Sharing into the app on Android (LP-151)

`MainActivity` takes `ACTION_SEND` / `ACTION_SEND_MULTIPLE` of `image/*` and `video/*`, so
LifePortal is in the share sheet of Photos, the camera and other apps. `LpShare` copies up to 16
shared items into the cache (`cache/shared`, cleared after an hour; the sender's read permission
ends with the intent) and emits `shared` `{items: [{path, type}]}`, kept until the page listens.
`lib/share-in.ts` reads the files (`readNativeFile`), and `ShareIn` (mounted by the root layout)
asks what to do: **Log it as a meal** (one photo, with Food and not as a page) opens `/log`, whose
food camera reads it as if taken there (the meal guess's usual consent); **Post it** opens `/new`
with them attached as from the library (videos within the same 30 s and 60 MB). Nothing is sent
until a choice is made.

**On the iPhone (LP-187)** a share extension (target `Share`, `one.lifeportal.app.Share`, App
Group `group.one.lifeportal.app`) takes up to 16 photos and videos. Photos are re-saved as JPEG
through ImageIO (upright, at most 4096 px, no metadata, light on the extension's small memory);
videos are copied. They go to `share-in/<id>/` in the App Group with `share-in/pending.json`
(`{at, folder, items: [{path, type}]}`), then the extension opens `one.lifeportal.app://share` (the
scheme is registered in `Info.plist`) through the app object on its responder chain, since share
extensions have no public way to open their app. `LpSharePlugin` (same `LpShare` name and `shared`
event as Android) reads the manifest when it loads and whenever the app comes to the front, so
the photos are not lost if opening did not work; a share is taken once, within an hour, and
folders older than an hour are removed.

## Builds (LP-145)

`apps/mobile/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved` is
committed: it pins the exact versions of the Swift packages fetched from the internet (Capacitor's
package and what it brings with it: Alamofire, ion-ios-filesystem, keychain-swift), so CI and every
Mac build the same thing. When a plugin update or `npx cap sync` changes it, commit it with that
change.

`.github/workflows/native.yml` builds the bundle into `www` first, and runs when `apps/mobile/**`,
the bundle script or `next.config.js` changes, or by hand (Actions → native →
Run workflow): Android `assembleDebug` and an unsigned `assembleRelease` on Linux, keeping neither
(LP-489: the account has 500 MB of artifact storage in all; a test APK is built by hand with
`./gradlew assembleDebug` when one is wanted), and an unsigned iOS simulator
build on macOS (to catch a broken project; macOS minutes cost ten times Linux ones). The
iOS release runs on GitHub's `xcode-27` image (LP-493): `macos-latest` stops at Xcode 26.6, and from
April 2027 App Store Connect takes only builds made with the iOS 27 SDK (ITMS-90725 warned on 1.1.5).
The check on each push runs on `macos-latest` (LP-504), because GitHub is short of `xcode-27` Macs and
cancels a job that gets none in about 15 minutes; a release cancelled so is just started again. The Android
`versionCode` is `LP_BUILD_NUMBER` (the run number); `versionName` is `LP_APP_VERSION`.

**R8 (LP-316).** The release is shrunk and obfuscated (`minifyEnabled true`,
`proguard-android-optimize.txt` and `app/proguard-rules.pro`), because Google Play counts the share
of obfuscated code and warned at 2%. Libraries bring their own rules; ours keep the app's own
package, Capacitor and Cordova whole (named in the manifest or called from the web view) and the
line numbers. The push check builds an unsigned `assembleRelease` too, so a rule R8 needs fails
there first. Each store release uploads `mapping.txt` to Play with the bundle (and Crashlytics
uploads its own), so crash reports read as the source. A plugin that breaks only in a release
build usually needs a `-keep` for a class it loads by name.

**Native symbols (LP-566).** Google Play asks for the function names of native code, so its crash
reports can be read. The app has none of its own: the `.so` files are Google's (ML Kit, CameraX).
`debugSymbolLevel 'SYMBOL_TABLE'` puts the names into the bundle for the libraries that still carry
them (only `libxeno_native.so`, body position, on 2026-12-30; the other three come already stripped),
and phones never download them. This needs the NDK's tools: `ndkVersion` is
read from GitHub's `ANDROID_NDK_HOME`.
The push check prints which libraries have names.

**Signed Android bundle (Google Play).** The owner made an upload key once
(`keytool -genkeypair -v -keystore lifeportal-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`)
and stored it as repository secrets: `ANDROID_UPLOAD_KEYSTORE` (the file, base64),
`ANDROID_UPLOAD_KEYSTORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD`.
**A store release** is the `android-release` job, started by hand (Actions → native → Run
workflow, optionally with a version like `1.2.0`; empty takes the last `android-v*` tag and adds 1
to its last number) or by pushing a tag `android-v<x.y.z>`. It builds `bundleRelease` signed with
that key, keeps it 7 days as the artifact `LifePortal-android-<version>-build-<n>` (the build number is
the run number), and, when run by hand, tags the commit `android-v<version>`. A tag made with the
workflow's own token starts no run, so this cannot loop; a version whose tag exists is refused. The
check builds (Android, iOS simulator) run only on pushes to `main` that change the native project.

The job also puts the bundle on **Internal testing** (`apps/mobile/scripts/play-upload.mjs`, our
own script against the Play Developer API). It signs in with **no key**: the Google Cloud project
`lifeportal-play` trusts GitHub's identity for this repository's runs on `main` and `android-v*`
tags (Workload Identity Federation, pool `github`, provider `life-portal`) to act as the service
account `play-publisher`, which the Play Console lets view the app and release to testing tracks
only. The organisation forbids service-account key files (Google's secure-by-default policy),
which is why there is none. The workflow needs the repository variables `PLAY_WIF_PROVIDER` and
`PLAY_SERVICE_ACCOUNT`; without them the bundle is uploaded by hand from the artifact.
Production is promoted by a person in the Play Console.
Upload it to a Play testing track. Play App
Signing re-signs it with Google's key, so a lost upload key can be reset by Google. The key is
written to the runner's temp folder only for the build and deleted after.

**iOS to TestFlight.** The `ios-release` job (Actions → native → Run workflow with platform `both`
or `ios`, or a pushed tag `ios-v<x.y.z>`; versions as for Android, starting at 1.0.0, tags
`ios-v*`). Team **SV43ML6496**; **iPhone and iPad** (`TARGETED_DEVICE_FAMILY = "1,2"` on all three targets
since LP-209, 2026-12-07; it was iPhone only before, and iPad can never be removed after a release
that has it); App Store Connect app "LifePortal: Life in One Place" (bundle id
`one.lifeportal.app`; the home screen still says LifePortal, `CFBundleDisplayName`). Signing is
Xcode's automatic signing with an **App Store Connect API key**, so no certificate or profile is
kept in the repository or secrets: `-allowProvisioningUpdates` lets Xcode fetch or create what the
team needs, and `apps/mobile/ios/ExportOptions.plist` (method `app-store-connect`, destination
`upload`) signs for the App Store and uploads. Repository secrets: `APP_STORE_CONNECT_KEY_ID`,
`APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_PRIVATE_KEY` (the whole `.p8`). The key file
exists on the runner only for the job. `MARKETING_VERSION` is the version and
`CURRENT_PROJECT_VERSION` the run number, for the app and its widget extension alike. A version
already tagged is refused, unless it is asked for by name: then it is built again with the new
run number and the tag is left alone, for a submission still waiting for review whose build must
be replaced (LP-437: 1.1.0's built-in screens called the deleted `onrender.com` address).
`ITSAppUsesNonExemptEncryption` is false (HTTPS only), so builds skip the export-compliance
question. Each CI machine is new, so Xcode may make itself a development certificate per run for
the archive step. LP-494: once Apple's limit was reached the archive failed ("maximum number of
certificates"), so the release now revokes the earlier runs' "Created via API" development
certificates first (`apps/mobile/scripts/asc-revoke-ci-certificates.mjs`, with the same API key;
a certificate made by hand is never touched, installed apps are not affected, and a failure there
only prints a line). If it cannot (the key's role may not allow it), revoke them by hand in
Certificates, Identifiers & Profiles. The concurrency group includes the event,
so a push to `main` never cancels a release running from `main`.

Still to come: automatic Play production promotion, crash reports on iOS.
The sandbox Claude works in cannot reach Google's Android repositories, so Android is built only
in CI.

## Accounts

The owner publishes as an individual (Georgian individual entrepreneur), so the stores show the
owner's name as the developer. Play is an organisation account, so it needed no 12-tester closed
test; the app is live on Play (one.lifeportal.app). Subscriptions in the apps are
the stores' own (RevenueCat), not Paddle.

## iPad (LP-209)

The same app on iPad, owner's go 2026-12-07. The web screens already lay out for tablet and
desktop widths, so nothing is iPad-specific in the web app. What changes on iPad:

- **It turns.** `UISupportedInterfaceOrientations~ipad` allows all four, so the app rotates and can
  share the screen (Split View, Slide Over, Stage Manager); a phone keeps its own list.
- **The cameras follow the screen.** On a phone they are held upright (picture and photos at 90°,
  as before). On iPad `LpCameraRotation` turns the preview, photos and video to the window's
  orientation: the progress camera on every layout, the food and post camera when the page moves
  its window (`setRect`; the food camera now also does that on `resize`). A recording keeps the
  angle it started with.
- **No Live Activity:** iPad has none; starting one fails quietly (`try?`), the workout runs as usual.
- Widgets and the share extension work on iPad unchanged.

## Header buttons that flow together (owner, 2026-12-07)

On iOS 26 the web's glass buttons (`NativeGlassButton` → `LpButtonLayer`) are each a piece of
interactive `UIGlassEffect` inside one `UIGlassContainerEffect` (spacing 6 pt, under the web's 8 pt
gap): apart at rest, a pressed button grows and stretches toward the finger, and neighbours flow
into each other as it is dragged, as in Instagram and the system's apps. The badge sits on the
layer above the glass. Before iOS 26 they stay plain buttons. This needs an app build; the web
side is unchanged.


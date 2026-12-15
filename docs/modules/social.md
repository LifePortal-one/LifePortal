# Social connections and profiles

This milestone adds profiles, opt-in discovery, mutual friendships and shared widget previews.
Wall publishing is separate future work. All routes require a signed-in account and the current
`social` feature flag. Internal/developer accounts default on, production defaults off. Developer
controls can override the flag by cohort or user without changing their module choices.

## Data ownership

`social_profiles` holds only publishable identity: unique userId/username, displayName, bio and
opt-in `discoverable` (false by default), which governs being found by strangers: people search and, since 018, the For You feed (only discoverable authors' public posts are candidates). Keeping it separate from users prevents email, roles,
password/refresh-token hashes or other account fields entering social responses. Default handles
use `user-<id>`; handles matching that pattern are reserved to their own account. A known profile
link works even when search is off; audiences still apply. No anonymous/open-internet routes.

`avatarKey` (optional) is the profile photo's storage key under `avatars/<userId>/`. It never
leaves the API: every response that names a person (profiles, people lists, post and comment
authors, chat headers) carries a signed `avatarUrl` instead, signed per read after that read's own
check. A photo is identity, like the display name, so it is shown wherever the name is; there is
no separate audience for it. The browser crops it to the centre square at 512 px and re-encodes
it (`prepareAvatar`, which strips EXIF/GPS like every upload); the server copies the upload into
the profile (`MediaService.copyForAvatar`, images only) and deletes the previous file.

`social_connections` stores one unique canonical pair with pending/accepted/none state,
request sender and directional blockedBy/mutedBy arrays. One row makes accept/block/cancel
conditional atomic writes rather than conflicting mutations of mirrored friendship documents.
- Only the recipient may accept/decline; only the sender may cancel.
- Duplicate outgoing requests are idempotent. Opposite requests never auto-accept.
- Either party may unfriend; no third party can act on their pair.
- Blocking removes the friendship/request and mutes, and applies in both directions.
- Each actor can remove only their own block. Unblocking never restores a friendship.
- Mute is private to the viewer, preserves friendship, and is available to the later Wall.
  Muting someone also stops their notifications to you.
- `acceptedAt` is set when a request is accepted and unset whenever the pair returns to
  none. Activity uses it to sort "accepted your request". Rows accepted before it existed have
  none and simply don't appear there; there is no backfill.
- `act()` returns whether the state changed, so a retried request never notifies twice.

The global SocialGraphModule owns graph reads/writes, including block lookups used by Nutrition.
SocialModule orchestrates profiles and explicit shared responses; it never queries another
module's tracking collections directly.

A friend's profile shows **Message** with the `messages` feature ([messages](messages.md)).
`SocialService.authors()` gives Messages public identities in one query.

SocialService registers the `friendRequest` and `friendAccepted` notification types and the
Activity source for incoming requests and accepted requests
([notifications](notifications.md)). It sends after a state-changing `request` or `accept`.

The profile header shows equipped [badges](badges.md) from `GET /api/badges/people/:id` (your own
live profile reads `/badges/me`). It is fetched beside the profile rather than embedded, because
Posts imports Social and Badges reads Posts. That endpoint repeats this module's profile gate.

`SocialGraphService.acceptedSince(userId)` returns the `acceptedAt` day of each current, unblocked
friendship, or `undefined` for older rows, for [badges](badges.md). Unfriending erases
`acceptedAt`, which is why badge awards are stored rather than derived.

## API

All under `/api/social`, with `Cache-Control: private, no-store`:
- GET/PUT `/me`: own profile/create-on-first-read or validated identity update.
- GET `/me?preview=friend|stranger`: owner-only audience preview.
- PUT `/me/avatar` `{mediaId}` / DELETE `/me/avatar`: set or remove the profile photo. Needs
  `postMedia` and configured storage, the same as any upload.
- Your own profile (from `/me` or `/profiles/<your id>`) also carries `friendCount`. Other
  people's counts are never returned.
- GET `/profiles/:userId`: audience-checked profile. Preview parameters cannot elevate a viewer.
- GET `/search?q=&skip=`: literal escaped name/username search, minimum two characters.
- GET `/connections?kind=friends|incoming|outgoing|blocked&skip=`: private connection lists.
- PUT `/connections/:userId` `{action}`: request/accept/decline/cancel/unfriend/block/unblock/mute/unmute.
- GET `/requests/count`: visible incoming requests in the first page, plus `more` for 20+. Counted
  without building anyone's card; a list's profiles, features and sharing settings are read together
  (`prepare()` on Access, Settings and the shared widgets, LP-376).

Lists paginate in stable order, 20 results per page (plus one lookahead). Disabled/deleted social
accounts and either-direction blocks are omitted from discovery and normal relationship lists.
Own blocks remain removable from the blocked list when the target disables social.

## Shared widgets

The shared-widget reader returns only module, title, audience and at most three formatted stats.
No owner dashboard payload, alerts, quick actions, private links, record IDs, notes or raw summaries.

Every read intersects the owner's selected modules, both accounts' feature access and the
owner's explicit module audience. Missing audiences are private. Friends means an accepted,
unblocked mutual connection. The developer has no privacy bypass. EPAM is never shareable.
Own About uses the same filtered shared projections; private widgets remain on Home.

Cards follow Home order, skipping private/disallowed/empty cards. Friends shows the first two
actually readable cards; About shows all readable cards. Counts for Projects exclude EPAM.

Nutrition's `sharedStats()` owns the finer-grained projection. Meals, targets and weight are
independently opt-in; no switches enabled means no Food card. Weight excludes future records.
Enabling one category does not reveal another. Food database publishing is independent of diary
sharing, but either-direction blocking also removes foods from browse/count/import endpoints.
Already imported independent food copies remain the recipient's data.

Social browser reads include an explicit browser-local nutrition day. They are read when a screen
opens, when the app comes back, when pulled and after what the person does; there is no timer (LP-375). Every API read checks current flags/relationships/privacy;
privacy changes cannot erase information already seen, but later reads return only current access.

## UI

Social-enabled accounts get Home/Messages/Search/**Profile**: the last tab is your own profile,
and its ☰ button opens Menu (Menu stays the last tab for accounts without social). Your own
profile is one page however you reach it: `/people/<your id>` (your name on a post, a shared link)
redirects to `/profile`, and `ProfileView` decides "own" from the signed-in user, never from the
route. The friend-request badge sits on the Profile tab, the ☰ button and the friends count.

The profile header carries its actions as icons on a gradient band (no cover photo): your own has
View as (friend/stranger preview, with a banner while previewing), Share (the share sheet, or the
link copied), Edit and Menu; someone else's has "…" with Mute, Unfriend, Cancel request and Block
(the last two confirm first). Only the main action gets a button row: Add friend, Accept/Decline,
Message, Unblock. Tapping your own photo changes or removes it. Friends includes Requests, Sent
and Blocked. Privacy settings link to the preview and to Food's meal/target/weight controls.

## Wall and profile posts (007)

Profiles now have Posts and About tabs when social + nutrition + foodPosts are enabled. [PostsModule](posts.md) owns explicit food publications and imports. `SocialGraphService.wallAuthorIds` returns accepted, unblocked, unmuted friends; direct post reads still evaluate current audience and graph permissions. Muting affects Wall rather than profile access. Public post authors use the same allowlisted profile projection, never Auth user records.

## The portal (spec 046)

A person's profile is their **portal**: its Portal tab is their shared modules with their posts
right under them (no separate Posts tab since 2026-11-26), then Badges on your own; a page's
opens on its posts. The tab bar says "Portal". A portal's address is
`/@username` (rewritten to `/u/[username]` in `next.config.js`); sharing a portal sends it.

- **Members:** `GET /social/usernames/:username` turns an address into an account (404 when it
  is missing, social is off, or a block stands either way). The portal then reads as any profile.
- **Visitors without an account:** `@Public() GET /public/portals/:username?today=` (posts module,
  because it adds posts). It answers only for a person with `discoverable` on, or a page, whose
  account is live (404 `PORTAL_PRIVATE` otherwise): name, username, photo, bio, page marks, the
  modules set to **public** (`SharedWidgetsService.forViewer` with the owner's own features and
  `friends: false`), and the two newest public, live, original posts as `PublicPostPreview`.
  Nothing else is reachable. The web (`components/public-portal.tsx`) shows it and covers the
  page with a join popup once the visitor scrolls past it or taps another tab; sign-in and
  sign-up come back to the portal (`lib/next-path.ts`, same-app paths only).
- **Kept for a minute (LP-375).** Anyone may ask for this as often as they like, so the widgets are
  built once a minute per portal and day (`SharedWidgetsService.forPublic`, in memory, at most 500,
  shared while being built). Who may see it, what is public and every sharing switch inside Food and
  Training are read on **every** visit, and a copy made under other choices is never used: hiding
  something shows at once, and only the figures can be a minute old. A new sharing switch must be
  part of `choices` there (Food's are picked up by their `share` prefix, Training's in
  `TrainingPortalService.sharing()`). `today` may be at most a day from the server's; the page sends
  the food day, which starts at 4 a.m. (`todayLocal()`), as the signed-in portal does (LP-393). One address
  gets 60 visits a minute, then 429 (`AddressLimit`, in memory); the other two open reads have no
  such limit because our own web server asks for them, from one address for everybody.
- Tested in `integration/public-portal.integration.ts`, `integration/portal-reads.integration.ts`
  and the screen test.

**Widgets (slice 2, reworked the same day).** The Portal tab and the visitor's view draw each
shared module as a read-only widget in Home's glass look (`components/portal-grid.tsx`). The grid
is four columns wide and each row 80% of a column's width (`ROW_RATIO`, owner 2026-11-26: square
rows looked too tall), so a widget
`w`×`h` (`portalSize()`: 1 to 4 each; one wide is always `1x1`, drawn as an app icon) is exactly
that many squares, packed densely. Its content follows its size: one square tall shows one
figure; Food shows Home's calories ring and macro bars, and the week from three squares tall.
Tapping a widget opens it like an iOS folder: a full-width window grown out of the widget, with
everything the module shares (Food: today's four rings, the week, the shared diary day by day in the Food page's own look, then the week chart at the bottom).
A visitor without an account is asked to join instead. On your own portal, seen as yourself,
holding a widget arranges: drag to move; its size badge opens a 4×4 board of squares to pick a
size. `PUT /portal/arrangement {order, sizes}` saves both (sizes `"<w>x<h>"`; the older
`small`/`medium`/`large` read as `2x2`/`4x2`/`4x4`), never touching Home. Each `SharedWidget`
carries `size` and arrives in the portal's own order (`portalOrder`, else Home's). Food adds
`food` (`NutritionService.portalFood`): today and this week, Monday to Sunday with the days
still to come marked `upcoming` (`portalFoodWeek()`, LP-455), only with meals shared, targets only with targets shared. Tested in `integration/portal-widgets.integration.ts`.

**Same card as Home (2026-11-26).** A portal widget two squares tall or more is Home's own widget
component (`HomeWidget` with `readOnly`: no links, no quick action, no menu), fed by Home's own
card: `DashboardService.portalCards()` builds only the cards of the modules the viewer may see
(`build(…, only)`, LP-375; nothing else of the owner's is read), without `quickAction` or `alert`. Training's card needs workouts
shared and carries its record only with records shared; Food's card is made in the browser from
its shared parts. One square tall shows the card's first figure as a line; one square wide is the
icon. The folder still shows the module's shared detail; making it the module's own screens in
read-only form is the next step.

**The eye (LP-456).** On your own portal, seen as yourself, a widget opens its module; the eye in
its top-right corner (where Home's card has its quick action; not on a one-square icon, nor while
arranging) opens the folder as the people it is shared with see it: a Friends widget as a friend,
an Everyone widget as a stranger. It reads `GET /social/me?preview=friend|stranger`, the same
server-side preview as "View my profile as", and takes that answer's widget, so nothing is hidden
in the browser; the folder says "As friends see it" / "As everyone sees it".

## Portal wallpaper (spec 048)

A portal can have a wallpaper: one of ten presets (`PORTAL_WALLPAPERS`, files in
`apps/web/public/wallpapers`) or the person's own photo. `social_profiles.wallpaper` holds a
preset's id and `wallpaperKey` an own photo's storage key, never both; responses carry
`wallpaper: { preset } | { url }` on the profile and on the open portal. `PUT /social/me/wallpaper`
(`{ preset }` or `{ mediaId }`) and `DELETE /social/me/wallpaper`, for a person or for a page (acting
as it; its assistant uses `set_page_wallpaper`). An own photo is
checked like a profile photo before it is stored; the old file is deleted on every change.
On the web, `PortalWallpaperLayer` draws it fixed behind the screen and, while that portal is on
screen, sets `html[data-wallpaper]` (the header turns see-through) and `data-wallpaper-top`
(Android's status bar colour, via `ThemeSync`). `ThemeSync` also sets `data-wallpaper-ink="surface"`
when the theme's surface contrasts more with that top colour than its ink does (LP-237: a dark
wallpaper in light mode), and the header's name then takes the surface role. See
`specs/048-portal-wallpaper/spec.md`.

Your own wallpaper is behind every tab (owner, 2026-12-02): Home, Messages and Search show it as a
band (`OwnWallpaper`, the same `/social/me` read as the tab bar's photo), your portal as a portal.
All of them share **one** layer per picture (keyed by its address without the signature, since an
own photo is signed per read): switching tabs never uncovers a picture that was covered, which a
phone may have stopped drawing (it came back about 0.1 s late). The layer outlives a navigation,
when every screen lets go and takes hold again, and is removed two seconds after nothing shows it.
Content that is not a card already sits on `.wallpaper-glass` (the Messages list), glass only while
a wallpaper is on screen. `e2e/tests/15-wallpaper-tabs.spec.ts` checks that the very same picture
is on in the frame after a tab switch. Nothing about the picture differs between tabs (owner,
2026-12-03): the veil is fixed (no dimming with scroll, since each tab keeps its own scroll), and a
tab sliding in during a swipe has no background of its own (`html[data-wallpaper] [data-tab-panel]`),
so only content moves over a still picture. In the native apps LP-78 draws it natively instead.
On Android (app or browser, `html[data-os='android']`, set by `NativeShell`) the glass panels over
a wallpaper have no backdrop blur but a dense surface: Android's Chromium tore the blurred edges
into fragments of text while scrolling (LP-148).


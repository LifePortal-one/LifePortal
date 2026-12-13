# Portal: access, setup and Home preferences

Portal setup and feature access. Module audiences now govern shared profile widgets; explicit
food publishing remains separate. See [social.md](social.md) for profiles and connections.

## Availability

`AccessModule` is global. `users.cohort` is `production` or `internal`; registrations explicitly
write production. Missing legacy cohorts resolve as internal. The only developer is the exact
account ID in server `DEVELOPER_USER_ID`, independent of legacy `roles: ['owner']`.
The developer always has all modules; EPAM is denied to every other account regardless of override.
**Default-off features** (`DEFAULT_OFF_FEATURES`, today only `forYouMetrics`, #11) are the
exception: they are off for every cohort *and the developer* unless an override says `true`. The
developer takes these from the *internal* group's policy, so turning one on for internal accounts
is also what turns it on for the developer. Used for features that collect data, so existing is
never enough to run.

Production defaults to Food; internal defaults to all general modules. The `feature_policies`
collection stores cohort overrides because releases need changing without a deploy. User
`featureOverrides` take precedence over cohort policy; explicit false is meaningful.
There is no public writer for cohort, overrides or developer identity.

Developer-only `GET /api/access/users` (up to 200 names/IDs) and `PUT /api/access/users/:id`
manage user cohorts/overrides. GET/PUT `/api/access/users/policies` manage group settings.
A group has no "default" state the admin cannot see: `GET` returns each cohort's resolved
`access` map (stored value, else the code fallback above), and the editor shows only
Enabled/Disabled per feature and saves the full map. The code fallback only matters for a feature
the admin has not yet saved for that group (for example a newly released flag). An individual
account may still inherit: its editor offers "Group default (on/off)". Override writes replace the
object; for a user `{}` restores the group's values. DTOs reject unknown flags.
Menu → Feature access is the UI. Access checks read current policy, rather than stale JWT roles.

`@RequireModule` and a global guard protect module API controllers. Bank ingest validates
Money availability after token verification. Both MCP transports validate Food availability.
Board resolution, listing and direct child mutation checks protect EPAM even by Mongo ID.
Selection is a Home preference: it does not revoke API access to an available module.

## Preferences and setup

`GET /api/portal` combines access and settings. `PUT /api/portal` accepts only:
`selectedModules`, `moduleVisibility`, `widgetOrder`, `setupStep` (0–6), `completedSetupSteps`, `setupCompleted`,
`setupDismissed`. Module/audience IDs and order are bounded and validated. EPAM stays private.
The first Portal read freezes the initial available-module selection, so a later flag release
does not automatically add modules to Home. Unavailable modules cannot be newly selected. Previously selected unavailable modules remain
stored, so restoring access restores the user's choice; module data is never deleted.

Settings fields:
- `selectedModules`: absent means all currently available modules; `[]` is intentionally empty.
- `moduleVisibility`: per-module private/friends/public, missing values always private.
- `portalOrder`, `portalSizes` (spec 046): the portal's own arrangement of module ids and each one's
  size in squares (`"4x2"`), written only by `PUT /portal/arrangement`. Absent: Home's
  order and each module's default size.
- `completedSetupSteps`: stable step IDs; legacy completion migrates to modules/privacy/home/ready only.
- `setupStep`, `setupCompleted`, `setupDismissed`: legacy/resume controls; completion is derived from required step IDs, with nutrition steps required only when selected and available, and `interests-v1` only for accounts with For You (forYou, social, foodPosts and nutrition). Migration clears old dismissal once. Writes union completed steps so stale forms cannot erase progress.

Setup has modules, privacy, order, prefilled food/activity preferences, optional Apple Health, optional For You interests (`interests-v1`, #10: skippable, saved per tap, see [posts](posts.md)), and a first-action step. All accounts see newly incomplete steps on their next visit; prior steps and widget choices remain complete. Finish later
saves progress and allows Home. Completed users can revisit setup without resetting history.
Menu always links module management, privacy, setup and settings.

## Dashboard

The dashboard intersects selection with availability *before* invoking summary services.
It sends only selected summaries. Money combines cashflow and spending into one card with the
old `cashflow` card ID; services keep ownership of their own data. Projects produce one overview
card and an overview route, while EPAM gets its own card only for the developer.
No finance/FX summary requests run for Food-only Home. Net position is omitted unless all four
contributing finance modules are selected, avoiding a partial number labelled as net position.
Alerts are built only from the summaries that were loaded.

Home/Menu remain the production default. Social-enabled users get Search, and Profile replaces Menu as the last tab (Menu opens from the profile; see social.md);
The wall stays on Home and /wall redirects to /#wall. The floating rearrangement bar sits above navigation and safe-area space.

The independent `social` feature is stored in the same cohort/user policies, defaults off for
production and on for internal/developer, and never appears in selectedModules.

## Food posts flag (007)

`foodPosts` is a separate feature switch alongside `social`; publishing and reads additionally require `nutrition`. It defaults off for production and on for internal/developer accounts. The wall appears on Home when all three are enabled; there is no separate Wall navigation tab. Turning any dependency off revokes server access to that user's posts and import actions; widget selection/visibility does not automatically publish or withdraw intentional snapshots. See [food posts](posts.md).

## Opening the app: one answer for the frame (LP-377)

`GET /shell?today=` (`apps/api/src/shell`) answers what the app's frame reads when it opens: who is
signed in, `/portal`, the theme, the notification config, the counters, presence, the plan, and the
Food and Training profiles. `parts` is keyed by the path of the route that answers the same thing,
and each part is exactly that route's answer. A part its route would refuse, or that failed, is
left out. As a page, the person's own parts are the person's and Food, Training and the plan are
absent. `integration/shell.integration.ts` compares every part with its route: a part added here
needs the same checks as its route.

**Home's cards and the open workout are parts too (LP-397).** `/training/sessions/current` is in every
frame (`null` when no workout is open). `/dashboard` is only read when it is named: the app opens with
`&with=/dashboard` when it opens on Home, and a pull names it among its `parts`. The cards are read first
and the workout after them, so "last time" and the records come from the lifts' history the Training card has
just read. `at` is the server's clock before it read anything; the live connection compares with it
(see [live](live.md)). `integration/home-reads.integration.ts` compares both parts with their routes and
limits what the frame may cost.

**The Training tab's figures are parts too, only when named (LP-403):** `/training/plans`,
`/training/plans/suggested`, `/training/summary`, `/training/level` and `/training/exercises/offline`. The
web never looks for these in the opening frame (`NAMED_ONLY`); those wanted at the same moment go in one request.

On the web `lib/shell-read.ts` sits under `getWithOfflineCopy()`: whoever reads one of those paths
gets the part, so no component knows about it. It asks for everything when the app opens. When two
or more are wanted at the same moment later (a pull, coming back, a reconnect), one
request names them: `&parts=/messages/unread,/social/requests/count` reads only those (LP-380; the
whole frame is three times the work of its counters). Each part is handed out once, and a write
throws away those not handed out yet. An API without the route (404) is asked route by route.

`lib/fresh-for.ts` lists the answers that hardly change (5 minutes; an hour for the theme and the
notification and media config): drawing one again does not read it again. A write, a pull or coming
back still does.

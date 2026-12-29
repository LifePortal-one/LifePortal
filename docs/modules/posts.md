# Posts and Wall

Explicit publishing is separate from live widget sharing: a private Food widget can still have an intentionally shared food post. A post is any combination of text, up to 16 photos and videos, and one Food attachment, and needs at least one of them (spec 014). A Food attachment is always previewed before publishing; every post has an explicit audience. The composer starts at the Food profile's default visibility (**Only me** unless changed). Public means authenticated Life Portal users with the required features, not anonymous web access.

## Ownership and schema

`PostsModule` owns `food_posts`, `post_reports`, `post_likes` and `post_comments`; `MediaModule` (`apps/api/src/media`, global, since 015) owns the `post_media` upload ledger and the `/media` routes, because foods attach photos too; `NutritionModule` alone reads tracking records and creates imported foods/saved meals through `NutritionPublicationService`. These collections preserve explicit publication events and reports without exposing private tracking collections.

- `food_posts`: owner `userId`, unique `(userId, requestId)` UUID for retry safety, SHA-256 `previewHash` (only with a Food attachment), title (120), caption (1000), audience private/friends/public, version 1, timestamps, deletion tombstone. Index `(userId, createdAt desc, _id desc)` supports stable feeds; `(audience, deleted, createdAt desc, _id desc)` serves For You (reposts are filtered after it, because Mongo cannot build a partial index on a field being absent).
- **Reposts (016)** are `food_posts` rows too, with `repostOf` (the original's id) and nothing else of their own: empty title and caption, no food, no media, `audience` copied from the original at repost time, and `requestId = "repost:<original id>"`, so the unique `(userId, requestId)` index allows one repost per member per post. Undo deletes the row; it holds no content, likes or comments, so it needs no tombstone. Index `(repostOf, createdAt desc)` (sparse) serves counts and Activity. Every read path for a single post (`read()`, owner edits, delete, `ownTitles`) filters `repostOf: {$exists: false}`, so a repost is never addressable by its own id.
- `media` (optional): the attached files' facts in order: `{id, kind, key, posterKey?, feedKey?, tileKey?, contentType, width, height, durationMs?}`. A copy of the ledger row, so a read needs no join; the files never change. Storage keys never leave the API.
- `post_media`: the upload ledger. `userId`, `kind` image/video, `key` `media/{userId}/{id}.{jpg|mp4|webm|mov}`, `posterKey`/`posterBytes` for a video's still, `feedKey`/`tileKey` (and bytes) for a photo's smaller copies (LP-380), declared `contentType`/`bytes`/`width`/`height`/`durationMs`, `requestId` once a publish reserves it, `postId` once the post exists. Pending rows (no `postId`) older than 24 hours are deleted with their files by an hourly job. Indexes `(userId, createdAt)` for the upload rate limit, `(postId)`, `(createdAt)` for that job.
- `publication` (optional; absent for text and media posts): kind, label (a diary meal or day is `diaryPublicationLabel()`, "Breakfast · 6 Dec 2026"; the card names it from `day`/`slot` the same way for older posts and does not repeat it in the line below; LP-236; a food row names its meal with `publishedSlotName()`, "Breakfast", and leaves it out on a single-meal post; LP-293), optional day/slot, and 1–1000 server-created food snapshots. Item keys are local ordinals, not tracking IDs. Snapshots contain name/brand, unit, serving size/label, nutrition facts, optional eaten amount/slot, attribution. No source record IDs, notes, favourites, barcodes, targets or measurements.
- `post_reports`: unique `(userId, postId)`, reason, timestamp and optional `resolvedAt`. The queue lists unresolved reports; moderation resolves all reports for the removed post. A report immediately hides that post from its reporter. Since 039 the developer's review queue shows the reported post itself, whatever its audience, and a post can be held (hidden from everyone but its author) by reports or by the photo check: see [moderation](moderation.md).
- `post_likes`: one row per `(postId, userId)` (unique index), so liking twice is a no-op and a duplicate-key race is tolerated. Unliking deletes the row.
- `post_comments`: `postId`, author `userId`, client `requestId` UUID (unique per `(postId, userId, requestId)` for retry safety), text (1–1000, trimmed) and a `deleted` flag. Deleting clears the text and keeps the row. Index `(postId, deleted, _id desc)` serves the newest-first list.
- `feed_feedback` (#3 task A): `userId`, `kind` post/author, `targetId` (a post or user id), unique `(userId, kind, targetId)`. A viewer's "Not interested" posts and authors hidden from For You. It only shapes For You (the one collection this needs; it records the person's own choice, not derived data). Deleted with the account.
- `for_you_sessions` (#9): `userId` (unique), random `seed`, `mode` ranked/chronological, `entries: [{postId, reasons: [{code, topicId?}]}]` (at most 300) and `expiresAt` with a TTL index (30 minutes). The order of one viewer's ranked For You session and nothing else: no content, no scores, no interaction data. A new first page replaces it. It is the one stored derived value in posts, a documented exception to principle 3 (DECISIONS 2026-11-13). There is no account deletion yet; when there is, it must delete this row too, though it expires within 30 minutes anyway.
- `feed_preferences` (#10): `userId` (unique), `interests` (catalogue ids, ≤ 20) and optional `recommendationsResetAt`. The viewer's own explicit choices, not an inferred profile: private, never on a profile or shared, used by For You only. There is no account deletion yet; when there is, it must delete this row.
- `feed_metric_keys` (#11): `key` (unique), `owner`, optional `count`, `expiresAt` (TTL). Short-lived keys for For You measurement: one per account, post, event and UTC day for de-duplication (2 days), one per account and day for visits (8 days) and one per account and day holding the daily event count (2 days). `key` and `owner` are HMAC-SHA256 values keyed by a secret derived from `JWT_SECRET`; no account id, post id or event is stored in clear. See *For You measurement* below.
- `feed_metrics_daily` (#11): `day` (UTC), `postId` (`''` for the day's totals), `counts` per event, `visitors`, `returningVisitors` (totals row only), `expiresAt` (TTL, 90 days); unique `(day, postId)`. Aggregate counts only: no account, no key, no time of day.
- `feed_preferences.metricsOptOut` (#11): the account opted out of For You measurement. Absent means not opted out.
- Like and comment counts are never stored on the post; `PostEngagementService` counts rows on read (principle 3).
- `foods.attribution`, `foods.postImportKey`: provenance and unique per-user publication/food-facts key (partial unique index). Existing documents require no backfill. `saved_meals.postImportKey` similarly makes repeat whole-meal imports idempotent. These are independent recipient-owned copies, never links into an author's tracking data.

Deletion erases the stored food snapshot, caption and media list, deletes the media files from storage (also on moderation), while retaining an owner/request tombstone so a retried publish cannot resurrect it. Previously imported copies remain recipient-owned; the composer and import UI explain this.

`originalPostDays(userId)` returns the UTC creation day of each live original post (reposts and
removed posts excluded), for the [badges](badges.md) "First post" badge.

## API

Authenticated `/api/posts` routes require **social + nutrition + foodPosts**, evaluated server-side. Production still has Food only by default; internal and developer accounts receive the new flag. Author feature access is also rechecked on every read/import. All responses use `Cache-Control: private, no-store`.

- `POST /preview {source}` returns a strict food projection and fingerprint.
- `POST / {source?, previewHash?, mediaIds?, requestId, title, caption, audience}`. 400 when there is no text, media or source. With `source`, rebuilds it and rejects a changed fingerprint with 409. Each media id must be the author's and unclaimed (or reserved by this same `requestId`), and its file(s) must exist in storage with the declared size and type, else 400 "Upload not finished". Matching UUID retries (same text, audience, fingerprint and media list) return the original post; mismatched reuse and deleted requests fail with 409.
- `GET /api/media/config` (MediaModule) → `{available, maxItems: 10, maxVideoSeconds: 30}`; `available` is the `postMedia` flag and configured storage together.
- `POST /api/media {kind, contentType, bytes, width, height, durationMs?, poster?: {bytes}, feed?: {bytes}, tile?: {bytes}}` (needs `postMedia`) returns `{id, upload: {url, headers}, poster?, feed?, tile?}`: signed PUT links straight to storage, valid 15 minutes. Photos are `image/jpeg` up to 15 MB; videos `video/mp4|webm|quicktime` up to 60 MB and 30.5 s, with a JPEG still up to 2 MB. The type and exact size are signed into the link, so storage itself refuses any other file. **Smaller copies (LP-380):** for a post, the device also uploads the photo at 1,200 px (`feed`, up to 2 MB) and 480 px (`tile`, up to 512 KB), both re-drawn like the photo itself. A post takes the ones that arrived (`reserve(…, { sizes: true })`) and shows the full photo for the rest, for older posts and for an assistant's uploads; a chat never takes them. They are separate uploads, so the automatic check looks at **every** size (`pictureUrls()`), and all go with the post (`mediaFileKeys()`). 60 links per person per hour (429 beyond).
- `GET /?authorId=&cursor=&preview=normal|friend|stranger` lists 10 visible posts. Wall includes self, accepted, unmuted friends and (spec 040) the pages the viewer follows, joined by `followingAuthors()`; a page's posts show only when public, by the same `readable()` check; other public posts are reached through profiles. A feed teaser contains at most three foods. Owner-only audience previews restrict their own results; another viewer cannot elevate their relationship using a query parameter.
- `GET /explore?cursor=` (LP-38) is the Search tab's Explore grid: exactly the newest-first For
  You below (same flag, exclusions and `readable()`), but never For You's ranked session, so opening
  Explore does not expire the pages Home has loaded. The web draws each post as a tile
  (`components/explore.tsx`): its first photo or video still; a food, recipe or meal plan as kcal
  (per day for a plan) and a protein/carbs/fat bar; a training attachment as exercises, workouts or
  minutes; text alone as a quote.
- `GET /search?q=&type=&diet=&maxKcal=&minProteinG=&cursor=` (LP-38): the same posts as Explore
  (For You's scan, `scanPublic()`, no per-author cap), narrowed by words and filters. Words (2–80
  characters, matched literally, any case) are looked for in the title, caption, the published
  food's label, names and brands, and the training attachment's label, plan, workout and exercise
  names. Filters are checked on each post as this viewer receives it (`matchesPostFilters()` in
  `libs/shared/domain/src/lib/post-search.ts`): `type` (meal, recipe, mealPlan, training, photo),
  a diet tag (#8), and kcal and protein per serving for one food, per day for a meal plan
  (`postNutrition()`, the same numbers the Explore tile shows). Nothing private, friends-only,
  from an unfindable author or held is ever found.
- `GET /for-you?cursor=` (018) is the For You candidate source, separate from Wall. It also needs the `forYou` flag (off for production, on for internal and developer). It pages live, **public**, **original** posts newest first from authors who are `discoverable`, leaving out the viewer, anyone blocked in either direction and anyone the viewer muted; every row then passes the same `readable()` check as Wall (audience, blocks, author access, reports, deletion). Reposts are not candidates. A page holds at most 2 posts per author (`FOR_YOU_AUTHOR_CAP`); extras are skipped, not deferred, and stay on the profile. Its cursor has its own key, so a Wall cursor answers 400. Position is `(createdAt, _id)`, so an edit never moves a post, a post deleted or made non-public between pages is simply absent, and pages never repeat. Same 100-row scan bound and short-page cursor as Wall; no public posts gives `{posts: []}`. No ranking yet (that is #3).
- `GET /:id` returns the complete permitted snapshot. Every read (detail, feed, a message's post card) signs fresh `media[].url`/`posterUrl`/`feedUrl`/`tileUrl` read links only after the audience check. They are signed at the start of the hour and valid for two, so a URL is stable (cacheable) for an hour and dies within two; someone dropped from the audience can never get a new one.
- `PATCH /:id {title,caption,audience}` and `DELETE /:id` are owner-only; food facts and media stay immutable. A post with neither food nor media cannot be edited down to no text. `PATCH /:id/audience {audience}` is the header's quick audience switch, also owner-only.
- `GET /:id/engagement` returns `{likeCount, commentCount, liked, reposted, repostCount, copyCount?}`. `copyCount` (LP-536) is how many accounts have a copy of the post's training plan or workout, for everyone who may read the post, never who; it is counted from the copies kept now (`PlansService.copiesOfPosts`), so deleting a copy lowers it, and exercises are not counted. LP-156: feed pages (`/`, `/for-you`, `/explore`, `/search`) carry the same object on each post as `engagement`, counted for the whole page at once (`PostEngagementService.attach`), so cards do not ask one by one; only posts the page already let the viewer read. `GET /engagement?ids=a,b,c` (LP-373, at most 30) answers `{posts: {<id>: counts}}` for the cards on screen in one request, by the same read rules, leaving out every post this viewer could not open. `PUT /:id/like` and `DELETE /:id/like` set the viewer's like and return the new counts.
- `PUT /:id/not-interested` and `PUT /:id/hide-author` (#3 task A, needs `forYou`) record that the viewer doesn't want this post, or this post's author, in For You; the matching `DELETE`s undo. Only for another member's post the viewer can read now (404 otherwise, 400 for your own). Repeats are no-ops. For You leaves hidden authors out in the query and Not-interested posts in the scan; Friends, profiles and links are unchanged. Hiding an author is an exclusion, not a down-weight, even with ranking (#9): an explicit "don't show me" stays absolute.
- **What may shape For You:** only published post content and in-app interactions with posts. Private nutrition logs, weight, targets, Apple Health and other health tracking never drive recommendations (owner decision on #3, 2026-11-12).
- `PUT /:id/repost` reposts a post the viewer can read and returns the new counts. 400 for your own post or a private one (`canRepost()` in the domain lib). A repeat is a no-op. `DELETE /:id/repost` takes it back.
- In `GET /`, a repost row is shown only when the viewer passes `readable()` for the **repost** (its reposter and copied audience) **and** for the **original**, loaded fresh: the original's audience, blocks, author access, reports and deletion always win. The card is the original's DTO plus `repost: {id, by, isMine, createdAt}`, so likes, comments, shares and reposts from it all target the original. A post already shown in a page (as itself or another repost) is skipped.
- `GET /:id/comments?before=` lists 20 comments newest first, with `nextCursor` (a comment ID) when more exist. Comments by someone blocked in either direction are left out. Authors who have left show as "Former member".
- `POST /:id/comments {text, requestId, id?}` adds a comment; a retried `requestId` returns the original. `id` (spec 031) is the id the device chose, refused with `ID_TAKEN` if any comment has it. `DELETE /:id/comments/:commentId` is allowed for the comment's author and the post's owner; removing one already removed succeeds (spec 031).
- A post the caller cannot read now answers 404 with `code: 'POST_GONE'`, one answer for every reason (spec 031), so a device drops a like or repost it queued offline.
- **Offline (spec 031, issue #20 S1):** likes, reposts and comments are outbox writes (`social.*`), shown at once with quiet words ("Liking…", LP-540) (`lib/social-offline.ts`, `lib/offline/social-overlay.ts`). Toggling twice offline sends nothing. Notifications come from the server when it accepts the write. Nothing about posts is kept on the device for reading (S3 is deferred by the owner).
- **Post drafts (spec 032, issue #20 S2).** A post written with no connection is kept as one `social.post` outbox item: photos only, at most 4 and 50 MB. It is published when the connection is back by uploading its photos (links asked for then), previewing its food and calling `POST /posts` with its `requestId`. `MediaService.reserve` answers `MEDIA_GONE` for a photo it no longer has, so the draft uploads it again. See `docs/modules/offline.md`.
- **Own posts offline (spec 033, issue #20 S3).** The person's own posts, the first page of their profile and their profile header (without widgets) are kept on the device for reading. Other people's posts and photos never are: this was the owner's choice (a) on #20, and changing it is a privacy decision.
- **Double tap to like (LP-564, `double-tap-like.tsx`):** on anything marked `LIKE_AREA` (photos, videos, the food, training and wish cards). It only likes, never unlikes, through the same `social.like` write. Controls that fill the area (`LIKE_WAITS`: a video's sound, a feed training card's link) wait 280 ms for a second tap; other links and buttons inside answer at once. Off inside chats, where a double tap reacts, and on posts sent in a message.
- Every engagement route first runs the same read authorization as `GET /:id`, so a viewer who cannot read a post cannot like it, comment on it or see its counts.
- **What a page's rows share is read once for the page (LP-373).** Wall, search, Explore and For You read what is between the viewer and each author (`graph.betweenMany`), the authors' switches (`access.forUsers`) and their names (`social.authors`) in one read each, the viewer's reports and the originals of reposts likewise (`pageFacts`, `primeAuthors`). `readable()` still decides every post, from those facts. Comments with their replies, and the list of likers, do the same: the blocked people are read once and taken out of both the rows and the counts. `integration/feed-reads.integration.ts` fails when a page costs more for more people, and compares what a friend, a stranger and a blocked person may see.
- A newly inserted like or comment notifies the post owner, without awaiting it. Repeats and retried `requestId`s never notify. `PostEngagementService` registers `postLike` (15-minute collapse per post), `postComment` (2 minutes) and `postRepost` (15 minutes, only for a newly created repost), plus the Activity source for others' likes, live comments and reposts on the owner's 500 most recent posts. See [notifications](notifications.md).
- `GET /:id/import` previews already-imported foods and matching names. A post without food answers 400.
- `POST /:id/import {itemKeys,duplicatePolicy:skip|copy,saveAsMeal,mealName?}` copies selected foods privately. `skip` is the default for matching name/brand/unit. Whole meals/combinations can additionally become saved meals; select every item and explicitly copy conflicting names. No import logs a meal.
- `POST /:id/report {reason}` reports and hides a readable, non-owned post. Repeats are safe.
- `GET /reports`, `DELETE /reports/:reportId/post` are developer-only.
- `GET /api/public/posts/:id/preview` (017) is the **one `@Public()` posts route**: it answers only for a live, original, **public** post whose author still has the features, and 404s for everything else (friends-only, private, deleted, reposts, bad ids) without saying which. It returns `PublicPostPreview {id, title, caption (≤200 chars), authorName, label?, macros?, photoUrl?}`: the first photo (or a video's still) signed like any read, and never comments, likes, other media, food facts beyond the totals, or a storage key. The web app's link previews are its only caller.

Read authorization always checks audience, the current friendship, blocks in either direction, author/viewer flags and reporter hiding. Mute excludes an author from Wall without changing direct/profile access. Unfriend revokes friends-only posts. Unblock restores no friendship. Feed cursors are opaque AES-GCM tokens keyed from JWT configuration, so scanning hidden rows does not reveal their IDs or dates. Bounded scans (100 rows/request) may return a short page with an Older posts cursor.

## Publication types and derived values

1. Entry: one owned log entry, using its historical facts and amount.
2. Meal: all owned entries in one day/slot.
3. Day: all owned entries in one day.
4. Food: one active owned catalogue food, without invented amounts.
5. Combination: explicit owned foods/amounts or an active saved meal, using current facts at publishing.
6. Database: all active owned catalogue foods, frozen as collection v1. Larger databases must be split into selections (maximum 1000 per post).

`publicationCalories` derives portion calories only when every amount exists; catalogue collections do not invent a calorie total. `canonicalPublication` includes exact presentation, nutrition, portions and attribution. Imported-food identity ignores local ordinal/slot/portion so the same food eaten twice becomes one catalogue copy; a saved meal adds its amounts. Optional unknown nutrients remain unknown. Open Food Facts attribution survives sharing/importing; ordinary copies credit the post author. Repeated imports never overwrite a recipient's subsequent edits. Concurrent food/saved-meal upserts use unique indexes and tolerate duplicate-key races.

### Topics (#8, For You task B)

Every post the API returns carries `topics: PostTopic[]` (`{id, kind: 'diet' | 'hashtag', label, basis}`), computed on read by `postTopics()` (`libs/shared/domain/src/lib/post-topics.ts`) from the **whole** publication (never the 3-item feed teaser) and the caption. Nothing is stored and nothing is edited by hand. Ids are stable (`diet:high-protein`, `tag:pasta`) for ranking (#C) and interests (#D). The public link-preview route is unchanged and does not carry them.

**Only published content is read**, meaning the publication and the caption: never meal logs, weigh-ins, targets, Apple Health or any other private tracking.

Diet tags use EU nutrition-claim definitions (Regulation 1924/2006) where one exists:

| Id | Rule |
| --- | --- |
| `diet:high-protein` | ≥ 20 % of energy from protein (EU "high protein") |
| `diet:low-carb` | < 26 % of energy from carbohydrate (common definition; no EU claim) |
| `diet:low-fat` | ≤ 3 g fat / 100 g, ≤ 1.5 g / 100 ml (EU "low fat") |
| `diet:low-calorie` | ≤ 40 kcal / 100 g, ≤ 20 kcal / 100 ml (EU "low energy") |
| `diet:low-sugar` | ≤ 5 g sugar / 100 g, ≤ 2.5 g / 100 ml (EU "low sugar") |
| `diet:high-fibre` | ≥ 6 g fibre / 100 g, or ≥ 3 g / 100 kcal (EU "high fibre") |

- Energy shares come from the summed macros with `macroShares()` (4/4/9 kcal per gram). Items are weighed by `amount`. A lone item without an amount (food and collection-of-one posts) uses its per-100 values. A post with several items where any lacks an amount gets **no** diet tags.
- Per-100 rules need one unit across all items, because grams and millilitres are never converted. They don't apply to `day` posts (a whole day "per 100 g" means nothing), which can still be high protein or low carb.
- Sugar and fibre tags need the value on **every** item: a missing nutrient means no tag, never a guess.
- **Plant-based is not offered:** no published fact says it. It needs a real ingredient or category field first.

Hashtags: a `#` at the start or after anything but a letter, digit, `_`, `/`, `&` or `#` (so not inside words, URLs or entities). Then 1–50 Unicode letters, marks, digits or `_` with at least one letter. NFC-normalised, lower-cased, deduplicated in order of first appearance, at most 10 per post (`MAX_POST_HASHTAGS`). Any interest is allowed, not only food.

The card shows diet tags as small chips under the nutrition summary, each with its basis on hover and for screen readers (`DietTopicChips` in `posts.tsx`). Hashtags are not repeated as chips because they are already in the caption; they become links once Explore exists.

### For You ranking (#9, task C)

Behind `forYouRanking` (off for production, on for internal and developer; independent of the
`forYou` moderation gate, which still applies). Without it `GET /posts/for-you` is the newest-first
feed above, unchanged. With it, `ForYouService` (`apps/api/src/posts/for-you.service.ts`) answers:

- **First page (no cursor)** builds a session. The pool is the newest 400 rows matching the plain
  feed's query, filtered by `PostsService.forYouEligible()` (discoverable author, not excluded or
  hidden, not Not-interested, not reported by the viewer, `readableAuthor()` once per author), first
  300 kept. **Eligibility is decided before scoring and again for every page.** The posts to rank are the
  same for everyone, so they are read once for all viewers and kept in memory until any post is written,
  30 seconds at most (`kept-pool.ts`, LP-397). It holds 600 (and 200 of people's last week), so a viewer's own,
  blocked and hidden authors can be left out of it and 400 remain; a viewer who leaves out more gets their
  own read. Every post shown is read again and checked when it is served, so a kept row never shows anything.
- **Signals**: only the viewer's own likes, comments (not deleted) and reposts since
  `signalSince(now, resetAt)` (90 days, or a later "Reset recommendations" from #10), at most 500
  of each, joined to the target post's author and `postTopics()`. Interactions with deleted posts
  and own posts don't count. **Never imports** (they live in private nutrition rows; owner decision
  on #9), food logs, weight, targets, Apple Health or impressions.
- **Engagement** per candidate: distinct members who liked, commented on or reposted it, never the
  author, the viewer or anyone the viewer blocked or muted; each member once.
- **Ranking**: `rankForYou()` (`libs/shared/domain/src/lib/for-you-ranking.ts`), pure, `now` and
  `seed` explicit, weights in the documented `FOR_YOU_CONFIG`:
  - affinity per topic and per author = Σ kind weight (like 1, comment 2, repost 3) × ½^(age/30 d);
    a chosen interest (#10) adds 2 to its topic.
  - score = 1 × ln(1 + Σ topic affinity) + 1.2 × ln(1 + author affinity)
    + 1 × ½^(age hours/72) + 0.5 × ln(1 + min(engaged members, 50)).
  - **Sparse fallback**: fewer than 3 interactions in the window and no interests → newest first,
    no reasons, no exploration.
  - **Exploration**: every 5th slot goes to a post with no affinity to the viewer (author or topics)
    and fewer than 3 engaged members, in a seeded order (FNV-1a of seed + post id): stable for a
    session, different between sessions and viewers.
  - **Diversity** per page of 10: at most 2 per author and 3 per topic. When nothing left fits, the
    topic limit gives way first, then the author limit; posts are deferred, never dropped.
- **Reasons** (≤ 2, codes stored, words made per read by `forYouReasonText()`): *Matches your
  interest: X*, *Because you engaged with posts tagged X*, *You've engaged with N's posts before*
  (≥ 2 interactions), *Popular with members* (≥ 5 engaged members), *Something new, outside what
  you usually engage with* (an exploration slot), *Posted recently* (≤ 48 h, when nothing else
  applies). A reason that would need a missing label is left out rather than made vague.
- **Paging**: the cursor is an encrypted `{seed, offset}` under its own key. A page re-reads its
  posts, re-runs `forYouEligible()` and the full `readable()`, and skips anything no longer
  eligible, so mid-session deletions, audience changes, blocks, reports and Not interested win, and
  nothing repeats or is skipped. An unknown or expired session answers `{posts: [], expired: true}`;
  a tampered cursor is 400.
- **Web**: For You does not poll (`refreshInterval: 0`, no revalidate on focus), because a first
  page starts a new session. A ranked card shows its first reason under the header (`ForYouReasons`
  in `posts.tsx`), opening to all reasons and what they are based on. An expired page offers
  *Back to the top*.
- **Budget (Atlas M0)**: a session row is ≈ 300 × (24-byte id + short codes) ≈ 15 KB, one per viewer
  for 30 minutes: 1,000 concurrent viewers ≈ 15 MB. A first page reads ≤ 400 posts, ≤ 1,500 own
  interaction rows and the pool's like/comment/repost rows; later pages read ≤ 20 posts each. The viewer's
  likes, comments and reposts are one query, the counts on the cards another, and the session is saved once,
  after the page is made, with how far it got (LP-397): 11 queries, 15 right after a start.
  New indexes: `post_likes (userId, createdAt)` and `post_comments (userId, createdAt)`.

### For You interests and reset (#10, task D)

The catalogue is `FOR_YOU_INTERESTS` in `libs/shared/types/src/lib/posts.ts` (version
`FOR_YOU_INTERESTS_VERSION`): the six diet topics plus twelve broad interests (home cooking, quick
meals, meal prep, baking, desserts, breakfast, vegetarian, vegan, fitness, running, food on the
road, budget eats). **An interest matches posts only through their computed topics** (#8): a diet
interest matches its `diet:*` tag; a broad one matches a few caption hashtags (Baking →
`#baking`, `#bread`, `#cake`). Hashtags are matched exactly after the caption parser's lowercase,
NFC normalisation. Ids are stable; retiring one means removing it from the catalogue, and it is then
ignored on read (never an error).

- `GET /posts/for-you/preferences` → `{interests, recommendationsResetAt?}` (known ids only).
- `PUT /posts/for-you/preferences {interests}` replaces the list (`[]` clears it). Unknown ids or
  more than 20 → 400. Needs the For You features like the feed.
- `POST /posts/for-you/reset` sets `recommendationsResetAt` to now and drops the current ranked
  session, so the next first page is rebuilt without earlier likes, comments and reposts. Interests
  are kept; the likes themselves are untouched.

How they shape ranking (#9, only with `forYouRanking`): each chosen interest adds a fixed 2 to the
topic affinity of the topics it maps to, and any interest counts as enough signal to leave the
chronological fallback. A matching post's reason names the interest: *Matches your interest:
Baking*. **When few or no posts match**, nothing is filtered out: interests only add to a score,
so the rest of the pool still fills the feed by freshness and engagement, and the exploration share
(every 5th slot, posts unrelated to the viewer's interests and history) keeps it varied. Without
`forYouRanking` interests are stored and editable but change nothing, and the copy says so.

Web: `components/for-you-preferences.tsx`. The setup step `interests-v1` (skippable, never
blocking Home) and Settings → *For You* share the `InterestPicker` (each tap saves); Settings adds
*Clear interests* and *Reset recommendations* (with a confirmation saying what it does and doesn't
forget). Both appear only for accounts with For You.

### For You measurement (#11)

Behind **`forYouMetrics`, off for every cohort and for the developer** until a group policy or an
account override turns it on (`DEFAULT_OFF_FEATURES`; the developer follows the *internal* group's
value for these). Building it was approved; **collecting production data was not**, and is a
separate rollout decision. Nothing here is read by ranking (#9): `ForYouService` never touches it.

What is counted, per UTC day, in total and per post: `impression` (at least half the card, or half
the screen for a taller card, visible for 1 s), `videoStart`, `video25/50/75/100` (the first loop),
`quickSkip` (left the screen after less than 2 s of play, before finishing), and `like`, `comment`,
`repost` and `notInterested` made on a For You card; plus `visitors` and `returningVisitors` (also
visited on one of the previous 7 days). Only on For You; Wall, profiles and post pages are never
measured.

- `GET /posts/for-you/metrics` → `{enabled, optedOut, active}`; `PUT … {optedOut}` sets the opt-out.
  Opting out stops counting at once (every request re-checks it) and deletes the account's keys.
- `POST /posts/for-you/metrics/events {events: [{postId, type}] (≤ 50), visit?}` → `{accepted,
  dropped}`, always 2xx for a valid body. An event counts only if: the flag is on and the account
  has not opted out; the post passes the same `forYouEligible()` check as the feed **at the time it
  is counted** (public, live, original, discoverable author, not blocked, muted, hidden, reported
  or Not interested); a `like`, `comment` or `repost` matches the stored row and `notInterested`
  matches the stored feedback; the same account has not counted that post and event today; and
  the account is under **2,000 events a day**. Everything else is dropped without saying why.
- `GET /posts/for-you/metrics/report?range=7|28` (developer only) → `FeedMetricsReport`: totals,
  one row per day and the 50 most-seen posts. Counts are always shown; **a rate is only shown over
  at least 30** impressions, video starts or visitors (`perMille()`, `null` below). Nothing is per
  account, and the view has no user list or history.
- Web: `lib/feed-metrics.ts` (tracker, impression hook) and the video hook in `post-media.tsx`.
  The browser checks the status first and creates nothing while measurement is inactive. It sends
  every 15 s and when the page is hidden or left, with `fetch(keepalive)` (a beacon cannot carry
  the token) and never retries. Settings → For You → *Measurement* says what is kept, how long and
  who sees it, and holds the opt-out, which can be set before measurement ever runs. Developer
  view: `/settings/for-you-metrics`.

**Privacy.** The keys are **pseudonymous, not anonymous**: the server holds the secret, so anyone
with it and a candidate account id can recompute an account's keys and see which posts it saw in
the last 2 days. That is why keys are HMAC'd (an unkeyed hash of guessable ids could be reversed by
anyone with the database), live at most 8 days, and are never shown. The daily aggregates hold no
account; a post's row is about the post, though **with very few viewers a count can still point to
a person** (one impression on a post with one known viewer), which is why rates need 30 and the
view is developer-only. Rotating `JWT_SECRET` makes all existing keys unlinkable (they then simply
expire). **Account deletion** (not built yet) must call `FeedMetricsService.forget()`, which deletes
every key for the account's last 9 days by `owner`; the aggregates need nothing. Because opting out deletes the visit key, opting back in on the same day counts that account as a visitor a second time.

**Abuse.** One account adds at most 1 to any post's count per event per day, at most 2,000 events a
day and 50 per request, and only for posts it may see in For You; engagement events cannot be
invented. Requests are authenticated like every route. There is no per-IP limit or bot detection:
a coordinated group of real accounts can still inflate counts, by at most one each.

**Atlas M0 budget (512 MB).** A key row is about 150 bytes with its indexes. At 100 active viewers
× 200 events a day, keys hold about 40,000 rows (≈ 6 MB) at steady state; daily rows are about
300 bytes per post seen per day, so 2,000 posts a day for 90 days is about 54 MB. Each counted
event costs a handful of small reads and writes; at the cap, one account's day is about 10,000
operations. Revisit before rolling out beyond a few hundred accounts.

## Media storage

Files live in a private Cloudflare R2 bucket (S3 API), configured by `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: all four or none (none hides photos and video; a partial set refuses to boot). `StorageService` (`apps/api/src/storage`) signs links with `aws4fetch` and never proxies a file. The bucket needs a CORS rule allowing `PUT` and `GET` with the `content-type` header from the web origins **and the native apps' origins (`capacitor://localhost`, `https://localhost`, `NATIVE_APP_ORIGINS`)**, or browsers and the apps cannot upload (LP-163: since the apps carry their own copy of the web app, their pages no longer come from the website's address). The signed link is what authorises a `PUT`, so `*` is an acceptable rule if the dashboard refuses the `capacitor://` scheme. The web app's Content-Security-Policy must also list the endpoint's origin: set `NEXT_PUBLIC_STORAGE_ORIGIN` on the web to the same origin as `R2_ENDPOINT` (`docs/runbooks/content-security-policy.md`). R2's free tier (10 GB, free egress) covers Tier 0.

The browser prepares files before uploading (`apps/web/src/lib/media.ts`): photos are decoded with their EXIF rotation, drawn to a canvas at most 2048 px on the long side and re-encoded as JPEG 0.85, which drops location and camera metadata. Video only comes from the in-app camera (`MediaRecorder`, MP4 where supported, else WebM, 2.5 Mbps, 30 s cap) with a still drawn from its first frame. Library videos are not accepted: their length, size and origin are unknown and there is no transcoding.

## Screens

The tab bar is Home, Messages, **+**, Search, Menu (Friends moved into Menu in 015). The **+** opens `/new`, the new post page. It is not one of the swiping tabs: the shell shows no header or tab bar there, and closing goes back. The composer is on top and the live camera underneath, half and half. Dragging the camera up fills the screen with it, dragging it down puts it away (a flick moves one stop); focusing a text field puts it away too, and a capture in full screen drops back to half so the photo shows in the post. Tap the shutter for a photo, hold it to record up to 30 s; the camera runs only while visible and the microphone is asked for right after the camera opens, so the first hold records straight away. Captures and library photos upload while the person writes, with a progress ring and retry. The toolbar has **+** (Add from Food: Diary by day with whole day, meals and single entries; Foods; Saved meals; Database), **New food**, Photos, Camera (when put away) and the audience. A post carries at most one food: picking one replaces a new food and the other way round. Share is enabled once something is there and every upload has finished. The audience starts at the Food profile's default. Food's share buttons open `/new?source=<selection JSON>` with that item attached and the camera put away.

**New food** types a food in the composer: name, portion and unit, kcal, protein, carbs, fat (numbers for that portion). It is created as a `per_serving` food. Two checkboxes: *Save to my foods* (on) and *Log as {current slot} now* (off; disabled unless saving). The buttons follow `newFoodActions()` in `libs/shared/domain`: save only → **Save food** / **Save and Post**; save and log → **Save and log food** / **Save, Log and Post**; not saved → **Post** only. Saving sends the first finished upload as the food's photo (`imageMediaId`). Logging logs one serving into the slot `mealContextNow(dayStartHour)` gives. Posting shares the logged entry when there is one, else the food. A food posted without saving is created `archived` and without a photo: it exists only so the post can snapshot its numbers, and it never shows in the list or picker. Created ids are remembered, so a retry after a failure continues instead of making a second food or entry.

**Photo and food are one card.** In the composer and in a post, a food's photo sits flush on top of its numbers inside one rounded border, with no gap and no inner rounding. Food cards other than a whole day show `MacroRings`: calories split by source, and protein, carbs and fat each filled to its share of the calories (4/4/9 kcal per gram, `macroShares()`), not to anyone's targets, so the rings mean the same to every viewer.

Posts show media in a swipeable carousel framed by the first item (clamped to 4:5–1.91:1), with a counter and dots; videos play muted and looping while at least 60% on screen, and a tap toggles the sound. A post without food has no food card and no Import option; a short text-only post is shown larger.

Home shows the feed under the widgets. With the `forYou` flag (019) it is two tabs, **For You** (default, `GET /for-you`) and **Following** (the Wall: friends plus followed pages, see [pages](pages.md); pages to follow sit above it until five are followed), in `home-feed.tsx`: each keeps its own page and Older/Newer history, switching restores that tab's scroll once the feed is scrolled into, the choice lasts the browser session, an empty For You offers Following, and the strip is tap/keyboard only (`data-no-tab-swipe`). The strip is **not sticky**: when the header hides on scroll, anything pinned to the top sits in the iPhone status-bar band and shows through hollow, so it scrolls away with the feed and the header brings navigation back on scroll up. A For You card's menu adds **Not interested** and **Hide {name} from For You**; either collapses the card into a one-line note with Undo, and hiding an author also removes their other cards from the page until Undo. Without the flag Home shows "Following" alone. Wall is the fourth bottom tab when all three features are enabled. Food offers entry/meal/day/food/database share actions, each opening `/new` with that selection attached; logging offers a dismissible share action afterward. Profiles open Posts, with About alongside for permitted live widgets. Posts can be reviewed, edited, deleted, imported, reported or hidden. Each post's footer has three buttons: Like, Comment and Share. Share opens a bottom sheet (`post-share-sheet.tsx`): with the `messages` feature, a row of chat heads (recent conversations first, then friends you have not talked to) where a tap sends the post as a reference, so its audience still applies (see [messages](messages.md)); below it, Repost/Reposted (only for another member's non-private post), Save foods (another member's post with food: closes the sheet and opens the import dialog), Copy link and, where the browser has one, More… for the system share sheet. A third row, **Share to** (017), scrolls sideways: Instagram and TikTok (share the Story image), WhatsApp, Messenger (touch devices only, it opens the app's URL scheme), Facebook and X (web share intents from `shareTargetUrl()`), and Save image. The image buttons appear only where `canShareImage()` allows it: your own posts, or public ones. A repost card shows "↻ <name> reposted · time" above the original's header and is keyed by `repost.id` in lists. The link opens only for signed-in viewers the post's audience already allows. Developer Menu includes the report queue.

## Link-only posts

For sending something to particular people without posting it: a food, a meal, a workout.

A link-only post is a **private** post (`audience: 'private'`) with two extra fields on
`food_posts`: `linkKey` (16 random bytes, base64url) and `linkViewers` (user ids, at most 200).
Because its audience is private, every list, feed, profile, search, repost rule and the public
preview treat it exactly as a private post, with one more rule: **no list or feed ever shows it,
not even the author's own portal** (LP-276, owner 2026-12-08). It was only sent to people, so it
is seen in those chats and their shared media; `list()` and its pinned post filter
`linkKey: { $exists: false }`. Only the single-post read path knows more:
`readable()` also lets in a viewer listed in `linkViewers`, through `canReadFoodPost`'s
`granted`, which never beats a block, a report, deletion or the author's access being off.

A viewer gets onto the list in two ways:

- **Opening the link.** `GET /posts/:id?k=<key>` with the right key adds the signed-in viewer,
  then reads as usual. A wrong or malformed key changes nothing. There is still no public route:
  the person must be signed in.
- **Being sent it.** `MessagesService.send` calls `PostsService.shareWith(sender, post,
  recipient)` after its usual check that the sender can see the post.

The response carries `linkOnly: true` and `shareKey` for anyone who can read it (having the link
means being able to pass it on). Created with `POST /posts { audience: 'private', linkOnly:
true }`. Choosing any audience (`PATCH /posts/:id/audience`), or editing it to a non-private
one, removes the key and the list: the link stops working for everyone.

In the app: the composer's audience list has "Only people I send it to"; a post published that
way opens with its share sheet (`?share=1`). A Food or Training **Share** button (owner,
2026-12-07; `components/share-item.tsx`) opens the same share sheet before any post exists:
sending it to a friend, copying its link or "More…" makes one link-only post (preview hash
first, exactly as the composer would; a plan allows copying) the first time it is needed and
reuses it for everyone after; **Post** opens the new post page for the wall instead, and that
post does not open a share sheet afterwards. The composer no longer has the "Post on my wall /
Just send it" choice.

**Shown as what was sent, not as a post** (LP-478, owner 2026-12-20). Opened, a link-only post
looked public (like, comment, share), so it now opens as an attachment from a message
(`components/message-post.tsx`): a lock line on top ("Ana sent this privately. It is not on any wall or
feed: only the people Ana sent it to, or anyone signed in who has its link, can open it." / "You
sent this privately…"; LP-481 made it match the Share sheet and `readable()`, and dropped "in a
message", as the link may have come from elsewhere), the content, and in
place of the like, comment and share bar only Save foods for a reader and **Send again** (the share
sheet, no repost) for the author. The server agrees: `setLike`, `add` (comments) and
`setCommentLike` answer 400 `MESSAGE_POST` for a post with a `linkKey` (taking a like back still
works); a repost was already refused for any private post. Replies belong in the chat. Nor has it an
audience to change (LP-483): the header shows the audience as a plain icon to its author too, and
Edit leaves the audience out (it stays private, with its key).

**In a chat** (LP-484, owner 2026-12-20) a food post is the compact card (`PostCard embedded`):
the macro rings four across in one row (`PublishedNutritionSummary compact`, calories named
"kcal"), the first three foods on one line each (name, amount, kcal) and "+N more", no topic chips;
Open post shows the whole of it.

## Sharing outside the app (017)

**Story image.** `apps/web/src/lib/share-image.ts` draws a 1080×1920 PNG in the browser: brand, a card with the first photo, author, title, and the macro rings with grams and shares. Nothing is uploaded or stored. The sheet renders it as soon as it opens, so `navigator.share({files})` runs inside the tap (iOS refuses a share started after an `await` that outlived the gesture); where files cannot be shared it downloads. The photo is loaded with `fetch(url, {mode: 'cors', cache: 'no-store'})` and `createImageBitmap`, **not** an `<img>`: the post already showed that URL without CORS, and the browser's cached copy taints the canvas. A tainted canvas is redrawn without the photo.

**Link previews.** `app/posts/[id]/layout.tsx` sets the page's Open Graph and Twitter metadata, and `opengraph-image.tsx` renders a 1200×630 card with `next/og`, both from the public preview route (`lib/public-preview.ts`, cached 5 minutes, `API_INTERNAL_URL` or an absolute `NEXT_PUBLIC_API_URL`). A post that is not public gets a generic "A post on Life Portal" title and image, so a link never reveals more than the audience allows; opening it still needs sign-in and the audience check. The OG card loads Noto Sans and Noto Sans Georgian from Google Fonts, subset to the text, because the built-in font has no Georgian glyphs.

## Training attachments (spec 036)

A post can carry a **Training attachment**: a finished workout, an own plan (all or chosen
workouts) or an own exercise. It sits beside the Food attachment and is independent of it:
`food_posts.training`, `trainingHash` and `allowCopy` (absent means yes) next to `publication` and
`previewHash`. For now a post carries one or the other (`POST /posts` answers 400 for both), but
nothing stored or read assumes that, so a later feature can carry a plan and meals together.

- **Posts stores it and never builds or reads into it.** `TrainingPublicationService`
  (`apps/api/src/training`, see `docs/modules/training.md`) builds the snapshot from the author's
  own rows, hashes it, signs its photos and copies it into a viewer's data. Posts calls it, as it
  calls `NutritionPublicationService` for food.
- **Preview then publish, by hash.** `POST /posts/preview {training}` returns
  `{training, trainingHash}`; `POST /posts` takes `training`, `trainingHash` and `allowCopy`,
  rebuilds the snapshot and answers 409 "Your selection changed" when the hash differs. The
  snapshot is never accepted from the request and never refreshed. `sameRequest` compares
  `trainingHash` and the copy choice, so a retry with a different one is a different request.
- **Reading.** Every read path builds `FoodPost.training` (the attachment with signed photo
  links, never a storage key), `allowCopy` (the owner only) and `canCopy` (this viewer, now) after
  the usual `readable()` check. The attachment is left out when its author no longer has
  `training` and `trainingPosts`. Viewing needs no Training; it does still need the post gate
  (`social`, `nutrition`, `foodPosts`), which this feature did not change.
- **Copying.** `GET /posts/:id/training-copy` (what it would do, and any copy already made) and
  `POST /posts/:id/training-copy {requestId, planId? | planName?}`. Both run `copyable()`: the
  viewer can read the post now, it is not their own, it still has a shareable attachment,
  `allowCopy` is not false (403 `COPY_OFF`), and the viewer has `training` and `trainingPosts`.
- **After publishing.** `PATCH /posts/:id` accepts `allowCopy`; the shared content is immutable.
  Delete and moderation unset `training`, `trainingHash` and `allowCopy` and remove the post's own
  photo copies.
- **Access.** Sharing and copying need `training` and the `trainingPosts` flag (off for
  production) on top of the post gate.
- **Web.** `components/training/training-post.tsx`: `TrainingAttachmentView` (used by the post
  card and by the composer's preview, so they cannot differ) and `CopyTrainingSheet`. On a feed
  card it is `compact`: a workout is one line of figures, the muscles worked as small icons and
  its exercise names; a plan is its days by name, each with its muscle icons, showing three days
  and fading out over a fourth when there are more. The whole summary opens the post, where
  everything is shown. The summary never shows a weight, reps or a planned set.
  `components/training/share-training.tsx` is the Share link on a workout's summary, a plan, a
  plan workout and an own exercise; it opens `/new?training=<selection>`.

## Verification and boundaries

Domain tests cover source selection, canonicalisation, duplicates, calorie calculation and the audience matrix. API tests cover owned allowlists, historical snapshots, invalid combinations and private/import retry behavior. Isolated API/browser checks exercise the complete publication/import flow with separate accounts. Engagement tests cover idempotent likes and comments, delete rights, blocked commenters and notifying only on new rows. Reactions beyond a like, comment replies, image moderation before public launch, library video, financial posts, automatic posting, a public web page for a post (previews exist, the page itself still needs sign-in), a native Instagram Stories sticker (needs the native app) and collection updates are future work.

Related: [social](social.md), [nutrition](nutrition.md), [portal](portal.md), [007 specification](../../specs/007-food-posts/spec.md).

## Food and training on one post (spec 042)

`POST /posts` accepts `source` + `previewHash` and `training` + `trainingHash` together. Nothing
else changed: each half is previewed, hashed and frozen by its own service and stored beside the
other (`publication` / `training`); the card shows both, `POST /:id/import` saves the foods and
`POST /:id/training-copy` copies the training, each without the other. In the composer adding one
keeps the other. Meal plans and programmes are the next slices (`specs/042-programmes`).

## The composer's two pickers (LP-115)

The toolbar is Food, Training, Photos and Camera. **Food** (`PostFoodPicker`) has Diary, Foods,
Recipes (saved meals and recipes) and Database; on Foods "New" starts the composer's own food
card (a page gets the full food form), on Recipes it opens the recipe editor and attaches what is
saved. **Training** (`PostTrainingPicker`, only with `trainingPosts`) has Workouts (finished
sessions, newest first, older by cursor; not for a page), Plans (own, "New" opens the plan
editor) and Exercises (own only, `GET /training/exercises?own=1`, since a catalogue exercise
cannot be posted; "New" opens the exercise form). What is picked or made comes back attached; the
"Create and attach" sheet and the toolbar's "New food" button are gone.

## People before pages in For You (spec 041)

With `forYouRanking`, a post by a person (not a page) from the last 7 days
(`FOR_YOU_CONFIG.peopleFirstHours`) is ordered before every page's post, in both the ranked and
the chronological order; `assemble()` still applies the per-author and per-topic limits after.
`ForYouService.build()` also reads people's posts of that week on their own (`PEOPLE_SCAN`), so
pages posting on a schedule cannot push them out of the candidate pool. The unranked feed
(`forYouRanking` off) is still newest first.

## For You: cheap to open, different on refresh (spec 041)

For You is not fanned out to every viewer when a post is written: every public post is a
candidate for everyone, so that would store posts × people rows. Instead each viewer has one
prepared list, `feed_sessions` (300 ranked entries), and opening or scrolling the feed reads
from it. Building that list is a handful of reads however many authors are in it:
`forYouEligible()` asks for all authors' features at once (`AccessService.forUsers()`) rather
than one by one. Every card still passes the full `readable()` check when it is served.

A refresh (a first page with no cursor) builds a new list that leads with what the viewer has
not been shown: the session records how far they were served (`served`) and carries the last
600 served ids (`seen`); `unseenFirst()` puts those after everything new, in the same order, so
the feed changes on refresh and never runs dry.

**Feeds scroll without buttons.** `PostsList` appends the next page as the reader nears the end
(an `IntersectionObserver` a screen ahead; a "Load more posts" button where that is missing or a
load failed). Nothing loaded is removed and there is no "newer" control: the Home tab goes to the
top. A For You page that answers `expired` starts the list again from its new first page.

## Replies to comments

One level deep. `post_comments.parentId` is the **top-level** comment a reply sits under;
`parentUserId` is the author of the comment that was actually answered. `POST /:id/comments`
takes an optional `parentId`: answering a reply stores the new one under the same top-level
comment (never a tree). 404 `COMMENT_GONE` when the comment is missing, deleted, on another
post, or its author and the replier are blocked either way. `GET /:id/comments?before=&limit=` lists **top-level comments only**, newest first (10 by
default, 20 at most), each with `replyCount` and its newest reply in `replies`; `replyCount`
counts only the replies the viewer can see, leaving out anyone blocked either way (LP-235), here
and in the single-thread read below;
`GET /:id/comments/:commentId/replies?before=&limit=` pages the replies under one comment the
same way (5 by default). The web (`post-engagement.tsx`) shows the latest 3 comments with one
reply each; "Show earlier comments" adds 10 and "Show N earlier replies" adds 5, until all are
shown. What was on screen stays there when newer ones arrive. The box for a reply opens under
the last reply of the thread being answered; the box at the bottom writes a new comment.

**A link to one comment.** Comment and reply notifications, and their Activity rows, lead to
`/posts/:id?comment=<commentId>` (the event carries `commentId`). The post page opens the
comments, asks `GET /:id/comments/:commentId` for the thread that comment sits in (its top-level
comment, and the reply itself when the link is to a reply), merges it in, scrolls it to the
middle of the screen and plays `.comment-focus` once (a bounce and a fading tint; the tint alone
with reduced motion). 404 `COMMENT_GONE` shows "That comment is no longer there."
Removing a comment removes its replies. A reply notifies the post's owner as any comment does,
and the person answered with `commentReply` (push, a preference of its own, and an Activity row
when the reply is under someone else's post). The assistant's `comment_on_post` takes `replyTo`.
Tested in `integration/replies.integration.ts`.

## Tags in comments (LP-541, 2026-12-26)

A comment or reply can tag people. **A person tags their friends; a page, which has none, tags the post's
author and whoever commented there (LP-544). Always only those who can open the post**
(`PostEngagementService.taggable`, `PostsService.whoCanRead`): anyone else stays plain words, and nobody is told.

- **Written in the app**, a tag is the person's name in the text, "@Ana Beridze", sent with its place:
  `tags: [{userId, start, length}]`. The server keeps it only when the words there are that person's name or
  its first whole words (`isNameTag`), so a tag never says one person and leads to another. In the box
  (`CommentBox`) the names are tinted; a backspace at the end of one takes its last word, leaving a tag by
  first name, then the whole tag (`editTagged`); any other change inside makes it plain words.
- **Typed by hand, or by an assistant**, `@username` tags too, and shows the person's current name.

`post_comments.mentions [{userId, username, start?, length?}]` (at most `MENTIONS_MAX`, 10) is stored with the
comment; `PostComment.mentions` carries them with `displayName`, without anyone blocked either way, and the
web draws each as a link to the profile (`mentionParts`; notifications read the same, `mentionsAsNames`).
`GET /:id/taggable` answers `{people}` for the list that opens at `@`. A tag by name keeps the words written
after a rename; the link still leads to the person. Deleting an account removes its tags.

A tag notifies with `commentMention` (2 minutes per post, its own switch, "Tags"; an Activity row), unless the
same comment already told them as the post's owner or as the person answered.

## Comment likes (2026-11-26)

`post_comment_likes {commentId, postId, userId, createdAt}`, unique per comment and person.
`PUT /:id/comments/:commentId/like` and `DELETE` (same path) answer `{likeCount, liked}`; both
are idempotent. The post must be readable (`detail()`); 404 `COMMENT_GONE` when the comment is
removed or either side blocked the other, except that unliking a comment that is gone succeeds
(a retried unlike from the outbox). Every comment and reply in a list carries `likeCount` and
`liked`, counted on read. **Who liked a comment is never listed**, only how many.

A new like tells the comment's author (`commentLike`, grouped per comment, 15-minute window; the
comment's text only with comment previews on); liking your own comment tells nobody. Activity
shows likes on the person's 1,000 most recent comments, one item per comment, with no post title
(the post may be someone else's). The web queues the like like a post like (`comment.like` in
`lib/social-offline.ts`, overlaid by `overlayComments`); an opposite waiting toggle cancels it.
Pages may like comments (`@ForPages`), and the assistant has `like_comment` / `unlike_comment`.
Deleting an account removes its likes, the likes on its comments and the likes under its posts.
Tested in `integration/comment-likes.integration.ts`.

## Views and page insights (spec 045)

The app sends what was seen every 15 seconds, or when it goes out of sight, and the server saves a
batch in a few commands however many posts are in it (LP-379).

`apps/api/src/posts/page-insights.service.ts`. **Views are counted for pages' public, live,
original posts only**, from people (never a page acting, never one of the page's own managers):
`POST /posts/views {ids}` (up to 50; the web sends feed cards that were on screen, and opened
posts, in batches; `lib/post-views.ts`). Once per person, post and UTC day: `post_view_keys
{key, expiresAt}` holds an HMAC of account, post and day (secret derived from `JWT_SECRET`,
`post-views-v1`), deleted after two days; `post_views_daily {postId, pageId, day, count}` holds
the count, kept 400 days. Nothing names a viewer. Views on people's posts are roadmap item 17.

`GET /page-insights/:pageId` (a manager, as themselves or acting as the page; 403
`NOT_A_MANAGER` otherwise): `followers`, `newFollowersByDay` (28 days, from current follows'
`createdAt`; an unfollow removes its row, so this is follows that are still there), 28-day
`totals` (views, likes, comments, reposts, new followers) and the 30 newest posts with views,
likes, comments, reposts and saves (distinct people with a food copied from the post,
`NutritionPublicationService.saveCounts`). The totals cover the page's newest 1,000 posts (LP-378): a
like on an older one is not in them. The assistant's `get_page_insights` answers the same.
Web: Menu → Manage pages → the page, or "Insights and settings" in All pages at a glance.
Tested in `integration/page-insights.integration.ts`.

## Videos from the library (LP-181)

A post may take a video from the phone's library as well as one recorded in the app, held to the
same limits (`MAX_VIDEO_SECONDS`, `MEDIA_LIMITS.video`): `prepareLibraryVideo` reads its length on
the device and refuses a longer, larger or unsupported one with a message, before any upload. It is
not re-encoded, so it is never uploaded as it came: `videoWithoutLocation` (`lib/video-metadata.ts`)
renames every `udta` and `meta` box inside `moov` and its tracks to `free`, the same size, so no
offset moves and players skip them. That is where iPhones and Android phones keep the place a video
was filmed. On iPhone the library opens with `LpCamera.pickPhotos({videos: true})`; a video comes
back as a temporary file read through Capacitor's file address (too large for the bridge as text).

## Who liked a post (LP-40)

`GET /posts/:id/likes?before=` (`PostEngagementService.likers`, `PostLikers`), for anyone who can
read the post (`posts.detail`). `total` is every like, the count everyone sees. The list, newest
first, 50 a page: the post's author (or its page's managers, `isOwner`) sees every liker; anyone
else sees themselves, their friends, pages and people who can be found (`discoverable`). Everyone
else is only counted in `hidden` ("And 3 more you can't see here"). Blocked people, either way,
are never named, not even to the author. The web opens it from the like count
(`PostLikersSheet`); pages' assistants have `get_post_likers`. Who viewed a post is still not
kept: views stay counts only (spec 045).

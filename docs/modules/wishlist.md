# Module: wishlist (LP-457)

Things a person would love to receive, and gifts their friends reserve so nobody buys the same
thing twice. An ordinary module (`wishlist` in `MODULE_IDS`): on for internal accounts and the
developer, off for production unless a group policy or an account override turns it on.

**Code:** `apps/api/src/wishlist/wishlist.data.ts` (schema and storage, no knowledge of people, so
Social and Posts can use it without a cycle), `apps/api/src/wishlist/wishlist.module.ts` (DTOs, the
people-facing reads, the controller), `apps/api/src/wishlist/link-fetch.ts` (reading a shop's page and its picture),
`apps/api/src/wishlist/wish-images.ts` (pictures, LP-468).
**Domain logic:** `libs/shared/domain/src/lib/wishlist.ts` (state, lapse, audiences, summary, reading
a page's title and price). **Web:** `apps/web/src/app/wishlist/page.tsx`,
`apps/web/src/components/wishlist.tsx`.

## Collection: `wishes`

| Field | Meaning |
| --- | --- |
| `userId` | The wisher. |
| `title`, `url?`, `notes?` | What it is, a shop link, sizes and colours. |
| `priceCents?`, `currency` | About what it costs, in the currency it was entered in (`*Cents`, never converted when stored). |
| `audience?` | The wish's own audience. **Absent: it follows the list's** (`settings.moduleVisibility.wishlist`, private when missing). |
| `receivedAt?` | The day the wisher marked it received. |
| `reservation?` | `{ userId, mode: visible \| anonymous, giftBy?, giftedAt?, at, group?, reminded? }`: at most one, a subdocument. For a group gift `userId` is its organiser. |
| `reservation.group?` | LP-468: `{ open?, members: [{ userId, at, pledgeCents? }], requests: [{ userId, at }], invites: [{ userId, by, at }], conversationId? }`. Members in the order they joined. |
| `reservation.reminded?` | LP-468: the reminders already sent for this reservation (`letGo`, `today`, `lapsed`). Bookkeeping. |
| `rank?` | LP-468: the wisher's order, smallest first. A new wish gets the largest + 1. |
| `image?` | LP-468: `{ key, width, height }`, the app's own copy at `wishes/<userId>/<wishId>-<stamp>.jpg`. The key never leaves the API. |
| `lapses?` | LP-468: `[{ userIds, giftBy }]`, reservations whose day passed without the gift and that were then replaced, newest first, at most 20. |
| `letGo?` | LP-468: people who let a *dated* reservation of this wish go. |

**State is derived, never stored** (`wishState()`): `gifted` when `receivedAt` or
`reservation.giftedAt`; else `reserved` while the reservation holds; else `open`. A reservation holds
while it is given, has no `giftBy`, or `giftBy >= today`: it lapses **after the end** of its day, and
nothing is written when it does. An anonymous reservation must have a `giftBy` (today to 400 days
ahead); a visible one may.

**Taking a reservation is one conditional write** (`WishlistService.reserve()`), against the version
that was read (`reservation.at`): it matches only when the wish is not your own, not received, not
given, and either has no reservation or has one whose day has passed (which is then pushed into
`lapses`). Two people pressing Reserve at once: one gets it, the other a 409. "I gave it" is
conditional on being its holder or a member of its group, and only while it holds.

### A giver cannot vanish at the last moment (LP-468)

The owner's rules, 2026-12-15, all in `libs/shared/domain/src/lib/wishlist.ts`:

- **A day is never moved.** There is no "change": re-reserving your own reservation is a 409. The
  reserve sheet says so before anyone picks a day.
- **Letting go** (or leaving a group) is allowed without a day, or until **two days before** it
  (`canLetGo()`, `letGoUntil()` = `giftBy − LET_GO_DAYS_BEFORE`): a gift for the 30th can be let go
  on the 28th, not on the 29th or 30th. On those two days the giver can only give.
- **Someone who let a dated reservation go, or let its day pass**, may reserve that wish again only
  in their own name and without a day (`onlyVisibleFor()`, `letGo`, `lapses`): otherwise letting go
  and re-reserving would postpone the day.
- **When a day passes without the gift**, the wish opens again and **only the wisher** sees who it
  was (`lapsesOf()`: the current lapsed reservation plus `lapses`; every member of a group). Nobody
  else is told.
- **A hidden giver who gave it** is shown to the wisher once the day is over, or when the wisher
  marks it received if sooner (`revealedAsGiven()`, `reservation.revealed: 'given'`).
- **The wisher sees the day** of any reservation ("Someone is getting this · by 24 Dec"), never who
  picked it (owner, 2026-12-16). Other viewers see neither the day nor a hidden giver.

Reminders go to every holder (`WishRemindersJob`, 07:00 UTC, `remind()` with the personal type
`wishReminder`): the last day to let go, the day itself, and the day after a day that passed. Each is
claimed with `$addToSet` on `reservation.reminded` before it is sent, so a restart or a second
server never sends one twice. The lock-screen text names no wish and no wisher.

**The wisher marking it received** sets `receivedAt`; a reservation that still holds is credited
(`giftedAt` the same day), one that had lapsed is removed. "Not received after all" unsets both.

### "Today"

The browser sends `?today=` as its *calendar* day (`todayLocal(0)`, not the food diary's 4 a.m.
day). Since a reservation lapses by date, the server takes it only within a day of its own
(`trustedToday()`); otherwise it uses its own date.

## Who sees what

Every read of someone else's wishes checks, then: both accounts have Social, the owner has
Wishlist (a page never does), the viewer has Wishlist (`@RequireModule`), no block either way, and
each wish's effective audience (`audienceAllows()`: public, or friends for an accepted friendship).
Private wishes are never sent to anyone else. A missing or forbidden list is a 404, the same for
"does not exist" and "not yours to see".

- **A visible reservation** names the person (`by`, from `SocialService.authors()`) to everyone who
  can see the wish, the wisher included.
- **An anonymous one** names nobody, to anyone but the person who made it (`mine`). Its `giftBy`
  goes to them and, since LP-468, to the wisher: "Someone is getting this · by 24 Dec".
- **A group gift** (LP-468) is shown in full (members, pledges, the chat) to its members only; the
  organiser also sees who asks to join. Anyone else who may see the wish sees its size, whether it
  is open, and a way to join or ask, and its people only when it gives in its own name. **The wisher
  never sees that a group can be joined**: for a hidden group nothing at all, for a visible one who
  is in it. Someone in a block with any member sees no group and is refused as if there were none,
  and cannot be invited or let in.
- **Signed-out visitors** never see a wishlist: the public portal leaves the Wishlist widget out
  (`SharedWidgetsService.forViewer(…, signedOut)`), and every route needs an account.

## Endpoints

All under `/api/wishlist`, `@RequireModule('wishlist')`, `Cache-Control: private, no-store`, closed
to pages (no acting marker).

```
GET    /wishlist?today=                  your list, its audience and summary
POST   /wishlist                         add { title, url?, notes?, priceCents?, currency?, audience?, imageUrl? }
PATCH  /wishlist/:id                     edit; url '' and priceCents/audience null clear; imageUrl replaces the picture
PUT    /wishlist/:id/image               { photo: base64 JPEG } (LP-468)
DELETE /wishlist/:id/image
PUT    /wishlist/order                   { ids } the wisher's order (LP-468)
PUT    /wishlist/:id/received            { received }
DELETE /wishlist/:id
POST   /wishlist/link                    { url } → { url, title?, siteName?, priceCents?, currency?, imageUrl?, imagePreview? }
GET    /wishlist/reserved?today=         what you reserved for others (holding or given)
GET    /wishlist/people/:userId?today=&preview=friend|stranger
GET    /wishlist/wishes/:id?today=       one wish, with its owner
PUT    /wishlist/wishes/:id/reservation  { mode, giftBy?, group?, open? }
DELETE /wishlist/wishes/:id/reservation  only while it may be let go
POST   /wishlist/wishes/:id/given
POST   /wishlist/wishes/:id/group        { open } your reservation becomes a group gift
PATCH  /wishlist/wishes/:id/group        { open } (organiser)
POST   /wishlist/wishes/:id/group/join   join (open, or invited) or ask to
DELETE /wishlist/wishes/:id/group/join   take a request back
PUT    /wishlist/wishes/:id/group/requests/:userId  { approve } (organiser)
POST   /wishlist/wishes/:id/group/invites           { userId } (organiser, or any member of an open group)
DELETE /wishlist/wishes/:id/group/members/me        leave, while it may be let go
PUT    /wishlist/wishes/:id/group/pledge            { cents | null }
POST   /wishlist/wishes/:id/group/chat              → { conversationId }, started the first time
```

## Group gifts (LP-468)

Several people giving one wish. Someone reserves it "together" (or turns their own reservation into
a group) and becomes its organiser; they choose whether people ask (approval) or anyone who may see
the wish joins. An invite is a pre-approval. At most `MAX_GROUP_GIFT_MEMBERS` (30). A member may say
what they will put in (`pledgeCents`, in the wish's currency); **no money moves through the app**.
Any member can mark it given.

When the organiser leaves, whoever joined next organises; when the last member leaves, the
reservation goes (remembered in `letGo` when it had a day). Members cannot leave in the last two
days, like a single giver, and a lapse names every member to the wisher.

**The chat** is optional: the first member to press "Start a chat" creates a group conversation
(`MessagesService.createGiftChat()`, `giftWishId` on the conversation) with every member, friends
or not. It follows the gift (`syncGiftChat()`): someone let in is added with the whole history,
someone who leaves is taken out, and it is deleted when nobody is left (or the wish is deleted).
Messages refuses adding, removing, leaving and opening it; its sheet points back to the wish.

Notifications: `wishGroupRequest` (to the organiser), `wishGroupInvite`, `wishGroupJoined`, each
needing `wishlist` and sent with `notify()`.

## Pictures and order (LP-468)

A wish may have a picture: a shop's, copied once when the wish is saved with `imageUrl` (fetched by
the server with the same protections as a page, re-encoded with `sharp` to a JPEG of at most
1000 px, which keeps only the pixels), or a photo of one's own, re-drawn in the browser and checked
by `cleanJpeg()`. It is stored privately and shown through links signed per read after the audience
check; a shop never learns who looks at a list, and the picture survives the shop changing its page.
The form previews a shop's picture through `imagePreview` (a small data URL from the server), since
pages load no outside pictures. Replacing or deleting a wish deletes its file; so does deleting the
account (`wishes` is in `FILE_COLLECTIONS`). Without storage configured, pictures are skipped.

The wisher drags their wishes into order (`PUT /wishlist/order`); the first still wished for is
**most wanted** (`mostWanted`) when two or more are.

`preview` works only on your own id, like the profile's "View as".

## Reading a shop's link

`POST /wishlist/link` opens the page **from the server** so the wish's name and price fill in
(`readWishLink()`: Open Graph, then a schema.org Product, then `<title>`; a price only in a currency
the app supports). The address comes from a person, so `link-fetch.ts` refuses anything that is
not http(s) on port 80/443, and checks every address the name resolves to **in the socket's own
lookup** (no private, loopback, link-local or reserved range; no DNS rebinding between check and
connect). An IP written in the address is judged on its bytes, not its spelling, so IPv4 inside
IPv6 (`[::ffff:7f00:1]`, which is how `new URL()` writes `[::ffff:127.0.0.1]`), IPv4-compatible
and 6to4 forms are refused like the IPv4 they carry. Redirects are followed by hand (3 at most), each checked again. At most 1 MB, 6 seconds,
30 pages per person in 10 minutes. No cookie or referrer is sent; the shop sees our server. The
page's picture (`og:image`, `twitter:image`, a Product's `image`) is fetched the same way, at most
6 MB and only an `image/*` answer, and never shown from the shop itself (see Pictures).

**When a shop turns the server away** (LP-479): many shops sit behind Cloudflare, which lets a
Georgian visitor in but challenges a data centre like ours (Zoommer). In the native apps the form
then reads the page on the phone (`lib/device-link.ts`, Capacitor's built-in HTTP, which every
installed build has), with the same `readWishLink()`, and fetches the picture there too, which is
then uploaded as a photo of one's own. A page that answers even the phone with Cloudflare's "Just a
moment…" check (Alta) is not worked around: the name is guessed from the address (`titleFromLink()`,
"…/apple-airpods-pro-3-p45903" → "Apple Airpods Pro 3") and the form says so. The browser version has
no phone to fall back on: a page may not read another site.

What is read, in order: a schema.org Product's name before `og:title` (shops fill it with sales
talk), Amazon's `#productTitle`, then `<title>`; a sale price before the regular one, then the
Product's offer, microdata (`itemprop="price"` on any element, as eBay writes it), then Amazon's
`.a-offscreen` with the currency from its sign; `og:image`, the Product's image, Amazon's
`#landingImage`, then microdata.

## Cross-links

- **→ Home**: `DashboardService.wishlistCard()` (open, reserved, received), the person's own counts.
  Its one quick action is `add-wish` (LP-487): the plus opens the same "Add a wish" form on Home,
  with the list's audience from `/portal`; saving refreshes `/wishlist` and `/dashboard`.
- **→ Portal** (`SharedWidgetsService`): a Wishlist widget with counts of **only the wishes that viewer
  may see**. `DashboardService.portalCards()` leaves Wishlist out, because Home's card counts private
  wishes. Opening it shows `PersonWishlistView`, where friends reserve.
- **→ Posts**: a post may carry `wishId` (only the author's own, with Wishlist on). The post stores
  the id alone. `PostsService.wishPart()` sends `wishId` with the post only to its author and to
  readers the wish's audience (its own, else the list's) allows now, while the owner has Social and
  Wishlist on; anyone else gets the post as if it had no wish, so they cannot tell it carried one.
  The web then reads `/wishlist/wishes/:id` (`WishEmbed`), which checks again and draws nothing when
  refused, so a wish made private disappears from the post. A post with a wish is not kept offline
  as a draft.
- **→ Account** (`ACCOUNT_PLAN`: `custom`): deleting an account deletes its wishes and their
  pictures and takes its reservations off other people's wishes. LP-468: it leaves every group gift
  (an organiser's passes to the next member; one held by nobody else goes), its requests and
  invites go, and its id comes off `lapses` and `letGo`. A gift chat on one of its wishes stays as a
  plain group of its members. The export has its wishes.
- **→ Messages** (LP-468): group gifts' chats, above.
- **→ Notifications** (LP-468): `wishReminder`, `wishGroupRequest`, `wishGroupInvite`, `wishGroupJoined`.

## Sharing a link into the app

- **Installed web app (Android)**: the manifest's `share_target` sends `title`, `text`, `url` to
  `/wishlist`, which opens "Add a wish" with the first link read. No native build needed.
- **Native apps**: Android's `MainActivity` takes `ACTION_SEND` of `text/plain`; the iPhone's share
  extension takes a web URL or text (`NSExtensionActivationSupportsWebURLWithMaxCount`,
  `…SupportsText`). Both hand `LpShare`'s `shared` event `{items: [], link, title}`; `ShareIn` asks
  "Add this to your wishlist?" before anything is read. These need a new store build.

## Assistants

None: a page cannot have a wishlist, so the page assistant has no wishlist tool (the rule is for
what a page can do).

## Not done yet (ideas)

- A notification to the wisher when a visible reservation is made.

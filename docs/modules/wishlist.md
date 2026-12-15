# Module: wishlist (LP-457)

Things a person would love to receive, and gifts their friends reserve so nobody buys the same
thing twice. An ordinary module (`wishlist` in `MODULE_IDS`): on for internal accounts and the
developer, off for production unless a group policy or an account override turns it on.

**Code:** `apps/api/src/wishlist/wishlist.data.ts` (schema and storage, no knowledge of people, so
Social and Posts can use it without a cycle), `apps/api/src/wishlist/wishlist.module.ts` (DTOs, the
people-facing reads, the controller), `apps/api/src/wishlist/link-fetch.ts` (reading a shop's page).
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
| `reservation?` | `{ userId, mode: visible \| anonymous, giftBy?, giftedAt?, at }`: at most one, a subdocument. |

**State is derived, never stored** (`wishState()`): `gifted` when `receivedAt` or
`reservation.giftedAt`; else `reserved` while the reservation holds; else `open`. A reservation holds
while it is given, has no `giftBy`, or `giftBy >= today`: it lapses **after the end** of its day, and
nothing is written when it does. An anonymous reservation must have a `giftBy` (today to 400 days
ahead); a visible one may.

**Taking a reservation is one conditional write** (`WishlistService.reserve()`): it matches only
when the wish is not your own, not received, not given, and either has no reservation, has one
whose day has passed, or has yours (changing mode or day). Two people pressing Reserve at once: one
gets it, the other a 409. Letting go and "I gave it" are conditional on `reservation.userId` too;
"I gave it" only while the reservation holds.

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
- **An anonymous one** names nobody, to anyone but the person who made it (`mine`, and only they
  get its `giftBy`). The wisher sees "Someone is getting this".
- **Signed-out visitors** never see a wishlist: the public portal leaves the Wishlist widget out
  (`SharedWidgetsService.forViewer(…, signedOut)`), and every route needs an account.

## Endpoints

All under `/api/wishlist`, `@RequireModule('wishlist')`, `Cache-Control: private, no-store`, closed
to pages (no acting marker).

```
GET    /wishlist?today=                  your list, its audience and summary
POST   /wishlist                         add { title, url?, notes?, priceCents?, currency?, audience? }
PATCH  /wishlist/:id                     edit; url '' and priceCents/audience null clear
PUT    /wishlist/:id/received            { received }
DELETE /wishlist/:id
POST   /wishlist/link                    { url } → { url, title?, siteName?, priceCents?, currency? }
GET    /wishlist/reserved?today=         what you reserved for others (holding or given)
GET    /wishlist/people/:userId?today=&preview=friend|stranger
GET    /wishlist/wishes/:id?today=       one wish, with its owner
PUT    /wishlist/wishes/:id/reservation  { mode, giftBy? }
DELETE /wishlist/wishes/:id/reservation
POST   /wishlist/wishes/:id/given
```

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
30 pages per person in 10 minutes. No cookie or referrer is sent; the shop sees our server. No
picture is read or shown: the web app's CSP allows no outside images, and showing a shop's picture
would tell the shop who looked.

## Cross-links

- **→ Home**: `DashboardService.wishlistCard()` (open, reserved, received), the person's own counts.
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
- **→ Account** (`ACCOUNT_PLAN`: `custom`): deleting an account deletes its wishes and takes its
  reservations off other people's wishes; the export has its wishes.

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

- A reminder to an anonymous giver the day before their date, and to the wisher when a visible
  reservation is made (both need notification types).
- A picture per wish: the server would fetch the shop's image once and keep its own copy.
- "Most wanted" ordering and group gifts (several people chipping in on one wish).

# Yhteispeli for iPhone: design

## Who uses the phone app, and when

The main person is a **retailer (kauppias) or store manager walking the store floor**. A supplier's
invitation arrives while they are between the back room and the shelves; they want to look at the
offer, picture where it would go, decide and reply in a minute or two, often with one hand and on a
patchy in-store connection. Everything in the app is ordered around that moment.

Secondary uses, read-mostly:

- **Supplier key account managers** check on the road how stores are replying, and confirm a
  campaign once enough stores have said yes.
- **Chain office category managers** glance at the totals between meetings.

Creating campaigns and inviting stores stays on the web: it is desk work with long product and
store lists, and the web app already does it well.

## Screens and navigation per role

One app, one sign-in. After sign-in the app opens the home for the kind of organization the person
acts for. People in several organizations switch from the account menu (top right on every home);
switching reloads the home for that organization.

| Role (kind) | Home | Detail | Can do |
| --- | --- | --- | --- |
| Retailer, manager (store) | **Invitations**: "Awaiting your reply" first, then "Replied", then "Closed"; reply-by countdown on each row | **Invitation**: products with promotion price, list price and support per unit; display preview; reply form | Take part (display type, units per product) or decline, until the reply-by day |
| Staff (store) | Invitations | Invitation, read-only, with why ("the retailer or a store manager replies") | Read |
| Admin, key account (supplier) | **Campaigns** grouped by status, with a reply bar on each row | **Campaign**: reply counts, planned units, support, products, every store's reply | Confirm a proposed campaign (`campaigns:write`, at least one store accepted) |
| Viewer (supplier) | Campaigns | Campaign, read-only | Read |
| Admin, category manager (chain) | **Overview**: totals tiles and the campaign list (category managers see their categories) | Campaign, read-only | Read |

Navigation is a `NavigationStack` per home, pull to refresh on every list, and the account menu
(person, organization, role, switch organization, sign out).

**Sign-in (local stub).** The first screen says "Portfolio project, not affiliated with Kesko" and
lists the seeded people from `GET /dev/users` in three tabs (Store / Supplier / Chain) with their
organization and role, a search field (there are 300 stores), and a short "Try these" list with one
person per interesting role. Picking a person calls `POST /dev/token`, then `GET /me`, and acts for
the organization of the picked row. In production this screen becomes the company sign-in
(Entra ID via `ASWebAuthenticationSession`); nothing after it changes.

## Talking to the API

- One `APIClient` (struct) with a swappable `HTTPLoader` so tests run without a network, the same
  seam as the raksa-ai app. Base URL from the `YHTEISPELI_API_URL` build setting through
  `Info.plist`, `http://127.0.0.1:4000` in Debug. App Transport Security allows **local networking
  only** (`NSAllowsLocalNetworking`), never arbitrary loads.
- Every call sends `Authorization: Bearer <token>` and `X-Organization-Id: <acting organization>`
  (`/me` without the organization). The token lives in the Keychain; the acting organization in
  user defaults.
- Models are `Codable` copies of `packages/contracts`: money in cents (`Int`), dates as ISO day
  strings, shown with Finnish formats (`1,90 €`, `8.12.2026`). Reply deadlines are compared with
  today's date in `Europe/Helsinki`, as the API does.
- **Replies** go to `PUT /campaigns/{id}/participations/{storeId}` with `If-Match: "<version>"`
  from the loaded reply; the returned participation (and its `ETag`) replaces the local one, then
  the invitation and list reload so counts stay right.
- Errors are decoded from `{error, message, issues?}` and the API's `message` is shown as is: it is
  written for people.

## The display preview

The store's display drawn from the front, the way a planogram shows it, with SwiftUI `Canvas`. It
mirrors `apps/web/components/display-scene.tsx`: the same fixtures (wall shelf, end cap, floor
stand) in the same centimetres, pack shapes by category (cartons, bottles, loaves, snack bags,
frozen boxes, fruit), one pack ≈ 6 units, the same pack colours per product row, the same fill
order (front row, then stacked up to four high, then rows behind, which the front view does not
show), shelf-edge tags, and a sign with the campaign title and the first product's promotion price.
The layout is a pure function (`DisplayLayout`) shared by the view and the unit tests; the view
only draws it.

It redraws as units, the display type or the decision change, and says when the display cannot
hold all the planned packs. VoiceOver reads a one-line summary ("End cap with 44 packs of 3
products.").

## Errors and offline

- **412** (someone else at the store changed the reply): the API's message, and a "Reload their
  version" button that reloads and resets the form to what they saved.
- **409** (replies closed, campaign confirmed or cancelled): the message, and a reload that shows the
  invitation as closed.
- **403** (no permission): the message; the form is not offered at all to roles without
  `replies:write`, so this only happens when a role changed meanwhile.
- **401** (token expired after 8 h): back to sign-in with "Your sign-in has expired".
- **Offline / server unreachable:** the last loaded lists and invitations are kept in the Caches
  folder (per person and organization, cleared at sign-out) and shown with a banner saying when they
  were loaded. A reply that fails to send stays in the form with "Not sent: no connection"; the app
  does **not** queue replies to send later, because a queued reply could silently overwrite a
  colleague's newer one; the store person retries when the connection is back, and If-Match still
  protects the reply.

## Look

In the style of a Finnish grocery app, so a store person feels at home: a warm off-white screen
with white cards and a hairline border, bold heavy headings, an orange band at the top of each home
naming the organization, orange pill buttons (a full-width primary, an outlined secondary), tabs
with an orange underline, filter menus as outlined chips in a row that scrolls to the screen edges,
and round role buttons on the sign-in. Products look like shop listings: a soft tile in the pack
colour, a tilted round discount sticker ("−30 %"), the price as on a shelf label (big euros, small
raised cents) next to the struck-through list price, and an orange − units + stepper that starts as a
filled + button. The parts live in `Theme.swift` (`PrimaryButtonStyle`, `OutlineButtonStyle`,
`PriceTag`, `DiscountBadge`, `UnderlineTabs`, `ChipLabel`) and `Cards.swift` (`CardScreen`,
`OrganizationCard`, `ProductThumb`, `ProductPrices`). The style is our own; no K-Group logo, font or
artwork.

System fonts and text styles only: Dynamic Type works up to the accessibility sizes, rows
rearrange when text is large, and the round controls grow with the text (`@ScaledMetric`). SF
Symbols; dark mode turns the screen a warm near-black. The brand orange `#ff6a00` is used for fills
(the mark, the sign, the shelf strips, the pack colours). Everything with text on orange keeps
4.5:1, because button labels are 17 pt and stickers smaller: buttons, stickers and the stepper's +
use `Theme.cta`, the accent's dark orange under white in light mode and a bright orange under
near-black in dark mode, and the header band runs from that dark orange to a darker one, with its
soft circles kept faint enough to stay above 4.5:1. Text and tints use a darker orange in light mode
and a lighter one in dark mode, also 4.5:1. The other colours with text on them or used as text (the
store's green, the supplier's blue, the chain office's purple, amber) work the same way, with
`Theme.onAccent` on them, and avatars use deeper versions of the pack colours so white initials keep
4.6:1. The pack colours themselves stay for fills without text. `ContrastTests` checks all of this in
both modes.

## Left out of v1

- Creating, proposing and cancelling campaigns (web); member and role management (web).
- Push notifications for new invitations and approaching reply-by days (needs an APNs sender in
  the API and a device-token endpoint).
- Real sign-in (Entra ID), and a refresh token instead of signing in again after 8 h.
- Writing replies offline, AR placement of the display in the real store, iPad layout,
  Finnish and Swedish translations (the strings are English, as on the web).

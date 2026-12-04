# 0007. Lists are searched, filtered and paged on the server

- Status: accepted
- Date: 2026-12-04

## Context

The demo now has the size of a real chain: about 1,000 stores and 39,000 suppliers. A chain office follows every campaign. A store can have hundreds of invitations, and a supplier hundreds of campaigns.

Until now, `GET /campaigns` returned the whole list, and the web and iOS apps filtered it on the device. At this size that is slow to load, heavy on a phone, and the two apps could filter differently. The sign-in picker had the same problem: it listed every seeded person.

## Decision

**`GET /campaigns` takes the list query, and the server does the work.**

- `q` searches by text. `category` and `region` narrow the list.
- `state` is `open`, `awaiting`, `replied`, `closed` or `joined`. For a store, `awaiting`, `replied` and `joined` mean its own reply.
- `sort` is `newest` (the default), `replyBy` or `popular`. Popular means the most stores that joined.
- `limit` is 1 to 200, 100 by default, with an `offset`. The total comes back in the `X-Total-Count` header, so the body stays a plain array.
- The query is one zod schema in `@yhteispeli/contracts`, shared by the API, the web app and the OpenAPI document.

**The apps load pages as the person reads.**

- The web app loads 20 at a time with a "Show more" button. The iOS app loads 30 at a time and loads the next page while the person scrolls.
- Typing waits 300 ms before searching. An answer to an older query is dropped, so a slow reply cannot overwrite a newer one.
- A page that overlaps the one before is merged by campaign ID. A reply sent in the meantime can move a campaign across a page boundary, and it must never show twice.

**The rest follows the same rule.**

- `GET /dev/users?q=` returns the first 20 people of each kind (supplier, store, chain) plus how many matched, so the sign-in picker searches instead of listing everyone.
- `GET /overview` returns the regions of the chain's stores, for the region filter.

## Rejected

- **Load everything and filter on the device.** It is too slow at chain size, and the web and iOS apps would each need their own copy of the filter rules.
- **Keyset (cursor) paging.** It stays correct while rows move, but it needs a stable key for every sort order, and "popular" changes as stores reply. Offset paging with merging by ID is simpler. With pages of 20 to 30 a missed or repeated row is rare and does no harm.

## Consequences

- Every list the apps show reads from the database with the same rules, so a count on the web app matches the iOS app.
- A new filter is a change to the contract, the query and both apps, never only one of them.
- Offset paging scans past the skipped rows. That is fine at hundreds of campaigns per person. At much larger lists, keyset paging would be worth its complexity.
- An old app build that does not send `limit` gets only the first 100 campaigns. The iOS build already on TestFlight did, until build 2 replaced it.

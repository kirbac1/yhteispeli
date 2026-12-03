# 0004. If-Match on replies, row locks on campaigns

- Status: accepted
- Date: 2026-12-03

## Context

Two kinds of collision are likely:

- Two people at one store, say the retailer and the manager, edit the same reply. The later save must not silently overwrite the earlier one.
- A supplier confirms or cancels while stores are saving replies.

Many stores reply to the same campaign, so their replies should not queue behind each other.

## Decision

**Across the time a person spends editing: an optimistic check.**

- Each reply has a `version`, starting at 1. `GET /campaigns/{id}` returns it.
- Saving requires `If-Match` with that version. The update matches on it and increases it.
- No header gives 428, a header that is not a version gives 400, a stale version gives 412.
- The new version is returned as `ETag`.

**Inside the transaction: row locks on the campaign.**

- Propose, confirm and cancel take `FOR UPDATE`, then check that the status change is allowed.
- A reply takes `FOR SHARE`. Shared locks do not block each other, so stores reply in parallel.
- The two lock types do conflict. A reply cannot be saved in the middle of a confirm. One that waited behind a confirm reads the new status and gets 409.

The database stays at its default isolation level, read committed.

## Consequences

- No lock is held while someone is thinking, and a reply is never overwritten unseen.
- Clients must handle 412. The web app shows the message and offers to reload the other person's version.
- A save repeated after a lost response gets 412, although the first attempt was stored.
- Closed replies are checked before the version, so a late and stale save gets 409.
- Campaigns have no version. There is no editing of a draft yet; when two people confirm at once, the second gets 409.
- Reply transactions delay a confirm, so they must stay short. Calls to other systems do not belong inside them (see [0002](0002-integration-styles.md)).
- The tests cover both sequential stale versions and concurrent simultaneous requests (`apps/api/test/concurrency.test.ts`), proving `If-Match` version locking, `FOR UPDATE` confirm vs `FOR SHARE` reply serialization, and the last-admin lock against a real PostgreSQL.

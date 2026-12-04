# 0004. Concurrency control: If-Match, row locks, SKIP LOCKED and idempotency

- Status: accepted
- Date: 2026-12-04 (originally 2026-12-03, expanded as worker, auth and timeout hardening landed)

## Context

At chain scale with multiple stateless API and worker replicas, concurrent writes collide in seven distinct places:

1. Two people at one store (say the retailer on iPhone and the store manager on web) edit the same campaign reply at once. The later save must not silently overwrite the earlier one.
2. A supplier confirms or cancels a campaign while stores are saving replies. Many stores reply to the same campaign simultaneously, so replies must not queue behind each other — yet no reply may slip in halfway through a confirm and create torn totals between the database and the outgoing order event.
3. Two admins of the same organization demote or remove each other simultaneously, potentially leaving an organization with zero admins.
4. Multiple worker replicas poll `outbox_events` at once and must not claim and publish the same batch simultaneously.
5. Azure Service Bus delivers messages at least once (and a worker can crash mid-batch), so redeliveries must never dispatch duplicate orders.
6. Two operators trigger replay on the same dead-letter message simultaneously.
7. A person opens two browser tabs during their first Microsoft Entra ID sign-in, racing to create or link their `users` row.

## Decision

All concurrency guards live in **PostgreSQL** (never in-process memory), so horizontal scaling across Container App replicas stays safe. The database remains at its default isolation level (`READ COMMITTED`), with explicit per-case locking and bounded timeouts:

### 1. Optimistic concurrency across human think-time (`If-Match` / `ETag`)

- Each store participation has an integer `version`, starting at `1`. `GET /campaigns/{id}` returns it.
- Saving a reply (`PUT /campaigns/{id}/participations/{storeId}`) requires `If-Match: "<version>"`.
- The write executes an atomic `UPDATE participations SET ..., version = version + 1 WHERE campaign_id = $1 AND store_id = $2 AND version = $expected RETURNING version`.
- Missing header → `428 Precondition Required`; malformed header → `400`; stale version → `412 Precondition Failed` with a reload prompt. A successful save returns the new version as `ETag`.
- Offline mobile clients never silently queue replies to send later; retries still send `If-Match` so stale offline edits cannot overwrite a colleague's newer reply.

### 2. Mixed row locks on campaign transitions (`FOR SHARE` vs `FOR UPDATE`)

- `propose`, `confirm`, and `cancel` take `SELECT ... FROM campaigns WHERE id = $1 FOR UPDATE` before validating the transition and, on `confirm`, enqueueing `outbox_events` inside the **same transaction**.
- Store replies take `SELECT ... FROM campaigns WHERE id = $1 FOR SHARE`. Shared locks do not conflict with each other, so hundreds of stores reply in parallel.
- `FOR SHARE` and `FOR UPDATE` do conflict: `confirm` waits for in-flight replies to finish, then blocks new replies until status flips to `confirmed` and the outbox snapshot commits. Any reply waiting behind `confirm` then sees the new status and gets `409 Conflict`.

### 3. Per-organization admin serialization (`memberships FOR UPDATE`)

- `PUT /members` and `DELETE /members/:userId` take `SELECT ... FROM memberships WHERE organization_id = $1 ORDER BY user_id FOR UPDATE` inside a transaction before checking whether another admin remains.
- Simultaneous removals serialize cleanly (`204` + `409`), guaranteeing every organization keeps at least one member with `members:manage`.

### 4. Multi-replica outbox relay (`FOR UPDATE SKIP LOCKED` + lease)

- `relayOutboxBatch` claims pending rows in a short transaction using `FOR UPDATE SKIP LOCKED` and sets a 60-second lease (`locked_until = now() + interval '60 seconds'`).
- Publishing to Azure Service Bus happens **outside the database transaction**, so network latency never holds PostgreSQL row locks.

### 5. Idempotent ordering consumer and atomic CAS DLQ replay

- Service Bus receives with `peekLock` and `autoCompleteMessages: false`, explicitly settling (`complete`, `abandon`, or `deadLetter`).
- `handleOrderingMessage` checks `processed_messages(message_id, consumer)` (composite PK) and guards per-store writes with `order_dispatches(campaign_id, store_id)` (composite PK, `ON CONFLICT DO NOTHING`), skipping stores already dispatched if a crash occurred mid-batch.
- `replayDeadLetter` claims a dead-letter row with an atomic compare-and-swap (`UPDATE dead_letter_messages SET replayed_at = now() WHERE id = $1 AND replayed_at IS NULL RETURNING *`), rolling back `replayed_at = NULL` only if re-publishing fails.

### 6. First-login identity race (`ON CONFLICT`)

- First-time Entra ID sign-in resolves `entra_oid`, links an unlinked matching email, or runs `INSERT INTO users ... ON CONFLICT (entra_oid) DO NOTHING` (`apps/api/src/auth.ts`). Concurrent first sign-ins resolve cleanly to the same user row; an email already bound to another `entra_oid` (`23505`) returns a bilingual `403`.

### 7. Bounded lock waits (`lock_timeout` & `statement_timeout`)

- Every pooled API/worker connection sets `lock_timeout = 3s` and `statement_timeout = 10s` (`apps/api/src/db.ts`; disabled only for bulk seed/migration scripts).
- Lock timeouts (`55P03`), statement cancellations (`57014`), and deadlocks (`40P01`) map to `503 busy` with `Retry-After: 1` (`apps/api/src/app.ts`) so a spike fails fast without exhausting the connection pool or partially saving state.

## Consequences

- **No long locks:** No lock is held while a person thinks or while the worker talks to Azure Service Bus or an external ordering ERP.
- **Clients must handle `412` and `503`:** The web and iOS apps prompt the user to reload the colleague's version on `412` and safely retry on `503` with the same `If-Match` version.
- **Closed replies beat stale versions:** Reply-window closure is checked before the version check, so a late *and* stale save returns `409` rather than telling the user to reload a closed campaign.
- **Verified under real contention:** Automated tests run against real PostgreSQL with simultaneous `Promise.all` requests across `apps/api/test/concurrency.test.ts` (parallel `If-Match`, confirm vs. reply serialization, last-admin lock), `apps/api/test/outbox.test.ts` (concurrent `SKIP LOCKED`, redelivery idempotency, CAS replay), `apps/api/test/entra.test.ts` (concurrent first sign-in), and `apps/api/test/hardening.test.ts` (`lock_timeout` → `503 busy`).
- **Canonical lock order:** both multi-row `memberships FOR UPDATE` reads take rows `ORDER BY user_id` (`apps/api/src/routes/members.ts`), so two admin changes in one organization cannot deadlock.
- **Measured under load:** `npm run bench -w @yhteispeli/api` repeats these races at deadline scale and checks the database afterwards; see [0008](0008-scale-and-observability.md).
- **Known scale follow-ups:** Add `Idempotency-Key` on `POST /campaigns` to prevent duplicate draft creation on client retries, and pass per-store idempotency keys (`campaignId:storeId`) when wiring a live external ordering ERP.

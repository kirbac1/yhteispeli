# 0002. One integration style per need

- Status: accepted. The transactional outbox, Azure Service Bus relay, idempotent ordering consumer, dead-letter ledger and replay are built (`apps/api/src/messaging.ts`, `apps/api/src/worker.ts`). dbt report models over the app's own tables are built (`analytics/`). The product delta pull and the point-of-sale sales load remain planned.
- Date: 2026-12-03

## Context

The service will exchange data with systems it does not own. They differ in how fresh the data must be, how much there is and what a failure costs. Products still come from the seed script.

## Decision

| Integration | Style | Why |
|---|---|---|
| Product master data → us | Scheduled delta pull over REST into `products` | Products change slowly. A pull is simple to rerun, and campaigns keep working when the source is down. |
| Confirmed campaign → ordering system | Transactional outbox → Azure Service Bus topic → idempotent consumer, with retries, a dead-letter queue and replay | An order must not be lost or placed twice, and the ordering system may be down. |
| A store reading its own data | Synchronous call to our API, answered from our tables | Someone is waiting and the data is ours. |
| Point-of-sale sales → us | Batch files, loaded and then transformed with dbt (ELT), step 3 | Large volumes, used for analysis, not needed to the second. Files can be loaded again. |
| Notifications | A second subscriber on the same topic | The code that confirms a campaign does not change when a listener is added. |

How the ordering path works:

1. Confirming writes the new status and an outbox row in one transaction.
2. The worker publishes outbox rows to the topic and marks them sent.
3. The consumer records what it has handled, so a repeated message has no second effect.
4. Failures are retried. A message that keeps failing goes to the dead-letter queue, and can be replayed after the cause is fixed.

Rejected:

- **Calling the ordering system inside the confirm request.** Confirm would fail whenever ordering is down, and a timeout would leave us not knowing whether an order exists.
- **Publishing after the commit without an outbox.** A crash between the two loses the message.

## Consequences

- Delivery is at least once, so every consumer must be idempotent.
- Consumers must not rely on messages arriving in order.
- The message format becomes a second public contract and needs versioning.
- There is more to operate: a worker, an outbox to clean up, and a dead-letter queue that someone watches.
- Product data and sales results are only as fresh as the last run. The delta pull needs the source to report removed products too.
- A confirmed campaign cannot be cancelled today. Undoing one after it has reached ordering needs its own flow.

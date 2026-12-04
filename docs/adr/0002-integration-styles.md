# 0002. One integration style per need

- Status: accepted. The transactional outbox, Azure Service Bus relay, idempotent ordering consumer, dead-letter ledger and replay are built (`apps/api/src/messaging.ts`, `apps/api/src/worker.ts`). Microsoft Entra ID RS256 JWKS verification is built (`apps/api/src/auth.ts`). dbt reporting models and Snowflake loading are built (`analytics/`). Inbound master-data sync adapters (PIM / Store Registry) and additional topic subscribers (pricing, finance, notifications) remain planned plug-ins behind the seams below.
- Date: 2026-12-04 (originally 2026-12-03, expanded with enterprise boundary details)

## Context

In a real grocery chain, a campaign-planning service never runs alone: it sits between corporate identity, product information management (PIM / GS1 Synkka), store & partner registries, store ordering ERPs, checkout pricing/shelf labels, finance trade-spend settlement, notifications, and the analytics warehouse. Those systems differ sharply in freshness requirements, data volume, ownership, and the cost of failure.

Using one integration style for all of them — for example, calling PIM and the ordering ERP synchronously inside HTTP requests — would turn every upstream maintenance window into a store-floor outage.

## Decision

Match each boundary to the simplest reliable integration style (visualized in [`docs/integrations.svg`](../integrations.svg)):

| Integration | Style | Why & exact seam in Yhteispeli |
| --- | --- | --- |
| **Corporate IAM / Users → us** | Synchronous OIDC RS256 JWKS at sign-in + SCIM / event sync for org lifecycle | Entra ID proves identity (`entraTokens` in `apps/api/src/auth.ts`, immutable `oid`, B2B `#EXT#` safe); day-to-day store/supplier roles stay delegated in `/members` ([0003](0003-authorization-and-roles.md)). SCIM / handover events keep retailer changes and offboarding synced. |
| **Product master (PIM / GS1 Synkka) → us** | Scheduled delta pull via Azure APIM into local `products` table (idempotent `UPSERT` by `gtin`, soft-deactivate) | Products change slowly. Keeping a local read-model means store replies stay fast and online when PIM is down, while real pack sizes and cm dimensions feed exact planograms. |
| **Store & partner registry → us** | Daily delta pull or master-data event feed into `organizations` | Keeps store IDs, regions, openings/closures, and supplier contracts authoritative without inventing parallel IDs. |
| **Confirmed campaign → Ordering ERP** | Transactional outbox → Azure Service Bus topic (`campaign-events`) → idempotent consumer (`OrderClient`) | Orders must never be lost or placed twice, and the ERP may be down for hours. Swap `simulatedOrderClient` for `ErpOrderClient` with deterministic `campaignId:storeId` idempotency keys and optional reverse `order.status.updated.v1` callbacks into `order_dispatches`. |
| **Confirmed campaign → Store Pricing / POS / ESL & Finance Settlement** | Additional independent subscriptions on the **same** Service Bus topic (`campaign-events`) | Adding checkout/shelf-label promo pricing (`promo_price_cents`) or supplier rebate settlement (`support_cents_per_unit`) requires zero changes to `POST /campaigns/:id/confirm`. |
| **Notifications & retailer portals** | Additional topic subscription (`campaign.proposed.v1`, `campaign.confirmed.v1`) + deadline reminder job | Fans out APNs push, Microsoft Teams, or portal alerts asynchronously without slowing writes. |
| **A store reading its own data** | Synchronous call to our API, answered from our tables | Someone is waiting on the store floor and the data is ours. |
| **Planned vs. realized POS sales** | ELT batch from PostgreSQL Read Replica → Snowflake `RAW` → `analytics/` dbt marts joined on `(store_id, gtin, campaign_date)` | High volume, used for ROI and display-lift analysis, isolated completely from OLTP write traffic. |

### Cross-cutting enterprise guardrails

1. **Anti-Corruption Layer (ACL):** External SAP IDocs, GS1 XML, and legacy field names are translated once at adapter boundaries into `@yhteispeli/contracts` schemas (`*.v1`), keeping core domain logic and UIs clean.
2. **Azure APIM + Private Link + Managed Identity:** Outbound calls to internal PIM/ERP APIs flow over private networking through APIM with Entra Managed Identity (OAuth2 / mTLS) — zero static API keys and zero public ERP exposure.
3. **No external calls inside HTTP writes or DB transactions:** Confirm commits `status = 'confirmed'` and `outbox_events` in one local transaction; the worker claims via `FOR UPDATE SKIP LOCKED` and calls Service Bus and `OrderClient` outside the transaction.
4. **Retries, DLQ and safe replay:** Transient failures retry up to 5 times (`max_delivery_count = 5`), then land in `dead_letter_messages` + Service Bus DLQ (`GET /system` reports `degraded`). After recovery, atomic CAS `replayDeadLetter` re-publishes safely while `processed_messages` and `order_dispatches` PKs prevent duplicate orders.

Rejected:

- **Calling the ordering ERP inside the confirm request.** Confirm would fail whenever ordering is down, and a timeout would leave us not knowing whether an order exists.
- **Publishing to Service Bus after commit without an outbox.** A crash between the two loses the message silently.
- **Querying PIM live on every store page load.** Couples store-floor availability and latency directly to an upstream master-data system.

## Consequences

- Delivery is at least once, so every topic subscriber must be idempotent.
- Subscribers must not assume strict global ordering across campaigns.
- Event payloads (`campaign.confirmed.v1`) are public contracts and require explicit versioning.
- There is operational machinery to watch: the outbox worker, outbox lag (`GET /system`), and dead-letter queues ([0008](0008-scale-and-observability.md)).
- Product and store master data are only as fresh as the latest delta sync, and removed products must be soft-deactivated rather than deleted so historical campaigns remain intact.
- A confirmed campaign cannot be cancelled today; undoing one after it has reached ordering needs its own compensating event (`campaign.cancelled.v1`).

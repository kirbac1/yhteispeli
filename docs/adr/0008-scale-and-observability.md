# 0008. Scale, failure modes and observability

- Status: accepted
- Date: 2026-12-04

## Context

At real grocery-chain scale (~1,000 independent stores, tens of thousands of supplier organizations, hundreds of open campaigns), two operational questions decide whether the service can be trusted in production:

1. **Will it hold up during a deadline burst** (hundreds of stores saving replies in the final minutes before `reply_by`, while suppliers confirm campaigns and chain analysts run reports)?
2. **When a dependency degrades or breaks**, does it fail safely without losing or duplicating orders, and can an on-call engineer see the cause within a minute?

This decision sets the capacity envelope, failure-mode contract, SLOs, and observability signals across the API, worker, PostgreSQL, and Azure Service Bus.

## Decision

### 1. Capacity envelope and scaling model

The workload is bursty around reply-by deadlines and campaign confirmations, and read-heavy the rest of the day:

| Dimension | Chain-scale working envelope | How the architecture handles it |
| --- | --- | --- |
| Stores & suppliers | ~1,000 stores, ~39,000 suppliers, hundreds of open campaigns | Lists are searched, filtered, and paged in PostgreSQL ([0007](0007-server-side-lists.md)); `GET /campaigns` never ships unbounded rows. |
| Deadline burst (writes) | 50–150 reply `PUT`s/s in the last 10 minutes before midnight (`Europe/Helsinki`) | Store replies take `FOR SHARE` on the campaign row (parallel across stores, never queuing behind each other) and stay under 15 ms with zero external I/O inside the transaction ([0004](0004-concurrency.md)). |
| Read traffic | 300–500 read req/s across web + iOS | Stateless Fastify API and Next.js replicas scale horizontally in Azure Container Apps on HTTP concurrency (`concurrent_requests = 50`). |
| Database connections | `pg.Pool max = 10` per API/worker replica | Each transaction is bounded by `lock_timeout = 3s` and `statement_timeout = 10s` (`apps/api/src/db.ts`). Beyond 4 replicas, enable Azure PostgreSQL's built-in **PgBouncer** in transaction pooling mode so connection count stays decoupled from replica count. |
| Reporting & analytics | Nightly dbt marts (`analytics/`) and Snowflake sync | Isolated from OLTP write traffic via off-peak batch runs or a PostgreSQL **Read Replica** so reporting scans never cause MVCC bloat or I/O contention during reply bursts. |
| Large-campaign dispatch | Up to 1,000 accepted stores on a single confirm | Decoupled asynchronously via `outbox_events` → Azure Service Bus (`peekLock`). At full chain scale with a slow external ERP, fan out per-store messages (or bounded batches) with deterministic ERP idempotency keys (`campaignId:storeId`) so no batch outlives the 60 s Service Bus lock. |

#### Measured, not estimated

`npm run bench -w @yhteispeli/api` ([`apps/api/bench/deadline-rush.ts`](../../apps/api/bench/deadline-rush.ts)) runs the real API over HTTP against a real PostgreSQL, then checks the database. Run of 2026-12-04: one API process with the production pool and timeouts, PostgreSQL 17 in Docker, Apple M1 Max. The raw numbers are in [`docs/benchmark.json`](../benchmark.json) and on the web app's `/system` page.

| Scenario | Requests | Throughput | p50 | p95 | p99 | Answers |
| --- | --- | --- | --- | --- | --- | --- |
| 1,000 stores reply to one campaign, 100 in flight | 1,000 | 413/s | 162 ms | 198 ms | 269 ms | 200 × 1,000 |
| …while 1,000 stores load their lists | 1,000 | 413/s | 69 ms | 89 ms | 168 ms | 200 × 1,000 |
| 10 campaigns × 100 stores replying while the supplier confirms | 990 | 789/s | 77 ms | 142 ms | 144 ms | 200 × 549, 409 × 441 |
| The 10 confirms | 10 | – | 77 ms | 145 ms | 145 ms | 200 × 10 |
| 200 replies each saved twice at the same instant | 400 | 953/s | 85 ms | 106 ms | 110 ms | 200 × 200, 412 × 200 |

Checks after the run: **0 lost updates** (every 200 reply is in the database with its units), **0 torn totals** (each confirm's outbox order equals the accepted lines at commit), **200 of 200** double saves ended as one 200 and one 412, **0 5xx** and **0 deadlocks**. About 826 requests a second on one process is several times the 50–150 writes a second expected at a chain-wide deadline, before adding a replica. The run fails (exit 1) if any check does not hold, so it can gate a release.

What it does not show: network latency between Azure regions, a managed PostgreSQL's IOPS limits, and cold starts after scale-to-zero. Run it against staging before a launch.

### 2. Failure modes and blast radius

Every failure degrades gracefully without silent data loss or duplicate orders:

| Failure scenario | User impact | Protection & recovery |
| --- | --- | --- |
| **Ordering ERP down (hours)** | None for store replies or supplier confirm (`200 OK`) | Confirm commits `outbox_events`; Service Bus buffers messages, retries 5 times (`max_delivery_count = 5`), then moves to `dead_letter_messages` + Service Bus DLQ. Once the ERP recovers, `replayDeadLetter` atomically claims and re-publishes (`replayed_at IS NULL`); `order_dispatches` PK skips any store already sent. |
| **Azure Service Bus unavailable** | None for API reads/writes or confirm | `outbox_events` holds pending rows in PostgreSQL. The worker releases the 60 s `locked_until` lease on error and retries on subsequent ticks; `GET /system` flips to `degraded` once `oldestPendingSeconds > 60`. |
| **PostgreSQL slow / lock contention** | Contended write fails fast with `503 busy` (`Retry-After: 1`) | `lock_timeout = 3s` and `statement_timeout = 10s` catch Postgres `55P03` / `57014` / `40P01` cleanly (`apps/api/src/app.ts`) so slow locks never exhaust the connection pool. Nothing is partially saved; client retries safely with the same `If-Match` version. |
| **PostgreSQL unreachable** | Writes unavailable; iOS shows cached read-only view with offline banner | `/health` returns `503` on readiness (TCP liveness stays healthy), so Container Apps stops routing traffic without crash-looping containers. |
| **Worker killed mid-batch (`SIGTERM`)** | Brief delay (seconds) in order dispatch | `worker.ts` stops scheduling new ticks, awaits `currentTick`, then closes Service Bus and DB pools cleanly. Any uncompleted `peekLock` message returns to the queue; `processed_messages` + `order_dispatches` prevent duplicate dispatches. |
| **Stale edit by colleague** | Second saver sees `412 Precondition Failed` with reload prompt | `If-Match` / `ETag` optimistic locking protects against silent overwrites; iOS never silently queues offline writes ([0004](0004-concurrency.md)). |

### 3. Observability: traces, health, SLOs and alerts

Observability is built around three concrete layers:

1. **End-to-end distributed tracing (OpenTelemetry + W3C `traceparent`):**
   - `apps/api/src/instrument.ts` initializes `HttpInstrumentation` and `PgInstrumentation` before Fastify or `pg` load, exporting to Azure Application Insights (`APPLICATIONINSIGHTS_CONNECTION_STRING`) or OTLP.
   - The Next.js `/api/*` proxy forwards `traceparent` / `tracestate`; Fastify echoes the active trace ID back in the `x-trace-id` response header (even on errors) so any UI action, support ticket, or `curl` call maps directly to a trace.
   - `enqueueCampaignConfirmed` stores the request's `traceparent` on `outbox_events`, and the worker extracts it when publishing (`servicebus.publish`) and consuming (`ordering.consume`) — connecting browser request → API → SQL TX → Service Bus → ordering dispatch in one waterfall.
2. **Live operational health (`GET /system` & `/health`):**
   - `/health` verifies live database reachability for Container Apps readiness probes.
   - `GET /system` returns aggregate, non-tenant operational status (`ok` / `degraded` / `down`), PostgreSQL ping latency, outbox pending count and oldest lag (`OUTBOX_LAG_LIMIT_SECONDS = 60`), published/dispatched counts, and open dead-letter counts.
3. **Structured request logging:**
   - Fastify logs method, route, status, and duration (never tokens or request bodies), shipped to Log Analytics (`log-yhteispeli`, daily cap + 30-day retention).

#### Target SLOs

| Indicator (SLI) | Production SLO | Alert trigger |
| --- | --- | --- |
| API availability (non-5xx) | 99.9% (30-day rolling) | 5xx (other than 503 busy) above 1% of at least 20 requests in 5 min: `api_errors`, severity 1 |
| API write/read latency | `p95 < 300 ms`, `p99 < 800 ms` | p95 above 300 ms for 15 min (at least 50 requests): `api_latency`, severity 2 |
| Lock / timeout rejections (`503 busy`) | < 0.1% of writes | more than 20 `503` in 5 min: `api_busy`, severity 2 |
| Outbox-to-dispatch lag | `p95 < 15 s` | `GET /system` not `ok` from 2 of 3 regions (it turns `degraded` when `oldestPendingSeconds > 60`): `system`, severity 1 |
| Dead-letter queue | 0 unacknowledged messages | the same `GET /system` check (any dead-lettered outbox row or unreplayed `dead_letter_messages`) |
| Replica health | – | API restarted more than 3 times in 15 min: `api_restarts`, severity 1 |

The alerts are Terraform in [`infra/alerts.tf`](../../infra/alerts.tf). They are off until `alert_email` is set (about 1.5 EUR a month per log rule, plus the availability test), and each alert's description says where to look first.

#### Reference Application Insights KQL queries

**1. End-to-end trace waterfall across API and async worker (paste any `x-trace-id`):**
```kql
union AppRequests, AppDependencies, AppExceptions
| where OperationId == "<x-trace-id>"
| project TimeGenerated, AppRoleName, ItemType = Type, Name, DurationMs, Success, ResultCode
| order by TimeGenerated asc
```

**2. API error rate and p95 latency (5-minute buckets):**
```kql
AppRequests
| where TimeGenerated > ago(1h) and AppRoleName == "yhteispeli-api"
| summarize
    requests = count(),
    errors_5xx = countif(toint(ResultCode) >= 500),
    conflicts_412 = countif(toint(ResultCode) == 412),
    p95_ms = percentile(DurationMs, 95)
  by bin(TimeGenerated, 5m)
| order by TimeGenerated desc
```

**3. Slow SQL queries or lock-wait spikes:**
```kql
AppDependencies
| where TimeGenerated > ago(1h) and DependencyType == "PostgreSQL"
| where DurationMs > 250 or Success == false
| project TimeGenerated, AppRoleName, OperationId, Data, DurationMs, Success, ResultCode
| order by DurationMs desc
```

## Consequences

- **Good:** On-call engineers can trace any user action across synchronous HTTP and asynchronous Service Bus hops using a single `x-trace-id`, and `GET /system` exposes queue lag and DLQ backlog without needing database access.
- **Good:** `lock_timeout` and `statement_timeout` turn worst-case lock pileups into fast, retryable `503` responses instead of cascading pool exhaustion.
- **Costs and limits:**
  - Traces, structured logs, `GET /system` and the Terraform alert rules are in place. Custom OpenTelemetry **metrics** (counters for `412` conflicts, an `outbox_lag_seconds` gauge) are the next step, so lag is graphed and not only probed every 5 minutes.
  - `GET /system` is public because it shows only chain-wide counts. In a real chain deployment it would sit behind the chain office's sign-in or the internal network.
  - The benchmark measures one process on a laptop; the capacity claims above hold for that setup and should be re-measured on staging.
  - Scaling beyond ~4 API/worker replicas requires enabling PgBouncer, adding composite/trigram indexes (`pg_trgm` on `campaigns.title` and `organizations.name`, partial index on `participations(campaign_id) WHERE status = 'accepted'`), and moving `ca-yhteispeli-worker` to a KEDA Service Bus queue-depth scale rule.

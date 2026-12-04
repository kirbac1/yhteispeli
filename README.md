# Yhteispeli

> **Portfolio project. All data is made up. Not affiliated with Kesko.**

Yhteispeli (Finnish for "teamwork") is a service where grocery stores and their suppliers plan joint campaigns. A supplier drafts a campaign (products, promotion price, support per unit, dates) and proposes it to stores. Each store replies by the reply-by day: planned units and a display (shelf, end cap or floor stand), or no. The store sees its display, drawn from the front, fill up while it plans. The supplier then confirms, and the chain office follows the totals. The fictional chain, Ruokapiste, has 300 stores and 40 suppliers.

## Quick start

You need Node.js 24 or newer and Docker.

```bash
npm install
npm run db:up
npm run db:migrate
npm run db:seed
npm run dev
```

Then open http://localhost:3000. The API listens on 127.0.0.1:4000 and PostgreSQL on port 5433. Local settings are in `.env.development`.

`db:seed` deletes the app's data and creates the demo set again. Demo dates count from the day you seed, and the open campaign takes replies for five days after that. Seed again if it has closed.

```bash
npm test
npm run typecheck
```

Tests need the database running (`npm run db:up`). They use their own database, `yhteispeli_test`, and create it if it is missing.

## How to try it

On the landing page, pick a person in one of the three lists (supplier, store, chain office). There are no passwords: this is a local sign-in stub. The seed always creates the same people.

| To see | Sign in as | Organization |
|---|---|---|
| Supplier admin with an open campaign and a draft | Aino Nieminen | Järviseudun Juomat |
| Key account manager | Tiina Hämäläinen | Järviseudun Juomat |
| Supplier viewer (read-only) | Niko Nieminen | Järviseudun Juomat |
| Supplier admin with a confirmed campaign | Niko Laine | Järviseudun Leipomo |
| Retailer (kauppias) | Helmi Hämäläinen | Ruokapiste Helsinki 1 |
| Store manager | Antti Heikkinen | Ruokapiste Helsinki 1 |
| Store staff (read-only) | Niko Nieminen (not the supplier viewer) | Ruokapiste Helsinki 1 |
| Retailer who runs two stores | Mira Mäkelä | Ruokapiste Vantaa 1 and Porvoo 1 |
| Chain office admin | Pekka Mäkelä | Ruokapiste chain office |
| Category manager, limited to drinks | Eero Nieminen | Ruokapiste chain office |

The seed creates three campaigns:

- **Järviseudun Juomat: spring week**, proposed to all stores in Uusimaa and Pirkanmaa. Some have replied, some have not.
- **Järviseudun Leipomo: weekend offer**, confirmed, with stores in Varsinais-Suomi and Pohjois-Pohjanmaa.
- **Järviseudun Juomat: midsummer**, still a draft.

Four things worth trying:

1. **Edit conflict.** Sign in as Helmi Hämäläinen and open "spring week". In a private window, sign in as Antti Heikkinen and open the same campaign. Save a reply as Helmi, then save as Antti. Antti is told that someone else changed the reply and can reload it. (Use a private window: two normal tabs share one sign-in.)
2. **Two stores, one person.** Sign in as Mira Mäkelä and switch organization in the top bar. In a fresh seed, Vantaa 1 declined "spring week" and Porvoo 1 accepted it.
3. **Category scope.** The chain admin sees "spring week" and "weekend offer". The category manager sees only "spring week".
4. **Last admin.** As Helmi Hämäläinen, open **People** and change your own role. It is refused: the store would have no one to manage its people.

## Architecture

Solid lines work today. Dashed lines mark external systems simulated in the demo.

```mermaid
flowchart LR
    B["Browser"] --> W["Next.js web app"]
    W -->|"/api proxy + traceparent"| A["Fastify API"]
    A --> DB[("PostgreSQL 17")]

    E["Microsoft Entra ID<br/>(JWKS verifier)"]
    R["Worker: outbox relay"]
    SB["Azure Service Bus topic"]
    C["Worker: ordering consumer"]
    O["Ordering ERP<br/>(simulated in demo)"]:::planned

    B -.->|"sign in"| E
    A -->|"verify RS256 tokens"| E
    DB -->|"outbox rows (SKIP LOCKED)"| R
    R --> SB
    SB --> C
    C -.-> O
    C -->|"order_dispatches + inbox"| DB

    classDef planned stroke-dasharray: 5 5
```

### Repository layout

```
apps/api/             Fastify 5, TypeScript, Kysely, OpenTelemetry, outbox worker
  migrations/         plain SQL (001_init.sql, 002_outbox_and_entra.sql)
  src/                routes, auth (Entra ID + dev stub), messaging, telemetry, worker, OpenAPI
  test/               Vitest against real PostgreSQL (flows, roles, concurrency, outbox, Entra ID)
apps/web/             Next.js 16, React 19 (SVG display previews, FI/EN i18n)
packages/contracts/   zod schemas (HTTP + versioned events), roles and permissions
analytics/            dbt reporting models (staging views, fact & regional marts, data tests)
infra/                Terraform for Azure Container Apps, PostgreSQL 17, Service Bus, Key Vault, App Insights
ios/                  iPhone app (see ios/DESIGN.md)
docs/adr/             architecture decision records
docker-compose.yml    PostgreSQL 17
```

The browser talks only to the web app, which forwards `/api/*` to the API. The iPhone app is designed to call the API directly.

## API notes

- **OpenAPI 3.1** at `/openapi.json` (locally http://localhost:3000/api/openapi.json). It is built from the same zod schemas the API parses request bodies with, and a test keeps its route list equal to the routes served.
- **Sign-in:** `Authorization: Bearer <token>`. The token only says who you are. Locally it comes from `POST /dev/token`.
- **`X-Organization-Id`:** the organization you act for. You need it only if you belong to several (`GET /me` lists them).
- **`If-Match`:** required when a store saves its reply (`PUT /campaigns/{id}/participations/{storeId}`). Send the reply's `version`. A missing header gives 428 and a stale version 412. A saved reply returns its new version as `ETag`.
- **Errors:** `{ "error", "message", "issues"? }`. The message says what to do next.

## Roles

One role per person per organization. The table follows `roles` in [`packages/contracts/src/index.ts`](packages/contracts/src/index.ts).

| Organization | Role | `campaigns:read` | `campaigns:write` | `replies:write` | `products:read` | `stores:read` | `overview:read` | `members:manage` |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| supplier | Admin (`admin`) | ✓ | ✓ |  | ✓ | ✓ |  | ✓ |
| supplier | Key account manager (`key_account`) | ✓ | ✓ |  | ✓ | ✓ |  |  |
| supplier | Viewer (`viewer`) | ✓ |  |  | ✓ |  |  |  |
| store | Retailer (kauppias) (`retailer`) | ✓ |  | ✓ |  |  |  | ✓ |
| store | Store manager (`manager`) | ✓ |  | ✓ |  |  |  |  |
| store | Staff (`staff`) | ✓ |  |  |  |  |  |  |
| chain | Admin (`admin`) | ✓ |  |  |  | ✓ | ✓ | ✓ |
| chain | Category manager (`category_manager`) | ✓ |  |  |  | ✓ | ✓ |  |

Permissions say what you may do. Scope says what you see:

- A supplier sees its own campaigns.
- A store sees the campaigns it was invited to, and only its own reply and totals. Each store is its own business.
- The chain office sees every campaign that is not a draft.
- A category manager can be limited to campaigns with products in their categories.

## Testing

- Vitest runs against a real PostgreSQL, with no database mocks. Each run builds the schema from the migrations, and each API test starts from fresh data and a fixed date.
- API tests cover the whole flow, who sees what, what each role may do, people management, the reply-by day, stale replies and scoped order dispatches.
- Concurrency tests send simultaneous requests (`Promise.all`) to prove `If-Match` version locking, `FOR UPDATE` confirm vs `FOR SHARE` reply serialization, and the last-admin lock.
- Integration tests cover transactional outbox atomicity, `SKIP LOCKED` concurrent relay, idempotent ordering consumption, retry/dead-lettering and replay.
- Auth tests verify RS256 Microsoft Entra ID JWTs against a JWKS key set, `oid` resolution, first-login email linking, and JIT user provisioning.
- Campaign rules (status changes, dates, Helsinki time) are tested on their own, and a contract test keeps the OpenAPI route list equal to the served routes.
- Not covered yet: the web app has a typecheck and build check only.

## Status and roadmap

| Step | State | Content |
|---|---|---|
| 1. Plan together | Built | Campaigns, store replies, roles and scopes, people management, display previews, audit log, API and concurrency tests |
| 2. Ordering and Azure | Built | Transactional outbox + worker + Azure Service Bus (idempotent consumer, retries, dead-letter and replay), Entra ID JWKS token verifier, OpenTelemetry (Azure Monitor / OTLP + `traceparent` forwarding), Terraform + OIDC GitHub Actions deploy to Azure Container Apps |
| 3. Reporting with dbt | Built | Staging views, `fct_planned_lines`, `rpt_units_by_region`, `rpt_supplier_campaigns`, and business-rule data tests ([analytics/README.md](analytics/README.md)) |
| 4. Campaign assistant | Later | Drafts campaigns for a person to review |

In the public demo (`PUBLIC_DEMO=1`), ordering dispatches go to a deterministic stub, sign-in uses the local picker stub (Entra ID verifier is enabled when `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID` are configured), and the audit log is written but has no screen yet.

## Decisions

- [0001 One API and one worker](docs/adr/0001-modular-monolith.md)
- [0002 Integration styles](docs/adr/0002-integration-styles.md)
- [0003 Authorization and roles](docs/adr/0003-authorization-and-roles.md)
- [0004 Concurrency](docs/adr/0004-concurrency.md)
- [0005 SQL and contracts](docs/adr/0005-sql-and-contracts.md)
- [0006 Azure Container Apps instead of AKS](docs/adr/0006-azure-container-apps.md)
- [0007 Lists are searched, filtered and paged on the server](docs/adr/0007-server-side-lists.md)

Diagrams: [architecture](docs/architecture.svg) and [workflow](docs/workflow.svg). The web app's landing page shows both, with the decisions, under About the project.

# 0005. Plain SQL migrations, Kysely and zod contracts

- Status: accepted
- Date: 2026-12-03

## Context

The schema should be readable by anyone who knows PostgreSQL, and use its features: check constraints, filtered aggregates, row locks. The API, the web app and the API documentation should agree on request and response shapes.

## Decision

- **Migrations are plain SQL files** in `apps/api/migrations`. `migrate.ts` applies each one once, in name order and in its own transaction, and records it in `schema_migrations`.
- **Queries use Kysely**, a typed query builder, and its `sql` template where SQL reads better, as in the campaign totals.
- **The database holds what it can:** foreign keys, and checks on dates, statuses and "accepted needs a display".
- **Shapes are zod schemas** in `packages/contracts`. The API parses request bodies with them, the web app imports their types, and `openapi.ts` generates the OpenAPI 3.1 document from them.
- **A test keeps routes and document in step.** The operations are listed by hand in `openapi.ts`. `contract.test.ts` fails if a served route is not listed, or a listed one is not served.

## Consequences

- There is no ORM and no code generation step. The SQL that runs is easy to follow.
- The table types in `db.ts` are written by hand and can drift from the migrations.
- Statuses, roles and display types are listed twice: in SQL checks and in zod.
- Migrations only go forward. Nothing stops two migration runs at the same time.
- The contract test compares routes, not shapes. An operation pointing at the wrong schema would pass.
- Responses are not validated against the schemas at run time.
- Clients that are not TypeScript cannot import the package and follow the OpenAPI document instead.

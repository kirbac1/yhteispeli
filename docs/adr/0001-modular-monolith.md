# 0001. One API and one worker

- Status: accepted. Both the API (`apps/api/src/server.ts`) and the outbox/ordering worker (`apps/api/src/worker.ts`) exist and share one container image.
- Date: 2026-12-03

## Context

The same campaign rules and permissions are needed by more than a web page:

- the web app
- an iOS app
- the ordering system (step 2)
- a campaign assistant (step 4)

The product is small and the domain is still moving. A status change, its audit log entry and (later) its outgoing message belong in one database transaction.

## Decision

Build a modular monolith:

- **One API** (`apps/api`, Fastify) holds the business rules and is the only way into the database.
- **One worker, later**, from the same codebase and on the same database, for background work such as relaying and consuming messages.
- **A separate API rather than Next.js route handlers**, so that no client gets rules the others lack. The web app has one route handler, which only forwards `/api/*` to the API.
- **Modules by concern** inside the API: `routes/` (campaigns, members, reference data, dev sign-in), `domain.ts` (rules that need no database), `queries.ts`, `auth.ts`, `openapi.ts`.
- **Shared shapes** live in `packages/contracts`.

## Consequences

Good:

- One service to run and debug. Changes that must succeed together share a transaction.
- Permissions are enforced in one place, whoever calls.
- The browser talks only to the web app, so there is no CORS to configure.

Costs:

- Everything is released and scaled together.
- Module boundaries are folders and habit. Nothing enforces them.
- The proxy forwards a fixed list of headers. A new request or response header must be added there.
- The iOS app is designed to call the API directly, so deploying it means giving the API an address the phone can reach.
- The worker will share the schema, so every migration has to suit both processes.

Look at this again if one part needs its own release rhythm, scaling or team.

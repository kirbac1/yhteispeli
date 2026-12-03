# Review checklist

For human reviewers and for the AI review on pull requests (`.github/workflows/code-review.yml`).

Comment on concrete problems: which request or situation goes wrong, and how to fix it. Leave out style preferences and guesses. A broken rule under **Access** or **Safe to publish** blocks the merge.

## Access

Suppliers, stores and the chain office are separate organizations, and each store is its own business. A leak between them is the worst bug this code can have. Background: `docs/adr/0003-authorization-and-roles.md`.

- Every route checks a permission with `requirePermission(user, …)`. Roles and permissions are defined in `packages/contracts`. Hiding a button in the web or iPhone app is not a check.
- A route reads and writes only for the organization the caller acts for: the one in `X-Organization-Id`, available as `user.orgId`. An organization or store id from the path or body is never trusted: compare it with `user.orgId`. Any other id (campaign, product, member) is used only after a query that limits it to what that organization may see.
- `/health`, `/openapi.json` and `/dev/*` are public, and `/me` needs a token but no organization. Any other `public` or `anyOrganization` route needs a reason.
- **A store never sees another store's reply**: not its status, lines, planned units or totals, whether in lists, details, counts, sums or error messages. Every query on `participations` or `participation_lines` that a store user can reach filters by their `store_id`.
- A supplier sees only its own campaigns and products. The chain office never sees drafts.
- **Category scope**: a chain user with `categories` sees only campaigns with a product in them, in lists, details and overview totals. New reads go through `campaignSummaries` / `campaignDetail`, or apply the same filter.
- A campaign the caller may not see answers 404, the same as one that does not exist.
- An organization always keeps at least one person who can manage its people.

## Writes and concurrency

Background: `docs/adr/0004-concurrency.md`.

- Saving a reply requires `If-Match`: 428 without it, 400 if it is not a version, 412 if it is stale. The update matches on the version and increments it, and the new one is returned as `ETag`. A new way to change a reply keeps this.
- Status changes read the campaign `FOR UPDATE` and replies read it `FOR SHARE`, in the transaction that writes. Status and deadline are checked after the lock is taken, not before the transaction.
- Membership changes lock the organization's memberships `FOR UPDATE` before the last-admin check.
- A change and its `audit(…)` row are written in the same transaction.
- Transactions stay short, with no calls to other systems inside them.
- Deadlines compare with `ctx.today()` (the day in Helsinki), not the server clock. Calendar days stay `YYYY-MM-DD` strings and money stays in integer cents.

## Requests and errors

- Request bodies are parsed with the schemas in `@yhteispeli/contracts` before use, and path parameters with zod. No casting `req.body`.
- A change of shape is made in `packages/contracts`, so the API, web app and OpenAPI document agree. The iPhone app keeps its own copy in `ios/Yhteispeli/Models.swift`: change it too.
- Errors use the helpers in `apps/api/src/errors.ts` (or `AppError`) and say what to do next, as in "Pick stores from GET /stores." They reveal no internals and nothing about other organizations.
- The status fits: 400 invalid, 401 not signed in, 403 not allowed, 404 not visible, 409 wrong state, 412 stale version, 428 `If-Match` missing.
- Logs carry no request bodies or tokens.
- Values reach SQL as parameters (Kysely or the `sql` tag), never by building strings or through `sql.raw`.

## Tests and API document

- Every error path the change adds or alters has a test that checks status and message, **against real Postgres** (`useTestApp()` in `apps/api/test`), not a mocked database.
- Every access rule the change touches has a test of who is refused or sees nothing, not only of who succeeds.
- A new or removed route is updated in `apps/api/src/openapi.ts`, and `apps/api/test/contract.test.ts` still passes. It compares routes, not shapes, so check that the operation names the right body and response schemas.
- CI is green: typecheck, tests, web build.

## Database

- A schema change is a new plain SQL file in `apps/api/migrations` (`002_….sql` and onwards). A file that has been applied is never edited, because each name runs once.
- What the database can enforce (foreign keys, checks) is in the migration.
- The hand-written table types in `apps/api/src/db.ts` match, and so do the statuses, roles and display types listed both in SQL checks and in `contracts`.

## Safe to publish

This is a portfolio project that others will read.

- No secrets, tokens or real passwords. `.env.development`, `docker-compose.yml` and the workflows hold only throwaway values for local and CI databases; real values come from the environment or repository secrets.
- Only made-up data: a fictional chain, stores, suppliers, products and people. Emails use `.test`, and GTINs the 200 prefix.
- **No K-group logo or name** in code, comments, images or UI. The one exception is the note that the project is not affiliated with Kesko.
- The dev sign-in lets anyone act as anyone. In production it stays refused unless `PUBLIC_DEMO=1` marks a deliberate demo with made-up data.

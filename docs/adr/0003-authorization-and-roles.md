# 0003. The token proves identity; roles live in our database

- Status: accepted. Both the Microsoft Entra ID RS256 JWKS verifier (`entraTokens`) and the local/demo stub (`devTokens`) are implemented in `apps/api/src/auth.ts`.
- Date: 2026-12-03

## Context

Three kinds of organization use the service: suppliers, stores and the chain office. Suppliers are outside companies, and each store is the retailer's own business. Neither should depend on a central IT team to decide who may do what. One person can work for several organizations, such as a retailer with two stores.

## Decision

- **A token only says who is calling.** A `TokenVerifier` turns it into a user id. A dev stub signs HS256 tokens for local use and the public demo; `entraTokens` verifies Microsoft Entra ID tokens (RS256, keys from JWKS) when `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID` are set. The stub is refused in production unless `PUBLIC_DEMO=1` marks a deliberate demo with made-up data.
- **Memberships are ours.** `memberships` holds one role per person per organization. What each role may do is defined in code (`roles` in `packages/contracts`).
- **The API enforces.** The web app reads permissions from `/me` only to hide what a person cannot do.
- **The caller picks the organization** with `X-Organization-Id`. It can be left out by someone with one membership.
- **Management is delegated.** A supplier's admin, a store's retailer and the chain office admin manage their own people through `/members`.
- **No organization loses its last admin.** A change or removal first locks the organization's memberships (`FOR UPDATE`) and is refused with 409 if no one could manage people afterwards.
- **Category scope.** A category manager can be limited to categories. They see a campaign if any of its products is in one of them.
- **Stores never see other stores' plans.** The stores are separate businesses. A store gets only the campaigns it was invited to, with only its own reply in the lines, counts and totals. A supplier sees its own campaigns and every reply to them; the chain office sees all campaigns that are not drafts.

## Consequences

- A role change applies from the next request, because tokens carry no roles. The web app's menus can lag until the next sign-in.
- Changing identity provider changes the token check and how a token maps to a user, not the permission model.
- Who may do what is our responsibility, in our database, and each request reads it.
- Scoping is done in application queries, not with PostgreSQL row-level security. Every new query has to apply it.
- The database checks role names, but only the API checks that a role fits the kind of organization.
- The last-admin guard is in the `/members` routes, not in the database.
- A person must have a user before they can be added. There is no invitation to accept, and the 404 for an unknown email tells an admin whether an account exists.
- Category scope works per campaign: a limited category manager sees the whole campaign, other categories included.
- A new role or permission needs a code change and, for a role name, a migration.

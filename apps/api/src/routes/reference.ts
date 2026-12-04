import type { FastifyInstance } from 'fastify';
import { campaignListQuery, type Overview } from '@yhteispeli/contracts';
import { permissionsFor, requirePermission } from '../auth';
import { currentIdentity, currentUser, type Context } from '../context';
import { campaignPage, campaignTotals } from '../queries';

export function registerReference(app: FastifyInstance, ctx: Context) {
  app.get('/me', { config: { anyOrganization: true } }, async (req) => {
    const identity = currentIdentity(req);
    return {
      id: identity.id,
      name: identity.name,
      email: identity.email,
      memberships: identity.memberships.map((m) => ({
        organization: { id: m.orgId, kind: m.orgKind, name: m.orgName, region: m.region },
        role: m.role,
        categories: m.categories,
        permissions: permissionsFor(m.orgKind, m.role),
      })),
    };
  });

  app.get('/products', async (req) => {
    const user = currentUser(req);
    requirePermission(user, 'products:read');
    return ctx.db
      .selectFrom('products')
      .select(['id', 'gtin', 'name', 'category', 'list_price_cents as listPriceCents'])
      .where('supplier_id', '=', user.orgId)
      .orderBy('name')
      .execute();
  });

  app.get('/stores', async (req) => {
    requirePermission(currentUser(req), 'stores:read');
    const stores = await ctx.db
      .selectFrom('organizations')
      .select(['id', 'name', 'region'])
      .where('kind', '=', 'store')
      .orderBy('region')
      .orderBy('name')
      .execute();
    return stores.map((s) => ({ ...s, region: s.region ?? '' }));
  });

  app.get('/overview', async (req): Promise<Overview> => {
    const user = currentUser(req);
    requirePermission(user, 'overview:read');
    // Totals cover every campaign; the list is the first page, and GET /campaigns pages on from there.
    const [page, totals, regions] = await Promise.all([
      campaignPage(ctx.db, user, campaignListQuery.parse({ limit: 50 }), ctx.today()),
      campaignTotals(ctx.db, user),
      ctx.db
        .selectFrom('organizations')
        .select('region')
        .distinct()
        .where('kind', '=', 'store')
        .where('region', 'is not', null)
        .orderBy('region')
        .execute(),
    ]);
    return { campaigns: page.items, totals, regions: regions.map((r) => r.region!) };
  });
}

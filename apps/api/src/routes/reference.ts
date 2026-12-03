import type { FastifyInstance } from 'fastify';
import type { Overview } from '@yhteispeli/contracts';
import { permissionsFor, requirePermission } from '../auth';
import { currentIdentity, currentUser, type Context } from '../context';
import { campaignSummaries } from '../queries';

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
    const campaigns = await campaignSummaries(ctx.db, user);
    const totals = { campaigns: campaigns.length, awaiting: 0, accepted: 0, declined: 0, plannedUnits: 0, supportCents: 0 };
    for (const c of campaigns) {
      totals.awaiting += c.replies.awaiting;
      totals.accepted += c.replies.accepted;
      totals.declined += c.replies.declined;
      totals.plannedUnits += c.plannedUnits;
      totals.supportCents += c.supportCents;
    }
    return { campaigns, totals };
  });
}

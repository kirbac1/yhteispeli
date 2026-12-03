// The local sign-in stub: pick any seeded user and get a token for them. Registered only
// when DEV_AUTH=1, which the server refuses in production.
import type { FastifyInstance } from 'fastify';
import { devTokenBody, type DevUsers } from '@yhteispeli/contracts';
import type { Context } from '../context';
import { badRequest } from '../errors';

export function registerDev(app: FastifyInstance, ctx: Context, sign: (userId: string) => Promise<string>) {
  app.get('/dev/users', { config: { public: true } }, async (): Promise<DevUsers> => {
    // One entry per membership: a person who works for two stores appears under both.
    const rows = await ctx.db
      .selectFrom('memberships as m')
      .innerJoin('users as u', 'u.id', 'm.user_id')
      .innerJoin('organizations as o', 'o.id', 'm.organization_id')
      .select(['u.id', 'u.name', 'm.role', 'o.id as orgId', 'o.kind', 'o.name as organization', 'o.region'])
      .execute();
    // Numeric order, so "Espoo 2" comes before "Espoo 10".
    const text = new Intl.Collator('fi', { numeric: true }).compare;
    rows.sort((a, b) => text(a.organization, b.organization) || text(a.role, b.role) || text(a.name, b.name));
    const users: DevUsers = { supplier: [], store: [], chain: [] };
    for (const r of rows) {
      users[r.kind].push({
        userId: r.id,
        userName: r.name,
        organizationId: r.orgId,
        organization: r.organization,
        role: r.role,
        region: r.region,
      });
    }
    return users;
  });

  app.post('/dev/token', { config: { public: true } }, async (req) => {
    const { userId } = devTokenBody.parse(req.body);
    const exists = await ctx.db.selectFrom('users').select('id').where('id', '=', userId).executeTakeFirst();
    if (!exists) throw badRequest('No user with that id. Pick one from GET /dev/users.', 'Tunnisteella ei löydy käyttäjää. Valitse käyttäjä: GET /dev/users.');
    return { token: await sign(userId) };
  });
}

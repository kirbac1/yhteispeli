// The local sign-in stub: pick any seeded user and get a token for them. Registered only
// when DEV_AUTH=1, which the server refuses in production.
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { devTokenBody, devUsersQuery, type DevUsers, type OrgKind, type Role } from '@yhteispeli/contracts';
import type { Context } from '../context';
import { badRequest } from '../errors';

export function registerDev(app: FastifyInstance, ctx: Context, sign: (userId: string) => Promise<string>) {
  app.get('/dev/users', { config: { public: true } }, async (req): Promise<DevUsers> => {
    const { q, limit } = devUsersQuery.parse(req.query);
    const like = q ? `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
    const matches = like
      ? sql`(u.name ilike ${like} or o.name ilike ${like} or o.region ilike ${like})`
      : sql`true`;
    // Names ending in a number sort by that number, so the first page runs Espoo 1, 2, 3 and not 1, 10, 100.
    const byName = sql`regexp_replace(o.name, '\s*\d+$', ''), coalesce((regexp_match(o.name, '(\d+)$'))[1]::int, 0)`;
    // One entry per membership: a person who works for two stores appears under both. With no
    // search, people with several memberships always come along, so the sign-in picks show them.
    const { rows } = await sql<{
      id: string; name: string; role: Role; orgId: string; kind: OrgKind; organization: string; region: string | null; total: number;
    }>`
      select * from (
        select u.id, u.name, m.role, o.id as "orgId", o.kind, o.name as organization, o.region,
               count(*) over (partition by o.kind) as total,
               row_number() over (partition by o.kind order by ${byName}, m.role, u.name) as n
        from memberships m
        join users u on u.id = m.user_id
        join organizations o on o.id = m.organization_id
        where ${matches}
      ) found
      where n <= ${limit}
         or (${like === null} and id in (select user_id from memberships group by user_id having count(*) > 1))
    `.execute(ctx.db);
    // Numeric order, so "Espoo 2" comes before "Espoo 10".
    const text = new Intl.Collator('fi', { numeric: true }).compare;
    rows.sort((a, b) => text(a.organization, b.organization) || text(a.role, b.role) || text(a.name, b.name));
    const users: DevUsers = { supplier: [], store: [], chain: [], matches: { supplier: 0, store: 0, chain: 0 } };
    for (const r of rows) {
      users.matches[r.kind] = r.total;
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

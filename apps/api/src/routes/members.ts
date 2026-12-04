// People and roles in the organization the caller acts for. Each organization's admin
// (a supplier admin, the store's retailer, the chain office admin) manages its own people.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { putMemberBody, roleLabel, roleLabels, roles, type Members, type Role } from '@yhteispeli/contracts';
import { permissionsFor, requirePermission, type CurrentUser } from '../auth';
import { currentUser, type Context } from '../context';
import type { Db } from '../db';
import { badRequest, conflict, notFound } from '../errors';
import { audit } from '../queries';

const memberParams = z.object({ userId: z.uuid() });

const canManage = (user: CurrentUser, role: Role) => permissionsFor(user.orgKind, role).includes('members:manage');

async function categories(db: Db) {
  const rows = await db.selectFrom('products').select('category').distinct().orderBy('category').execute();
  return rows.map((r) => r.category);
}

async function listMembers(db: Db, orgId: string) {
  return db
    .selectFrom('memberships as m')
    .innerJoin('users as u', 'u.id', 'm.user_id')
    .select(['u.id as userId', 'u.name', 'u.email', 'm.role', 'm.categories'])
    .where('m.organization_id', '=', orgId)
    .orderBy('u.name')
    .execute();
}

export function registerMembers(app: FastifyInstance, ctx: Context) {
  app.get('/members', async (req): Promise<Members> => {
    const user = currentUser(req);
    requirePermission(user, 'members:manage');
    return {
      organization: { id: user.orgId, kind: user.orgKind, name: user.orgName, region: user.region },
      members: await listMembers(ctx.db, user.orgId),
      roles: Object.keys(roles[user.orgKind]) as Role[],
      categories: user.orgKind === 'chain' ? await categories(ctx.db) : [],
    };
  });

  // Adds a person by email, or changes their role. In production a person exists once they
  // have signed in with Entra ID; inviting them there comes first.
  app.put('/members', async (req) => {
    const user = currentUser(req);
    requirePermission(user, 'members:manage');
    const body = putMemberBody.parse(req.body);

    if (!roles[user.orgKind][body.role]) {
      const allowed = Object.keys(roles[user.orgKind]).map((r) => roleLabel[r as Role]);
      const allowedFi = Object.keys(roles[user.orgKind]).map((r) => roleLabels.fi[r as Role]);
      throw badRequest(
        `${roleLabel[body.role]} is not a role in a ${user.orgKind} organization. Choose ${allowed.join(', ')}.`,
        `Roolia ${roleLabels.fi[body.role]} ei ole tämän organisaation rooleissa. Valitse: ${allowedFi.join(', ')}.`,
      );
    }
    let limitTo = body.categories ?? null;
    if (limitTo && body.role !== 'category_manager') {
      throw badRequest('Only category managers can be limited to categories.', 'Vain kategoriapäällikön voi rajata kategorioihin.');
    }
    if (limitTo) {
      const known = await categories(ctx.db);
      const unknown = limitTo.filter((c) => !known.includes(c));
      if (unknown.length) {
        throw badRequest(
          `Unknown categories: ${unknown.join(', ')}. Choose from ${known.join(', ')}.`,
          `Tuntemattomat kategoriat: ${unknown.join(', ')}. Valitse näistä: ${known.join(', ')}.`,
        );
      }
    }

    const person = await ctx.db.selectFrom('users').select(['id', 'name', 'email']).where('email', '=', body.email).executeTakeFirst();
    if (!person) {
      throw notFound(
        'No one with that email has signed in yet. Invite them through Entra ID first; they can be added after their first sign-in.',
        'Kukaan tällä sähköpostiosoitteella ei ole vielä kirjautunut. Kutsu henkilö ensin Entra ID:n kautta; hänet voi lisätä ensimmäisen kirjautumisen jälkeen.',
      );
    }

    await ctx.db.transaction().execute(async (trx) => {
      // Locking the organization's memberships makes the last-admin check safe when two
      // admins change roles at the same time.
      const current = await trx
        .selectFrom('memberships')
        .select(['user_id', 'role', 'categories'])
        .where('organization_id', '=', user.orgId)
        // One fixed order, so two of these can never each hold a row the other waits for.
        .orderBy('user_id')
        .forUpdate()
        .execute();
      const existing = current.find((m) => m.user_id === person.id);
      // Leaving categories out keeps a category manager's limit; null lifts it.
      if (body.categories === undefined && existing?.role === body.role) limitTo = existing.categories;
      if (existing && canManage(user, existing.role) && !canManage(user, body.role)) {
        const others = current.filter((m) => m.user_id !== person.id && canManage(user, m.role));
        if (!others.length) {
          throw conflict(
            `${person.name} is the only one who can manage people at ${user.orgName}. Give someone else that role first.`,
            `${person.name} on ainoa, joka voi hallita henkilöitä organisaatiossa ${user.orgName}. Anna rooli ensin jollekulle toiselle.`,
          );
        }
      }
      await trx
        .insertInto('memberships')
        .values({ user_id: person.id, organization_id: user.orgId, role: body.role, categories: limitTo })
        .onConflict((oc) => oc.columns(['user_id', 'organization_id']).doUpdateSet({ role: body.role, categories: limitTo }))
        .execute();
      await audit(trx, user, existing ? 'member_changed' : 'member_added', null, {
        userId: person.id,
        role: body.role,
        categories: limitTo,
        previousRole: existing?.role ?? null,
      });
    });

    return { userId: person.id, name: person.name, email: person.email, role: body.role, categories: limitTo };
  });

  app.delete('/members/:userId', async (req, reply) => {
    const user = currentUser(req);
    requirePermission(user, 'members:manage');
    const { userId } = memberParams.parse(req.params);

    await ctx.db.transaction().execute(async (trx) => {
      const current = await trx
        .selectFrom('memberships')
        .select(['user_id', 'role'])
        .where('organization_id', '=', user.orgId)
        .orderBy('user_id')
        .forUpdate()
        .execute();
      const existing = current.find((m) => m.user_id === userId);
      if (!existing) {
        throw notFound(`That person is not a member of ${user.orgName}.`, `Henkilö ei kuulu organisaatioon ${user.orgName}.`);
      }
      const others = current.filter((m) => m.user_id !== userId && canManage(user, m.role));
      if (canManage(user, existing.role) && !others.length) {
        throw conflict(
          `That would leave no one who can manage people at ${user.orgName}. Give someone else that role first.`,
          `Silloin kukaan ei voisi hallita henkilöitä organisaatiossa ${user.orgName}. Anna rooli ensin jollekulle toiselle.`,
        );
      }
      await trx.deleteFrom('memberships').where('organization_id', '=', user.orgId).where('user_id', '=', userId).execute();
      await audit(trx, user, 'member_removed', null, { userId, role: existing.role });
    });

    return reply.status(204).send();
  });
}

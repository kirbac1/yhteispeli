import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { campaignListQuery, createCampaignBody, proposeBody, replyBody } from '@yhteispeli/contracts';
import { requirePermission } from '../auth';
import { currentUser, type Context } from '../context';
import { checkCampaignDates, replyOpen, transition, type Transition } from '../domain';
import { AppError, badRequest, conflict, finnishDate, forbidden, notFound } from '../errors';
import { enqueueCampaignConfirmed } from '../messaging';
import { audit, campaignDetail, campaignPage, campaignSummary } from '../queries';

const idParams = z.object({ id: z.uuid() });
const replyParams = z.object({ id: z.uuid(), storeId: z.uuid() });

// The reply's version, sent back as If-Match, so a reply someone else at the store saved
// in the meantime is not silently overwritten.
function expectedVersion(req: FastifyRequest): number {
  const header = req.headers['if-match'];
  if (!header) {
    throw new AppError(
      428,
      'precondition_required',
      {
        en: "Send an If-Match header with the reply's current version (its ETag), so a reply someone else changed meanwhile is not overwritten.",
        fi: 'Lähetä If-Match-otsakkeessa vastauksen nykyinen versio (sen ETag), jotta toisen välillä tekemä muutos ei jää alle.',
      },
    );
  }
  const version = Number(header.replace(/^W\//, '').replaceAll('"', ''));
  if (!Number.isInteger(version) || version < 1) {
    throw badRequest('If-Match must be the reply\'s version, for example "3".', 'If-Match-otsakkeen on oltava vastauksen versio, esimerkiksi "3".');
  }
  return version;
}

export function registerCampaigns(app: FastifyInstance, ctx: Context) {
  app.get('/campaigns', async (req, reply) => {
    const user = currentUser(req);
    requirePermission(user, 'campaigns:read');
    const { items, total } = await campaignPage(ctx.db, user, campaignListQuery.parse(req.query), ctx.today());
    reply.header('x-total-count', String(total));
    return items;
  });

  app.get('/campaigns/:id', async (req) => {
    const user = currentUser(req);
    requirePermission(user, 'campaigns:read');
    const { id } = idParams.parse(req.params);
    return campaignDetail(ctx.db, user, id, ctx.today());
  });

  app.post('/campaigns', async (req, reply) => {
    const user = currentUser(req);
    requirePermission(user, 'campaigns:write');
    const body = createCampaignBody.parse(req.body);
    checkCampaignDates(body, ctx.today());

    const productIds = body.products.map((p) => p.productId);
    if (new Set(productIds).size !== productIds.length) {
      throw badRequest('Each product can be in the campaign only once.', 'Kukin tuote voi olla kampanjassa vain kerran.');
    }
    const owned = await ctx.db
      .selectFrom('products')
      .select(['id', 'name', 'list_price_cents'])
      .where('id', 'in', productIds)
      .where('supplier_id', '=', user.orgId)
      .execute();
    if (owned.length !== productIds.length) {
      throw badRequest(
        'Some of the products are not in your catalog. Pick them from GET /products.',
        'Osa tuotteista ei ole tuoteluettelossasi. Valitse tuotteet: GET /products.',
      );
    }
    // A typo such as 19,00 for 0,19 would otherwise multiply every store's support.
    const priceProblems = body.products.flatMap((p) => {
      const product = owned.find((o) => o.id === p.productId)!;
      if (p.promoPriceCents > product.list_price_cents) {
        return [[`${product.name}: the promotion price is above the list price`, `${product.name}: kampanjahinta on listahintaa korkeampi`]];
      }
      if (p.supportCentsPerUnit > p.promoPriceCents) {
        return [[`${product.name}: your support per unit is above the promotion price`, `${product.name}: kappaletuki on kampanjahintaa suurempi`]];
      }
      return [];
    });
    if (priceProblems.length) {
      throw badRequest(
        `Check the prices: ${priceProblems.map(([en]) => en).join('; ')}.`,
        `Tarkista hinnat: ${priceProblems.map(([, fi]) => fi).join('; ')}.`,
      );
    }

    const id = await ctx.db.transaction().execute(async (trx) => {
      const { id } = await trx
        .insertInto('campaigns')
        .values({
          supplier_id: user.orgId,
          title: body.title,
          starts_on: body.startsOn,
          ends_on: body.endsOn,
          reply_by: body.replyBy,
          status: 'draft',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('campaign_products')
        .values(
          body.products.map((p) => ({
            campaign_id: id,
            product_id: p.productId,
            promo_price_cents: p.promoPriceCents,
            support_cents_per_unit: p.supportCentsPerUnit,
          })),
        )
        .execute();
      await audit(trx, user, 'created', id);
      return id;
    });

    reply.status(201).header('location', `/campaigns/${id}`);
    return campaignDetail(ctx.db, user, id, ctx.today());
  });

  // Status changes take a row lock on the campaign (FOR UPDATE). Replies take a shared
  // lock, so stores can reply in parallel but never in the middle of a confirm.
  const changeStatus = (action: Transition) => async (req: FastifyRequest) => {
    const user = currentUser(req);
    requirePermission(user, 'campaigns:write');
    const { id } = idParams.parse(req.params);
    const body = action === 'propose' ? proposeBody.parse(req.body) : null;
    const today = ctx.today();

    await ctx.db.transaction().execute(async (trx) => {
      const campaign = await trx
        .selectFrom('campaigns')
        .select(['status', 'reply_by', 'ends_on'])
        .where('id', '=', id)
        .where('supplier_id', '=', user.orgId)
        .forUpdate()
        .executeTakeFirst();
      if (!campaign) throw notFound('There is no campaign with that id that you can see.', 'Tunnisteella ei löydy kampanjaa, jonka voisit nähdä.');
      const next = transition(campaign.status, action);
      const detail: Record<string, unknown> = {};

      if (body) {
        if (campaign.reply_by < today) {
          throw conflict(
            'The reply-by date has passed. Create a new campaign with new dates.',
            'Vastauspäivä on mennyt. Luo uusi kampanja uusin päivämäärin.',
          );
        }
        const storeIds = [...new Set(body.storeIds)];
        const stores = await trx
          .selectFrom('organizations')
          .select('id')
          .where('id', 'in', storeIds)
          .where('kind', '=', 'store')
          .execute();
        if (stores.length !== storeIds.length) {
          throw badRequest(
            `${storeIds.length - stores.length} of the ids are not stores. Pick stores from GET /stores.`,
            `${storeIds.length - stores.length} tunnisteista ei ole kauppoja. Valitse kaupat: GET /stores.`,
          );
        }
        await trx
          .insertInto('participations')
          .values(storeIds.map((storeId) => ({ campaign_id: id, store_id: storeId, status: 'invited' as const })))
          .execute();
        detail.stores = storeIds.length;
      }

      if (action === 'confirm') {
        if (campaign.ends_on < today) {
          throw conflict('The campaign has already ended, so there is nothing left to confirm.', 'Kampanja on jo päättynyt, joten vahvistettavaa ei ole.');
        }
        // Confirming early is allowed: stores that have not replied are left out.
        const { accepted } = await trx
          .selectFrom('participations')
          .select((eb) => eb.fn.countAll<number>().as('accepted'))
          .where('campaign_id', '=', id)
          .where('status', '=', 'accepted')
          .executeTakeFirstOrThrow();
        if (accepted === 0) {
          throw conflict(
            'No store has accepted yet. Wait for replies, or cancel the campaign.',
            'Yksikään kauppa ei ole vielä lähtenyt mukaan. Odota vastauksia tai peru kampanja.',
          );
        }
        detail.accepted = accepted;
      }

      const updatedAt = new Date();
      await trx.updateTable('campaigns').set({ status: next, updated_at: updatedAt }).where('id', '=', id).execute();
      if (action === 'confirm') {
        await enqueueCampaignConfirmed(trx, { campaignId: id, confirmedBy: user.id, confirmedAt: updatedAt });
      }
      await audit(trx, user, next, id, detail);
    });

    return campaignDetail(ctx.db, user, id, today);
  };

  app.post('/campaigns/:id/propose', changeStatus('propose'));
  app.post('/campaigns/:id/confirm', changeStatus('confirm'));
  app.post('/campaigns/:id/cancel', changeStatus('cancel'));

  app.get('/campaigns/:id/dispatches', async (req) => {
    const user = currentUser(req);
    requirePermission(user, 'campaigns:read');
    const { id } = idParams.parse(req.params);
    const summary = await campaignSummary(ctx.db, user, id);
    if (!summary) throw notFound('There is no campaign with that id that you can see.', 'Tunnisteella ei löydy kampanjaa, jonka voisit nähdä.');

    let query = ctx.db
      .selectFrom('order_dispatches as d')
      .innerJoin('organizations as o', 'o.id', 'd.store_id')
      .select([
        'd.campaign_id as campaignId',
        'd.store_id as storeId',
        'o.name as storeName',
        'o.region',
        'd.message_id as messageId',
        'd.status',
        'd.external_order_ref as externalOrderRef',
        'd.line_count as lineCount',
        'd.planned_units as plannedUnits',
        'd.support_cents as supportCents',
        'd.dispatched_at as dispatchedAt',
      ])
      .where('d.campaign_id', '=', id);
    if (user.orgKind === 'store') {
      query = query.where('d.store_id', '=', user.orgId);
    }

    const rows = await query.orderBy('o.region').orderBy('o.name').execute();
    return rows.map((r) => ({
      ...r,
      region: r.region ?? '',
      dispatchedAt: r.dispatchedAt.toISOString(),
    }));
  });

  app.put('/campaigns/:id/participations/:storeId', async (req, reply) => {
    const user = currentUser(req);
    requirePermission(user, 'replies:write');
    const { id, storeId } = replyParams.parse(req.params);
    if (storeId !== user.orgId) throw forbidden('You can reply only for your own store.', 'Voit vastata vain oman kauppasi puolesta.');
    const expected = expectedVersion(req);
    const body = replyBody.parse(req.body);
    const today = ctx.today();

    const version = await ctx.db.transaction().execute(async (trx) => {
      const campaign = await trx
        .selectFrom('campaigns')
        .select(['status', 'reply_by'])
        .where('id', '=', id)
        .forShare()
        .executeTakeFirst();
      const current = campaign
        ? await trx
            .selectFrom('participations')
            .select('version')
            .where('campaign_id', '=', id)
            .where('store_id', '=', storeId)
            .executeTakeFirst()
        : undefined;
      if (!campaign || !current) {
        throw notFound(
          'There is no campaign with that id that your store is invited to.',
          'Tunnisteella ei löydy kampanjaa, johon kauppasi on kutsuttu.',
        );
      }
      if (!replyOpen(campaign, today)) {
        throw campaign.status === 'proposed'
          ? conflict(`Replies closed on ${campaign.reply_by}.`, `Vastausaika päättyi ${finnishDate(campaign.reply_by)}.`)
          : conflict(
              `The campaign is ${campaign.status}, so replies are closed.`,
              `Kampanjan tila on ${({ draft: 'luonnos', proposed: 'ehdotettu', confirmed: 'vahvistettu', cancelled: 'peruttu' } as const)[campaign.status]}, joten vastaaminen on päättynyt.`,
            );
      }

      if (body.status === 'accepted') {
        const productIds = body.lines.map((l) => l.productId);
        if (new Set(productIds).size !== productIds.length) {
          throw badRequest('Each product can appear only once in your reply.', 'Kukin tuote voi olla vastauksessasi vain kerran.');
        }
        const inCampaign = await trx
          .selectFrom('campaign_products')
          .select('product_id')
          .where('campaign_id', '=', id)
          .where('product_id', 'in', productIds)
          .execute();
        if (inCampaign.length !== productIds.length) {
          throw badRequest('Some of the products in your reply are not in this campaign.', 'Osa vastauksesi tuotteista ei kuulu tähän kampanjaan.');
        }
      }

      const updated = await trx
        .updateTable('participations')
        .set((eb) => ({
          status: body.status,
          display: body.status === 'accepted' ? body.display : null,
          version: eb('version', '+', 1),
          responded_at: new Date(),
          responded_by: user.id,
        }))
        .where('campaign_id', '=', id)
        .where('store_id', '=', storeId)
        .where('version', '=', expected)
        .returning('version')
        .executeTakeFirst();
      if (!updated) {
        // Read again: a reply saved after the read above is what made the update miss.
        const now = await trx
          .selectFrom('participations')
          .select('version')
          .where('campaign_id', '=', id)
          .where('store_id', '=', storeId)
          .executeTakeFirstOrThrow();
        throw new AppError(
          412,
          'version_mismatch',
          {
            en: `Someone else at your store changed this reply (you edited version ${expected}, it is now version ${now.version}). Reload it, check their changes and save again.`,
            fi: `Joku toinen kaupastasi muutti tätä vastausta (muokkasit versiota ${expected}, nyt se on versio ${now.version}). Lataa vastaus uudelleen, tarkista muutokset ja tallenna sitten.`,
          },
        );
      }

      await trx.deleteFrom('participation_lines').where('campaign_id', '=', id).where('store_id', '=', storeId).execute();
      if (body.status === 'accepted') {
        await trx
          .insertInto('participation_lines')
          .values(
            body.lines.map((l) => ({
              campaign_id: id,
              store_id: storeId,
              product_id: l.productId,
              planned_units: l.plannedUnits,
            })),
          )
          .execute();
      }
      await audit(
        trx,
        user,
        body.status,
        id,
        body.status === 'accepted' ? { units: body.lines.reduce((n, l) => n + l.plannedUnits, 0) } : {},
      );
      return updated.version;
    });

    reply.header('etag', `"${version}"`);
    const detail = await campaignDetail(ctx.db, user, id, today);
    return detail.participations[0];
  });
}

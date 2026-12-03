import { sql, type Kysely } from 'kysely';
import type { CampaignDetail, CampaignStatus, CampaignSummary } from '@yhteispeli/contracts';
import type { CurrentUser } from './auth';
import type { Database } from './db';
import { replyOpen } from './domain';
import { notFound } from './errors';

interface SummaryRow {
  id: string;
  title: string;
  status: CampaignStatus;
  starts_on: string;
  ends_on: string;
  reply_by: string;
  supplier_id: string;
  supplier_name: string;
  awaiting: number;
  accepted: number;
  declined: number;
  planned_units: number;
  support_cents: number;
}

// The aggregates read more clearly as SQL with FILTER than as query-builder calls.
// What a caller sees: a supplier its own campaigns, a store the campaigns it was invited
// to (and only its own reply in the counts), the chain office proposed and confirmed ones, and
// a category manager only campaigns with products in their categories.
export async function campaignSummaries(
  db: Kysely<Database>,
  user: CurrentUser,
  campaignId?: string,
): Promise<CampaignSummary[]> {
  const storeOnly = (column: string) =>
    user.orgKind === 'store' ? sql`and ${sql.ref(column)} = ${user.orgId}` : sql``;
  const inCategories = user.categories
    ? sql`and exists (
        select 1 from campaign_products cp join products pr on pr.id = cp.product_id
        where cp.campaign_id = c.id and pr.category = any(${user.categories}::text[]))`
    : sql``;
  const visible =
    user.orgKind === 'supplier'
      ? sql`c.supplier_id = ${user.orgId}`
      : user.orgKind === 'store'
        ? sql`exists (select 1 from participations x where x.campaign_id = c.id and x.store_id = ${user.orgId})`
        : sql`c.status in ('proposed', 'confirmed') ${inCategories}`;

  const { rows } = await sql<SummaryRow>`
    select c.id, c.title, c.status, c.starts_on, c.ends_on, c.reply_by,
           s.id as supplier_id, s.name as supplier_name,
           coalesce(p.awaiting, 0) as awaiting,
           coalesce(p.accepted, 0) as accepted,
           coalesce(p.declined, 0) as declined,
           coalesce(l.units, 0) as planned_units,
           coalesce(l.support, 0) as support_cents
    from campaigns c
    join organizations s on s.id = c.supplier_id
    left join (
      select campaign_id,
             count(*) filter (where status = 'invited') as awaiting,
             count(*) filter (where status = 'accepted') as accepted,
             count(*) filter (where status = 'declined') as declined
      from participations
      where true ${storeOnly('participations.store_id')}
      group by campaign_id
    ) p on p.campaign_id = c.id
    left join (
      select pl.campaign_id,
             sum(pl.planned_units) as units,
             sum(pl.planned_units * cp.support_cents_per_unit) as support
      from participation_lines pl
      join campaign_products cp on cp.campaign_id = pl.campaign_id and cp.product_id = pl.product_id
      where true ${storeOnly('pl.store_id')}
      group by pl.campaign_id
    ) l on l.campaign_id = c.id
    where ${visible} ${campaignId ? sql`and c.id = ${campaignId}` : sql``}
    order by c.starts_on desc, c.title
  `.execute(db);

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    replyBy: r.reply_by,
    supplier: { id: r.supplier_id, name: r.supplier_name },
    replies: { awaiting: r.awaiting, accepted: r.accepted, declined: r.declined },
    plannedUnits: r.planned_units,
    supportCents: r.support_cents,
  }));
}

export async function campaignDetail(
  db: Kysely<Database>,
  user: CurrentUser,
  campaignId: string,
  today: string,
): Promise<CampaignDetail> {
  const [summary] = await campaignSummaries(db, user, campaignId);
  if (!summary) throw notFound('There is no campaign with that id that you can see.', 'Tunnisteella ei löydy kampanjaa, jonka voisit nähdä.');

  const products = await db
    .selectFrom('campaign_products as cp')
    .innerJoin('products as p', 'p.id', 'cp.product_id')
    .select([
      'p.id',
      'p.gtin',
      'p.name',
      'p.category',
      'p.list_price_cents as listPriceCents',
      'cp.promo_price_cents as promoPriceCents',
      'cp.support_cents_per_unit as supportCentsPerUnit',
    ])
    .where('cp.campaign_id', '=', campaignId)
    .orderBy('p.name')
    .execute();

  let participations = db
    .selectFrom('participations as p')
    .innerJoin('organizations as o', 'o.id', 'p.store_id')
    .select(['p.store_id', 'o.name', 'o.region', 'p.status', 'p.display', 'p.version', 'p.responded_at'])
    .where('p.campaign_id', '=', campaignId);
  let lines = db
    .selectFrom('participation_lines')
    .select(['store_id', 'product_id', 'planned_units'])
    .where('campaign_id', '=', campaignId);
  if (user.orgKind === 'store') {
    participations = participations.where('p.store_id', '=', user.orgId);
    lines = lines.where('store_id', '=', user.orgId);
  }

  const linesByStore = new Map<string, { productId: string; plannedUnits: number }[]>();
  for (const l of await lines.execute()) {
    const list = linesByStore.get(l.store_id) ?? [];
    list.push({ productId: l.product_id, plannedUnits: l.planned_units });
    linesByStore.set(l.store_id, list);
  }

  return {
    ...summary,
    replyOpen: replyOpen({ status: summary.status, reply_by: summary.replyBy }, today),
    products,
    participations: (await participations.orderBy('o.region').orderBy('o.name').execute()).map((p) => ({
      storeId: p.store_id,
      storeName: p.name,
      region: p.region ?? '',
      status: p.status,
      display: p.display,
      version: p.version,
      respondedAt: p.responded_at?.toISOString() ?? null,
      lines: linesByStore.get(p.store_id) ?? [],
    })),
  };
}

export async function audit(
  db: Kysely<Database>,
  user: CurrentUser,
  action: string,
  campaignId: string | null,
  detail: Record<string, unknown> = {},
) {
  await db
    .insertInto('audit_log')
    .values({ user_id: user.id, action, organization_id: user.orgId, campaign_id: campaignId, detail })
    .execute();
}

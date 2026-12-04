import { sql, type Kysely, type RawBuilder } from 'kysely';
import type { z } from 'zod';
import type { campaignListQuery, CampaignDetail, CampaignStatus, CampaignSummary, Overview, StoreStats } from '@yhteispeli/contracts';
import { addDays } from './domain';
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
  product_count: number;
  categories: string[];
  max_support_cents_per_unit: number;
  regions: string[];
  reach_stores: number;
  reach_joined: number;
}

type ListQuery = z.output<typeof campaignListQuery>;

// What a caller sees: a supplier its own campaigns, a store the campaigns it was invited
// to (and only its own reply in the counts), the chain office proposed and confirmed ones, and
// a category manager only campaigns with products in their categories.
function visibleTo(user: CurrentUser) {
  const inCategories = user.categories
    ? sql`and exists (
        select 1 from campaign_products cp join products pr on pr.id = cp.product_id
        where cp.campaign_id = c.id and pr.category = any(${user.categories}::text[]))`
    : sql``;
  return user.orgKind === 'supplier'
    ? sql`c.supplier_id = ${user.orgId}`
    : user.orgKind === 'store'
      ? sql`exists (select 1 from participations x where x.campaign_id = c.id and x.store_id = ${user.orgId})`
      : sql`c.status in ('proposed', 'confirmed') ${inCategories}`;
}

function listFilters(user: CurrentUser, query: ListQuery, today: string) {
  const parts = [];
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    parts.push(sql`and (c.title ilike ${like} or s.name ilike ${like})`);
  }
  if (query.category) {
    parts.push(sql`and exists (
      select 1 from campaign_products cp join products pr on pr.id = cp.product_id
      where cp.campaign_id = c.id and pr.category = ${query.category})`);
  }
  if (query.region) {
    parts.push(sql`and exists (
      select 1 from participations x join organizations so on so.id = x.store_id
      where x.campaign_id = c.id and so.region = ${query.region})`);
  }
  const open = sql`(c.status = 'proposed' and c.reply_by >= ${today})`;
  const mine = user.orgKind === 'store' ? sql`and x.store_id = ${user.orgId}` : sql``;
  if (query.state === 'open') parts.push(sql`and ${open}`);
  if (query.state === 'awaiting') {
    parts.push(sql`and ${open} and exists (
      select 1 from participations x where x.campaign_id = c.id and x.status = 'invited' ${mine})`);
  }
  if (query.state === 'replied') {
    parts.push(sql`and ${open} and exists (
      select 1 from participations x where x.campaign_id = c.id and x.status <> 'invited' ${mine})`);
  }
  if (query.state === 'joined') {
    parts.push(sql`and exists (
      select 1 from participations x where x.campaign_id = c.id and x.status = 'accepted' ${mine})`);
  }
  if (query.state === 'closed') {
    parts.push(sql`and (c.status in ('confirmed', 'cancelled') or (c.status = 'proposed' and c.reply_by < ${today}))`);
  }
  return parts.length ? sql.join(parts, sql` `) : sql``;
}

const orderBy = {
  newest: sql`c.starts_on desc, c.title, c.id`,
  replyBy: sql`c.reply_by, c.title, c.id`,
  popular: sql`coalesce(pj.joined, 0) desc, c.reply_by, c.title, c.id`,
};
// Joined stores per campaign, counted once for the whole list; only "most popular" needs it.
const joinedStores = sql`
  left join (
    select campaign_id, count(*) as joined from participations where status = 'accepted' group by campaign_id
  ) pj on pj.campaign_id = c.id`;

// One page of the campaigns a caller sees, searched, filtered and sorted, with the total.
export async function campaignPage(
  db: Kysely<Database>,
  user: CurrentUser,
  query: ListQuery,
  today: string,
): Promise<{ items: CampaignSummary[]; total: number }> {
  const where = sql`${visibleTo(user)} ${listFilters(user, query, today)}`;
  const order = orderBy[query.sort];
  const [items, count] = await Promise.all([
    summaries(db, user, sql`
      select c.id, row_number() over (order by ${order}) as ord
      from campaigns c join organizations s on s.id = c.supplier_id
      ${query.sort === 'popular' ? joinedStores : sql``}
      where ${where}
      order by ${order}
      limit ${query.limit} offset ${query.offset}`),
    sql<{ total: number }>`
      select count(*) as total
      from campaigns c join organizations s on s.id = c.supplier_id
      where ${where}`.execute(db),
  ]);
  return { items, total: count.rows[0]?.total ?? 0 };
}

export async function campaignSummary(db: Kysely<Database>, user: CurrentUser, campaignId: string) {
  const [summary] = await summaries(db, user, sql`
    select c.id, 1 as ord from campaigns c where ${visibleTo(user)} and c.id = ${campaignId}`);
  return summary;
}

// Totals over every campaign the caller sees, for the chain office's overview.
export async function campaignTotals(db: Kysely<Database>, user: CurrentUser) {
  const { rows } = await sql<Overview['totals']>`
    with seen as (select c.id from campaigns c where ${visibleTo(user)}),
    replies as (
      select count(*) filter (where status = 'invited') as awaiting,
             count(*) filter (where status = 'accepted') as accepted,
             count(*) filter (where status = 'declined') as declined
      from participations where campaign_id in (select id from seen)
    ),
    plans as (
      select coalesce(sum(pl.planned_units), 0) as planned_units,
             coalesce(sum(pl.planned_units * cp.support_cents_per_unit), 0) as support_cents
      from participation_lines pl
      join campaign_products cp on cp.campaign_id = pl.campaign_id and cp.product_id = pl.product_id
      where pl.campaign_id in (select id from seen)
    )
    select (select count(*) from seen) as campaigns, replies.awaiting, replies.accepted, replies.declined,
           plans.planned_units as "plannedUnits", plans.support_cents as "supportCents"
    from replies, plans`.execute(db);
  return rows[0]!;
}

// The page is picked first (filters, order, limit); counts, offer and reach are then worked out
// only for the campaigns on it, so a page costs the same however many campaigns there are.
// The aggregates read more clearly as SQL with FILTER than as query-builder calls.
async function summaries(db: Kysely<Database>, user: CurrentUser, page: RawBuilder<unknown>): Promise<CampaignSummary[]> {
  const storeOnly = (column: string) =>
    user.orgKind === 'store' ? sql`and ${sql.ref(column)} = ${user.orgId}` : sql``;
  const { rows } = await sql<SummaryRow>`
    with page as (${page})
    select c.id, c.title, c.status, c.starts_on, c.ends_on, c.reply_by,
           s.id as supplier_id, s.name as supplier_name,
           coalesce(p.awaiting, 0) as awaiting,
           coalesce(p.accepted, 0) as accepted,
           coalesce(p.declined, 0) as declined,
           coalesce(l.units, 0) as planned_units,
           coalesce(l.support, 0) as support_cents,
           coalesce(off.product_count, 0) as product_count,
           coalesce(off.categories, '{}') as categories,
           coalesce(off.max_support, 0) as max_support_cents_per_unit,
           coalesce(r.regions, '{}') as regions,
           coalesce(r.stores, 0) as reach_stores,
           coalesce(r.joined, 0) as reach_joined
    from page
    join campaigns c on c.id = page.id
    join organizations s on s.id = c.supplier_id
    left join (
      select campaign_id,
             count(*) filter (where status = 'invited') as awaiting,
             count(*) filter (where status = 'accepted') as accepted,
             count(*) filter (where status = 'declined') as declined
      from participations
      where campaign_id in (select id from page) ${storeOnly('participations.store_id')}
      group by campaign_id
    ) p on p.campaign_id = c.id
    left join (
      select pl.campaign_id,
             sum(pl.planned_units) as units,
             sum(pl.planned_units * cp.support_cents_per_unit) as support
      from participation_lines pl
      join campaign_products cp on cp.campaign_id = pl.campaign_id and cp.product_id = pl.product_id
      where pl.campaign_id in (select id from page) ${storeOnly('pl.store_id')}
      group by pl.campaign_id
    ) l on l.campaign_id = c.id
    left join (
      select cp.campaign_id,
             count(*) as product_count,
             array_agg(distinct pr.category order by pr.category) as categories,
             max(cp.support_cents_per_unit) as max_support
      from campaign_products cp
      join products pr on pr.id = cp.product_id
      where cp.campaign_id in (select id from page)
      group by cp.campaign_id
    ) off on off.campaign_id = c.id
    left join (
      select x.campaign_id,
             count(*) as stores,
             count(*) filter (where x.status = 'accepted') as joined,
             array_agg(distinct so.region order by so.region) filter (where so.region is not null) as regions
      from participations x
      join organizations so on so.id = x.store_id
      where x.campaign_id in (select id from page)
      group by x.campaign_id
    ) r on r.campaign_id = c.id
    order by page.ord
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
    offer: {
      productCount: r.product_count,
      categories: r.categories,
      maxSupportCentsPerUnit: r.max_support_cents_per_unit,
    },
    reach: { regions: r.regions, stores: r.reach_stores, joined: r.reach_joined },
  }));
}

export async function campaignDetail(
  db: Kysely<Database>,
  user: CurrentUser,
  campaignId: string,
  today: string,
): Promise<CampaignDetail> {
  const summary = await campaignSummary(db, user, campaignId);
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

// A store's reply record. One row per invitation (not per campaign line), newest reply-by first,
// so the streak is counted in JavaScript where it reads plainly.
export async function storeStats(db: Kysely<Database>, storeId: string, today: string): Promise<StoreStats> {
  const { rows } = await sql<{ reply_by: string; status: string; campaign_status: string; early: boolean }>`
    select c.reply_by, x.status, c.status as campaign_status,
           coalesce((x.responded_at at time zone 'Europe/Helsinki')::date <= c.reply_by - 2, false) as early
    from participations x
    join campaigns c on c.id = x.campaign_id
    where x.store_id = ${storeId}
    order by c.reply_by desc, c.id`.execute(db);
  const support = await sql<{ cents: number | null }>`
    select sum(pl.planned_units * cp.support_cents_per_unit) as cents
    from participation_lines pl
    join participations x on x.campaign_id = pl.campaign_id and x.store_id = pl.store_id
    join campaigns c on c.id = pl.campaign_id
    join campaign_products cp on cp.campaign_id = pl.campaign_id and cp.product_id = pl.product_id
    where pl.store_id = ${storeId} and x.status = 'accepted' and c.status <> 'cancelled'`.execute(db);

  const week = addDays(today, 6);
  const isOpen = (r: (typeof rows)[number]) => r.campaign_status === 'proposed' && r.reply_by >= today;
  let replied = 0, early = 0, missed = 0, awaiting = 0, dueThisWeek = 0;
  // Decided: replied, or closed without a reply. Open invitations not yet replied to neither keep nor break a streak.
  const decided: boolean[] = [];
  for (const r of rows) {
    const answered = r.status !== 'invited';
    if (answered) {
      replied++;
      if (r.early) early++;
      decided.push(true);
    } else if (isOpen(r)) {
      awaiting++;
      if (r.reply_by <= week) dueThisWeek++;
    } else {
      missed++;
      decided.push(false);
    }
  }
  let streak = 0;
  while (streak < decided.length && decided[streak]) streak++;
  let bestStreak = 0, run = 0;
  for (const d of decided) {
    run = d ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
  }
  return {
    replied, early, missed, streak, bestStreak, awaiting, dueThisWeek,
    supportCents: Number(support.rows[0]?.cents ?? 0),
  };
}

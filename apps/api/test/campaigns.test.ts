import { describe, expect, it } from 'vitest';
import type { Actor } from '../src/seed';
import { day, useTestApp } from './helpers';

const t = useTestApp();

const supplier = () => t.data.suppliers[0]!;
const otherSupplier = () => t.data.suppliers[1]!;
const store = (i: number) => t.data.stores[i]!;

async function createCampaign(overrides: Record<string, unknown> = {}) {
  const res = await t.as(supplier(), 'POST', '/campaigns', {
    title: 'Spring dairy week',
    replyBy: day(5),
    startsOn: day(10),
    endsOn: day(16),
    products: supplier().productIds.slice(0, 2).map((productId) => ({ productId, promoPriceCents: 90, supportCentsPerUnit: 30 })),
    ...overrides,
  });
  return res;
}

async function proposedCampaign(storeCount = 3) {
  const created = await createCampaign();
  const id = created.body.id as string;
  const res = await t.as(supplier(), 'POST', `/campaigns/${id}/propose`, {
    storeIds: t.data.stores.slice(0, storeCount).map((s) => s.orgId),
  });
  expect(res.status).toBe(200);
  return id;
}

function acceptBody(units = [24, 12]) {
  return {
    status: 'accepted',
    display: 'end_cap',
    lines: supplier().productIds.slice(0, units.length).map((productId, i) => ({ productId, plannedUnits: units[i] })),
  };
}

const reply = (storeIndex: number, campaignId: string, body: unknown, version = '1', actor?: Actor) =>
  t.as(actor ?? store(storeIndex), 'PUT', `/campaigns/${campaignId}/participations/${store(storeIndex).orgId}`, body, {
    'if-match': `"${version}"`,
  });

async function invite(title: string, replyIn: number, storeIndexes: number[], by = supplier()) {
  const created = await t.as(by, 'POST', '/campaigns', {
    title,
    replyBy: day(replyIn),
    startsOn: day(replyIn + 5),
    endsOn: day(replyIn + 10),
    products: by.productIds.slice(0, 1).map((productId) => ({ productId, promoPriceCents: 90, supportCentsPerUnit: 30 })),
  });
  const id = created.body.id as string;
  const res = await t.as(by, 'POST', `/campaigns/${id}/propose`, { storeIds: storeIndexes.map((i) => store(i).orgId) });
  expect(res.status).toBe(200);
  return id;
}

describe('the whole flow', () => {
  it('goes from draft to confirmed and adds up for the chain office', async () => {
    const created = await createCampaign();
    expect(created.status).toBe(201);
    expect(created.headers.location).toBe(`/campaigns/${created.body.id}`);
    expect(created.body).toMatchObject({ status: 'draft', products: [{}, {}], participations: [] });

    const id = created.body.id;
    const proposed = await t.as(supplier(), 'POST', `/campaigns/${id}/propose`, {
      storeIds: [store(0).orgId, store(1).orgId, store(2).orgId],
    });
    expect(proposed.body).toMatchObject({ status: 'proposed', replyOpen: true, replies: { awaiting: 3, accepted: 0, declined: 0 } });

    const accepted = await reply(0, id, acceptBody([24, 12]));
    expect(accepted.status).toBe(200);
    expect(accepted.headers.etag).toBe('"2"');
    expect(accepted.body).toMatchObject({ status: 'accepted', display: 'end_cap', version: 2 });
    expect((await reply(1, id, { status: 'declined' })).status).toBe(200);

    const confirmed = await t.as(supplier(), 'POST', `/campaigns/${id}/confirm`);
    expect(confirmed.body).toMatchObject({
      status: 'confirmed',
      replyOpen: false,
      replies: { awaiting: 1, accepted: 1, declined: 1 },
      plannedUnits: 36,
      supportCents: 36 * 30,
    });

    const overview = await t.as(t.data.chain, 'GET', '/overview');
    expect(overview.body.totals).toEqual({ campaigns: 1, awaiting: 1, accepted: 1, declined: 1, plannedUnits: 36, supportCents: 1080 });
    // The region filter offers each region that has a store, once and in order.
    const stores = await t.db.selectFrom('organizations').select('region').where('kind', '=', 'store').execute();
    expect(overview.body.regions).toEqual([...new Set(stores.map((s) => s.region))].sort());
    expect(overview.body.regions.length).toBeGreaterThan(0);

    const log = await t.db.selectFrom('audit_log').select('action').where('campaign_id', '=', id).orderBy('id').execute();
    expect(log.map((l) => l.action)).toEqual(['created', 'proposed', 'accepted', 'declined', 'confirmed']);
  });

  it('lets a store change its mind until replies close, replacing its lines', async () => {
    const id = await proposedCampaign();
    await reply(0, id, acceptBody([24, 12]));
    const changed = await reply(0, id, acceptBody([48]), '2');
    expect(changed.body).toMatchObject({ version: 3, lines: [{ plannedUnits: 48 }] });
    const declined = await reply(0, id, { status: 'declined' }, '3');
    expect(declined.body).toMatchObject({ status: 'declined', display: null, lines: [] });
  });
});

describe('long lists', () => {
  const list = (query: string) => t.as(store(0), 'GET', `/campaigns?${query}`);
  const titles = (res: { body: { title: string }[] }) => res.body.map((c) => c.title);

  it('pages a store\'s list soonest reply first and gives the total', async () => {
    await invite('Later', 9, [0]);
    await invite('Soonest', 2, [0]);
    await invite('Middle', 5, [0]);

    const first = await list('sort=replyBy&limit=2');
    expect(titles(first)).toEqual(['Soonest', 'Middle']);
    expect(first.headers['x-total-count']).toBe('3');
    const rest = await list('sort=replyBy&limit=2&offset=2');
    expect(titles(rest)).toEqual(['Later']);
    expect(rest.headers['x-total-count']).toBe('3');
  });

  it('searches titles and supplier names, and filters by category and reply', async () => {
    const dairy = await invite('Cheese days', 4, [0]);
    await invite('Bread week', 6, [0], otherSupplier());

    expect(titles(await list('q=chee'))).toEqual(['Cheese days']);
    expect(titles(await list(`q=${encodeURIComponent(otherSupplier().name.slice(0, 6))}`))).toEqual(['Bread week']);
    // A % in the search is a character, not a wildcard.
    expect(titles(await list('q=%25'))).toEqual([]);
    expect(titles(await list(`category=${supplier().category}`))).toEqual(['Cheese days']);

    await reply(0, dairy, acceptBody([24]));
    expect(titles(await list('state=awaiting'))).toEqual(['Bread week']);
    expect(titles(await list('state=replied'))).toEqual(['Cheese days']);
    expect(titles(await list('state=closed'))).toEqual([]);
    expect(titles(await list('state=joined'))).toEqual(['Cheese days']);
    // Another store's yes is not this store's: joined is about the caller's own reply.
    const bread = (await list('q=bread')).body[0].id;
    await reply(1, bread, { status: 'declined' });
    expect(titles(await list('state=joined'))).toEqual(['Cheese days']);
  });

  it('ranks by how many stores joined and filters by region, never naming the other stores', async () => {
    const popular = await invite('Popular', 6, [0, 1, 2]);
    await invite('Quiet', 3, [0, 1]);
    await reply(1, popular, acceptBody([12]));
    await reply(2, popular, acceptBody([12]));

    const ranked = await list('sort=popular');
    expect(titles(ranked)).toEqual(['Popular', 'Quiet']);
    expect(ranked.body[0]).toMatchObject({
      reach: { stores: 3, joined: 2, regions: [store(0).region] },
      replies: { awaiting: 1, accepted: 0, declined: 0 },
      plannedUnits: 0,
    });
    expect(JSON.stringify(ranked.body)).not.toContain(store(1).orgId);

    expect(titles(await list(`region=${encodeURIComponent(store(0).region)}&sort=replyBy`))).toEqual(['Quiet', 'Popular']);
    expect(titles(await list('region=Lappi'))).toEqual([]);
  });

  it('refuses a page size it will not serve', async () => {
    expect((await list('limit=0')).status).toBe(400);
    expect((await list('limit=201')).status).toBe(400);
    expect((await list('sort=cheapest')).status).toBe(400);
  });
});

describe('who sees what', () => {
  it('shows a store only the campaigns it is invited to, and only its own reply', async () => {
    const id = await proposedCampaign(2);
    await createCampaign({ title: 'Still a draft' });
    await reply(1, id, acceptBody([100, 100]));

    const list = await t.as(store(0), 'GET', '/campaigns');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id, replies: { awaiting: 1, accepted: 0, declined: 0 }, plannedUnits: 0 });

    const detail = await t.as(store(0), 'GET', `/campaigns/${id}`);
    expect(detail.body.participations).toHaveLength(1);
    expect(detail.body.participations[0].storeId).toBe(store(0).orgId);

    expect((await t.as(store(3), 'GET', '/campaigns')).body).toEqual([]);
    expect((await t.as(store(3), 'GET', `/campaigns/${id}`)).status).toBe(404);
  });

  it('shows a store what a campaign offers before it replies', async () => {
    const [a, b] = supplier().productIds;
    const created = await createCampaign({
      products: [
        { productId: a, promoPriceCents: 90, supportCentsPerUnit: 30 },
        { productId: b, promoPriceCents: 120, supportCentsPerUnit: 45 },
      ],
    });
    const id = created.body.id as string;
    await t.as(supplier(), 'POST', `/campaigns/${id}/propose`, { storeIds: [store(0).orgId] });

    const [row] = (await t.as(store(0), 'GET', '/campaigns')).body;
    expect(row).toMatchObject({
      id,
      plannedUnits: 0,
      offer: { productCount: 2, categories: [supplier().category], maxSupportCentsPerUnit: 45 },
    });
  });

  it("hides one supplier's campaigns from another, and drafts from the chain office", async () => {
    const created = await createCampaign();
    expect((await t.as(otherSupplier(), 'GET', `/campaigns/${created.body.id}`)).status).toBe(404);
    expect((await t.as(t.data.chain, 'GET', '/campaigns')).body).toEqual([]);
  });

  it('leaves cancelled campaigns out of the chain overview and its totals', async () => {
    const id = await proposedCampaign();
    expect((await reply(0, id, acceptBody([24, 12]))).status).toBe(200);
    expect((await t.as(t.data.chain, 'GET', '/overview')).body.totals.plannedUnits).toBe(36);
    await t.as(supplier(), 'POST', `/campaigns/${id}/cancel`);
    const after = await t.as(t.data.chain, 'GET', '/overview');
    expect(after.body.campaigns).toEqual([]);
    expect(after.body.totals.plannedUnits).toBe(0);
  });

  it.each([
    ['a store creating a campaign', () => t.as(store(0), 'POST', '/campaigns', {})],
    ['a store listing products', () => t.as(store(0), 'GET', '/products')],
    ['a store listing stores', () => t.as(store(0), 'GET', '/stores')],
    ['a supplier reading the overview', () => t.as(supplier(), 'GET', '/overview')],
  ])('refuses %s with 403', async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/^As .* at .* you cannot /);
  });

  it('refuses a supplier replying, and a store replying for another store', async () => {
    const id = await proposedCampaign();
    const bySupplier = await t.as(supplier(), 'PUT', `/campaigns/${id}/participations/${store(0).orgId}`, acceptBody(), { 'if-match': '"1"' });
    expect(bySupplier.status).toBe(403);
    const forOther = await t.as(store(1), 'PUT', `/campaigns/${id}/participations/${store(0).orgId}`, acceptBody(), { 'if-match': '"1"' });
    expect(forOther.status).toBe(403);
    expect(forOther.body.message).toBe('You can reply only for your own store.');
  });

  it("refuses to change another supplier's campaign", async () => {
    const created = await createCampaign();
    const res = await t.as(otherSupplier(), 'POST', `/campaigns/${created.body.id}/cancel`);
    expect(res.status).toBe(404);
  });
});

describe('sign-in', () => {
  it('asks for a token when there is none', async () => {
    const res = await t.as(null, 'GET', '/campaigns');
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/Authorization: Bearer/);
  });

  it('refuses a token that was not signed by us', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Bearer not.a.token' } });
    expect(res.statusCode).toBe(401);
    expect(res.json().message).toMatch(/invalid or has expired/);
  });

  it('issues a dev token for a seeded user, and rejects unknown users', async () => {
    const issued = await t.as(null, 'POST', '/dev/token', { userId: store(0).userId });
    const me = await t.app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${issued.body.token}` } });
    expect(me.json()).toMatchObject({ memberships: [{ organization: { kind: 'store', name: store(0).name }, role: 'retailer' }] });
    const unknown = await t.as(null, 'POST', '/dev/token', { userId: '00000000-0000-4000-8000-000000000000' });
    expect(unknown.status).toBe(400);
  });

  it('does not ask for a token on unknown paths', async () => {
    const res = await t.as(null, 'GET', '/nope');
    expect(res.status).toBe(404);
  });
});

describe('creating campaigns', () => {
  it('reports every invalid field', async () => {
    const res = await t.as(supplier(), 'POST', '/campaigns', { title: 'x', products: [] });
    expect(res.status).toBe(400);
    expect(res.body.issues.map((i: { path: string }) => i.path)).toEqual(
      expect.arrayContaining(['title', 'startsOn', 'endsOn', 'replyBy', 'products']),
    );
  });

  it('refuses bad dates', async () => {
    const res = await createCampaign({ replyBy: day(-1), startsOn: day(10), endsOn: day(9) });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/end date is before the start date; the reply-by date has already passed/);
  });

  it("refuses another supplier's products and duplicates", async () => {
    const foreign = await createCampaign({
      products: [{ productId: otherSupplier().productIds[0], promoPriceCents: 90, supportCentsPerUnit: 0 }],
    });
    expect(foreign.status).toBe(400);
    expect(foreign.body.message).toMatch(/not in your catalog/);
    const productId = supplier().productIds[0];
    const twice = await createCampaign({
      products: [productId, productId].map((id) => ({ productId: id, promoPriceCents: 90, supportCentsPerUnit: 0 })),
    });
    expect(twice.body.message).toMatch(/only once/);
  });

  it('refuses a promotion above the list price, and support above the promotion price', async () => {
    const productId = supplier().productIds[0];
    const above = await createCampaign({ products: [{ productId, promoPriceCents: 100_000, supportCentsPerUnit: 0 }] });
    expect(above.status).toBe(400);
    expect(above.body.message).toMatch(/promotion price is above the list price/);
    const support = await createCampaign({ products: [{ productId, promoPriceCents: 90, supportCentsPerUnit: 1_900 }] });
    expect(support.status).toBe(400);
    expect(support.body.message).toMatch(/support per unit is above the promotion price/);
  });

  it('answers a body that is not JSON with 400', async () => {
    const res = await t.as(supplier(), 'POST', '/campaigns', '{not json', { 'content-type': 'application/json' });
    expect(res.status).toBe(400);
  });
});

describe('status changes', () => {
  it('refuses proposing twice', async () => {
    const id = await proposedCampaign();
    const res = await t.as(supplier(), 'POST', `/campaigns/${id}/propose`, { storeIds: [store(3).orgId] });
    expect(res.status).toBe(409);
  });

  it('refuses inviting something that is not a store', async () => {
    const created = await createCampaign();
    const res = await t.as(supplier(), 'POST', `/campaigns/${created.body.id}/propose`, {
      storeIds: [store(0).orgId, otherSupplier().orgId],
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/1 of the ids are not stores/);
  });

  it('refuses proposing after the reply-by date', async () => {
    const created = await createCampaign();
    t.setDay(6);
    const res = await t.as(supplier(), 'POST', `/campaigns/${created.body.id}/propose`, { storeIds: [store(0).orgId] });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/reply-by date has passed/);
  });

  it('refuses confirming before any store accepts', async () => {
    const id = await proposedCampaign();
    await reply(0, id, { status: 'declined' });
    const res = await t.as(supplier(), 'POST', `/campaigns/${id}/confirm`);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/No store has accepted yet/);
  });

  it('refuses confirming a campaign that has already ended', async () => {
    const id = await proposedCampaign();
    expect((await reply(0, id, acceptBody())).status).toBe(200);
    t.setDay(17);
    const res = await t.as(supplier(), 'POST', `/campaigns/${id}/confirm`);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already ended/);
  });

  it('cancels a proposed campaign and closes replies', async () => {
    const id = await proposedCampaign();
    expect((await t.as(supplier(), 'POST', `/campaigns/${id}/cancel`)).body.status).toBe('cancelled');
    const late = await reply(0, id, acceptBody());
    expect(late.status).toBe(409);
    expect(late.body.message).toMatch(/cancelled, so replies are closed/);
  });
});

describe('replies', () => {
  it('accepts on the reply-by day and refuses the day after', async () => {
    const id = await proposedCampaign();
    t.setDay(5);
    expect((await reply(0, id, acceptBody())).status).toBe(200);
    t.setDay(6);
    const late = await reply(1, id, acceptBody());
    expect(late.status).toBe(409);
    expect(late.body.message).toBe(`Replies closed on ${day(5)}.`);
  });

  it('needs If-Match, and refuses a stale version from a colleague at the same store', async () => {
    const id = await proposedCampaign();
    const url = `/campaigns/${id}/participations/${store(0).orgId}`;
    const missing = await t.as(store(0), 'PUT', url, acceptBody());
    expect(missing.status).toBe(428);

    // Both people at the store opened version 1; the first save wins.
    expect((await reply(0, id, acceptBody([24, 12]), '1')).status).toBe(200);
    const second = await reply(0, id, acceptBody([60, 60]), '1', t.data.people.storeManager);
    expect(second.status).toBe(412);
    expect(second.body.message).toMatch(/Someone else at your store changed this reply \(you edited version 1, it is now version 2\)/);

    const detail = await t.as(store(0), 'GET', `/campaigns/${id}`);
    expect(detail.body.plannedUnits).toBe(36);
  });

  it('refuses products that are not in the campaign, and duplicates', async () => {
    const id = await proposedCampaign();
    const notInCampaign = await reply(0, id, {
      status: 'accepted',
      display: 'shelf',
      lines: [{ productId: supplier().productIds[4], plannedUnits: 10 }],
    });
    expect(notInCampaign.status).toBe(400);
    const productId = supplier().productIds[0];
    const twice = await reply(0, id, {
      status: 'accepted',
      display: 'shelf',
      lines: [{ productId, plannedUnits: 10 }, { productId, plannedUnits: 5 }],
    });
    expect(twice.status).toBe(400);
  });

  it('needs at least one line and a display to accept', async () => {
    const id = await proposedCampaign();
    const res = await reply(0, id, { status: 'accepted', lines: [] });
    expect(res.status).toBe(400);
    expect(res.body.issues.map((i: { path: string }) => i.path)).toEqual(expect.arrayContaining(['display', 'lines']));
  });
});

describe('reply stats', () => {
  const stats = (actor: Actor = store(0)) => t.as(actor, 'GET', '/stats');

  it('starts at zero for a store with no invitations', async () => {
    const res = await stats();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      replied: 0, early: 0, missed: 0, streak: 0, bestStreak: 0, awaiting: 0, dueThisWeek: 0, supportCents: 0,
    });
  });

  it('counts early replies, misses, the streak and the support won', async () => {
    const missedOne = await invite('Missed', 2, [0]);
    const accepted = await invite('Accepted', 5, [0]);
    const declined = await invite('Declined', 9, [0]);
    await invite('Due soon', 6, [0]);
    await invite('Due later', 12, [0]);
    expect((await reply(0, accepted, acceptBody([24]))).status).toBe(200);
    expect((await reply(0, declined, { status: 'declined' })).status).toBe(200);
    expect(missedOne).toBeTruthy();

    t.setDay(3);
    const res = await stats();
    expect(res.body).toEqual({
      replied: 2,
      early: 2,
      missed: 1,
      // Newest reply-by first: Declined and Accepted were answered, then Missed broke the run.
      streak: 2,
      bestStreak: 2,
      awaiting: 2,
      dueThisWeek: 1,
      supportCents: 24 * 30,
    });
  });

  it('does not count a reply on the last day as early, nor support from a cancelled campaign', async () => {
    const lastMinute = await invite('Last minute', 1, [0]);
    expect((await reply(0, lastMinute, acceptBody([10]))).status).toBe(200);
    expect((await stats()).body).toMatchObject({ replied: 1, early: 0, streak: 1, supportCents: 300 });

    expect((await t.as(supplier(), 'POST', `/campaigns/${lastMinute}/cancel`)).status).toBe(200);
    expect((await stats()).body).toMatchObject({ replied: 1, supportCents: 0 });
  });

  it('is only for stores', async () => {
    const res = await stats(supplier());
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('for stores');
  });
});

describe('health', () => {
  it('reports ok without a token', async () => {
    expect(await t.as(null, 'GET', '/health')).toMatchObject({ status: 200, body: { ok: true } });
  });
});

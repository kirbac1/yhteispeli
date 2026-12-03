import { describe, expect, it } from 'vitest';
import { day, useTestApp } from './helpers';

const t = useTestApp();

const supplier = () => t.data.suppliers[0]!;
const otherSupplier = () => t.data.suppliers[1]!;
const store = (i: number) => t.data.stores[i]!;
const people = () => t.data.people;

async function proposed(by = supplier(), storeIndexes = [0, 1, 2]) {
  const created = await t.as(by, 'POST', '/campaigns', {
    title: `${by.name} offer`,
    replyBy: day(5),
    startsOn: day(10),
    endsOn: day(16),
    products: by.productIds.slice(0, 1).map((productId) => ({ productId, promoPriceCents: 90, supportCentsPerUnit: 30 })),
  });
  expect(created.status).toBe(201);
  await t.as(by, 'POST', `/campaigns/${created.body.id}/propose`, { storeIds: storeIndexes.map((i) => store(i).orgId) });
  return created.body.id as string;
}

const accept = (productId: string) => ({ status: 'accepted', display: 'shelf', lines: [{ productId, plannedUnits: 12 }] });

describe('what each role may do', () => {
  it('lets a supplier viewer see campaigns but not change them', async () => {
    await proposed();
    expect((await t.as(people().supplierViewer, 'GET', '/campaigns')).body).toHaveLength(1);
    const create = await t.as(people().supplierViewer, 'POST', '/campaigns', {});
    expect(create.status).toBe(403);
    expect(create.body.message).toBe(`As Viewer at ${supplier().name} you cannot create or change campaigns.`);
  });

  it('lets a key account manager create and propose campaigns', async () => {
    const id = await proposed({ ...supplier(), ...people().supplierKeyAccount });
    expect((await t.as(supplier(), 'GET', `/campaigns/${id}`)).body.status).toBe('proposed');
  });

  it('lets store staff see an invitation but not reply; a store manager can reply', async () => {
    const id = await proposed();
    const url = `/campaigns/${id}/participations/${store(0).orgId}`;
    expect((await t.as(people().storeStaff, 'GET', `/campaigns/${id}`)).status).toBe(200);
    const byStaff = await t.as(people().storeStaff, 'PUT', url, accept(supplier().productIds[0]!), { 'if-match': '1' });
    expect(byStaff.status).toBe(403);
    expect(byStaff.body.message).toMatch(/As Staff at .* you cannot reply for the store/);
    const byManager = await t.as(people().storeManager, 'PUT', url, accept(supplier().productIds[0]!), { 'if-match': '1' });
    expect(byManager.status).toBe(200);
  });

  it('shows a category manager only campaigns with products in their categories', async () => {
    const mine = await proposed(supplier());
    const other = await proposed(otherSupplier());
    const sameCategory = otherSupplier().category === supplier().category;

    const seen = (await t.as(people().categoryManager, 'GET', '/campaigns')).body.map((c: { id: string }) => c.id);
    expect(seen).toEqual(expect.arrayContaining([mine]));
    expect(seen.includes(other)).toBe(sameCategory);
    expect((await t.as(people().categoryManager, 'GET', '/overview')).body.totals.campaigns).toBe(sameCategory ? 2 : 1);
    expect((await t.as(t.data.chain, 'GET', '/overview')).body.totals.campaigns).toBe(2);
  });
});

describe('people in several organizations', () => {
  const retailer = () => ({ userId: store(2).userId, orgId: store(2).orgId });

  it('lists every membership on /me without choosing one', async () => {
    const res = await t.as(null, 'GET', '/me', undefined, {
      authorization: `Bearer ${(await t.as(null, 'POST', '/dev/token', { userId: store(2).userId })).body.token}`,
    });
    expect(res.status).toBe(200);
    expect(res.body.memberships.map((m: { organization: { id: string } }) => m.organization.id).sort()).toEqual(
      [store(2).orgId, store(3).orgId].sort(),
    );
    expect(res.body.memberships[0].permissions).toContain('replies:write');
  });

  it('asks which organization when the header is missing', async () => {
    const token = (await t.as(null, 'POST', '/dev/token', { userId: store(2).userId })).body.token;
    const res = await t.app.inject({ method: 'GET', url: '/campaigns', headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/several organizations. Send an X-Organization-Id header/);
  });

  it('refuses acting for an organization the person does not belong to', async () => {
    const res = await t.as({ userId: store(2).userId, orgId: store(0).orgId }, 'GET', '/campaigns');
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('You are not a member of that organization.');
  });

  it('shows each store its own invitations', async () => {
    const id = await proposed(supplier(), [2]);
    expect((await t.as(retailer(), 'GET', '/campaigns')).body.map((c: { id: string }) => c.id)).toEqual([id]);
    expect((await t.as({ ...retailer(), orgId: store(3).orgId }, 'GET', '/campaigns')).body).toEqual([]);
  });
});

describe('managing people', () => {
  const emailOf = async (userId: string) =>
    (await t.db.selectFrom('users').select('email').where('id', '=', userId).executeTakeFirstOrThrow()).email;

  it("lists the store's people with the roles a store can give", async () => {
    const res = await t.as(store(0), 'GET', '/members');
    expect(res.status).toBe(200);
    expect(res.body.roles).toEqual(['retailer', 'manager', 'staff']);
    expect(res.body.members.map((m: { role: string }) => m.role).sort()).toEqual(['manager', 'retailer', 'staff']);
    expect(res.body.categories).toEqual([]);
  });

  it('lets only people with members:manage see or change members', async () => {
    const res = await t.as(people().storeManager, 'GET', '/members');
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/you cannot manage people and roles/);
  });

  it('adds an existing person by email, changes their role and records it', async () => {
    const email = await emailOf(store(1).userId);
    const added = await t.as(store(0), 'PUT', '/members', { email: email.toUpperCase(), role: 'staff' });
    expect(added.body).toMatchObject({ userId: store(1).userId, role: 'staff', categories: null });
    const changed = await t.as(store(0), 'PUT', '/members', { email, role: 'manager' });
    expect(changed.body.role).toBe('manager');

    const asMember = await t.as({ userId: store(1).userId, orgId: store(0).orgId }, 'GET', '/campaigns');
    expect(asMember.status).toBe(200);

    const log = await t.db.selectFrom('audit_log').select(['action', 'detail']).where('organization_id', '=', store(0).orgId).orderBy('id').execute();
    expect(log.map((l) => l.action)).toEqual(['member_added', 'member_changed']);
    expect(log[1]!.detail).toMatchObject({ role: 'manager', previousRole: 'staff' });
  });

  it('refuses a role that does not fit the organization, and categories for other roles', async () => {
    const email = await emailOf(people().storeStaff.userId);
    const admin = await t.as(store(0), 'PUT', '/members', { email, role: 'admin' });
    expect(admin.status).toBe(400);
    expect(admin.body.message).toBe('Admin is not a role in a store organization. Choose Retailer (kauppias), Store manager, Staff.');
    const limited = await t.as(t.data.chain, 'PUT', '/members', { email, role: 'admin', categories: ['dairy'] });
    expect(limited.body.message).toBe('Only category managers can be limited to categories.');
  });

  it('limits a category manager to known categories', async () => {
    const email = await emailOf(people().storeStaff.userId);
    const unknown = await t.as(t.data.chain, 'PUT', '/members', { email, role: 'category_manager', categories: ['shoes'] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.message).toMatch(/^Unknown categories: shoes. Choose from /);
    const ok = await t.as(t.data.chain, 'PUT', '/members', { email, role: 'category_manager', categories: [supplier().category] });
    expect(ok.body.categories).toEqual([supplier().category]);

    // Adding them again without categories keeps the limit; null lifts it.
    const again = await t.as(t.data.chain, 'PUT', '/members', { email, role: 'category_manager' });
    expect(again.body.categories).toEqual([supplier().category]);
    const lifted = await t.as(t.data.chain, 'PUT', '/members', { email, role: 'category_manager', categories: null });
    expect(lifted.body.categories).toBeNull();
  });

  it('says what to do when no one has that email', async () => {
    const res = await t.as(store(0), 'PUT', '/members', { email: 'nobody@example.test', role: 'staff' });
    expect(res.status).toBe(404);
    expect(res.body.message).toMatch(/Invite them through Entra ID first/);
  });

  it('never leaves an organization without someone who can manage people', async () => {
    const retailerEmail = await emailOf(store(0).userId);
    const demote = await t.as(store(0), 'PUT', '/members', { email: retailerEmail, role: 'manager' });
    expect(demote.status).toBe(409);
    const remove = await t.as(store(0), 'DELETE', `/members/${store(0).userId}`);
    expect(remove.status).toBe(409);
    expect(remove.body.message).toMatch(/would leave no one who can manage people/);

    // Once someone else is a retailer, stepping down works.
    await t.as(store(0), 'PUT', '/members', { email: await emailOf(people().storeManager.userId), role: 'retailer' });
    expect((await t.as(store(0), 'DELETE', `/members/${store(0).userId}`)).status).toBe(204);
  });

  it('removes a person, who then cannot act for the store', async () => {
    expect((await t.as(store(0), 'DELETE', `/members/${people().storeStaff.userId}`)).status).toBe(204);
    expect((await t.as(people().storeStaff, 'GET', '/campaigns')).status).toBe(403);
    expect((await t.as(store(0), 'DELETE', `/members/${people().storeStaff.userId}`)).status).toBe(404);
  });
});

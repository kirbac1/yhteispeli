import { describe, expect, it } from 'vitest';
import { day, useTestApp } from './helpers';

const t = useTestApp();

const supplier = () => t.data.suppliers[0]!;
const store = (i: number) => t.data.stores[i]!;
const people = () => t.data.people;

async function createProposed() {
  const created = await t.as(supplier(), 'POST', '/campaigns', {
    title: 'Concurrency test week',
    replyBy: day(5),
    startsOn: day(10),
    endsOn: day(16),
    products: [{ productId: supplier().productIds[0]!, promoPriceCents: 90, supportCentsPerUnit: 30 }],
  });
  const id = created.body.id as string;
  await t.as(supplier(), 'POST', `/campaigns/${id}/propose`, {
    storeIds: [store(0).orgId, store(1).orgId],
  });
  return id;
}

describe('concurrent writes and row locks', () => {
  it('lets only one of two simultaneous store replies with the same If-Match win (200 vs 412)', async () => {
    const id = await createProposed();
    const url = `/campaigns/${id}/participations/${store(0).orgId}`;
    const body = (units: number) => ({
      status: 'accepted',
      display: 'end_cap',
      lines: [{ productId: supplier().productIds[0]!, plannedUnits: units }],
    });

    const [a, b] = await Promise.all([
      t.as(store(0), 'PUT', url, body(24), { 'if-match': '"1"' }),
      t.as(people().storeManager, 'PUT', url, body(48), { 'if-match': '"1"' }),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 412]);

    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    expect(winner.body.version).toBe(2);
    expect(loser.body.error).toBe('version_mismatch');

    const detail = await t.as(store(0), 'GET', `/campaigns/${id}`);
    expect(detail.body.participations[0].version).toBe(2);
    expect(detail.body.plannedUnits).toBe(winner.body.lines[0].plannedUnits);
  });

  it('serializes confirm (FOR UPDATE) against a simultaneous store reply (FOR SHARE) with no torn totals', async () => {
    const id = await createProposed();
    // Store 0 accepts first so confirm is eligible to succeed.
    await t.as(
      store(0),
      'PUT',
      `/campaigns/${id}/participations/${store(0).orgId}`,
      { status: 'accepted', display: 'shelf', lines: [{ productId: supplier().productIds[0]!, plannedUnits: 10 }] },
      { 'if-match': '"1"' },
    );

    const [confirmRes, replyRes] = await Promise.all([
      t.as(supplier(), 'POST', `/campaigns/${id}/confirm`),
      t.as(
        store(1),
        'PUT',
        `/campaigns/${id}/participations/${store(1).orgId}`,
        { status: 'accepted', display: 'end_cap', lines: [{ productId: supplier().productIds[0]!, plannedUnits: 30 }] },
        { 'if-match': '"1"' },
      ),
    ]);

    expect(confirmRes.status).toBe(200);
    expect([200, 409]).toContain(replyRes.status);

    // Outbox event and campaign detail must agree with whichever transaction serialized first.
    const expectedUnits = replyRes.status === 200 ? 40 : 10;
    const detail = await t.as(supplier(), 'GET', `/campaigns/${id}`);
    expect(detail.body.plannedUnits).toBe(expectedUnits);

    const [outbox] = await t.db.selectFrom('outbox_events').select('payload').where('aggregate_id', '=', id).execute();
    const outboxUnits = (outbox!.payload as { orders: { lines: { plannedUnits: number }[] }[] }).orders.reduce(
      (sum, o) => sum + o.lines.reduce((s, l) => s + l.plannedUnits, 0),
      0,
    );
    expect(outboxUnits).toBe(expectedUnits);
  });

  it('prevents two simultaneous removals from leaving an organization without an admin', async () => {
    const secondAdminEmail = (
      await t.db.selectFrom('users').select('email').where('id', '=', store(1).userId).executeTakeFirstOrThrow()
    ).email;
    const promoted = await t.as(store(0), 'PUT', '/members', { email: secondAdminEmail, role: 'retailer' });
    expect(promoted.status).toBe(200);

    const secondActor = { userId: store(1).userId, orgId: store(0).orgId };
    const [r1, r2] = await Promise.all([
      t.as(store(0), 'DELETE', `/members/${store(1).userId}`),
      t.as(secondActor, 'DELETE', `/members/${store(0).userId}`),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([204, 409]);

    const remainingAdmins = await t.db
      .selectFrom('memberships')
      .select('user_id')
      .where('organization_id', '=', store(0).orgId)
      .where('role', '=', 'retailer')
      .execute();
    expect(remainingAdmins).toHaveLength(1);
  });
});

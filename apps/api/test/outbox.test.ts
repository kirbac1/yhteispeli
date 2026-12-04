import { describe, expect, it } from 'vitest';
import { CAMPAIGN_CONFIRMED_EVENT, campaignConfirmedEvent } from '@yhteispeli/contracts';
import {
  deliverWithRetry,
  handleOrderingMessage,
  InMemoryBus,
  relayOutboxBatch,
  replayDeadLetter,
  simulatedOrderClient,
  type OrderClient,
} from '../src/messaging';
import { day, useTestApp } from './helpers';

const t = useTestApp();

const supplier = () => t.data.suppliers[0]!;
const otherSupplier = () => t.data.suppliers[1]!;
const store = (i: number) => t.data.stores[i]!;

async function createAndConfirm(acceptIndexes = [0, 1]) {
  const created = await t.as(supplier(), 'POST', '/campaigns', {
    title: 'Outbox spring offer',
    replyBy: day(5),
    startsOn: day(10),
    endsOn: day(16),
    products: supplier().productIds.slice(0, 2).map((productId) => ({
      productId,
      promoPriceCents: 90,
      supportCentsPerUnit: 30,
    })),
  });
  expect(created.status).toBe(201);
  const id = created.body.id as string;

  const proposed = await t.as(supplier(), 'POST', `/campaigns/${id}/propose`, {
    storeIds: [store(0).orgId, store(1).orgId, store(2).orgId],
  });
  expect(proposed.status).toBe(200);

  for (const idx of acceptIndexes) {
    const res = await t.as(
      store(idx),
      'PUT',
      `/campaigns/${id}/participations/${store(idx).orgId}`,
      {
        status: 'accepted',
        display: 'end_cap',
        lines: [
          { productId: supplier().productIds[0]!, plannedUnits: 24 + idx * 12 },
          { productId: supplier().productIds[1]!, plannedUnits: 12 },
        ],
      },
      { 'if-match': '"1"' },
    );
    expect(res.status).toBe(200);
  }
  const declined = await t.as(
    store(2),
    'PUT',
    `/campaigns/${id}/participations/${store(2).orgId}`,
    { status: 'declined' },
    { 'if-match': '"1"' },
  );
  expect(declined.status).toBe(200);

  const confirmed = await t.as(supplier(), 'POST', `/campaigns/${id}/confirm`);
  expect(confirmed.status).toBe(200);
  return id;
}

describe('transactional outbox and ordering consumer', () => {
  it('writes a validated campaign.confirmed.v1 outbox row atomically with confirm, and none on failed confirm', async () => {
    const draft = await t.as(supplier(), 'POST', '/campaigns', {
      title: 'No acceptances yet',
      replyBy: day(5),
      startsOn: day(10),
      endsOn: day(16),
      products: [{ productId: supplier().productIds[0]!, promoPriceCents: 90, supportCentsPerUnit: 20 }],
    });
    await t.as(supplier(), 'POST', `/campaigns/${draft.body.id}/propose`, { storeIds: [store(0).orgId] });
    const rejected = await t.as(supplier(), 'POST', `/campaigns/${draft.body.id}/confirm`);
    expect(rejected.status).toBe(409);
    expect(await t.db.selectFrom('outbox_events').selectAll().execute()).toHaveLength(0);

    const id = await createAndConfirm([0, 1]);
    const rows = await t.db.selectFrom('outbox_events').selectAll().where('aggregate_id', '=', id).execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.event_type).toBe(CAMPAIGN_CONFIRMED_EVENT);
    expect(rows[0]!.published_at).toBeNull();

    const parsed = campaignConfirmedEvent.parse(rows[0]!.payload);
    expect(parsed.orders).toHaveLength(2);
    expect(parsed.orders.map((o) => o.storeId).sort()).toEqual([store(0).orgId, store(1).orgId].sort());
  });

  it('relays outbox safely across concurrent workers (SKIP LOCKED) and dispatches orders idempotently', async () => {
    const id = await createAndConfirm([0, 1]);
    const bus = new InMemoryBus();

    const [r1, r2] = await Promise.all([relayOutboxBatch(t.db, bus), relayOutboxBatch(t.db, bus)]);
    expect(r1.claimed + r2.claimed).toBe(1);
    expect(r1.published + r2.published).toBe(1);
    expect(bus.published).toHaveLength(1);

    const calls: string[] = [];
    const countingClient: OrderClient = {
      async submitStoreOrder(req) {
        calls.push(req.order.storeId);
        return simulatedOrderClient.submitStoreOrder(req);
      },
    };

    const message = bus.take()!;
    const first = await handleOrderingMessage(t.db, countingClient, message);
    expect(first).toEqual({ status: 'processed', dispatchedStores: 2 });
    expect(calls).toHaveLength(2);

    // At-least-once redelivery of the exact same message must have no second effect.
    const duplicate = await handleOrderingMessage(t.db, countingClient, message);
    expect(duplicate).toEqual({ status: 'duplicate' });
    expect(calls).toHaveLength(2);

    // Check scoped visibility on GET /campaigns/:id/dispatches.
    const supplierView = await t.as(supplier(), 'GET', `/campaigns/${id}/dispatches`);
    expect(supplierView.status).toBe(200);
    expect(supplierView.body).toHaveLength(2);

    const store0View = await t.as(store(0), 'GET', `/campaigns/${id}/dispatches`);
    expect(store0View.status).toBe(200);
    expect(store0View.body).toHaveLength(1);
    expect(store0View.body[0].storeId).toBe(store(0).orgId);

    // Declined store sees no dispatches for itself and never sees other stores' dispatches.
    const store2View = await t.as(store(2), 'GET', `/campaigns/${id}/dispatches`);
    expect(store2View.status).toBe(200);
    expect(store2View.body).toEqual([]);

    // Unrelated store or supplier gets 404 (same as missing campaign).
    expect((await t.as(store(3), 'GET', `/campaigns/${id}/dispatches`)).status).toBe(404);
    expect((await t.as(otherSupplier(), 'GET', `/campaigns/${id}/dispatches`)).status).toBe(404);

    // Chain office sees all dispatches.
    const chainView = await t.as(t.data.chain, 'GET', `/campaigns/${id}/dispatches`);
    expect(chainView.status).toBe(200);
    expect(chainView.body).toHaveLength(2);
  });

  it('retries failed downstream ordering, dead-letters after max attempts, and succeeds cleanly on replay', async () => {
    const id = await createAndConfirm([0]);
    const bus = new InMemoryBus();
    await relayOutboxBatch(t.db, bus);
    const message = bus.take()!;

    const brokenClient: OrderClient = {
      async submitStoreOrder() {
        throw new Error('Ordering ERP 503 Service Unavailable');
      },
    };

    const failed = await deliverWithRetry(t.db, brokenClient, message, { maxAttempts: 3 });
    expect(failed.status).toBe('dead_lettered');
    if (failed.status !== 'dead_lettered') throw new Error('expected dead_lettered');

    const dlqRows = await t.db.selectFrom('dead_letter_messages').selectAll().execute();
    expect(dlqRows).toHaveLength(1);
    expect(dlqRows[0]!.attempts).toBe(3);
    expect(dlqRows[0]!.reason).toMatch(/503/);
    expect(dlqRows[0]!.replayed_at).toBeNull();

    // Replay once the downstream ordering system recovers.
    const replayed = await replayDeadLetter(t.db, bus, failed.deadLetterId);
    expect(replayed).toBe(true);
    // Replaying an already-replayed dead-letter is a no-op.
    expect(await replayDeadLetter(t.db, bus, failed.deadLetterId)).toBe(false);

    const replayedMsg = bus.take()!;
    const ok = await handleOrderingMessage(t.db, simulatedOrderClient, replayedMsg);
    expect(ok).toEqual({ status: 'processed', dispatchedStores: 1 });

    const dispatches = await t.as(supplier(), 'GET', `/campaigns/${id}/dispatches`);
    expect(dispatches.body).toHaveLength(1);
    expect(dispatches.body[0].status).toBe('dispatched');
  });

  it('dead-letters an outbox row if the message broker stays unreachable, and replay is atomic and recoverable', async () => {
    const campaignId = await createAndConfirm([0]);
    const brokenBus = {
      async publish() {
        throw new Error('Service Bus timeout');
      },
      async close() {},
    };

    const r1 = await relayOutboxBatch(t.db, brokenBus, { maxAttempts: 2 });
    expect(r1).toEqual({ claimed: 1, published: 0, failed: 1, deadLettered: 0 });
    const r2 = await relayOutboxBatch(t.db, brokenBus, { maxAttempts: 2 });
    expect(r2).toEqual({ claimed: 1, published: 0, failed: 0, deadLettered: 1 });

    const dlq = await t.db.selectFrom('dead_letter_messages').selectAll().execute();
    expect(dlq).toHaveLength(1);
    expect(dlq[0]!.consumer).toBe('outbox-relay');

    // A failed replay rolls back replayed_at so the operator can retry later.
    await expect(replayDeadLetter(t.db, brokenBus, dlq[0]!.id)).rejects.toThrow(/Service Bus timeout/);
    const stillOpen = await t.db
      .selectFrom('dead_letter_messages')
      .select('replayed_at')
      .where('id', '=', dlq[0]!.id)
      .executeTakeFirstOrThrow();
    expect(stillOpen.replayed_at).toBeNull();

    // Two concurrent replay calls publish exactly once and update outbox_events.
    const bus = new InMemoryBus();
    const [ok1, ok2] = await Promise.all([
      replayDeadLetter(t.db, bus, dlq[0]!.id),
      replayDeadLetter(t.db, bus, dlq[0]!.id),
    ]);
    expect([ok1, ok2].sort()).toEqual([false, true]);
    expect(bus.published).toHaveLength(1);

    const outbox = await t.db
      .selectFrom('outbox_events')
      .select(['published_at', 'dead_lettered_at'])
      .where('aggregate_id', '=', campaignId)
      .executeTakeFirstOrThrow();
    expect(outbox.published_at).not.toBeNull();
    expect(outbox.dead_lettered_at).toBeNull();
  });
});

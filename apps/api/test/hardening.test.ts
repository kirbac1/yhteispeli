import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { createDb } from '../src/db';
import { deliverWithRetry, InMemoryBus, relayOutboxBatch, simulatedOrderClient } from '../src/messaging';
import { systemStatus } from '@yhteispeli/contracts';
import { testDatabaseUrl } from './global-setup';
import { day, useTestApp } from './helpers';

// A short lock wait, so the "busy" test does not sit out the 3 s production default.
const t = useTestApp({ lockTimeoutMs: 300 });

const supplier = () => t.data.suppliers[0]!;
const store = () => t.data.stores[0]!;

async function proposed() {
  const created = await t.as(supplier(), 'POST', '/campaigns', {
    title: 'Hardening week',
    replyBy: day(5),
    startsOn: day(10),
    endsOn: day(16),
    products: [{ productId: supplier().productIds[0]!, promoPriceCents: 90, supportCentsPerUnit: 30 }],
  });
  const id = created.body.id as string;
  await t.as(supplier(), 'POST', `/campaigns/${id}/propose`, { storeIds: [store().orgId] });
  return id;
}

const reply = (id: string) =>
  t.as(
    store(),
    'PUT',
    `/campaigns/${id}/participations/${store().orgId}`,
    { status: 'accepted', display: 'shelf', lines: [{ productId: supplier().productIds[0]!, plannedUnits: 12 }] },
    { 'if-match': '"1"' },
  );

describe('database timeouts', () => {
  it('sets the lock and statement limits on every pooled connection, and the seed can turn them off', async () => {
    const prod = createDb(testDatabaseUrl);
    const seeding = createDb(testDatabaseUrl, { lockTimeoutMs: 0, statementTimeoutMs: 0 });
    try {
      const a = await sql<{ l: string; s: string }>`select current_setting('lock_timeout') l, current_setting('statement_timeout') s`.execute(prod);
      expect(a.rows[0]).toEqual({ l: '3s', s: '10s' });
      const b = await sql<{ l: string; s: string }>`select current_setting('lock_timeout') l, current_setting('statement_timeout') s`.execute(seeding);
      expect(b.rows[0]).toEqual({ l: '0', s: '0' });
    } finally {
      await prod.destroy();
      await seeding.destroy();
    }
  });

  it('answers 503 busy with Retry-After when a reply waits too long behind a lock, and saves nothing', async () => {
    const id = await proposed();
    let res: Awaited<ReturnType<typeof reply>> | undefined;
    // Hold the campaign the way a slow confirm would, and reply meanwhile.
    await t.db.transaction().execute(async (trx) => {
      await trx.selectFrom('campaigns').select('id').where('id', '=', id).forUpdate().execute();
      res = await reply(id);
    });
    expect(res!.status).toBe(503);
    expect(res!.headers['retry-after']).toBe('1');
    expect(res!.body.error).toBe('busy');
    expect(res!.body.message).toMatch(/nothing was saved/);

    // The same request goes through once the lock is gone, still at version 1.
    const again = await reply(id);
    expect(again.status).toBe(200);
    expect(again.body.version).toBe(2);
  });

  it('says busy in Finnish too', async () => {
    const id = await proposed();
    let res: Awaited<ReturnType<typeof t.as>> | undefined;
    await t.db.transaction().execute(async (trx) => {
      await trx.selectFrom('campaigns').select('id').where('id', '=', id).forUpdate().execute();
      res = await t.as(
        store(),
        'PUT',
        `/campaigns/${id}/participations/${store().orgId}`,
        { status: 'declined' },
        { 'if-match': '"1"', 'accept-language': 'fi' },
      );
    });
    expect(res!.status).toBe(503);
    expect(res!.body.message).toMatch(/ruuhkainen/);
  });
});

describe('x-trace-id', () => {
  const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';

  it('returns the trace id of the incoming traceparent, so a ticket or a curl can name the trace', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/health', headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` } });
    expect(res.headers['x-trace-id']).toBe(traceId);
  });

  it('sends it on errors too', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/nope', headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` } });
    expect(res.statusCode).toBe(404);
    expect(res.headers['x-trace-id']).toBe(traceId);
  });

  it('sends no header without tracing or a valid traceparent', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/health' })).headers['x-trace-id']).toBeUndefined();
    for (const bad of ['garbage', `00-${'0'.repeat(32)}-00f067aa0ba902b7-01`, `00-${traceId.toUpperCase()}-00f067aa0ba902b7-01`]) {
      const res = await t.app.inject({ method: 'GET', url: '/health', headers: { traceparent: bad } });
      expect(res.headers['x-trace-id']).toBeUndefined();
    }
  });
});

describe('GET /system', () => {
  async function confirmed() {
    const id = await proposed();
    expect((await reply(id)).status).toBe(200);
    expect((await t.as(supplier(), 'POST', `/campaigns/${id}/confirm`)).status).toBe(200);
    return id;
  }
  const system = async (lang = 'en') => {
    const res = await t.app.inject({ method: 'GET', url: '/system', headers: { 'accept-language': lang } });
    return { status: res.statusCode, body: systemStatus.parse(res.json()) };
  };

  it('is public, matches the contract, and is ok on a quiet system', async () => {
    const res = await system();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database.ok).toBe(true);
    expect(res.body.auth).toBe('demo');
    expect(res.body.tracing).toBe('off');
    expect(res.body.outbox).toMatchObject({ pending: 0, oldestPendingSeconds: null, deadLettered: 0 });
    expect(res.body.reasons).toEqual([]);
  });

  it('follows a confirm through the outbox to the order dispatches', async () => {
    await confirmed();
    expect((await system()).body.outbox.pending).toBe(1);

    const bus = new InMemoryBus();
    await relayOutboxBatch(t.db, bus);
    for (let m = bus.take(); m; m = bus.take()) await deliverWithRetry(t.db, simulatedOrderClient, m);

    const after = (await system()).body;
    expect(after.outbox).toMatchObject({ pending: 0, published: 1, deadLettered: 0 });
    expect(after.outbox.lastPublishedAt).not.toBeNull();
    expect(after.ordering.dispatched).toBe(1);
    expect(after.status).toBe('ok');
  });

  it('turns degraded, and says why, when the outbox falls behind or messages are dead-lettered', async () => {
    const id = await confirmed();
    // The API's clock is the test day; make the event two minutes older than that.
    const clock = new Date(`${day(0)}T10:00:00+02:00`);
    await t.db.updateTable('outbox_events').set({ created_at: new Date(clock.getTime() - 120_000) }).where('aggregate_id', '=', id).execute();
    let res = (await system()).body;
    expect(res.status).toBe('degraded');
    expect(res.outbox.oldestPendingSeconds).toBe(120);
    expect(res.reasons[0]).toMatch(/120 s \(limit 60 s\)/);

    await t.db.updateTable('outbox_events').set({ dead_lettered_at: new Date() }).where('aggregate_id', '=', id).execute();
    res = (await system('fi')).body;
    expect(res.status).toBe('degraded');
    expect(res.outbox).toMatchObject({ pending: 0, deadLettered: 1 });
    expect(res.reasons).toEqual(['1 viestiä odottaa käsittelyä hylättyjen jonossa (dead letter).']);
  });

  it('does not double-count an outbox relay failure recorded in both outbox_events and dead_letter_messages', async () => {
    await confirmed();
    const brokenBus = {
      async publish() {
        throw new Error('service bus unavailable');
      },
      async close() {},
    };
    const relayed = await relayOutboxBatch(t.db, brokenBus, { maxAttempts: 1 });
    expect(relayed.deadLettered).toBe(1);

    const res = (await system()).body;
    expect(res.status).toBe('degraded');
    expect(res.outbox.deadLettered).toBe(1);
    expect(res.ordering.openDeadLetters).toBe(0);
    expect(res.reasons).toEqual(['1 messages wait in the dead letters for someone to look at them.']);
  });

  it('answers 503 down when the database is not reachable', async () => {
    const { buildApp } = await import('../src/app');
    const { devTokens } = await import('../src/auth');
    const dead = createDb('postgres://nobody:nothing@127.0.0.1:1/none');
    const app = buildApp({ db: dead, verifier: devTokens('test-secret-at-least-16-chars') });
    try {
      const res = await app.inject({ method: 'GET', url: '/system' });
      expect(res.statusCode).toBe(503);
      const body = systemStatus.parse(res.json());
      expect(body.status).toBe('down');
      expect(body.database.ok).toBe(false);
      expect(body.auth).toBe('entra');
    } finally {
      await app.close();
      await dead.destroy();
    }
  });
});

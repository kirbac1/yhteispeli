// Transactional outbox relay, Azure Service Bus transport and idempotent ordering consumer.
// Background: docs/adr/0002-integration-styles.md.
import { randomUUID } from 'node:crypto';
import { DefaultAzureCredential } from '@azure/identity';
import { ServiceBusClient, type ServiceBusReceivedMessage, type ServiceBusSender } from '@azure/service-bus';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import {
  CAMPAIGN_CONFIRMED_EVENT,
  campaignConfirmedEvent,
  type CampaignConfirmedEvent,
} from '@yhteispeli/contracts';
import type { Database, Db } from './db';
import { currentTraceparent, withExtractedTrace, withSpan } from './telemetry';

export const ORDERING_CONSUMER = 'ordering';
const OUTBOX_RELAY_CONSUMER = 'outbox-relay';

export interface BusMessage {
  id: string;
  eventType: string;
  aggregateId: string;
  payload: unknown;
  traceparent: string | null;
}

export interface MessageBus {
  publish(message: BusMessage): Promise<void>;
  close(): Promise<void>;
}

// In-process message broker for tests and local runs without Azure Service Bus.
export class InMemoryBus implements MessageBus {
  readonly queue: BusMessage[] = [];
  readonly published: BusMessage[] = [];

  async publish(message: BusMessage): Promise<void> {
    this.queue.push(message);
    this.published.push(message);
  }

  take(): BusMessage | undefined {
    return this.queue.shift();
  }

  async close(): Promise<void> {}
}

export interface ServiceBusOptions {
  namespace?: string | null;
  connectionString?: string | null;
  topic: string;
}

// Publishes outbox messages to an Azure Service Bus topic. Uses Managed Identity
// (DefaultAzureCredential) in Azure, or a connection string when configured locally.
export function createServiceBusPublisher(options: ServiceBusOptions): MessageBus {
  const client = options.connectionString
    ? new ServiceBusClient(options.connectionString)
    : new ServiceBusClient(options.namespace!, new DefaultAzureCredential());
  const sender: ServiceBusSender = client.createSender(options.topic);

  return {
    async publish(message: BusMessage) {
      await withExtractedTrace(message.traceparent, () =>
        withSpan(
          'servicebus.publish',
          { 'messaging.system': 'servicebus', 'messaging.destination.name': options.topic, 'messaging.message.id': message.id },
          async () => {
            await sender.sendMessages({
              messageId: message.id,
              subject: message.eventType,
              contentType: 'application/json',
              body: message.payload,
              applicationProperties: {
                aggregateId: message.aggregateId,
                ...(message.traceparent ? { traceparent: message.traceparent } : {}),
              },
            });
          },
        ),
      );
    },
    async close() {
      await sender.close();
      await client.close();
    },
  };
}

// Writes the campaign.confirmed.v1 outbox row inside the caller's confirm transaction,
// so the status change, audit row and outgoing event commit or roll back together.
export async function enqueueCampaignConfirmed(
  trx: Transaction<Database>,
  input: { campaignId: string; confirmedBy: string; confirmedAt: Date },
): Promise<string> {
  const campaign = await trx
    .selectFrom('campaigns as c')
    .innerJoin('organizations as s', 's.id', 'c.supplier_id')
    .select(['c.id', 'c.title', 'c.starts_on', 'c.ends_on', 's.id as supplierId', 's.name as supplierName'])
    .where('c.id', '=', input.campaignId)
    .executeTakeFirstOrThrow();

  const participations = await trx
    .selectFrom('participations as p')
    .innerJoin('organizations as st', 'st.id', 'p.store_id')
    .select(['p.store_id as storeId', 'st.name as storeName', 'st.region', 'p.display'])
    .where('p.campaign_id', '=', input.campaignId)
    .where('p.status', '=', 'accepted')
    .orderBy('st.name')
    .execute();

  const rawLines = await trx
    .selectFrom('participation_lines as pl')
    .innerJoin('campaign_products as cp', (join) =>
      join.onRef('cp.campaign_id', '=', 'pl.campaign_id').onRef('cp.product_id', '=', 'pl.product_id'),
    )
    .innerJoin('products as pr', 'pr.id', 'pl.product_id')
    .select([
      'pl.store_id as storeId',
      'pl.product_id as productId',
      'pr.gtin',
      'pr.name as productName',
      'pl.planned_units as plannedUnits',
      'cp.promo_price_cents as promoPriceCents',
      'cp.support_cents_per_unit as supportCentsPerUnit',
    ])
    .where('pl.campaign_id', '=', input.campaignId)
    .orderBy('pr.name')
    .execute();

  const linesByStore = new Map<string, CampaignConfirmedEvent['orders'][number]['lines']>();
  for (const l of rawLines) {
    const list = linesByStore.get(l.storeId) ?? [];
    list.push({
      productId: l.productId,
      gtin: l.gtin,
      productName: l.productName,
      plannedUnits: l.plannedUnits,
      promoPriceCents: l.promoPriceCents,
      supportCentsPerUnit: l.supportCentsPerUnit,
    });
    linesByStore.set(l.storeId, list);
  }

  const event = campaignConfirmedEvent.parse({
    version: 1,
    eventType: CAMPAIGN_CONFIRMED_EVENT,
    campaignId: campaign.id,
    title: campaign.title,
    supplierId: campaign.supplierId,
    supplierName: campaign.supplierName,
    startsOn: campaign.starts_on,
    endsOn: campaign.ends_on,
    confirmedAt: input.confirmedAt.toISOString(),
    confirmedBy: input.confirmedBy,
    orders: participations.map((p) => ({
      storeId: p.storeId,
      storeName: p.storeName,
      region: p.region ?? '',
      display: p.display!,
      lines: linesByStore.get(p.storeId) ?? [],
    })),
  });

  const { id } = await trx
    .insertInto('outbox_events')
    .values({
      event_type: CAMPAIGN_CONFIRMED_EVENT,
      aggregate_id: input.campaignId,
      payload: event,
      traceparent: currentTraceparent(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  return id;
}

export interface RelayOptions {
  limit?: number;
  maxAttempts?: number;
  leaseSeconds?: number;
}

export interface RelayResult {
  claimed: number;
  published: number;
  failed: number;
  deadLettered: number;
}

interface ClaimedOutboxRow {
  id: string;
  event_type: string;
  aggregate_id: string;
  payload: unknown;
  traceparent: string | null;
  attempts: number;
}

// Claims pending outbox rows with FOR UPDATE SKIP LOCKED in a short transaction, publishes
// them outside the transaction so locks are never held across network I/O, then records
// the outcome. Multiple worker replicas can run this safely in parallel.
export async function relayOutboxBatch(
  db: Kysely<Database>,
  bus: MessageBus,
  options: RelayOptions = {},
): Promise<RelayResult> {
  const limit = options.limit ?? 20;
  const maxAttempts = options.maxAttempts ?? 5;
  const leaseSeconds = options.leaseSeconds ?? 60;

  const claimed = await db.transaction().execute(async (trx) => {
    const { rows } = await sql<ClaimedOutboxRow>`
      with next_batch as (
        select id
        from outbox_events
        where published_at is null
          and dead_lettered_at is null
          and (locked_until is null or locked_until <= now())
        order by created_at
        limit ${limit}
        for update skip locked
      )
      update outbox_events o
      set locked_until = now() + (${leaseSeconds} * interval '1 second')
      from next_batch
      where o.id = next_batch.id
      returning o.id, o.event_type, o.aggregate_id, o.payload, o.traceparent, o.attempts
    `.execute(trx);
    return rows;
  });

  let published = 0;
  let failed = 0;
  let deadLettered = 0;

  for (const row of claimed) {
    const message: BusMessage = {
      id: row.id,
      eventType: row.event_type,
      aggregateId: row.aggregate_id,
      payload: row.payload,
      traceparent: row.traceparent,
    };

    try {
      await bus.publish(message);
      await db
        .updateTable('outbox_events')
        .set({ published_at: new Date(), locked_until: null, last_error: null })
        .where('id', '=', row.id)
        .execute();
      published++;
    } catch (error) {
      const nextAttempts = row.attempts + 1;
      const reason = error instanceof Error ? error.message : String(error);
      const exhausted = nextAttempts >= maxAttempts;

      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('outbox_events')
          .set({
            attempts: nextAttempts,
            last_error: reason,
            locked_until: null,
            ...(exhausted ? { dead_lettered_at: new Date() } : {}),
          })
          .where('id', '=', row.id)
          .execute();
        if (exhausted) {
          await trx
            .insertInto('dead_letter_messages')
            .values({
              message_id: row.id,
              consumer: OUTBOX_RELAY_CONSUMER,
              event_type: row.event_type,
              aggregate_id: row.aggregate_id,
              payload: row.payload,
              traceparent: row.traceparent,
              reason,
              attempts: nextAttempts,
            })
            .execute();
        }
      });

      if (exhausted) deadLettered++;
      else failed++;
    }
  }

  return { claimed: claimed.length, published, failed, deadLettered };
}

export interface StoreOrderRequest {
  messageId: string;
  campaignId: string;
  supplierId: string;
  startsOn: string;
  endsOn: string;
  order: CampaignConfirmedEvent['orders'][number];
}

export interface OrderClient {
  submitStoreOrder(request: StoreOrderRequest): Promise<{ externalOrderRef: string }>;
}

// Deterministic ordering stub for local runs and the public demo.
export const simulatedOrderClient: OrderClient = {
  async submitStoreOrder(req) {
    return { externalOrderRef: `ORD-${req.campaignId.slice(0, 8)}-${req.order.storeId.slice(0, 8)}`.toUpperCase() };
  },
};

export type ConsumeOutcome =
  | { status: 'processed'; dispatchedStores: number }
  | { status: 'duplicate' };

// Idempotent ordering consumer. A message delivered twice (at-least-once delivery) is a
// no-op on the second run; a partial crash before recording processed_messages skips
// stores that were already dispatched. External calls stay outside database transactions.
export async function handleOrderingMessage(
  db: Db,
  orderClient: OrderClient,
  message: BusMessage,
): Promise<ConsumeOutcome> {
  return withExtractedTrace(message.traceparent, () =>
    withSpan(
      'ordering.consume',
      { 'messaging.message.id': message.id, 'messaging.operation': 'process', 'yhteispeli.event_type': message.eventType },
      async () => {
        const already = await db
          .selectFrom('processed_messages')
          .select('message_id')
          .where('message_id', '=', message.id)
          .where('consumer', '=', ORDERING_CONSUMER)
          .executeTakeFirst();
        if (already) return { status: 'duplicate' as const };

        const event = campaignConfirmedEvent.parse(message.payload);
        const existingStores = new Set(
          (
            await db
              .selectFrom('order_dispatches')
              .select('store_id')
              .where('campaign_id', '=', event.campaignId)
              .where('status', '=', 'dispatched')
              .execute()
          ).map((r) => r.store_id),
        );

        let dispatchedStores = 0;
        for (const order of event.orders) {
          if (existingStores.has(order.storeId)) continue;
          const { externalOrderRef } = await orderClient.submitStoreOrder({
            messageId: message.id,
            campaignId: event.campaignId,
            supplierId: event.supplierId,
            startsOn: event.startsOn,
            endsOn: event.endsOn,
            order,
          });
          const plannedUnits = order.lines.reduce((n, l) => n + l.plannedUnits, 0);
          const supportCents = order.lines.reduce((n, l) => n + l.plannedUnits * l.supportCentsPerUnit, 0);
          await db
            .insertInto('order_dispatches')
            .values({
              campaign_id: event.campaignId,
              store_id: order.storeId,
              message_id: message.id,
              status: 'dispatched',
              external_order_ref: externalOrderRef,
              line_count: order.lines.length,
              planned_units: plannedUnits,
              support_cents: supportCents,
            })
            .onConflict((oc) => oc.columns(['campaign_id', 'store_id']).doNothing())
            .execute();
          dispatchedStores++;
        }

        await db
          .insertInto('processed_messages')
          .values({
            message_id: message.id,
            consumer: ORDERING_CONSUMER,
            event_type: message.eventType,
          })
          .onConflict((oc) => oc.columns(['message_id', 'consumer']).doNothing())
          .execute();

        return { status: 'processed' as const, dispatchedStores };
      },
    ),
  );
}

// Runs handleOrderingMessage with bounded retries; after maxAttempts, stores the message
// in dead_letter_messages for inspection and replay.
export async function deliverWithRetry(
  db: Db,
  orderClient: OrderClient,
  message: BusMessage,
  options: { maxAttempts?: number } = {},
): Promise<ConsumeOutcome | { status: 'dead_lettered'; deadLetterId: string; reason: string }> {
  const maxAttempts = options.maxAttempts ?? 3;
  let lastError = 'Unknown error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await handleOrderingMessage(db, orderClient, message);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }

  const { id } = await db
    .insertInto('dead_letter_messages')
    .values({
      message_id: message.id,
      consumer: ORDERING_CONSUMER,
      event_type: message.eventType,
      aggregate_id: message.aggregateId,
      payload: message.payload,
      traceparent: message.traceparent,
      reason: lastError,
      attempts: maxAttempts,
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  return { status: 'dead_lettered', deadLetterId: id, reason: lastError };
}

// Re-publishes a dead-lettered message after the underlying cause is fixed.
// Claims the row atomically first so two concurrent replay calls cannot publish twice;
// if publishing fails, clears replayed_at so the operator can retry.
export async function replayDeadLetter(db: Db, bus: MessageBus, deadLetterId: string): Promise<boolean> {
  const row = await db
    .updateTable('dead_letter_messages')
    .set({ replayed_at: new Date() })
    .where('id', '=', deadLetterId)
    .where('replayed_at', 'is', null)
    .returningAll()
    .executeTakeFirst();
  if (!row) return false;

  try {
    await bus.publish({
      id: row.message_id,
      eventType: row.event_type,
      aggregateId: row.aggregate_id,
      payload: row.payload,
      traceparent: row.traceparent,
    });
  } catch (error) {
    await db
      .updateTable('dead_letter_messages')
      .set({ replayed_at: null })
      .where('id', '=', deadLetterId)
      .execute();
    throw error;
  }

  if (row.consumer === OUTBOX_RELAY_CONSUMER) {
    await db
      .updateTable('outbox_events')
      .set({ published_at: new Date(), dead_lettered_at: null, locked_until: null, last_error: null })
      .where('id', '=', row.message_id)
      .execute();
  }
  return true;
}

export interface ServiceBusConsumerOptions extends ServiceBusOptions {
  subscription: string;
  db: Db;
  orderClient: OrderClient;
  maxDeliveryCount?: number;
  onError?: (error: Error) => void;
}

// Subscribes to an Azure Service Bus topic subscription and dispatches confirmed campaigns.
export function startServiceBusConsumer(options: ServiceBusConsumerOptions) {
  const maxDeliveryCount = options.maxDeliveryCount ?? 5;
  const client = options.connectionString
    ? new ServiceBusClient(options.connectionString)
    : new ServiceBusClient(options.namespace!, new DefaultAzureCredential());
  const receiver = client.createReceiver(options.topic, options.subscription, { receiveMode: 'peekLock' });

  // autoCompleteMessages: false because we settle every message explicitly (complete / abandon / deadLetter).
  const subscription = receiver.subscribe(
    {
      async processMessage(raw: ServiceBusReceivedMessage) {
        const props = raw.applicationProperties ?? {};
        const message: BusMessage = {
          id: String(raw.messageId ?? ''),
          eventType: raw.subject ?? CAMPAIGN_CONFIRMED_EVENT,
          aggregateId: String(props.aggregateId ?? ''),
          payload: raw.body,
          traceparent: typeof props.traceparent === 'string' ? props.traceparent : null,
        };
        try {
          await handleOrderingMessage(options.db, options.orderClient, message);
          await receiver.completeMessage(raw);
        } catch (error) {
          // AMQP delivery_count counts prior failed attempts (0 on first delivery).
          const attempt = (raw.deliveryCount ?? 0) + 1;
          const reason = error instanceof Error ? error.message : String(error);
          if (attempt >= maxDeliveryCount) {
            const safeMessageId = z.uuid().safeParse(message.id).success ? message.id : randomUUID();
            const safeAggregateId = z.uuid().safeParse(message.aggregateId).success ? message.aggregateId : safeMessageId;
            await options.db
              .insertInto('dead_letter_messages')
              .values({
                message_id: safeMessageId,
                consumer: ORDERING_CONSUMER,
                event_type: message.eventType,
                aggregate_id: safeAggregateId,
                payload: message.payload ?? {},
                traceparent: message.traceparent,
                reason,
                attempts: attempt,
              })
              .execute();
            await receiver.deadLetterMessage(raw, {
              deadLetterReason: 'MaxRetriesExceeded',
              deadLetterErrorDescription: reason,
            });
          } else {
            await receiver.abandonMessage(raw);
          }
        }
      },
      async processError(args) {
        options.onError?.(args.error);
      },
    },
    { autoCompleteMessages: false },
  );

  return {
    async close() {
      await subscription.close();
      await receiver.close();
      await client.close();
    },
  };
}

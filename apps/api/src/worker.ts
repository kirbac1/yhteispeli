// Background worker: relays transactional outbox rows to Azure Service Bus (or an
// in-process broker locally) and runs the idempotent ordering consumer.
// Shares the codebase and database with the API (docs/adr/0001-modular-monolith.md).
import { telemetry } from './instrument';
import { readWorkerConfig } from './config';
import { createDb } from './db';
import {
  createServiceBusPublisher,
  deliverWithRetry,
  InMemoryBus,
  relayOutboxBatch,
  simulatedOrderClient,
  startServiceBusConsumer,
} from './messaging';

function loadConfig() {
  try {
    return readWorkerConfig(process.env);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

const config = loadConfig();
const db = createDb(config.databaseUrl);
const useServiceBus = Boolean(config.serviceBusNamespace || config.serviceBusConnectionString);

const localBus = new InMemoryBus();
const bus = useServiceBus
  ? createServiceBusPublisher({
      namespace: config.serviceBusNamespace,
      connectionString: config.serviceBusConnectionString,
      topic: config.serviceBusTopic,
    })
  : localBus;

const consumer = useServiceBus
  ? startServiceBusConsumer({
      namespace: config.serviceBusNamespace,
      connectionString: config.serviceBusConnectionString,
      topic: config.serviceBusTopic,
      subscription: config.serviceBusSubscription,
      db,
      orderClient: simulatedOrderClient,
      onError: (err) => console.error('Service Bus consumer error:', err.message),
    })
  : null;

let stopping = false;
let timer: NodeJS.Timeout | null = null;
let currentTick: Promise<void> | null = null;

async function runTick() {
  try {
    const result = await relayOutboxBatch(db, bus);
    if (result.claimed > 0) {
      console.log(
        `outbox relay: claimed=${result.claimed} published=${result.published} failed=${result.failed} deadLettered=${result.deadLettered}`,
      );
    }
    if (!useServiceBus) {
      let message = localBus.take();
      while (message && !stopping) {
        const outcome = await deliverWithRetry(db, simulatedOrderClient, message);
        console.log(`local ordering consumer: message=${message.id} outcome=${outcome.status}`);
        message = localBus.take();
      }
    }
  } catch (error) {
    console.error('worker tick failed:', (error as Error).message);
  }
}

function scheduleNext() {
  if (stopping) return;
  currentTick = runTick().finally(() => {
    currentTick = null;
    if (!stopping) {
      timer = setTimeout(scheduleNext, config.workerPollMs);
    }
  });
}

const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  if (timer) clearTimeout(timer);
  // Wait for any in-flight relay/consumer tick to finish before tearing down bus and db.
  await currentTick;
  await consumer?.close();
  await bus.close();
  await db.destroy();
  await telemetry.shutdown();
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

console.log(
  `yhteispeli-worker started (${useServiceBus ? `Azure Service Bus topic=${config.serviceBusTopic}` : 'local in-memory bus'}, poll=${config.workerPollMs}ms)`,
);
scheduleNext();

export interface EntraConfig {
  tenantId: string;
  clientId: string;
}

export interface Config {
  databaseUrl: string;
  devAuthSecret: string | null;
  entra: EntraConfig | null;
  host: string;
  port: number;
}

export interface WorkerConfig {
  databaseUrl: string;
  serviceBusNamespace: string | null;
  serviceBusConnectionString: string | null;
  serviceBusTopic: string;
  serviceBusSubscription: string;
  workerPollMs: number;
}

export function readWorkerConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. For local development run from the repo root with .env.development.');
  }
  const workerPollMs = Number(env.WORKER_POLL_MS ?? 5000);
  if (!Number.isInteger(workerPollMs) || workerPollMs < 100 || workerPollMs > 300_000) {
    throw new Error(`WORKER_POLL_MS must be an integer between 100 and 300000, not "${env.WORKER_POLL_MS}".`);
  }
  return {
    databaseUrl,
    serviceBusNamespace: env.SERVICE_BUS_NAMESPACE?.trim() || null,
    serviceBusConnectionString: env.SERVICE_BUS_CONNECTION_STRING?.trim() || null,
    serviceBusTopic: env.SERVICE_BUS_TOPIC?.trim() || 'campaign-events',
    serviceBusSubscription: env.SERVICE_BUS_SUBSCRIPTION?.trim() || 'ordering',
    workerPollMs,
  };
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. For local development run "npm run dev" from the repo root; it reads .env.development.');
  }

  const devAuth = env.DEV_AUTH === '1';
  // The dev sign-in lets anyone act as any user. A deployed demo with made-up data may
  // want exactly that, but only when it says so.
  if (devAuth && env.NODE_ENV === 'production' && env.PUBLIC_DEMO !== '1') {
    throw new Error(
      'DEV_AUTH=1 lets anyone sign in as any user. With NODE_ENV=production it also needs PUBLIC_DEMO=1, for a deliberate public demo with made-up data.',
    );
  }

  const tenantId = env.ENTRA_TENANT_ID?.trim() || null;
  const clientId = env.ENTRA_CLIENT_ID?.trim() || null;
  if ((tenantId && !clientId) || (!tenantId && clientId)) {
    throw new Error('Entra ID sign-in needs both ENTRA_TENANT_ID and ENTRA_CLIENT_ID.');
  }
  const entra = tenantId && clientId ? { tenantId, clientId } : null;

  if (!devAuth && !entra) {
    throw new Error(
      'No sign-in method is configured. Set ENTRA_TENANT_ID and ENTRA_CLIENT_ID for Entra ID, or DEV_AUTH=1 for local development.',
    );
  }

  let devAuthSecret: string | null = null;
  if (devAuth) {
    devAuthSecret = env.DEV_AUTH_SECRET ?? '';
    if (devAuthSecret.length < 16) {
      throw new Error('DEV_AUTH=1 needs DEV_AUTH_SECRET of at least 16 characters.');
    }
  }

  const port = Number(env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be a number between 1 and 65535, not "${env.PORT}".`);
  }

  return {
    databaseUrl,
    devAuthSecret,
    entra,
    host: env.HOST ?? '127.0.0.1',
    port,
  };
}

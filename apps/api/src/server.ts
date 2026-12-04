import { telemetry } from './instrument';
import { buildApp } from './app';
import { devTokens, entraTokens } from './auth';
import { readConfig } from './config';
import { createDb } from './db';

function loadConfig() {
  try {
    return readConfig(process.env);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

const config = loadConfig();

const db = createDb(config.databaseUrl);
const dev = config.devAuthSecret ? devTokens(config.devAuthSecret) : null;
const verifier = config.entra ? entraTokens(config.entra) : dev!;
const auth = config.entra ? (dev ? 'entra+demo' : 'entra') : 'demo';
const app = buildApp({ db, verifier, signDevToken: dev?.sign, logger: true, auth });

const shutdown = async () => {
  await app.close();
  await db.destroy();
  await telemetry.shutdown();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  console.error(`Could not start the API on ${config.host}:${config.port}: ${(error as Error).message}`);
  await db.destroy();
  await telemetry.shutdown();
  process.exit(1);
}

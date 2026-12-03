// Gives the test run an empty, migrated database. Uses a separate database from the one
// "npm run dev" works on, so running the tests never touches your local data.
import pg from 'pg';
import { migrate } from '../src/migrate';

export const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgres://yhteispeli:yhteispeli@localhost:5433/yhteispeli_test';

export default async function setup() {
  const url = new URL(testDatabaseUrl);
  const name = url.pathname.slice(1);
  const adminUrl = new URL(testDatabaseUrl);
  adminUrl.pathname = '/postgres';

  const admin = new pg.Client({ connectionString: adminUrl.href });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(
      `Postgres is not reachable at ${url.host} (${(error as Error).message}). Start it with "npm run db:up", or set TEST_DATABASE_URL.`,
    );
  }
  const exists = await admin.query('select 1 from pg_database where datname = $1', [name]);
  if (!exists.rowCount) await admin.query(`create database "${name.replaceAll('"', '')}"`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: testDatabaseUrl });
  await pool.query('drop schema public cascade; create schema public');
  await migrate(pool);
  await pool.end();
}

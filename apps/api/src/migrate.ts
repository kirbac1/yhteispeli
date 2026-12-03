// Applies migrations/*.sql in name order, each once and in its own transaction.
// Plain SQL keeps the schema readable by anyone who knows Postgres.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));

export async function migrate(pool: pg.Pool, log: (line: string) => void = () => {}) {
  await pool.query(
    'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())',
  );
  const done = new Set(
    (await pool.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(await readFile(dir + file, 'utf8'));
      await client.query('insert into schema_migrations (name) values ($1)', [file]);
      await client.query('commit');
      log(`applied ${file}`);
    } catch (error) {
      await client.query('rollback');
      throw new Error(`Migration ${file} failed and was rolled back: ${(error as Error).message}`);
    } finally {
      client.release();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set. Run "npm run db:migrate" from the repo root.');
    process.exit(1);
  }
  const pool = new pg.Pool({ connectionString: url });
  try {
    await migrate(pool, console.log);
    console.log('migrations up to date');
  } catch (error) {
    console.error((error as Error).message);
    if ((error as NodeJS.ErrnoException).code === 'ECONNREFUSED') {
      console.error('Postgres is not running. Start it with "npm run db:up".');
    }
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

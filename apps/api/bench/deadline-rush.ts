// The reply-by deadline, measured: many stores reply at once, suppliers confirm in the middle of
// it, and two people save the same reply at the same moment. Runs the real API over HTTP against
// a real Postgres, then checks the database for lost updates and torn totals.
//
//   npm run db:up && npm run bench -w @yhteispeli/api
//
// Uses its own database (yhteispeli_bench, emptied on every run) and writes docs/benchmark.json,
// which the web app's /system page shows.
import { writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import pg from 'pg';
import { buildApp } from '../src/app';
import { devTokens } from '../src/auth';
import { createDb } from '../src/db';
import { helsinkiDate } from '../src/domain';
import { migrate } from '../src/migrate';
import { resetData, seed, type SeedResult } from '../src/seed';

const databaseUrl = process.env.BENCH_DATABASE_URL ?? 'postgres://yhteispeli:yhteispeli@localhost:5433/yhteispeli_bench';
const STORES = Number(process.env.BENCH_STORES ?? 1000);
const CONCURRENCY = Number(process.env.BENCH_CONCURRENCY ?? 100);
const RACE_CAMPAIGNS = 10;
const RACE_STORES = 100;
const PAIRS = 200;

// --- helpers -------------------------------------------------------------------------------

type Sample = { ms: number; status: number };

async function pool<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i]!, i);
      }
    }),
  );
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
const round = (n: number) => Math.round(n * 10) / 10;

function summarize(samples: Sample[], wallMs: number) {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const statuses: Record<string, number> = {};
  for (const s of samples) statuses[s.status] = (statuses[s.status] ?? 0) + 1;
  return {
    requests: samples.length,
    perSecond: Math.round(samples.length / (wallMs / 1000)),
    p50: round(pct(ms, 50)),
    p95: round(pct(ms, 95)),
    p99: round(pct(ms, 99)),
    max: round(ms.at(-1) ?? 0),
    statuses,
  };
}

function fail(message: string): never {
  console.error(`\nFAILED: ${message}`);
  process.exit(1);
}

// --- setup ---------------------------------------------------------------------------------

async function freshDatabase() {
  const url = new URL(databaseUrl);
  const name = url.pathname.slice(1);
  // The run empties the database: refuse anything that is not clearly a scratch one.
  if (!name.endsWith('_bench')) fail(`BENCH_DATABASE_URL must name a database ending in _bench, not "${name}"; every run empties it.`);
  const admin = new pg.Client({ connectionString: Object.assign(new URL(databaseUrl), { pathname: '/postgres' }).href });
  try {
    await admin.connect();
  } catch (error) {
    fail(`Postgres is not reachable at ${url.host} (${(error as Error).message}). Start it with "npm run db:up".`);
  }
  const exists = await admin.query('select 1 from pg_database where datname = $1', [name]);
  if (!exists.rowCount) await admin.query(`create database "${name}"`);
  await admin.end();
  const p = new pg.Pool({ connectionString: databaseUrl });
  await p.query('drop schema public cascade; create schema public');
  await migrate(p);
  const version = (await p.query<{ server_version: string }>('show server_version')).rows[0]!.server_version;
  await p.end();
  return version;
}

async function main() {
  console.log(`Preparing ${databaseUrl.replace(/:[^:@/]+@/, ':***@')} with ${STORES} stores...`);
  const postgres = await freshDatabase();
  const seedDb = createDb(databaseUrl, { lockTimeoutMs: 0, statementTimeoutMs: 0 });
  const today = helsinkiDate(new Date());
  await resetData(seedDb);
  const data: SeedResult = await seed(seedDb, { suppliers: 3, stores: STORES, today, demoCampaigns: false });
  await seedDb.destroy();

  // The API exactly as deployed: production pool size and timeouts, one process.
  const db = createDb(databaseUrl);
  const tokens = devTokens('bench-secret-at-least-16-chars');
  const app = buildApp({ db, verifier: tokens, signDevToken: tokens.sign });
  const base = await app.listen({ host: '127.0.0.1', port: 0 });

  const tokenCache = new Map<string, string>();
  const token = async (userId: string) => tokenCache.get(userId) ?? tokenCache.set(userId, await tokens.sign(userId)).get(userId)!;
  async function call(actor: { userId: string; orgId: string }, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const started = performance.now();
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await token(actor.userId)}`,
        'x-organization-id': actor.orgId,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (res.status === 204 ? null : await res.json()) as Record<string, unknown> | null;
    return { status: res.status, ms: performance.now() - started, json };
  }

  const supplier = data.suppliers[0]!;
  const day = (offset: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  async function campaignFor(stores: SeedResult['stores'], title: string) {
    const created = await call(supplier, 'POST', '/campaigns', {
      title,
      replyBy: day(5),
      startsOn: day(10),
      endsOn: day(16),
      products: supplier.productIds.slice(0, 3).map((productId) => ({ productId, promoPriceCents: 50, supportCentsPerUnit: 10 })),
    });
    if (created.status !== 201) fail(`could not create a campaign: ${created.status} ${JSON.stringify(created.json)}`);
    const id = created.json!.id as string;
    const proposed = await call(supplier, 'POST', `/campaigns/${id}/propose`, { storeIds: stores.map((s) => s.orgId) });
    if (proposed.status !== 200) fail(`could not propose: ${proposed.status} ${JSON.stringify(proposed.json)}`);
    return id;
  }
  const units = (i: number) => 12 + (i % 10) * 6;
  const replyBody = (i: number) => ({
    status: 'accepted',
    display: i % 2 ? 'shelf' : 'end_cap',
    lines: supplier.productIds.slice(0, 3).map((productId) => ({ productId, plannedUnits: units(i) })),
  });
  const accepted = async (id: string) =>
    (
      await sql<{ units: number; stores: number }>`
        select coalesce(sum(l.planned_units), 0)::int as units, count(distinct p.store_id)::int as stores
        from participations p join participation_lines l using (campaign_id, store_id)
        where p.campaign_id = ${id} and p.status = 'accepted'`.execute(db)
    ).rows[0]!;

  // 1. Deadline rush: every store replies to one campaign, CONCURRENCY at a time, while
  //    other stores keep loading their lists.
  console.log(`1/3 deadline rush: ${STORES} replies + ${STORES} list reads, ${CONCURRENCY} in flight...`);
  const rushId = await campaignFor(data.stores, 'Deadline rush');
  const writes: Sample[] = [];
  const reads: Sample[] = [];
  const jobs = data.stores.flatMap((store, i) => [
    { kind: 'write' as const, store, i },
    { kind: 'read' as const, store, i },
  ]);
  let started = performance.now();
  await pool(jobs, CONCURRENCY, async (job) => {
    if (job.kind === 'write') {
      const r = await call(job.store, 'PUT', `/campaigns/${rushId}/participations/${job.store.orgId}`, replyBody(job.i), { 'if-match': '"1"' });
      writes.push(r);
    } else {
      reads.push(await call(job.store, 'GET', '/campaigns?state=awaiting&limit=25'));
    }
  });
  const rushWall = performance.now() - started;
  const rushTotals = await accepted(rushId);
  const expectedUnits = data.stores.reduce((sum, _s, i) => sum + units(i) * 3, 0);
  const rush = {
    writes: summarize(writes, rushWall),
    reads: summarize(reads, rushWall),
    wallSeconds: round(rushWall / 1000),
    lostUpdates: expectedUnits - rushTotals.units,
  };

  // 2. Confirm in the middle: each campaign gets RACE_STORES replies and its confirm at the
  //    same time. Every reply must land either before the confirm (and be in its order) or
  //    after it (and get 409), never half in.
  console.log(`2/3 confirm during replies: ${RACE_CAMPAIGNS} campaigns x ${RACE_STORES} stores...`);
  const raceStores = data.stores.slice(0, RACE_STORES);
  const races: { torn: number; replies: Sample[]; confirms: Sample[] } = { torn: 0, replies: [], confirms: [] };
  started = performance.now();
  for (let c = 0; c < RACE_CAMPAIGNS; c++) {
    const id = await campaignFor(raceStores, `Race ${c + 1}`);
    // One store accepts first, so the confirm has something to confirm.
    await call(raceStores[0]!, 'PUT', `/campaigns/${id}/participations/${raceStores[0]!.orgId}`, replyBody(0), { 'if-match': '"1"' });
    const rest = raceStores.slice(1);
    const half = Math.floor(rest.length / 2);
    const tasks: Promise<void>[] = [];
    await pool(rest, CONCURRENCY, async (store, i) => {
      if (i === half) tasks.push(call(supplier, 'POST', `/campaigns/${id}/confirm`).then((r) => void races.confirms.push(r)));
      races.replies.push(await call(store, 'PUT', `/campaigns/${id}/participations/${store.orgId}`, replyBody(i + 1), { 'if-match': '"1"' }));
    });
    await Promise.all(tasks);
    const event = await db.selectFrom('outbox_events').select('payload').where('aggregate_id', '=', id).executeTakeFirst();
    const orders = ((event?.payload as { orders?: { lines: { plannedUnits: number }[] }[] })?.orders ?? []);
    const inEvent = orders.reduce((sum, o) => sum + o.lines.reduce((s, l) => s + l.plannedUnits, 0), 0);
    const inDb = await accepted(id);
    if (inEvent !== inDb.units || orders.length !== inDb.stores) races.torn++;
  }
  const raceWall = performance.now() - started;
  const race = {
    replies: summarize(races.replies, raceWall),
    confirms: summarize(races.confirms, raceWall),
    tornTotals: races.torn,
  };

  // 3. Two people, one reply: both send If-Match "1" at the same instant.
  console.log(`3/3 same reply saved twice at once: ${PAIRS} pairs...`);
  const pairId = await campaignFor(data.stores.slice(0, PAIRS), 'Two writers');
  const pairSamples: Sample[] = [];
  let pairsOk = 0;
  let pairLost = 0;
  started = performance.now();
  await pool(data.stores.slice(0, PAIRS), Math.max(1, CONCURRENCY / 2), async (store, i) => {
    const url = `/campaigns/${pairId}/participations/${store.orgId}`;
    const [a, b] = await Promise.all([
      call(store, 'PUT', url, replyBody(i), { 'if-match': '"1"' }),
      call(store, 'PUT', url, replyBody(i + 5), { 'if-match': '"1"' }),
    ]);
    pairSamples.push(a, b);
    if ([a.status, b.status].sort().join() === '200,412') pairsOk++;
    const winner = a.status === 200 ? i : i + 5;
    const row = await db
      .selectFrom('participation_lines')
      .select('planned_units')
      .where('campaign_id', '=', pairId)
      .where('store_id', '=', store.orgId)
      .executeTakeFirst();
    if (row?.planned_units !== units(winner)) pairLost++;
  });
  const pairs = { saves: summarize(pairSamples, performance.now() - started), pairs: PAIRS, oneWinnerOneConflict: pairsOk, lostUpdates: pairLost };

  const all = [...writes, ...reads, ...races.replies, ...races.confirms, ...pairSamples];
  const result = {
    ranAt: new Date().toISOString(),
    setup: {
      stores: STORES,
      inFlight: CONCURRENCY,
      api: 'One Node process, production pool (10 connections, 3 s lock_timeout, 10 s statement_timeout), real HTTP on localhost',
      postgres: `PostgreSQL ${postgres} in Docker`,
      machine: `${cpus()[0]?.model ?? 'unknown CPU'} x${cpus().length}, ${platform()} ${release()}, Node ${process.version}`,
    },
    deadlineRush: rush,
    confirmDuringReplies: race,
    twoWritersOneReply: pairs,
    totals: {
      requests: all.length,
      serverErrors: all.filter((s) => s.status >= 500 && s.status !== 503).length,
      busy503: all.filter((s) => s.status === 503).length,
      lostUpdates: rush.lostUpdates + pairs.lostUpdates,
      tornTotals: race.tornTotals,
    },
  };

  await app.close();
  await db.destroy();

  const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'benchmark.json');
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);

  const row = (name: string, s: ReturnType<typeof summarize>) =>
    `| ${name} | ${s.requests} | ${s.perSecond}/s | ${s.p50} | ${s.p95} | ${s.p99} | ${JSON.stringify(s.statuses)} |`;
  console.log(`\n${result.setup.machine}; ${result.setup.postgres}\n`);
  console.log('| Scenario | Requests | Throughput | p50 ms | p95 ms | p99 ms | Statuses |');
  console.log('|---|---|---|---|---|---|---|');
  console.log(row('Deadline rush: replies', rush.writes));
  console.log(row('Deadline rush: list reads', rush.reads));
  console.log(row('Replies during confirm', race.replies));
  console.log(row('Confirms', race.confirms));
  console.log(row('Same reply saved twice', pairs.saves));
  console.log(
    `\nLost updates: ${result.totals.lostUpdates} · Torn totals: ${race.tornTotals}/${RACE_CAMPAIGNS} · ` +
      `One winner + one 412: ${pairsOk}/${PAIRS} · 5xx: ${result.totals.serverErrors} · 503 busy: ${result.totals.busy503}`,
  );
  console.log(`Wrote ${out}`);

  if (result.totals.lostUpdates || race.tornTotals || result.totals.serverErrors || pairsOk !== PAIRS) {
    fail('a correctness check did not hold; see the numbers above.');
  }
}

await main();

// On-demand live traffic simulator for walking a reviewer through real-world concurrency,
// async ordering and end-to-end OpenTelemetry tracing without touching seeded demo campaigns.
//
// Local:
//   npm run demo:traffic -w @yhteispeli/api
//
// Live Azure (through the web /api proxy or directly against the API):
//   npm run demo:traffic -w @yhteispeli/api -- --url https://ca-yhteispeli-web.agreeablesky-2b0f9bd0.germanywestcentral.azurecontainerapps.io/api
import { randomBytes } from 'node:crypto';
import type {
  CampaignDetail,
  DevUsers,
  Display,
  OrderDispatch,
  Product,
  SystemStatus,
} from '@yhteispeli/contracts';
import { addDays, helsinkiDate } from '../src/domain';

type Actor = { userId: string; userName: string; orgId: string; orgName: string; role: string };
type Sample = { ms: number; status: number; label: string; traceId: string | null };

interface Options {
  url: string;
  stores: number;
  paceMs: number;
  concurrency: number;
  waitSeconds: number;
}

function parseArgs(argv: string[]): Options {
  let url = process.env.DEMO_API_URL ?? 'http://127.0.0.1:4000';
  let stores = 24;
  let paceMs = 160;
  let concurrency = 6;
  let waitSeconds = 30;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      console.log(`Usage: npm run demo:traffic -w @yhteispeli/api -- [options]

Options:
  --url <base>       API base URL (default: http://127.0.0.1:4000)
                     Accepts either the API URL or the web proxy (<web>/api).
  --stores <n>       Stores invited to the live demo campaign (1..60, default: 24)
  --pace-ms <ms>     Delay between store replies for live watching (default: 160)
  --fast             Shortcut for --pace-ms 20
  --concurrency <n>  Parallel store actors in wave 1 (1..12, default: 6)
  --wait <sec>       Max seconds to wait for async worker dispatches (default: 30)`);
      process.exit(0);
    } else if (arg === '--url' && argv[i + 1]) {
      url = argv[++i]!;
    } else if (arg === '--stores' && argv[i + 1]) {
      stores = Math.max(4, Math.min(60, Number(argv[++i]) || 24));
    } else if (arg === '--pace-ms' && argv[i + 1]) {
      paceMs = Math.max(0, Math.min(2000, Number(argv[++i]) || 0));
    } else if (arg === '--fast') {
      paceMs = 20;
    } else if (arg === '--concurrency' && argv[i + 1]) {
      concurrency = Math.max(1, Math.min(12, Number(argv[++i]) || 6));
    } else if (arg === '--wait' && argv[i + 1]) {
      waitSeconds = Math.max(5, Math.min(90, Number(argv[++i]) || 30));
    }
  }

  return { url: url.replace(/\/+$/, ''), stores, paceMs, concurrency, waitSeconds };
}

function newTraceparent() {
  const traceId = randomBytes(16).toString('hex');
  const spanId = randomBytes(8).toString('hex');
  return { traceId, traceparent: `00-${traceId}-${spanId}-01` };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
const round = (n: number) => Math.round(n * 10) / 10;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const samples: Sample[] = [];
  const tokenCache = new Map<string, string>();
  const startedWall = performance.now();

  let aborted = false;
  process.once('SIGINT', () => {
    aborted = true;
    console.log('\nStopping cleanly after in-flight requests...');
  });

  async function request<T>(
    label: string,
    method: string,
    path: string,
    options: { actor?: Actor; body?: unknown; ifMatch?: number } = {},
  ): Promise<{ status: number; body: T; traceId: string | null; ms: number; etag: string | null }> {
    const { traceId: sentTrace, traceparent } = newTraceparent();
    const headers: Record<string, string> = {
      accept: 'application/json',
      'accept-language': 'en',
      traceparent,
    };
    if (options.actor) {
      let token = tokenCache.get(options.actor.userId);
      if (!token) {
        const res = await fetch(`${opts.url}/dev/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', traceparent },
          body: JSON.stringify({ userId: options.actor.userId }),
        });
        if (!res.ok) throw new Error(`POST /dev/token failed (${res.status}): ${await res.text()}`);
        token = ((await res.json()) as { token: string }).token;
        tokenCache.set(options.actor.userId, token);
      }
      headers.authorization = `Bearer ${token}`;
      headers['x-organization-id'] = options.actor.orgId;
    }
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.ifMatch !== undefined) headers['if-match'] = `"${options.ifMatch}"`;

    const t0 = performance.now();
    const res = await fetch(`${opts.url}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const ms = round(performance.now() - t0);
    const traceId = res.headers.get('x-trace-id') ?? sentTrace;
    const etag = res.headers.get('etag');
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    samples.push({ ms, status: res.status, label, traceId });
    return { status: res.status, body: body as T, traceId, ms, etag };
  }

  console.log(`\nYhteispeli — On-Demand Live Demo Traffic`);
  console.log(`Target: ${opts.url}  |  Stores: ${opts.stores}  |  Pace: ${opts.paceMs}ms`);
  console.log('─'.repeat(76));

  // 1. Pre-flight system snapshot & actor discovery
  const sysBefore = await request<SystemStatus>('system', 'GET', '/system');
  if (sysBefore.status !== 200) {
    console.error(`GET /system answered ${sysBefore.status}. Is the API running with DEV_AUTH=1?`);
    process.exit(1);
  }
  console.log(
    `[system]   status=${sysBefore.body.status} db=${sysBefore.body.database.latencyMs}ms ` +
      `outbox(pending=${sysBefore.body.outbox.pending}, published=${sysBefore.body.outbox.published}) ` +
      `dispatched=${sysBefore.body.ordering.dispatched} dlq=${sysBefore.body.outbox.deadLettered + sysBefore.body.ordering.openDeadLetters} ` +
      `tracing=${sysBefore.body.tracing}`,
  );

  const usersRes = await request<DevUsers>('dev.users', 'GET', '/dev/users?limit=100');
  if (usersRes.status !== 200) {
    console.error(`GET /dev/users failed (${usersRes.status}). This script requires a demo environment (DEV_AUTH=1).`);
    process.exit(1);
  }

  const supplierRow = usersRes.body.supplier.find((u) => u.role === 'admin' || u.role === 'key_account');
  const chainRow = usersRes.body.chain.find((u) => u.role === 'admin') ?? usersRes.body.chain[0];
  if (!supplierRow) throw new Error('No supplier admin/key_account found in GET /dev/users.');

  const supplier: Actor = {
    userId: supplierRow.userId,
    userName: supplierRow.userName,
    orgId: supplierRow.organizationId,
    orgName: supplierRow.organization,
    role: supplierRow.role,
  };
  const chain: Actor | null = chainRow
    ? {
        userId: chainRow.userId,
        userName: chainRow.userName,
        orgId: chainRow.organizationId,
        orgName: chainRow.organization,
        role: chainRow.role,
      }
    : null;

  // Group reply-capable store people by store orgId; prefer stores with 2 colleagues first for real 412 races.
  const storeGroups = new Map<string, Actor[]>();
  for (const u of usersRes.body.store) {
    if (u.role !== 'retailer' && u.role !== 'manager') continue;
    const list = storeGroups.get(u.organizationId) ?? [];
    list.push({ userId: u.userId, userName: u.userName, orgId: u.organizationId, orgName: u.organization, role: u.role });
    storeGroups.set(u.organizationId, list);
  }
  const stores = [...storeGroups.values()]
    .sort((a, b) => b.length - a.length)
    .slice(0, opts.stores);
  if (stores.length < 4) throw new Error(`Need at least 4 stores with retailers/managers, found ${stores.length}.`);

  // 2. Supplier creates an isolated campaign and proposes it
  const prodRes = await request<Product[]>('products', 'GET', '/products', { actor: supplier });
  const chosenProducts = prodRes.body.slice(0, 2);
  if (chosenProducts.length === 0) throw new Error('Supplier has no products.');

  const now = new Date();
  const hhmm = now.toLocaleTimeString('en-GB', { timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit' });
  const today = helsinkiDate(now);
  const title = `Live demo rush ${hhmm}`;

  const created = await request<CampaignDetail>('campaign.create', 'POST', '/campaigns', {
    actor: supplier,
    body: {
      title,
      replyBy: addDays(today, 5),
      startsOn: addDays(today, 10),
      endsOn: addDays(today, 16),
      products: chosenProducts.map((p) => {
        const promoPriceCents = Math.max(10, Math.round(p.listPriceCents * 0.8));
        const supportCentsPerUnit = Math.max(5, Math.min(promoPriceCents, Math.round(p.listPriceCents * 0.12)));
        return { productId: p.id, promoPriceCents, supportCentsPerUnit };
      }),
    },
  });
  if (created.status !== 201) throw new Error(`POST /campaigns failed (${created.status}): ${JSON.stringify(created.body)}`);
  const campaignId = created.body.id;

  const proposed = await request<CampaignDetail>('campaign.propose', 'POST', `/campaigns/${campaignId}/propose`, {
    actor: supplier,
    body: { storeIds: stores.map((group) => group[0]!.orgId) },
  });
  if (proposed.status !== 200) throw new Error(`POST /propose failed (${proposed.status}): ${JSON.stringify(proposed.body)}`);

  const webBase = opts.url.endsWith('/api') ? opts.url.slice(0, -4) : opts.url.includes('127.0.0.1:4000') ? 'http://localhost:3000' : null;
  console.log(`[supplier] Created & proposed "${title}" to ${stores.length} stores (${proposed.ms}ms)`);
  if (webBase) {
    console.log(`           Watch live UI: ${webBase}/system  |  ${webBase}/supplier/${campaignId}`);
  }

  // Split stores: 2 for deliberate 412 colleague races, ~70% for normal wave, ~25% for confirm-vs-reply race
  const conflictStores = stores.slice(0, 2);
  const splitIdx = Math.max(conflictStores.length + 2, Math.floor(stores.length * 0.72));
  const wave1Stores = stores.slice(conflictStores.length, splitIdx);
  const raceStores = stores.slice(splitIdx);

  const displays: Display[] = ['shelf', 'end_cap', 'floor_stand'];
  const acceptBody = (seedIdx: number) => ({
    status: 'accepted' as const,
    display: displays[seedIdx % displays.length]!,
    lines: chosenProducts.map((p, j) => ({ productId: p.id, plannedUnits: ((seedIdx + j) % 4 + 2) * 12 })),
  });

  // 3. Deliberate same-store 412 collision + clean reload & retry
  let conflictTraceId: string | null = null;
  let conflictsCaught = 0;
  for (const [idx, group] of conflictStores.entries()) {
    if (aborted) break;
    const personA = group[0]!;
    const personB = group[1] ?? group[0]!;
    await request('store.open', 'GET', `/campaigns/${campaignId}`, { actor: personA });
    const [resA, resB] = await Promise.all([
      request('store.reply.race', 'PUT', `/campaigns/${campaignId}/participations/${personA.orgId}`, {
        actor: personA,
        body: acceptBody(idx + 1),
        ifMatch: 1,
      }),
      request('store.reply.race', 'PUT', `/campaigns/${campaignId}/participations/${personB.orgId}`, {
        actor: personB,
        body: acceptBody(idx + 3),
        ifMatch: 1,
      }),
    ]);
    const loser = resA.status === 412 ? { actor: personA, res: resA } : resB.status === 412 ? { actor: personB, res: resB } : null;
    if (loser) {
      conflictsCaught++;
      conflictTraceId ??= loser.res.traceId;
      const actorsLabel =
        personA.userId === personB.userId
          ? `${personA.userName}: phone vs web`
          : `${personA.userName} vs ${personB.userName}`;
      console.log(
        `[412 OCC]  ${personA.orgName}: simultaneous edit (${actorsLabel}) → 200 + 412 (${loser.res.ms}ms, trace=${loser.res.traceId})`,
      );
      // Loser reloads the winning version and saves cleanly with If-Match: "2"
      const reloaded = await request<CampaignDetail>('store.reload', 'GET', `/campaigns/${campaignId}`, { actor: loser.actor });
      const nextVersion = reloaded.body.participations[0]?.version ?? 2;
      const retry = await request('store.retry', 'PUT', `/campaigns/${campaignId}/participations/${loser.actor.orgId}`, {
        actor: loser.actor,
        body: acceptBody(idx + 5),
        ifMatch: nextVersion,
      });
      console.log(
        `[200 ok]   ${personA.orgName}: reloaded v${nextVersion}, retried with If-Match:"${nextVersion}" → ${retry.status} (new ETag=${retry.etag})`,
      );
    }
    if (opts.paceMs) await sleep(opts.paceMs);
  }

  // 4. Normal store wave + live chain overview polls
  let waveAccepted = 0;
  let waveDeclined = 0;
  let nextIdx = 0;
  await Promise.all(
    Array.from({ length: Math.min(opts.concurrency, wave1Stores.length) }, async (_, workerNum) => {
      while (nextIdx < wave1Stores.length && !aborted) {
        const i = nextIdx++;
        const actor = wave1Stores[i]![0]!;
        if (opts.paceMs) await sleep(Math.round(opts.paceMs * (0.5 + (i % 3) * 0.4)));
        await request('store.list', 'GET', '/campaigns?state=awaiting&limit=20', { actor });
        const decline = i % 5 === 4;
        const res = await request('store.reply', 'PUT', `/campaigns/${campaignId}/participations/${actor.orgId}`, {
          actor,
          body: decline ? { status: 'declined' } : acceptBody(i + 2),
          ifMatch: 1,
        });
        if (res.status === 200) {
          if (decline) waveDeclined++;
          else waveAccepted++;
        }
        if (workerNum === 0 && i % 4 === 0 && chain) {
          await request('chain.overview', 'GET', '/overview', { actor: chain });
        }
      }
    }),
  );
  console.log(`[wave 1]   ${wave1Stores.length} stores replied (${waveAccepted} accepted, ${waveDeclined} declined); chain polled /overview`);

  // 5. Mid-wave confirm (FOR UPDATE) racing simultaneously with straggler store replies (FOR SHARE)
  console.log(`[race]     Firing POST /confirm simultaneously with ${raceStores.length} straggler store replies...`);
  const confirmPromise = request<CampaignDetail>('campaign.confirm', 'POST', `/campaigns/${campaignId}/confirm`, {
    actor: supplier,
  });
  const stragglerPromises = raceStores.map((group, idx) =>
    request('store.straggler', 'PUT', `/campaigns/${campaignId}/participations/${group[0]!.orgId}`, {
      actor: group[0]!,
      body: acceptBody(idx + 10),
      ifMatch: 1,
    }),
  );

  const [confirmRes, ...stragglers] = await Promise.all([confirmPromise, ...stragglerPromises]);
  if (confirmRes.status !== 200) {
    throw new Error(`POST /confirm failed (${confirmRes.status}): ${JSON.stringify(confirmRes.body)}`);
  }
  const stragglersBefore = stragglers.filter((r) => r.status === 200).length;
  const stragglersBlocked = stragglers.filter((r) => r.status === 409).length;
  const confirmTraceId = confirmRes.traceId;
  console.log(
    `[confirm]  POST /campaigns/${campaignId}/confirm → 200 (${confirmRes.ms}ms, trace=${confirmTraceId})`,
  );
  console.log(
    `[FOR UPD]  Stragglers: ${stragglersBefore} committed before lock (200), ${stragglersBlocked} cleanly blocked after confirm (409)`,
  );

  // 6. Watch async outbox → Service Bus → ordering dispatches catch up
  const finalDetail = await request<CampaignDetail>('campaign.detail', 'GET', `/campaigns/${campaignId}`, { actor: supplier });
  const expectedAccepted = finalDetail.body.replies.accepted;
  const expectedUnits = finalDetail.body.plannedUnits;

  let dispatches: OrderDispatch[] = [];
  const deadline = performance.now() + opts.waitSeconds * 1000;
  let dispatchElapsedSec = 0;
  const pollStart = performance.now();
  while (performance.now() < deadline && !aborted) {
    const res = await request<OrderDispatch[]>('dispatches', 'GET', `/campaigns/${campaignId}/dispatches`, { actor: supplier });
    dispatches = res.body ?? [];
    dispatchElapsedSec = round((performance.now() - pollStart) / 1000);
    if (dispatches.length >= expectedAccepted) break;
    await sleep(1500);
  }

  const sysAfter = await request<SystemStatus>('system.after', 'GET', '/system');
  const dispatchedUnits = dispatches.reduce((sum, d) => sum + d.plannedUnits, 0);
  const tornTotals = dispatches.length === expectedAccepted && dispatchedUnits !== expectedUnits;

  // 7. Summary + ready-to-paste Application Insights KQL
  const latencies = samples.map((s) => s.ms).sort((a, b) => a - b);
  const statuses: Record<number, number> = {};
  for (const s of samples) statuses[s.status] = (statuses[s.status] ?? 0) + 1;
  const serverErrors = samples.filter((s) => s.status >= 500).length;
  const wallSec = round((performance.now() - startedWall) / 1000);

  console.log('─'.repeat(76));
  console.log(`SUMMARY (${wallSec}s wall time, ${samples.length} HTTP requests)`);
  console.log(`  Statuses : ${Object.entries(statuses).map(([k, v]) => `${k}×${v}`).join('  ')}`);
  console.log(`  Latency  : p50=${pct(latencies, 50)}ms  p95=${pct(latencies, 95)}ms  p99=${pct(latencies, 99)}ms`);
  console.log(`  OCC 412  : ${conflictsCaught}/${conflictStores.length} colleague races caught, reloaded & retried cleanly`);
  console.log(
    `  Async    : ${dispatches.length}/${expectedAccepted} store orders dispatched in ${dispatchElapsedSec}s ` +
      `(DB units=${expectedUnits}, dispatched units=${dispatchedUnits})`,
  );
  console.log(
    `  Health   : status=${sysAfter.body.status} db=${sysAfter.body.database.latencyMs}ms ` +
      `outbox.pending=${sysAfter.body.outbox.pending} openDLQ=${sysAfter.body.outbox.deadLettered + sysAfter.body.ordering.openDeadLetters}`,
  );
  console.log(
    `  Checks   : 5xx=${serverErrors}  tornTotals=${tornTotals ? 'YES (BUG!)' : '0'}`,
  );

  if (confirmTraceId) {
    console.log('\nPASTE INTO AZURE APPLICATION INSIGHTS → LOGS (END-TO-END SYNC + ASYNC WATERFALL):');
    console.log(`  union AppRequests, AppDependencies, AppExceptions`);
    console.log(`  | where OperationId == "${confirmTraceId}"`);
    console.log(`  | project TimeGenerated, AppRoleName, Type, Name, DurationMs, Success, ResultCode`);
    console.log(`  | order by TimeGenerated asc`);
  }
  if (conflictTraceId) {
    console.log(`\n412 OCC conflict trace id: ${conflictTraceId}`);
  }
  console.log('');

  if (serverErrors > 0 || tornTotals) process.exit(1);
}

main().catch((err) => {
  console.error(`\nLive demo simulator failed: ${(err as Error).message}`);
  process.exit(1);
});

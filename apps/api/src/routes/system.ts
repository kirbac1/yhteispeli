import type { SystemStatus } from '@yhteispeli/contracts';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type { Context } from '../context';
import { langOf } from '../errors';
import { ORDERING_CONSUMER } from '../messaging';

export type AuthMode = SystemStatus['auth'];

// The worker relays every few seconds (WORKER_POLL_MS); a confirm older than this on the
// outbox means the relay or the bus is stuck.
export const OUTBOX_LAG_LIMIT_SECONDS = 60;

function tracingMode(env: NodeJS.ProcessEnv): SystemStatus['tracing'] {
  if (env.APPLICATIONINSIGHTS_CONNECTION_STRING?.trim()) return 'application-insights';
  if (env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()) return 'otlp';
  return 'off';
}

// Chain-wide counts only, so it is public: a reviewer or an uptime check can read it without
// signing in, and it says nothing about any one supplier or store.
export function registerSystem(app: FastifyInstance, ctx: Context, auth: AuthMode) {
  app.get('/system', { config: { public: true } }, async (req, reply): Promise<SystemStatus> => {
    const fi = langOf(req.headers['accept-language']) === 'fi';
    const base = { checkedAt: ctx.now().toISOString(), auth, tracing: tracingMode(process.env) };

    const started = performance.now();
    try {
      await sql`select 1`.execute(ctx.db);
    } catch {
      reply.status(503);
      return {
        ...base,
        status: 'down',
        database: { ok: false, latencyMs: Math.round(performance.now() - started) },
        outbox: { pending: 0, oldestPendingSeconds: null, published: 0, deadLettered: 0, lastPublishedAt: null },
        ordering: { dispatched: 0, failed: 0, openDeadLetters: 0 },
        reasons: [fi ? 'Tietokantaan ei saada yhteyttä.' : 'The database is not reachable.'],
      };
    }
    const latencyMs = Math.round((performance.now() - started) * 10) / 10;

    const now = ctx.now();
    const [outbox, ordering] = await Promise.all([
      ctx.db
        .selectFrom('outbox_events')
        .select((eb) => [
          eb.fn.countAll<number>().filterWhere('published_at', 'is', null).filterWhere('dead_lettered_at', 'is', null).as('pending'),
          eb.fn.min('created_at').filterWhere('published_at', 'is', null).filterWhere('dead_lettered_at', 'is', null).as('oldest'),
          eb.fn.countAll<number>().filterWhere('published_at', 'is not', null).as('published'),
          eb.fn.countAll<number>().filterWhere('dead_lettered_at', 'is not', null).as('dead'),
          eb.fn.max('published_at').as('last'),
        ])
        .executeTakeFirstOrThrow(),
      sql<{ dispatched: number; failed: number; open: number }>`
        select
          (select count(*) from order_dispatches where status = 'dispatched') as dispatched,
          (select count(*) from order_dispatches where status = 'failed') as failed,
          (select count(*) from dead_letter_messages where replayed_at is null and consumer = ${ORDERING_CONSUMER}) as open
      `.execute(ctx.db),
    ]);
    const counts = ordering.rows[0]!;
    const oldest = outbox.oldest ? new Date(outbox.oldest as Date) : null;
    const oldestPendingSeconds = oldest ? Math.max(0, Math.round((now.getTime() - oldest.getTime()) / 1000)) : null;

    const reasons: string[] = [];
    if (oldestPendingSeconds !== null && oldestPendingSeconds > OUTBOX_LAG_LIMIT_SECONDS) {
      reasons.push(
        fi
          ? `Vanhin välittämätön tapahtuma on odottanut ${oldestPendingSeconds} s (raja ${OUTBOX_LAG_LIMIT_SECONDS} s): välittäjä tai Service Bus on jumissa.`
          : `The oldest unrelayed event has waited ${oldestPendingSeconds} s (limit ${OUTBOX_LAG_LIMIT_SECONDS} s): the relay or Service Bus is stuck.`,
      );
    }
    const dead = Number(outbox.dead) + Number(counts.open);
    if (dead > 0) {
      reasons.push(
        fi
          ? `${dead} viestiä odottaa käsittelyä hylättyjen jonossa (dead letter).`
          : `${dead} messages wait in the dead letters for someone to look at them.`,
      );
    }

    return {
      ...base,
      status: reasons.length ? 'degraded' : 'ok',
      database: { ok: true, latencyMs },
      outbox: {
        pending: Number(outbox.pending),
        oldestPendingSeconds,
        published: Number(outbox.published),
        deadLettered: Number(outbox.dead),
        lastPublishedAt: outbox.last ? new Date(outbox.last as Date).toISOString() : null,
      },
      ordering: { dispatched: Number(counts.dispatched), failed: Number(counts.failed), openDeadLetters: Number(counts.open) },
      reasons,
    };
  });
}

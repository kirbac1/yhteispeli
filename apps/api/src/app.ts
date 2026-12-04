import { trace } from '@opentelemetry/api';
import Fastify, { type FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z, ZodError } from 'zod';
import { actingAs, identify, ORGANIZATION_HEADER, type CurrentUser, type Identity, type TokenVerifier } from './auth';
import type { Context } from './context';
import type { Db } from './db';
import { helsinkiDate } from './domain';
import { AppError, langOf } from './errors';

const finnishIssue = z.locales.fi().localeError;
import { openApiDocument } from './openapi';
import { registerCampaigns } from './routes/campaigns';
import { registerDev } from './routes/dev';
import { registerMembers } from './routes/members';
import { registerReference } from './routes/reference';
import { registerSystem, type AuthMode } from './routes/system';

declare module 'fastify' {
  interface FastifyRequest {
    identity: Identity | null;
    user: CurrentUser | null;
  }
  interface FastifyContextConfig {
    // No token needed.
    public?: boolean;
    // A token is needed, but not a chosen organization (for /me, which lists them).
    anyOrganization?: boolean;
  }
  interface FastifyInstance {
    routeList: { method: string; url: string }[];
  }
}

export const TRACE_HEADER = 'x-trace-id';
// lock_not_available, query_canceled (statement_timeout) and deadlock_detected.
const BUSY_CODES = new Set(['55P03', '57014', '40P01']);

const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;

export function traceIdOf(traceparent: string | string[] | undefined): string | null {
  const span = trace.getActiveSpan()?.spanContext();
  if (span && trace.isSpanContextValid(span)) return span.traceId;
  const match = typeof traceparent === 'string' ? TRACEPARENT.exec(traceparent.trim()) : null;
  // All zeros is the spec's "invalid" id.
  return match && !/^0+$/.test(match[1]!) ? match[1]! : null;
}

export interface AppOptions {
  db: Db;
  verifier: TokenVerifier;
  // Present only with DEV_AUTH=1: registers the /dev sign-in routes.
  signDevToken?: (userId: string) => Promise<string>;
  now?: () => Date;
  logger?: boolean;
  // Shown on GET /system. Defaults to demo with the dev sign-in, else Entra ID.
  auth?: AuthMode;
}

export function buildApp(options: AppOptions): FastifyInstance {
  // Logs carry method, path, status and timing, never request bodies or tokens.
  const app = Fastify({ logger: options.logger ? { level: 'info' } : false });
  const now = options.now ?? (() => new Date());
  const ctx: Context = { db: options.db, today: () => helsinkiDate(now()), now };

  app.decorate('routeList', [] as { method: string; url: string }[]);
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) {
      if (method !== 'HEAD') app.routeList.push({ method, url: route.url });
    }
  });

  app.decorateRequest('identity', null);
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    // Unknown paths fall through to the 404 handler rather than asking for a token.
    if (!req.routeOptions.url || req.routeOptions.config.public) return;
    req.identity = await identify(req, options.db, options.verifier);
    if (req.routeOptions.config.anyOrganization) return;
    const organization = req.headers[ORGANIZATION_HEADER];
    req.user = actingAs(req.identity, typeof organization === 'string' ? organization : undefined);
  });

  // The trace id goes back on every response, so a support ticket, a curl or the web app can
  // name the exact trace to open in Application Insights. With tracing on it is the request's
  // span; otherwise the caller's W3C traceparent, which the span would have continued anyway.
  app.addHook('onSend', async (req, reply) => {
    const id = traceIdOf(req.headers.traceparent);
    if (id) reply.header(TRACE_HEADER, id);
  });

  // Messages come back in the language the request's Accept-Language asks for.
  app.setErrorHandler((error, req, reply) => {
    const fi = langOf(req.headers['accept-language']) === 'fi';
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: 'invalid_request',
        message: fi
          ? 'Pyyntö ei kelpaa. Korjattavat kohdat ovat kentässä issues.'
          : 'The request is not valid. See issues for what to fix.',
        issues: error.issues.map((i) => {
          const translated = fi ? finnishIssue(i as Parameters<typeof finnishIssue>[0]) : undefined;
          const message = typeof translated === 'string' ? translated : (translated?.message ?? i.message);
          return { path: i.path.join('.'), message };
        }),
      });
    }
    if (error instanceof AppError) {
      return reply.status(error.status).send({ error: error.code, message: error.text[fi ? 'fi' : 'en'] });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      // Fastify's own client errors, such as a body that is not JSON. Its wording stays as it is.
      const detail = (error as Error).message;
      return reply
        .status(status)
        .send({ error: 'invalid_request', message: fi ? `Pyyntö ei kelpaa: ${detail}` : detail });
    }
    const pgCode = (error as { code?: unknown }).code;
    if (typeof pgCode === 'string' && BUSY_CODES.has(pgCode)) {
      // Waited too long for a lock or a statement (db.ts timeouts), or lost a deadlock: nothing
      // was saved, so the same request is safe to send again.
      req.log.warn({ pgCode }, 'database busy');
      return reply
        .status(503)
        .header('retry-after', '1')
        .send({
          error: 'busy',
          message: fi
            ? 'Palvelu on juuri nyt ruuhkainen, eikä mitään tallennettu. Yritä hetken päästä uudelleen.'
            : 'The service is busy right now and nothing was saved. Try again in a moment.',
        });
    }
    req.log.error(error);
    return reply.status(500).send({
      error: 'internal',
      message: fi
        ? 'Meillä meni jotain pieleen. Virhe on kirjattu.'
        : 'Something went wrong on our side. It has been logged.',
    });
  });

  app.setNotFoundHandler((req, reply) => {
    const fi = langOf(req.headers['accept-language']) === 'fi';
    reply.status(404).send({
      error: 'not_found',
      message: fi
        ? `Polkua ${req.method} ${req.url} ei ole. Katso /openapi.json.`
        : `There is no ${req.method} ${req.url}. See /openapi.json.`,
    });
  });

  app.get('/health', { config: { public: true } }, async (_req, reply) => {
    try {
      await sql`select 1`.execute(options.db);
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false, message: 'The database is not reachable.' });
    }
  });
  app.get('/openapi.json', { config: { public: true } }, async () => openApiDocument(!!options.signDevToken));

  registerSystem(app, ctx, options.auth ?? (options.signDevToken ? 'demo' : 'entra'));
  registerReference(app, ctx);
  registerCampaigns(app, ctx);
  registerMembers(app, ctx);
  if (options.signDevToken) registerDev(app, ctx, options.signDevToken);

  return app;
}

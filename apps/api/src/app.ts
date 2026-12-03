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

export interface AppOptions {
  db: Db;
  verifier: TokenVerifier;
  // Present only with DEV_AUTH=1: registers the /dev sign-in routes.
  signDevToken?: (userId: string) => Promise<string>;
  now?: () => Date;
  logger?: boolean;
}

export function buildApp(options: AppOptions): FastifyInstance {
  // Logs carry method, path, status and timing, never request bodies or tokens.
  const app = Fastify({ logger: options.logger ? { level: 'info' } : false });
  const now = options.now ?? (() => new Date());
  const ctx: Context = { db: options.db, today: () => helsinkiDate(now()) };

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

  registerReference(app, ctx);
  registerCampaigns(app, ctx);
  registerMembers(app, ctx);
  if (options.signDevToken) registerDev(app, ctx, options.signDevToken);

  return app;
}

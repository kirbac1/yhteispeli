import type { FastifyRequest } from 'fastify';
import type { CurrentUser, Identity } from './auth';
import type { Db } from './db';
import { unauthorized } from './errors';

export interface Context {
  db: Db;
  today: () => string;
}

export function currentIdentity(req: FastifyRequest): Identity {
  if (!req.identity) throw unauthorized('Sign in first.', 'Kirjaudu ensin sisään.');
  return req.identity;
}

export function currentUser(req: FastifyRequest): CurrentUser {
  if (!req.user) throw unauthorized('Sign in first.', 'Kirjaudu ensin sisään.');
  return req.user;
}

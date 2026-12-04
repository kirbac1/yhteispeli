import { afterAll, beforeEach } from 'vitest';
import { buildApp } from '../src/app';
import { devTokens } from '../src/auth';
import { createDb, type DbTimeouts } from '../src/db';
import { resetData, seed, type Actor, type SeedResult } from '../src/seed';
import { testDatabaseUrl } from './global-setup';

// Every test runs on a fixed day, so reply-by checks do not depend on when tests run.
export const TODAY = '2027-03-01';
export const day = (offset: number) => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

// A small world: 2 suppliers with 5 products each, 4 stores (the 3rd and 4th run by one
// retailer), 1 chain office, and a few people with other roles (see SeedResult.people).
export function useTestApp(timeouts?: DbTimeouts) {
  const db = createDb(testDatabaseUrl, timeouts);
  const tokens = devTokens('test-secret-at-least-16-chars');
  let clock = new Date(`${TODAY}T10:00:00+02:00`);
  const app = buildApp({ db, verifier: tokens, signDevToken: tokens.sign, now: () => clock });
  const state = { data: undefined as unknown as SeedResult };

  beforeEach(async () => {
    clock = new Date(`${TODAY}T10:00:00+02:00`);
    await resetData(db);
    state.data = await seed(db, { suppliers: 2, stores: 4, today: TODAY, demoCampaigns: false });
  });

  afterAll(async () => {
    await app.close();
    await db.destroy();
  });

  // Calls the API as a person acting for an organization, the way the web app does.
  async function as(actor: Actor | null, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const token = actor ? await tokens.sign(actor.userId) : null;
    const res = await app.inject({
      method: method as 'GET',
      url,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(actor ? { 'x-organization-id': actor.orgId } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: res.statusCode, body: res.body ? res.json() : undefined, headers: res.headers };
  }

  return {
    app,
    db,
    as,
    get data() {
      return state.data;
    },
    setDay: (offset: number) => {
      clock = new Date(`${day(offset)}T10:00:00+02:00`);
    },
  };
}

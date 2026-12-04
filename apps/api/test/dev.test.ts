import { describe, expect, it } from 'vitest';
import { useTestApp } from './helpers';

const t = useTestApp();

describe('the sign-in list', () => {
  const users = (query = '') => t.as(null, 'GET', `/dev/users${query}`);

  it('searches people, organizations and regions on the server and says how many matched', async () => {
    const store = t.data.stores[1]!;
    const found = await users(`?q=${encodeURIComponent(store.name)}`);
    expect(found.status).toBe(200);
    expect(found.body.store.map((u: { organization: string }) => u.organization)).toEqual([store.name]);
    expect(found.body.matches).toEqual({ supplier: 0, store: 1, chain: 0 });

    const byRegion = await users('?q=uusimaa');
    expect(byRegion.body.matches.store).toBeGreaterThanOrEqual(4);
    expect((await users('?q=%25')).body.matches).toEqual({ supplier: 0, store: 0, chain: 0 });
  });

  it('caps each kind at the limit but keeps the total', async () => {
    const page = await users('?limit=1');
    expect(page.body.supplier).toHaveLength(1);
    expect(page.body.matches.supplier).toBeGreaterThan(1);
    // The retailer of two stores always comes along, so the sign-in picks can show them.
    const twoStores = t.data.stores[2]!.userId;
    expect(page.body.store.filter((u: { userId: string }) => u.userId === twoStores)).toHaveLength(2);
    expect((await users('?limit=101')).status).toBe(400);
  });
});

import { describe, expect, it } from 'vitest';
import { documentedRoutes, openApiDocument } from '../src/openapi';
import { useTestApp } from './helpers';

const t = useTestApp();

describe('OpenAPI document', () => {
  it('lists exactly the routes the API serves', async () => {
    await t.app.ready();
    const served = t.app.routeList.map((r) => `${r.method} ${r.url}`).sort();
    const documented = documentedRoutes.map((r) => `${r.method} ${r.url}`).sort();
    expect(served).toEqual(documented);
  });

  it('leaves the dev sign-in routes out when dev sign-in is off', () => {
    const paths = Object.keys(openApiDocument(false).paths);
    expect(paths).not.toContain('/dev/token');
    expect(paths).toContain('/campaigns/{id}/participations/{storeId}');
  });

  it('is served without a token', async () => {
    const res = await t.as(null, 'GET', '/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/campaigns'].post.requestBody.content['application/json'].schema.required).toEqual(
      expect.arrayContaining(['title', 'products']),
    );
  });
});

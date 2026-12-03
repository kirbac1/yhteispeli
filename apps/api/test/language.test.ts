import { describe, expect, it } from 'vitest';
import { finnishDate, langOf } from '../src/errors';
import { useTestApp } from './helpers';

const t = useTestApp();
const fi = { 'accept-language': 'fi-FI,fi;q=0.9,en;q=0.8' };

describe('choosing the language of an answer', () => {
  it.each([
    ['fi-FI,fi;q=0.9,en;q=0.8', 'fi'],
    ['en-US,en;q=0.9', 'en'],
    ['en;q=0.5, fi;q=0.8', 'fi'],
    ['sv-SE,fi;q=0.4', 'fi'],
    ['sv-SE', 'en'],
    ['fi;q=0', 'en'],
    ['', 'en'],
    [undefined, 'en'],
  ])('reads %j as %s', (header, lang) => {
    expect(langOf(header)).toBe(lang);
  });

  it('writes calendar days the Finnish way', () => {
    expect(finnishDate('2026-12-08')).toBe('8.12.2026');
  });
});

describe('answers in Finnish', () => {
  it('explains a missing permission in Finnish', async () => {
    const res = await t.as(t.data.stores[0]!, 'POST', '/campaigns', {}, fi);
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/^Roolilla .+ \(.+\) et voi luoda ja muuttaa kampanjoita\.$/);
  });

  it('reports invalid fields in Finnish', async () => {
    const english = await t.as(t.data.suppliers[0]!, 'POST', '/campaigns', { title: 'x', products: [] });
    const finnish = await t.as(t.data.suppliers[0]!, 'POST', '/campaigns', { title: 'x', products: [] }, fi);
    expect(finnish.status).toBe(400);
    expect(finnish.body.message).toMatch(/^Pyyntö ei kelpaa/);
    const title = (body: { issues: { path: string; message: string }[] }) => body.issues.find((i) => i.path === 'title')!.message;
    expect(title(finnish.body)).toMatch(/^Liian pieni/);
    expect(title(english.body)).toMatch(/^Too small/);
  });

  it('keeps English when the request asks for no language, and for unknown paths too', async () => {
    const missing = await t.as(t.data.suppliers[0]!, 'GET', '/campaigns/00000000-0000-4000-8000-000000000000');
    expect(missing.body.message).toMatch(/^There is no campaign/);
    const finnish = await t.as(t.data.suppliers[0]!, 'GET', '/campaigns/00000000-0000-4000-8000-000000000000', undefined, fi);
    expect(finnish.body.message).toBe('Tunnisteella ei löydy kampanjaa, jonka voisit nähdä.');
    const nowhere = await t.as(null, 'GET', '/nowhere', undefined, fi);
    expect(nowhere.status).toBe(404);
    expect(nowhere.body.message).toMatch(/^Polkua GET \/nowhere ei ole/);
  });
});

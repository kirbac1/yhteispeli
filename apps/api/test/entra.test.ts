import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { entraTokens } from '../src/auth';
import { readConfig } from '../src/config';
import { useTestApp } from './helpers';

const TENANT_ID = '11111111-1111-1111-1111-111111111111';
const CLIENT_ID = '22222222-2222-2222-2222-222222222222';
const ISSUER = `https://login.microsoftonline.com/${TENANT_ID}/v2.0`;

const t = useTestApp();

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = 'entra-key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  jwks = createLocalJWKSet({ keys: [publicJwk] });

  const other = await generateKeyPair('RS256');
  otherPrivateKey = other.privateKey;
});

function signEntra(
  claims: Record<string, unknown>,
  options: { key?: CryptoKey; issuer?: string; audience?: string; expiresIn?: string } = {},
) {
  return new SignJWT({ tid: TENANT_ID, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'entra-key-1' })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? `api://${CLIENT_ID}`)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '1h')
    .sign(options.key ?? privateKey);
}

describe('Entra ID token verification', () => {
  it('links an existing user by email on first sign-in, then resolves by oid even if email changes', async () => {
    const verifier = entraTokens({ tenantId: TENANT_ID, clientId: CLIENT_ID, keyResolver: jwks });
    const app = buildApp({ db: t.db, verifier });
    try {
      const storeAdmin = t.data.stores[0]!;
      const userRow = await t.db
        .selectFrom('users')
        .select(['id', 'email', 'name'])
        .where('id', '=', storeAdmin.userId)
        .executeTakeFirstOrThrow();

      const firstToken = await signEntra({
        oid: 'entra-oid-store-0',
        preferred_username: userRow.email.toUpperCase(),
        name: userRow.name,
      });
      const me1 = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${firstToken}` } });
      expect(me1.statusCode).toBe(200);
      expect(me1.json().id).toBe(userRow.id);
      expect(me1.json().memberships).toHaveLength(1);

      const stored = await t.db.selectFrom('users').select('entra_oid').where('id', '=', userRow.id).executeTakeFirstOrThrow();
      expect(stored.entra_oid).toBe('entra-oid-store-0');

      // Later sign-in resolves by immutable oid even when the user's UPN/email changed.
      const renamedToken = await signEntra({
        oid: 'entra-oid-store-0',
        preferred_username: 'renamed.person@example.test',
        name: userRow.name,
      });
      const me2 = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${renamedToken}` } });
      expect(me2.statusCode).toBe(200);
      expect(me2.json().id).toBe(userRow.id);
    } finally {
      await app.close();
    }
  });

  it('creates a user with zero memberships on first unknown Entra sign-in, and denies org routes until added', async () => {
    const verifier = entraTokens({ tenantId: TENANT_ID, clientId: CLIENT_ID, keyResolver: jwks });
    const app = buildApp({ db: t.db, verifier });
    try {
      const token = await signEntra({
        oid: 'entra-oid-brand-new',
        preferred_username: 'new.hire@example.test',
        name: 'Uusi Tekija',
      });
      const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } });
      expect(me.statusCode).toBe(200);
      expect(me.json()).toMatchObject({ email: 'new.hire@example.test', name: 'Uusi Tekija', memberships: [] });

      const campaigns = await app.inject({
        method: 'GET',
        url: '/campaigns',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(campaigns.statusCode).toBe(403);
      expect(campaigns.json().message).toMatch(/do not belong to any organization/);
    } finally {
      await app.close();
    }
  });

  it('accepts a B2B guest token whose preferred_username has #EXT# when email is valid', async () => {
    const verifier = entraTokens({ tenantId: TENANT_ID, clientId: CLIENT_ID, keyResolver: jwks });
    const app = buildApp({ db: t.db, verifier });
    try {
      const token = await signEntra({
        oid: 'entra-oid-b2b-guest',
        preferred_username: 'guest_supplier.test#EXT#@tenant.onmicrosoft.com',
        email: 'guest@supplier.test',
        name: 'B2B Vieras',
      });
      const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } });
      expect(me.statusCode).toBe(200);
      expect(me.json()).toMatchObject({ email: 'guest@supplier.test', name: 'B2B Vieras' });
    } finally {
      await app.close();
    }
  });

  it('returns 403 (not 500) when a different Entra oid presents an email already linked to another oid', async () => {
    const verifier = entraTokens({ tenantId: TENANT_ID, clientId: CLIENT_ID, keyResolver: jwks });
    const app = buildApp({ db: t.db, verifier });
    try {
      const first = await signEntra({ oid: 'entra-oid-first', email: 'shared@example.test', name: 'First' });
      expect((await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${first}` } })).statusCode).toBe(200);

      const second = await signEntra({ oid: 'entra-oid-second', email: 'shared@example.test', name: 'Second' });
      const resEn = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${second}` } });
      expect(resEn.statusCode).toBe(403);
      expect(resEn.json().message).toMatch(/already linked to another sign-in account/);

      const resFi = await app.inject({
        method: 'GET',
        url: '/me',
        headers: { authorization: `Bearer ${second}`, 'accept-language': 'fi-FI' },
      });
      expect(resFi.statusCode).toBe(403);
      expect(resFi.json().message).toMatch(/liitetty toiseen kirjautumistiliin/);
    } finally {
      await app.close();
    }
  });

  it('rejects wrong audience, wrong issuer, wrong tenant, expired token, or unknown signing key', async () => {
    const verifier = entraTokens({ tenantId: TENANT_ID, clientId: CLIENT_ID, keyResolver: jwks });
    const app = buildApp({ db: t.db, verifier });
    try {
      const badTokens = [
        await signEntra({ oid: 'o1', email: 'a@example.test' }, { audience: 'api://wrong-client' }),
        await signEntra({ oid: 'o2', email: 'a@example.test' }, { issuer: 'https://login.microsoftonline.com/other/v2.0' }),
        await signEntra({ oid: 'o3', tid: '99999999-9999-9999-9999-999999999999', email: 'a@example.test' }),
        await signEntra({ oid: 'o4', email: 'a@example.test' }, { expiresIn: '-10s' }),
        await signEntra({ oid: 'o5', email: 'a@example.test' }, { key: otherPrivateKey }),
      ];
      for (const token of badTokens) {
        const res = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } });
        expect(res.statusCode).toBe(401);
      }
    } finally {
      await app.close();
    }
  });
});

describe('readConfig auth guards', () => {
  it('accepts Entra ID in production without PUBLIC_DEMO', () => {
    const cfg = readConfig({
      DATABASE_URL: 'postgres://localhost/db',
      NODE_ENV: 'production',
      ENTRA_TENANT_ID: TENANT_ID,
      ENTRA_CLIENT_ID: CLIENT_ID,
    });
    expect(cfg.entra).toEqual({ tenantId: TENANT_ID, clientId: CLIENT_ID });
    expect(cfg.devAuthSecret).toBeNull();
  });

  it('refuses DEV_AUTH=1 in production without PUBLIC_DEMO=1', () => {
    expect(() =>
      readConfig({
        DATABASE_URL: 'postgres://localhost/db',
        NODE_ENV: 'production',
        DEV_AUTH: '1',
        DEV_AUTH_SECRET: '0123456789abcdef',
      }),
    ).toThrow(/PUBLIC_DEMO=1/);
  });

  it('refuses half-configured Entra ID', () => {
    expect(() =>
      readConfig({
        DATABASE_URL: 'postgres://localhost/db',
        ENTRA_TENANT_ID: TENANT_ID,
      }),
    ).toThrow(/both ENTRA_TENANT_ID and ENTRA_CLIENT_ID/);
  });
});

// Who is calling, which organization they act for, and what their role there allows.
//
// A token only proves identity. Memberships and roles come from our own tables, so
// Entra ID sign-in (RS256 verified against Entra's JWKS, mapped by oid) and the local
// dev stub share the same permission and scoping model. Roles stay in the app rather than
// in Entra because suppliers are outside companies and every store is the retailer's own
// business: each organization's admin manages its own people (see /members).
import type { FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import {
  permissionText,
  permissionTexts,
  roleLabel,
  roleLabels,
  roles,
  type OrgKind,
  type Permission,
  type Role,
} from '@yhteispeli/contracts';
import type { Db } from './db';
import { badRequest, forbidden, unauthorized } from './errors';

export interface MembershipRow {
  orgId: string;
  orgKind: OrgKind;
  orgName: string;
  region: string | null;
  role: Role;
  categories: string[] | null;
}

export interface Identity {
  id: string;
  name: string;
  email: string;
  memberships: MembershipRow[];
}

// The caller acting for one organization.
export interface CurrentUser extends MembershipRow {
  id: string;
  name: string;
  permissions: Permission[];
}

export type VerifiedPrincipal =
  | { kind: 'userId'; userId: string }
  | { kind: 'entra'; oid: string; email: string; name: string };

export interface TokenVerifier {
  verify(token: string): Promise<VerifiedPrincipal>;
}

const ISSUER = 'yhteispeli-dev';
const AUDIENCE = 'yhteispeli-api';
export const ORGANIZATION_HEADER = 'x-organization-id';

export function devTokens(secret: string) {
  const key = new TextEncoder().encode(secret);
  return {
    sign: (userId: string) =>
      new SignJWT({})
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(userId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt()
        .setExpirationTime('8h')
        .sign(key),
    verify: async (token: string): Promise<VerifiedPrincipal> => {
      const { payload } = await jwtVerify(token, key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      return { kind: 'userId', userId: z.uuid().parse(payload.sub) };
    },
  };
}

export interface EntraTokenOptions {
  tenantId: string;
  clientId: string;
  jwksUri?: string;
  keyResolver?: JWTVerifyGetKey;
}

const entraClaims = z.object({
  oid: z.string().min(1),
  tid: z.string().min(1),
  email: z.string().optional(),
  preferred_username: z.string().optional(),
  upn: z.string().optional(),
  name: z.string().trim().min(1).optional(),
});

// Verifies Microsoft Entra ID v2.0 JWTs against the tenant's JWKS.
// oid is the immutable subject inside a tenant (unlike email, which can change).
export function entraTokens(options: EntraTokenOptions): TokenVerifier {
  const issuer = `https://login.microsoftonline.com/${options.tenantId}/v2.0`;
  const jwks =
    options.keyResolver ??
    createRemoteJWKSet(
      new URL(options.jwksUri ?? `https://login.microsoftonline.com/${options.tenantId}/discovery/v2.0/keys`),
    );

  return {
    verify: async (token: string): Promise<VerifiedPrincipal> => {
      const { payload } = await jwtVerify(token, jwks, {
        issuer,
        audience: [options.clientId, `api://${options.clientId}`],
        algorithms: ['RS256'],
      });
      const claims = entraClaims.parse(payload);
      if (claims.tid !== options.tenantId) {
        throw new Error('Token tenant does not match configured ENTRA_TENANT_ID.');
      }
      // B2B guest accounts often carry a non-email #EXT# preferred_username alongside a real
      // email claim, so pick the first valid email across email, preferred_username and upn.
      const candidates = [claims.email, claims.preferred_username, claims.upn];
      const rawEmail = candidates.find((value) => value && z.email().safeParse(value).success);
      if (!rawEmail) {
        throw new Error('Entra token does not contain a valid email claim.');
      }
      const email = rawEmail.toLowerCase();
      const name = claims.name ?? email.split('@')[0] ?? email;
      return { kind: 'entra', oid: claims.oid, email, name };
    },
  };
}

// Resolves a verified principal to a local users row. On first Entra sign-in, links an
// existing unlinked email account or provisions a user with no memberships yet.
async function resolveUser(db: Db, principal: VerifiedPrincipal) {
  if (principal.kind === 'userId') {
    const user = await db
      .selectFrom('users')
      .select(['id', 'name', 'email'])
      .where('id', '=', principal.userId)
      .executeTakeFirst();
    if (!user) throw unauthorized('Your user no longer exists. Sign in again.', 'Käyttäjääsi ei enää ole. Kirjaudu uudelleen.');
    return user;
  }

  const byOid = await db
    .selectFrom('users')
    .select(['id', 'name', 'email'])
    .where('entra_oid', '=', principal.oid)
    .executeTakeFirst();
  if (byOid) return byOid;

  const linked = await db
    .updateTable('users')
    .set({ entra_oid: principal.oid })
    .where('email', '=', principal.email)
    .where('entra_oid', 'is', null)
    .returning(['id', 'name', 'email'])
    .executeTakeFirst();
  if (linked) return linked;

  try {
    const created = await db
      .insertInto('users')
      .values({ name: principal.name, email: principal.email, entra_oid: principal.oid })
      .onConflict((oc) => oc.column('entra_oid').doNothing())
      .returning(['id', 'name', 'email'])
      .executeTakeFirst();
    if (created) return created;
  } catch (error) {
    // Another Entra oid already owns this email address (unique constraint on users.email).
    if ((error as { code?: string }).code === '23505') {
      throw forbidden(
        'This email address is already linked to another sign-in account. Contact an administrator.',
        'Tämä sähköpostiosoite on jo liitetty toiseen kirjautumistiliin. Ota yhteyttä ylläpitäjään.',
      );
    }
    throw error;
  }

  return db
    .selectFrom('users')
    .select(['id', 'name', 'email'])
    .where('entra_oid', '=', principal.oid)
    .executeTakeFirstOrThrow();
}

export async function identify(req: FastifyRequest, db: Db, verifier: TokenVerifier): Promise<Identity> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw unauthorized(
      'Sign in first: send an "Authorization: Bearer <token>" header.',
      'Kirjaudu ensin sisään: lähetä otsake "Authorization: Bearer <token>".',
    );
  }
  let principal: VerifiedPrincipal;
  try {
    principal = await verifier.verify(header.slice('Bearer '.length));
  } catch {
    throw unauthorized(
      'Your sign-in token is invalid or has expired. Sign in again.',
      'Kirjautumistunnisteesi ei kelpaa tai se on vanhentunut. Kirjaudu uudelleen.',
    );
  }
  const user = await resolveUser(db, principal);
  const memberships = await db
    .selectFrom('memberships as m')
    .innerJoin('organizations as o', 'o.id', 'm.organization_id')
    .select(['o.id as orgId', 'o.kind as orgKind', 'o.name as orgName', 'o.region', 'm.role', 'm.categories'])
    .where('m.user_id', '=', user.id)
    .orderBy('o.name')
    .execute();
  return { ...user, memberships };
}

export function permissionsFor(kind: OrgKind, role: Role): Permission[] {
  return roles[kind][role] ?? [];
}

// Picks the organization the request acts for: the one named in X-Organization-Id, or
// the only one the person belongs to.
export function actingAs(identity: Identity, organizationId: string | undefined): CurrentUser {
  let membership: MembershipRow | undefined;
  if (organizationId) {
    membership = identity.memberships.find((m) => m.orgId === organizationId);
    if (!membership) throw forbidden('You are not a member of that organization.', 'Et kuulu siihen organisaatioon.');
  } else if (identity.memberships.length === 1) {
    membership = identity.memberships[0];
  } else if (identity.memberships.length === 0) {
    throw forbidden(
      'You do not belong to any organization yet. Ask an admin of your organization to add you.',
      'Et kuulu vielä mihinkään organisaatioon. Pyydä organisaatiosi pääkäyttäjää lisäämään sinut.',
    );
  } else {
    throw badRequest(
      'You belong to several organizations. Send an X-Organization-Id header to say which one you are acting for.',
      'Kuulut useaan organisaatioon. Kerro X-Organization-Id-otsakkeella, minkä puolesta toimit.',
    );
  }
  return {
    id: identity.id,
    name: identity.name,
    ...membership!,
    permissions: permissionsFor(membership!.orgKind, membership!.role),
  };
}

export function requirePermission(user: CurrentUser, permission: Permission) {
  if (!user.permissions.includes(permission)) {
    throw forbidden(
      `As ${roleLabel[user.role]} at ${user.orgName} you cannot ${permissionText[permission]}.`,
      `Roolilla ${roleLabels.fi[user.role]} (${user.orgName}) et voi ${permissionTexts.fi[permission]}.`,
    );
  }
}

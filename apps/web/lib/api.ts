'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError as ApiErrorBody, Me, Membership, OrgKind, Permission } from '@yhteispeli/contracts';
import { currentLang } from './i18n';
import { dictionaries } from './messages';

const text = () => dictionaries[currentLang()].common;

export interface Session {
  token: string;
  userName: string;
  // The organization this person is acting for, and every one they belong to.
  active: Membership;
  memberships: Membership[];
}

const KEY = 'yhteispeli.session';

export const home: Record<OrgKind, string> = { supplier: '/supplier', store: '/store', chain: '/chain' };

export function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    const session = raw ? (JSON.parse(raw) as Session) : null;
    // A session saved by an older version of the app has another shape: sign in again.
    return session?.active?.organization?.id && Array.isArray(session.memberships) ? session : null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session) {
  localStorage.setItem(KEY, JSON.stringify(session));
}

export function clearSession() {
  localStorage.removeItem(KEY);
}

export function can(permission: Permission): boolean {
  return readSession()?.active.permissions.includes(permission) ?? false;
}

// Signs in with a token and acts for one of the person's organizations.
export async function startSession(token: string, organizationId: string): Promise<Session> {
  const res = await fetch('/api/me', { headers: { authorization: `Bearer ${token}`, 'accept-language': currentLang() } });
  if (!res.ok) throw new ApiError(res.status, await res.json());
  const me = (await res.json()) as Me;
  const active = me.memberships.find((m) => m.organization.id === organizationId) ?? me.memberships[0];
  if (!active) throw new Error(text().noOrganization);
  const session = { token, userName: me.name, active, memberships: me.memberships };
  saveSession(session);
  return session;
}

// Reads the person's memberships again, after a change to people and roles. Goes home
// when their role in the active organization changed, or out when it is gone.
export async function refreshSession(): Promise<Session> {
  const session = readSession();
  if (!session) throw new Error(text().signInFirst);
  const me = await api<Me>('/me');
  const active = me.memberships.find((m) => m.organization.id === session.active.organization.id);
  if (!active) {
    const other = me.memberships[0];
    if (!other) {
      clearSession();
      window.location.href = '/';
      return session;
    }
    saveSession({ ...session, active: other, memberships: me.memberships });
    window.location.href = home[other.organization.kind];
    return readSession()!;
  }
  const next = { ...session, userName: me.name, active, memberships: me.memberships };
  saveSession(next);
  if (active.role !== session.active.role) window.location.href = home[active.organization.kind];
  return next;
}

export function switchOrganization(organizationId: string) {
  const session = readSession();
  const next = session?.memberships.find((m) => m.organization.id === organizationId);
  if (!session || !next) return;
  saveSession({ ...session, active: next });
  window.location.href = home[next.organization.kind];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody,
  ) {
    super(body.message);
  }
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; ifMatch?: number } = {},
): Promise<T> {
  return (await request<T>(path, options)).body;
}

// A page of a long list and how many there are in all (the API's X-Total-Count).
export async function apiPage<T>(path: string): Promise<{ items: T[]; total: number }> {
  const { body, res } = await request<T[]>(path, {});
  return { items: body, total: Number(res.headers.get('x-total-count') ?? body.length) };
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; ifMatch?: number },
): Promise<{ body: T; res: Response }> {
  const session = readSession();
  // The API writes its messages in this language.
  const headers: Record<string, string> = { 'accept-language': currentLang() };
  if (session) {
    headers.authorization = `Bearer ${session.token}`;
    headers['x-organization-id'] = session.active.organization.id;
  }
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.ifMatch !== undefined) headers['if-match'] = `"${options.ifMatch}"`;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, { error: 'network', message: text().networkError });
  }
  const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
  if (res.status === 401 && session) {
    clearSession();
    window.location.href = '/';
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      body?.message ? body : { error: 'unavailable', message: text().apiDown(res.status) },
    );
  }
  return { body: body as T, res };
}

export interface Loaded<T> {
  data?: T;
  error?: string;
  loading: boolean;
  reload: () => void;
  set: (data: T) => void;
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): Loaded<T> {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  // Only the latest load may land: an older, slower answer must not overwrite a newer one.
  const latest = useRef(0);
  // The caller lists what the load depends on; the load function itself is new every render.
  const reload = useCallback(() => {
    const request = ++latest.current;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => request === latest.current && setState({ data, loading: false }),
      (error: Error) => request === latest.current && setState({ error: error.message, loading: false }),
    );
  }, deps);
  useEffect(reload, [reload]);
  return {
    ...state,
    reload,
    set: (data: T) => {
      latest.current++;
      setState({ data, loading: false });
    },
  };
}

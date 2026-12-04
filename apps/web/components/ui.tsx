'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import type { CampaignStatus, CampaignSummary, OrgKind, ParticipationStatus } from '@yhteispeli/contracts';
import { ApiError, clearSession, home, readSession, switchOrganization, useLastTrace, type Loaded, type Session } from '../lib/api';
import { units } from '../lib/format';
import { LanguageSwitch, useT } from '../lib/i18n';

export { default as DisplayScene } from './display-scene';

export function Brand() {
  return (
    <span className="brand">
      <span className="mark" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      Yhteispeli
    </span>
  );
}

// The signed-in frame. kind limits a page to one kind of organization.
export function Shell({ kind, children }: { kind?: OrgKind; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const t = useT();
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    const s = readSession();
    if (!s) router.replace('/');
    else if (kind && s.active.organization.kind !== kind) router.replace(home[s.active.organization.kind]);
    else setSession(s);
  }, [kind, router]);

  if (!session) return null;
  const org = session.active.organization;
  const links = [
    { href: home[org.kind], label: t.shell.home[org.kind] },
    ...(session.active.permissions.includes('members:manage') ? [{ href: '/people', label: t.shell.people }] : []),
  ];

  return (
    <>
      <header className="top">
        <div className="wrap row">
          {/* The logo leads to the landing page, as on any site; the role's own page is the first nav link. */}
          <Link href="/">
            <Brand />
          </Link>
          <nav>
            {links.map((l) => (
              <Link key={l.href} href={l.href} className={path === l.href || path.startsWith(l.href + '/') ? 'active' : ''}>
                {l.label}
              </Link>
            ))}
          </nav>
          <span className="spacer" />
          <div className="who">
            <span className="avatar" aria-hidden>
              {session.userName
                .split(' ')
                .map((p) => p[0])
                .join('')}
            </span>
            <span className="who-text">
              <strong>{session.userName}</strong>
              <span>
                {t.roles[session.active.role]} · {t.kind[org.kind]}
              </span>
            </span>
          </div>
          {session.memberships.length > 1 ? (
            <select
              className="org-switch"
              aria-label={t.shell.actingFor}
              value={org.id}
              onChange={(e) => switchOrganization(e.target.value)}
            >
              {session.memberships.map((m) => (
                <option key={m.organization.id} value={m.organization.id}>
                  {m.organization.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="org-name">{org.name}</span>
          )}
          <LanguageSwitch />
          <button
            className="link"
            onClick={() => {
              clearSession();
              router.replace('/');
            }}
          >
            {t.shell.signOut}
          </button>
        </div>
      </header>
      <main className="wrap page">{children}</main>
      <TraceChip />
    </>
  );
}

// The last API call's trace id, bottom right. Links to /system, which shows it in full.
export function TraceChip() {
  const trace = useLastTrace();
  const t = useT();
  if (!trace) return null;
  return (
    <Link href="/system" className={`trace-chip${trace.status >= 400 ? ' failed' : ''}`} title={t.common.traceTitle(trace.traceId)}>
      <span className="dot" aria-hidden />
      {t.common.trace} <span className="mono">{trace.traceId.slice(0, 8)}…</span>
      <span className="muted">
        {trace.method} · {trace.status}
      </span>
    </Link>
  );
}

export function Load<T>({ state, children }: { state: Loaded<T>; children: (data: T) => ReactNode }) {
  if (state.error) return <p className="error">{state.error}</p>;
  if (state.data === undefined) return <Skeleton />;
  return <>{children(state.data)}</>;
}

function Skeleton() {
  return <div className="skeleton" aria-label={useT().common.loading} />;
}

export function Status({ status }: { status: CampaignStatus | ParticipationStatus }) {
  const t = useT();
  const text = status in t.reply ? t.reply[status as ParticipationStatus] : t.campaignStatus[status as CampaignStatus];
  return <span className={`chip ${status}`}>{text}</span>;
}

// Accepted, declined and awaiting as one bar, so reply progress reads at a glance.
export function ReplyBar({ replies }: { replies: CampaignSummary['replies'] }) {
  const t = useT();
  const total = replies.accepted + replies.declined + replies.awaiting;
  if (!total) return <span className="muted small">{t.replyBar.none}</span>;
  const pct = (n: number) => `${(100 * n) / total}%`;
  return (
    <div className="replybar" title={t.replyBar.title(replies.accepted, replies.declined, replies.awaiting)}>
      <div className="bar">
        <span className="accepted" style={{ width: pct(replies.accepted) }} />
        <span className="declined" style={{ width: pct(replies.declined) }} />
      </div>
      <span className="numbers">
        {t.replyBar.accepted(units(replies.accepted), units(total))}
      </span>
    </div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'green' | 'blue' | 'sun' | 'coral' }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <span className="label">{label}</span>
      <span className="value">{value}</span>
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const issues = error instanceof ApiError ? error.body.issues : undefined;
  return (
    <div className="error" role="alert">
      {(error as Error).message}
      {issues?.length ? (
        <ul>
          {issues.map((i) => (
            <li key={i.path + i.message}>
              <code>{i.path || 'body'}</code>: {i.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { SystemStatus } from '@yhteispeli/contracts';
import { Brand } from '../../components/ui';
import { newTraceparent, useLastTrace } from '../../lib/api';
import { useBenchmark, type Benchmark, type Summary } from '../../lib/benchmark';
import { units } from '../../lib/format';
import { currentLang, LanguageSwitch, useT } from '../../lib/i18n';

const repo = 'https://github.com/kirbac1/yhteispeli';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(currentLang() === 'fi' ? 'fi-FI' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function SystemPage() {
  const t = useT();
  const s = t.system;
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const bench = useBenchmark();
  const trace = useLastTrace();

  // Public and read-only, so a plain fetch: no session headers, and a 503 "down" still has a body.
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/system', { headers: { 'accept-language': currentLang(), traceparent: newTraceparent() }, cache: 'no-store' });
      const body = (await res.json()) as SystemStatus | { error: string };
      if ('status' in body) {
        setStatus(body);
        setUnreachable(false);
      } else setUnreachable(true);
    } catch {
      setUnreachable(true);
    }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <main className="system">
      <header className="top">
        <div className="wrap row">
          <Link href="/">
            <Brand />
          </Link>
          <span className="spacer" />
          <LanguageSwitch />
        </div>
      </header>

      <div className="wrap page">
        <div className="row heading">
          <h1>{s.title}</h1>
          {status && <span className={`chip health ${status.status}`}>{s.status[status.status]}</span>}
          <span className="spacer" />
          {status && <span className="muted small">{s.checked(time(status.checkedAt))}</span>}
          <button type="button" className="secondary small-button" onClick={load}>
            {s.refresh}
          </button>
        </div>
        <p className="muted lede">{s.lede}</p>

        {unreachable && (
          <p className="error" role="alert">
            {s.unreachable}
          </p>
        )}
        {status && status.reasons.length > 0 && (
          <ul className={`reasons ${status.status}`} role="status">
            {status.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}

        {status && (
          <div className="system-grid">
            <section className="card">
              <h3>{s.database}</h3>
              <p className="big">
                <span className={`dot ${status.database.ok ? 'ok' : 'down'}`} aria-hidden />
                {status.database.ok ? `${status.database.latencyMs} ms` : s.status.down}
              </p>
              <p className="muted small">{s.latency}</p>
              <dl className="facts">
                <dt>{s.auth}</dt>
                <dd>{s.authModes[status.auth]}</dd>
                <dt>{s.tracing}</dt>
                <dd>{s.tracingModes[status.tracing]}</dd>
              </dl>
            </section>

            <section className="card pipeline-card">
              <h3>{s.pipeline}</h3>
              <p className="muted small">{s.pipelineNote}</p>
              <ol className="pipeline">
                <li className={status.outbox.oldestPendingSeconds !== null && status.outbox.oldestPendingSeconds > 60 ? 'warn' : ''}>
                  <b>{units(status.outbox.pending)}</b>
                  <span>{s.pending}</span>
                  {status.outbox.oldestPendingSeconds !== null && <small>{s.oldest(status.outbox.oldestPendingSeconds)}</small>}
                </li>
                <li>
                  <b>{units(status.outbox.published)}</b>
                  <span>{s.published}</span>
                  <small>{status.outbox.lastPublishedAt ? s.lastRelay(time(status.outbox.lastPublishedAt)) : s.never}</small>
                </li>
                <li>
                  <b>{units(status.ordering.dispatched)}</b>
                  <span>{s.dispatched}</span>
                  {status.ordering.failed > 0 && <small>{s.failed(units(status.ordering.failed))}</small>}
                </li>
                <li className={status.outbox.deadLettered + status.ordering.openDeadLetters > 0 ? 'bad' : ''}>
                  <b>{units(status.outbox.deadLettered + status.ordering.openDeadLetters)}</b>
                  <span>{s.deadLetters}</span>
                  <small>{s.deadLettersNote}</small>
                </li>
              </ol>
            </section>

            <section className="card">
              <h3>{s.yourTrace}</h3>
              {trace ? (
                <>
                  <p className="mono trace-id">{trace.traceId}</p>
                  <p className="small">
                    <span className={`chip ${trace.status >= 400 ? 'declined' : 'accepted'}`}>{trace.status}</span>{' '}
                    <span className="mono">
                      {trace.method} {trace.path}
                    </span>
                  </p>
                </>
              ) : (
                <p className="muted">{s.noTrace}</p>
              )}
              <p className="muted small">{s.yourTraceNote}</p>
            </section>
          </div>
        )}

        <BenchmarkCard bench={bench} />

        <section className="card diagram-card">
          <h3>{s.diagram}</h3>
          <p className="muted small">{s.diagramNote}</p>
          <a href="/docs/observability.svg" target="_blank" rel="noopener">
            <img src="/docs/observability.svg" alt={s.diagram} width={1400} height={860} loading="lazy" />
          </a>
        </section>
      </div>
    </main>
  );
}

function BenchmarkCard({ bench }: { bench: Benchmark | null }) {
  const s = useT().system;
  const rows: [string, Summary][] = bench
    ? [
        [s.scenarios.rushWrites, bench.deadlineRush.writes],
        [s.scenarios.rushReads, bench.deadlineRush.reads],
        [s.scenarios.raceReplies, bench.confirmDuringReplies.replies],
        [s.scenarios.raceConfirms, bench.confirmDuringReplies.confirms],
        [s.scenarios.pairs, bench.twoWritersOneReply.saves],
      ]
    : [];
  return (
    <section className="card bench">
      <h3>{s.benchmark}</h3>
      {bench ? (
        <>
          <p className="muted small">
            {s.benchmarkNote(`${bench.setup.api}. ${bench.setup.postgres}; ${bench.setup.machine}.`)}
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{s.scenario}</th>
                  <th className="num">{s.requests}</th>
                  <th className="num">{s.perSecond}</th>
                  <th className="num">p50 ms</th>
                  <th className="num">p95 ms</th>
                  <th className="num">p99 ms</th>
                  <th>{s.statuses}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([name, r]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td className="num">{units(r.requests)}</td>
                    <td className="num">{units(r.perSecond)}</td>
                    <td className="num">{r.p50}</td>
                    <td className="num">{r.p95}</td>
                    <td className="num">{r.p99}</td>
                    <td>
                      {Object.entries(r.statuses).map(([code, n]) => (
                        <span key={code} className={`chip ${code.startsWith('2') ? 'accepted' : code === '412' || code === '409' ? 'proposed' : 'declined'}`}>
                          {code} × {units(n)}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="checks">
            {s.checks(
              bench.totals.lostUpdates,
              bench.totals.tornTotals,
              bench.twoWritersOneReply.oneWinnerOneConflict,
              bench.twoWritersOneReply.pairs,
              bench.totals.serverErrors,
            )}
          </p>
        </>
      ) : (
        <p className="muted">{s.noBenchmark}</p>
      )}
      <p className="links">
        <a href={`${repo}/blob/main/apps/api/bench/deadline-rush.ts`} target="_blank" rel="noopener">
          {s.rerun} ↗
        </a>
        <a href={`${repo}/blob/main/docs/adr/0008-scale-and-observability.md`} target="_blank" rel="noopener">
          {s.read}: ADR 0008 ↗
        </a>
      </p>
    </section>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useState } from 'react';
import type { DevUsers, OrgKind } from '@yhteispeli/contracts';
import { StoryRecapAnimation } from '../components/story-recap-animation';
import { Brand, ErrorNote } from '../components/ui';
import { api, home, startSession, useLoad } from '../lib/api';
import { useBenchmark } from '../lib/benchmark';
import { units } from '../lib/format';
import { currentLang, LanguageSwitch, useT } from '../lib/i18n';
import type { Messages } from '../lib/messages';

const roleIcons: Record<OrgKind, string> = { supplier: '🚚', store: '🏪', chain: '📊' };

// Product names stay as they are; descriptive items come from the dictionary.
function stackGroups(t: Messages): { title: string; items: string[]; next?: boolean }[] {
  const g = t.landing.stackGroups;
  const i = t.landing.stackItems;
  return [
    { title: g.backend, items: ['Node.js', 'TypeScript', 'Fastify', 'Zod', 'Kysely', 'PostgreSQL', i.outbox] },
    { title: g.frontend, items: ['Next.js', 'React', 'SVG', 'SwiftUI (iOS)'] },
    { title: g.cloud, items: ['Azure Container Apps', 'Terraform', 'Microsoft Entra ID', 'OpenTelemetry', 'GitHub OIDC'] },
    { title: g.data, items: [i.dbt, i.realPostgres, i.concurrency, i.openapi, i.prReview] },
    { title: g.next, items: [i.assistant], next: true },
  ];
}

const roadmapStates: ('done' | 'next' | 'later')[] = ['done', 'done', 'done', 'next'];

// The diagrams are copied from docs/ into public/docs/ before every build (scripts/copy-docs.mjs),
// so the page always shows what the docs hold. The sizes only reserve space while they load.
const diagrams = [
  { name: 'architecture', width: 1400, height: 940, full: false },
  { name: 'workflow', width: 1440, height: 1050, full: false },
  { name: 'integrations', width: 1440, height: 940, full: true },
] as const;

// In the order of the decision records in messages (landing.adrs).
const repo = 'https://github.com/kirbac1/yhteispeli';
const adrFiles = [
  '0001-modular-monolith.md',
  '0002-integration-styles.md',
  '0003-authorization-and-roles.md',
  '0004-concurrency.md',
  '0005-sql-and-contracts.md',
  '0006-azure-container-apps.md',
  '0007-server-side-lists.md',
  '0008-scale-and-observability.md',
];

export default function Landing() {
  const router = useRouter();
  const t = useT();
  // Tens of thousands of people at chain scale: the server searches and sends the first matches.
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);
  const users = useLoad(() => api<DevUsers>(`/dev/users${q ? `?q=${encodeURIComponent(q)}` : ''}`), [q]);
  // While the API restarts (a deploy) the list fails or comes late: the role cards stay, only the person picker
  // waits, and a failed load tries again every 3 s for half a minute before it asks.
  const [retries, setRetries] = useState(0);
  const gaveUp = Boolean(users.error) && retries >= 10;
  useEffect(() => {
    if (users.data) setRetries(0);
  }, [users.data]);
  useEffect(() => {
    if (!users.error || retries >= 10) return;
    const id = setTimeout(() => {
      setRetries((n) => n + 1);
      users.reload();
    }, 3000);
    return () => clearTimeout(id);
  }, [users.error, users.reload, retries]);
  const [chosen, setChosen] = useState<Partial<Record<OrgKind, string>>>({});
  const [error, setError] = useState<unknown>();

  async function signIn(kind: OrgKind, list: DevUsers[OrgKind]) {
    const pickedKey = chosen[kind];
    const entry = list.find((u) => `${u.userId}:${u.organizationId}` === pickedKey) ?? list[0];
    if (!entry) return;
    try {
      const { token } = await api<{ token: string }>('/dev/token', { method: 'POST', body: { userId: entry.userId } });
      const session = await startSession(token, entry.organizationId);
      router.push(home[session.active.organization.kind]);
    } catch (e) {
      setError(e);
    }
  }

  return (
    <main className="landing">
      <div className="wrap landing-top">
        <Brand />
        <span className="spacer" />
        <LanguageSwitch />
        <a className="button secondary" href="#try">
          {t.landing.tryIt}
        </a>
      </div>

      <section className="wrap hero-showcase">
        <div className="hero-header">
          <div>
            <span className="eyebrow">{t.landing.eyebrow}</span>
            <h1>
              {t.landing.title} <em>{t.landing.titleEm}</em>
            </h1>
          </div>
          <div className="hero-copy">
            <p className="lead">{t.landing.lead}</p>
            <div className="hero-actions">
              <a className="button" href="#try">
                {t.landing.signInAsRole}
              </a>
              <a className="button secondary" href="/api/openapi.json">
                API (OpenAPI)
              </a>
            </div>
          </div>
        </div>
        <StoryRecapAnimation embedded />
      </section>

      <section className="wrap" id="try">
        <div className="section-title">
          <h2>{t.landing.tryAs}</h2>
          <span className="muted">{t.landing.tryNote}</span>
        </div>
        <ErrorNote error={error} />
        <input
          type="search"
          className="people-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t.landing.searchPeople}
          aria-label={t.landing.searchPeople}
        />
        {gaveUp && (
          <div className="error" role="alert">
            {users.error}
            <button
              className="secondary small-button"
              onClick={() => {
                setRetries(0);
                users.reload();
              }}
            >
              {t.landing.tryAgain}
            </button>
          </div>
        )}
        <div className="roles">
          {(['supplier', 'store', 'chain'] as const).map((kind) => {
            const data = users.data;
            return (
              <section key={kind} className="card role-card">
                <span className="icon" aria-hidden>
                  {roleIcons[kind]}
                </span>
                <h3>{t.landing.roles[kind].title}</h3>
                <p>{t.landing.roles[kind].text}</p>
                {!data ? (
                  <>
                    {!gaveUp && (
                      <div className="picker-wait" role="status">
                        {users.error ? t.landing.peopleRetrying : t.landing.loadingPeople}
                      </div>
                    )}
                    <button disabled>{t.landing.roles[kind].signIn}</button>
                  </>
                ) : (
                  <>
                    {data[kind].length > 0 && (
                      <select
                        aria-label={t.landing.person(t.landing.roles[kind].title)}
                        value={chosen[kind] ?? `${data[kind][0]?.userId}:${data[kind][0]?.organizationId}`}
                        onChange={(e) => setChosen({ ...chosen, [kind]: e.target.value })}
                      >
                        {Object.entries(Object.groupBy(data[kind], (u) => u.region ?? u.organization)).map(([group, list]) => (
                          <optgroup key={group} label={group}>
                            {list!.map((u) => (
                              <option key={`${u.userId}:${u.organizationId}`} value={`${u.userId}:${u.organizationId}`}>
                                {kind === 'store' ? `${u.organization} — ` : ''}
                                {u.userName}, {t.roles[u.role]}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    )}
                    {data[kind].length === 0 ? (
                      <p className="muted small">{t.landing.noMatch}</p>
                    ) : data.matches[kind] > data[kind].length ? (
                      <p className="muted small">{t.landing.showing(units(data[kind].length), units(data.matches[kind]))}</p>
                    ) : null}
                    <button onClick={() => signIn(kind, data[kind])} disabled={data[kind].length === 0}>
                      {t.landing.roles[kind].signIn}
                    </button>
                  </>
                )}
              </section>
            );
          })}
        </div>
      </section>

      <section className="wrap">
        <div className="section-title">
          <h2>{t.landing.about}</h2>
        </div>
        <div className="showcase">
          <article className="card">
            <h3>
              {t.landing.features} <span className="chip brand">{t.landing.step1}</span>
            </h3>
            <ul className="features">
              {t.landing.featureList.map(([title, text]) => (
                <li key={title}>
                  <div>
                    <b>{title}</b>
                    <span>{text}</span>
                  </div>
                </li>
              ))}
            </ul>
          </article>
          <article className="card">
            <h3>{t.landing.techStack}</h3>
            <div className="stack">
              {stackGroups(t).map((group) => (
                <div key={group.title}>
                  <h4>{group.title}</h4>
                  <div className="chips">
                    {group.items.map((item) => (
                      <span key={item} className={`chip ${group.next ? 'next' : ''}`}>
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </article>
          <article className="card">
            <h3>{t.landing.roadmap}</h3>
            <ol className="roadmap">
              {t.landing.roadmapSteps.map(([title, text], i) => (
                <li key={title} className={roadmapStates[i]}>
                  <b>{title}</b>
                  <span>{text}</span>
                </li>
              ))}
            </ol>
          </article>
          <HoldsUp />
          {diagrams.map(({ name, width, height, full }, i) => (
            <Fragment key={name}>
              <article className={`card diagram${full ? ' full' : ''}`}>
                <h3>{t.landing.diagrams[name].title}</h3>
                <p className="lede">{t.landing.diagrams[name].note}</p>
                <a className="shot" href={`/docs/${name}.svg`} target="_blank" rel="noopener">
                  <img src={`/docs/${name}.svg`} alt={t.landing.diagrams[name].alt} width={width} height={height} loading="lazy" />
                </a>
                <a className="open" href={`/docs/${name}.svg`} target="_blank" rel="noopener">
                  {t.landing.openFull} ↗
                </a>
              </article>
              {/* Beside both diagrams: the decisions behind them. */}
              {i === 0 ? (
                <article className="card decisions">
                  <h3>{t.landing.decisions}</h3>
                  <p className="lede">{t.landing.decisionsNote}</p>
                  <ol className="adrs">
                    {t.landing.adrs.map(([title, text], j) => (
                      <li key={adrFiles[j]}>
                        <a href={`${repo}/blob/main/docs/adr/${adrFiles[j]}`} target="_blank" rel="noopener">
                          <span className="num">{adrFiles[j].slice(0, 4)}</span>
                          <b>{title}</b>
                        </a>
                        <span>{text}</span>
                      </li>
                    ))}
                  </ol>
                  <a className="open" href={`${repo}/tree/main/docs/adr`} target="_blank" rel="noopener">
                    {t.landing.allDecisions} ↗
                  </a>
                </article>
              ) : null}
            </Fragment>
          ))}
        </div>
      </section>

      <footer className="wrap footer">
        <span>{t.landing.footer}</span>
        <span>{t.landing.footerNote}</span>
      </footer>
    </main>
  );
}

// Will it work, scale and be observable: each answer with its measured number and a link to
// the proof. The numbers come from docs/benchmark.json, so they are the last real run.
function HoldsUp() {
  const t = useT();
  const h = t.landing.holdsUp;
  const bench = useBenchmark();
  const rush = bench?.deadlineRush;
  const items = [
    {
      key: 'works',
      ...h.items.works,
      a: bench
        ? h.items.works.a(bench.totals.lostUpdates, bench.totals.tornTotals, units(bench.twoWritersOneReply.pairs))
        : null,
      links: [
        [h.links.tests, `${repo}/blob/main/apps/api/test/concurrency.test.ts`],
        [h.links.adr4, `${repo}/blob/main/docs/adr/0004-concurrency.md`],
      ],
    },
    {
      key: 'scales',
      ...h.items.scales,
      a: bench && rush ? h.items.scales.a(units(bench.setup.stores), bench.setup.inFlight, rush.writes.p95, units(rush.writes.perSecond + rush.reads.perSecond)) : null,
      links: [
        [h.links.bench, `${repo}/blob/main/apps/api/bench/deadline-rush.ts`],
        [h.links.adr8, `${repo}/blob/main/docs/adr/0008-scale-and-observability.md`],
      ],
    },
    {
      key: 'observable',
      ...h.items.observable,
      links: [
        [h.links.alerts, `${repo}/blob/main/infra/alerts.tf`],
        [h.links.adr8, `${repo}/blob/main/docs/adr/0008-scale-and-observability.md`],
      ],
    },
  ];
  return (
    <article className="card holds-up">
      <h3>{h.title}</h3>
      <p className="lede">{h.note}</p>
      <ol className="answers">
        {items.map((item) => (
          <li key={item.key}>
            <b>{item.q}</b>
            {typeof item.a === 'string' && <span>{item.a}</span>}
            <span className="proof">
              {h.proof}:{' '}
              {item.links.map(([label, href], i) => (
                <Fragment key={href}>
                  {i > 0 && ' · '}
                  <a href={href} target="_blank" rel="noopener">
                    {label} ↗
                  </a>
                </Fragment>
              ))}
            </span>
          </li>
        ))}
      </ol>
      {bench && <p className="muted small">{h.measured(new Date(bench.ranAt).toLocaleDateString(currentLang() === 'fi' ? 'fi-FI' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }))}</p>}
      <a className="button" href="/system">
        {h.open} →
      </a>
    </article>
  );
}

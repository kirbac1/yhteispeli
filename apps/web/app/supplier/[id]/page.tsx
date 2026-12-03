'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { CampaignDetail, Display, Store } from '@yhteispeli/contracts';
import { PACK_COLORS, type Model } from '../../../components/display-scene';
import { DisplayScene, ErrorNote, Load, ReplyBar, Shell, Stat, Status } from '../../../components/ui';
import { api, can, useLoad, type Loaded } from '../../../lib/api';
import { date, money, period, units } from '../../../lib/format';
import { useT } from '../../../lib/i18n';
import type { Messages } from '../../../lib/messages';

export default function Page() {
  return (
    <Shell kind="supplier">
      <Campaign />
    </Shell>
  );
}

function Campaign() {
  const { id } = useParams<{ id: string }>();
  const campaign = useLoad(() => api<CampaignDetail>(`/campaigns/${id}`), [id]);
  return <Load state={campaign}>{(c) => <CampaignView campaign={c} state={campaign} />}</Load>;
}

// What an average accepting store has planned, on its most common display. Before any
// store accepts, an example of two dozen units per product.
function typicalStore(c: CampaignDetail, t: Messages): { model: Model; caption: string } {
  const accepted = c.participations.filter((p) => p.status === 'accepted');
  const counts = new Map<Display, number>();
  for (const p of accepted) if (p.display) counts.set(p.display, (counts.get(p.display) ?? 0) + 1);
  const fixture = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'end_cap';
  const average = (productId: string) =>
    accepted.length
      ? accepted.reduce((n, p) => n + (p.lines.find((l) => l.productId === productId)?.plannedUnits ?? 0), 0) / accepted.length
      : 24;
  const first = c.products[0];
  return {
    model: {
      fixture,
      sign: { title: c.title.replace(`${c.supplier.name}: `, ''), detail: first ? money(first.promoPriceCents) : undefined },
      products: c.products.map((p) => ({ id: p.id, category: p.category, units: Math.round(average(p.id)) })),
    },
    caption: accepted.length ? t.campaign.typicalAverage(accepted.length, t.display[fixture]) : t.campaign.typicalExample,
  };
}

function CampaignView({ campaign: c, state }: { campaign: CampaignDetail; state: Loaded<CampaignDetail> }) {
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const writable = can('campaigns:write');
  const all = useT();
  const t = all.campaign;
  const typical = useMemo(() => typicalStore(c, all), [c, all]);

  async function act(action: 'propose' | 'confirm' | 'cancel', body?: unknown) {
    if (action === 'cancel' && !window.confirm(t.cancelConfirm)) return;
    setBusy(true);
    setError(undefined);
    try {
      state.set(await api<CampaignDetail>(`/campaigns/${c.id}/${action}`, { method: 'POST', body }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const unitsOf = (lines: { plannedUnits: number }[]) => lines.reduce((n, l) => n + l.plannedUnits, 0);

  return (
    <>
      <p className="crumbs">
        <Link href="/supplier">{t.crumb}</Link> /
      </p>
      <div className="row heading">
        <h1>{c.title}</h1>
        <Status status={c.status} />
      </div>
      <p className="muted">
        {t.meta(period(c.startsOn, c.endsOn), date(c.replyBy))}
      </p>

      <div className="stats">
        <Stat tone="green" label={t.replies} value={<ReplyBar replies={c.replies} />} />
        <Stat tone="coral" label={t.declined} value={units(c.replies.declined)} />
        <Stat tone="sun" label={t.awaiting} value={units(c.replies.awaiting)} />
        <Stat tone="blue" label={t.plannedUnits} value={units(c.plannedUnits)} />
        <Stat tone="coral" label={t.yourSupport} value={money(c.supportCents)} />
      </div>

      <ErrorNote error={error} />

      <div className="split">
        <div>
          {writable && c.status === 'draft' && (
            <Invite busy={busy} onPropose={(storeIds) => act('propose', { storeIds })} onCancel={() => act('cancel')} />
          )}
          {writable && c.status === 'proposed' && (
            <div className="panel accent">
              <p style={{ marginTop: 0 }}>
                {c.replies.accepted ? t.confirmWith(c.replies.accepted) : t.confirmLater}
              </p>
              <div className="actions">
                <button disabled={busy || !c.replies.accepted} onClick={() => act('confirm')}>
                  {t.confirm}
                </button>
                <button className="secondary" disabled={busy} onClick={() => act('cancel')}>
                  {t.cancel}
                </button>
              </div>
            </div>
          )}

          <h2>{t.products}</h2>
          <table>
            <thead>
              <tr>
                <th>{t.product}</th>
                <th>{t.gtin}</th>
                <th className="num">{t.list}</th>
                <th className="num">{t.promotion}</th>
                <th className="num">{t.supportPerUnit}</th>
              </tr>
            </thead>
            <tbody>
              {c.products.map((p, i) => (
                <tr key={p.id}>
                  <td>
                    <span className="legend">
                      <i style={{ background: PACK_COLORS[i % PACK_COLORS.length] }} />
                    </span>
                    {p.name}
                  </td>
                  <td className="mono">{p.gtin}</td>
                  <td className="num">{money(p.listPriceCents)}</td>
                  <td className="num">{money(p.promoPriceCents)}</td>
                  <td className="num">{money(p.supportCentsPerUnit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="card scene-card sticky">
          <header>
            <h2>{t.typicalStore}</h2>
            <p className="muted small">{typical.caption}</p>
          </header>
          <DisplayScene models={[typical.model]} height={340} />
        </section>
      </div>

      {c.participations.length > 0 && (
        <>
          <h2>{t.storeReplies}</h2>
          <table>
            <thead>
              <tr>
                <th>{t.store}</th>
                <th>{t.region}</th>
                <th>{t.reply}</th>
                <th>{t.display}</th>
                <th className="num">{t.plannedUnits}</th>
              </tr>
            </thead>
            <tbody>
              {c.participations.map((p) => (
                <tr key={p.storeId}>
                  <td>{p.storeName}</td>
                  <td>{p.region}</td>
                  <td>
                    <Status status={p.status} />
                  </td>
                  <td>{p.display ? all.display[p.display] : ''}</td>
                  <td className="num">{p.lines.length ? units(unitsOf(p.lines)) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

function Invite({ busy, onPropose, onCancel }: { busy: boolean; onPropose: (storeIds: string[]) => void; onCancel: () => void }) {
  const stores = useLoad(() => api<Store[]>('/stores'), []);
  const t = useT().campaign;
  const [regions, setRegions] = useState<Set<string>>(new Set());
  const byRegion = useMemo(() => Object.groupBy(stores.data ?? [], (s) => s.region), [stores.data]);
  const chosen = Object.entries(byRegion).flatMap(([region, list]) => (regions.has(region) ? list! : []));

  const toggle = (region: string) => {
    const next = new Set(regions);
    if (next.has(region)) next.delete(region);
    else next.add(region);
    setRegions(next);
  };

  return (
    <div className="panel accent">
      <h2>{t.inviteStores}</h2>
      <Load state={stores}>
        {() => (
          <div className="regions">
            {Object.entries(byRegion).map(([region, list]) => (
              <label key={region} className="check">
                <input type="checkbox" checked={regions.has(region)} onChange={() => toggle(region)} />
                {region} <span className="muted">{list!.length}</span>
              </label>
            ))}
          </div>
        )}
      </Load>
      <div className="actions">
        <button disabled={busy || chosen.length === 0} onClick={() => onPropose(chosen.map((s) => s.id))}>
          {t.invite(chosen.length)}
        </button>
        <button className="secondary" disabled={busy} onClick={onCancel}>
          {t.cancelDraft}
        </button>
      </div>
    </div>
  );
}

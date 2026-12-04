'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import type { CampaignDetail, Display, OrderDispatch, Participation } from '@yhteispeli/contracts';
import { PACK_COLORS, UNITS_PER_PACK } from '../../../components/display-scene';
import { DisplayScene, ErrorNote, Load, Shell, Status } from '../../../components/ui';
import { ApiError, api, can, isDemoSession, readSession, useLoad } from '../../../lib/api';
import { date, money, period, units } from '../../../lib/format';
import { useT } from '../../../lib/i18n';

export default function Page() {
  return (
    <Shell kind="store">
      <Invitation />
    </Shell>
  );
}

function Invitation() {
  const { id } = useParams<{ id: string }>();
  const campaign = useLoad(() => api<CampaignDetail>(`/campaigns/${id}`), [id]);
  return (
    <Load state={campaign}>
      {(c) => <ReplyForm key={c.participations[0]?.version} campaign={c} reload={campaign.reload} />}
    </Load>
  );
}

function discountPct(listPriceCents: number, promoPriceCents: number): number | null {
  if (listPriceCents <= 0 || promoPriceCents >= listPriceCents) return null;
  return Math.round(((listPriceCents - promoPriceCents) / listPriceCents) * 100);
}

function ReplyForm({ campaign: c, reload }: { campaign: CampaignDetail; reload: () => void }) {
  const mine = c.participations[0]!;
  const all = useT();
  const t = all.invitation;
  const mayReply = can('replies:write');
  const open = c.replyOpen && mayReply;
  const [decision, setDecision] = useState<'accepted' | 'declined' | null>(mine.status === 'invited' ? null : mine.status);
  const [display, setDisplay] = useState<Display>(mine.display ?? 'end_cap');
  const [planned, setPlanned] = useState<Record<string, string>>(
    Object.fromEntries(c.products.map((p) => [p.id, String(mine.lines.find((l) => l.productId === p.id)?.plannedUnits ?? '')])),
  );
  const [saved, setSaved] = useState<Participation | null>(null);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);

  const unitsOf = (productId: string) => {
    const n = Number(planned[productId] || 0);
    return Number.isInteger(n) && n > 0 ? n : 0;
  };
  const lines = c.products.map((p) => ({ productId: p.id, plannedUnits: unitsOf(p.id) })).filter((l) => l.plannedUnits > 0);
  // Anything typed that is not a whole number of units, so it is not dropped without a word.
  const notWhole = c.products.filter((p) => (planned[p.id] ?? '').trim() !== '' && !(unitsOf(p.id) > 0 || Number(planned[p.id]) === 0));
  const support = c.products.reduce((sum, p) => sum + unitsOf(p.id) * p.supportCentsPerUnit, 0);
  const conflict = error instanceof ApiError && error.status === 412;
  const showDisplay = decision === 'accepted' || (!open && mine.status === 'accepted');

  const version = saved?.version ?? mine.version;
  const put = () =>
    api<Participation>(`/campaigns/${c.id}/participations/${mine.storeId}`, {
      method: 'PUT',
      body: decision === 'accepted' ? { status: decision, display, lines } : { status: decision },
      ifMatch: version,
    });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!decision) return;
    setBusy(true);
    setError(undefined);
    try {
      setSaved(await put());
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  // Demo: the same save sent twice at the same instant, as two people at one store would.
  // Both carry the same If-Match, so the database lets exactly one through; the other gets 412.
  async function saveTwice() {
    if (!decision) return;
    setBusy(true);
    setError(undefined);
    const [a, b] = await Promise.allSettled([put(), put()]);
    const won = [a, b].find((r) => r.status === 'fulfilled');
    const lost = [a, b].find((r) => r.status === 'rejected');
    if (won) setSaved(won.value);
    if (lost) setError(lost.reason);
    setBusy(false);
  }

  const role = readSession()?.active.role;
  const why = !mayReply
    ? t.readOnly(role ? all.roles[role] : all.roles.staff)
    : c.status === 'proposed'
      ? t.closedOn(date(c.replyBy))
      : t.supplierHas(all.campaignStatus[c.status]);

  const fillQuickUnits = () => {
    setPlanned(Object.fromEntries(c.products.map((p) => [p.id, '24'])));
  };

  return (
    <form onSubmit={save}>
      <p className="crumbs">
        <Link href="/store">{t.crumb}</Link> /
      </p>
      <div className="row heading">
        <h1>{c.title}</h1>
        <Status status={c.status} />
      </div>
      <p className="muted">
        {t.meta(c.supplier.name, period(c.startsOn, c.endsOn), date(c.replyBy))}
      </p>

      <div className="split">
        <div>
          <table>
            <thead>
              <tr>
                <th>{t.product}</th>
                <th className="num">{t.promotion}</th>
                <th className="num">{t.supportPerUnit}</th>
                <th className="num">{t.yourUnits}</th>
              </tr>
            </thead>
            <tbody>
              {c.products.map((p, i) => {
                const off = discountPct(p.listPriceCents, p.promoPriceCents);
                return (
                  <tr key={p.id}>
                    <td>
                      <span className="legend">
                        <i style={{ background: PACK_COLORS[i % PACK_COLORS.length] }} />
                      </span>
                      {p.name}
                      <div className="muted small">{t.list(money(p.listPriceCents))}</div>
                    </td>
                    <td className="num">
                      {money(p.promoPriceCents)}
                      {off ? <span className="chip discount">−{off} %</span> : null}
                    </td>
                    <td className="num">{money(p.supportCentsPerUnit)}</td>
                    <td className="num">
                      <input
                        className={`units${notWhole.includes(p) && decision === 'accepted' ? ' invalid' : ''}`}
                        type="number"
                        min={0}
                        step={1}
                        aria-label={t.plannedOf(p.name)}
                        value={planned[p.id]}
                        disabled={!open || decision !== 'accepted'}
                        onChange={(e) => setPlanned({ ...planned, [p.id]: e.target.value })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {open ? (
            <div className="panel accent">
              <div className="choice">
                <label className="check">
                  <input type="radio" name="decision" checked={decision === 'accepted'} onChange={() => setDecision('accepted')} />
                  {t.takePart}
                </label>
                <label className="check">
                  <input type="radio" name="decision" checked={decision === 'declined'} onChange={() => setDecision('declined')} />
                  {t.notThisTime}
                </label>
                {decision === 'accepted' && (
                  <label className="field">
                    {t.display}
                    <select value={display} onChange={(e) => setDisplay(e.target.value as Display)}>
                      {Object.entries(all.display).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {decision === 'accepted' && (
                <div className="row" style={{ marginTop: 14, flexWrap: 'wrap' }}>
                  <p className="muted" style={{ margin: 0 }}>
                    {t.planned(units(lines.reduce((n, l) => n + l.plannedUnits, 0)))}{' '}
                    <b>{money(support)}</b>
                  </p>
                  <span className="spacer" />
                  <button type="button" className="secondary small-button" onClick={fillQuickUnits}>
                    {t.fillQuick}
                  </button>
                </div>
              )}
              {decision === 'accepted' && notWhole.length > 0 && (
                <p className="error" role="alert">
                  {t.wholeNumbers(notWhole.map((p) => p.name).join(', '))}
                </p>
              )}
              {conflict ? (
                <div className="error" role="alert">
                  {(error as Error).message}
                  <button type="button" className="secondary" onClick={reload}>
                    {t.reloadTheirs}
                  </button>
                </div>
              ) : (
                <ErrorNote error={error} />
              )}
              {saved && !error && <p className="ok">{t.saved(all.reply[saved.status])}</p>}
              <div className="actions">
                <button type="submit" disabled={busy || !decision || (decision === 'accepted' && (lines.length === 0 || notWhole.length > 0))}>
                  {busy ? t.saving : t.save}
                </button>
                <span className="muted small">
                  {decision === 'accepted' && lines.length === 0 ? t.enterAtLeastOne : t.changeUntil(date(c.replyBy))}
                </span>
                <span className="spacer" />
                <span className="chip version" title={t.versionTitle(version)}>
                  {t.version(version)}
                </span>
              </div>
              {isDemoSession() && (
                <p className="demo-race">
                  <button
                    type="button"
                    className="secondary small-button"
                    onClick={saveTwice}
                    disabled={busy || !decision || (decision === 'accepted' && (lines.length === 0 || notWhole.length > 0))}
                  >
                    {t.saveTwice}
                  </button>
                  <span className="muted small">{t.saveTwiceNote}</span>
                </p>
              )}
            </div>
          ) : (
            <div className="panel">
              <p style={{ marginTop: 0 }}>
                {t.yourStoresReply} <Status status={mine.status} /> {mine.display && `· ${all.display[mine.display]}`}
              </p>
              {c.status === 'confirmed' && mine.status === 'accepted' && <StoreDispatch campaignId={c.id} />}
              <p className="muted" style={{ marginBottom: 0 }}>
                {why}
              </p>
            </div>
          )}
        </div>

        <section className="card scene-card sticky">
          <header>
            <h2>{t.yourDisplay}</h2>
            <p className="muted small">
              {showDisplay
                ? t.displayCaption(all.display[open ? display : (mine.display ?? display)], UNITS_PER_PACK)
                : open
                  ? t.chooseTakePart
                  : mine.status === 'invited'
                    ? t.noReplyYet
                    : t.notTakingPart}
            </p>
          </header>
          <DisplayScene
            height={360}
            models={[
              {
                fixture: open ? display : (mine.display ?? display),
                sign: { title: c.title.replace(`${c.supplier.name}: `, ''), detail: c.products[0] ? money(c.products[0].promoPriceCents) : undefined },
                products: c.products.map((p) => ({ id: p.id, category: p.category, units: showDisplay ? unitsOf(p.id) : 0 })),
              },
            ]}
          />
        </section>
      </div>
    </form>
  );
}

// The API scopes GET /campaigns/:id/dispatches strictly to this store's own order.
function StoreDispatch({ campaignId }: { campaignId: string }) {
  const dispatches = useLoad(() => api<OrderDispatch[]>(`/campaigns/${campaignId}/dispatches`), [campaignId]);
  const all = useT();
  const mine = dispatches.data?.[0];
  if (dispatches.loading || dispatches.error) return null;
  return (
    <p>
      {all.invitation.yourOrder}{' '}
      {mine ? (
        <>
          <span className={`chip ${mine.status}`}>{all.campaign.dispatchStatus[mine.status]}</span>{' '}
          {mine.externalOrderRef && <span className="mono">{mine.externalOrderRef}</span>}
        </>
      ) : (
        <span className="muted">{all.invitation.orderQueued}</span>
      )}
    </p>
  );
}
